import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { conflict, notFound } from "../lib/errors.js";
import { todayIstDateString } from "../lib/dates.js";
import { param } from "../lib/http.js";
import { formatMoney, validateDecimalInput, type DecimalInputOptions } from "../lib/money.js";
import { newId } from "../lib/ulid.js";
import { authenticate, canViewAllProformas, requirePermission } from "../middleware/auth.js";
import { withIdempotency } from "../middleware/idempotency.js";
import { parseEmptyBody, parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import {
  createNotifications,
  dispatchRecipients,
  gateMetPayload,
  notifyPaymentClaimRaised,
  paymentApprovedPayload,
  paymentRejectedPayload,
  type NotificationPayload,
} from "../services/notifications.js";
import {
  canSeeAllPayments,
  paymentInclude,
  paymentScopeWhere,
  serializePayment,
} from "../services/payments.js";
import { computePaid } from "../services/proformas.js";
import { pushToUsers } from "../services/push.js";

const PAYMENT_MODES = ["UPI", "NEFT", "RTGS", "CASH", "CHEQUE"] as const;

function emptyToNull(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

function decimalField(options: DecimalInputOptions) {
  return z.union([z.string(), z.number()]).transform((value, ctx) => {
    const result = validateDecimalInput(value, options);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.message });
      return z.NEVER;
    }
    return result.value;
  });
}

function isValidDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

const listQuerySchema = z
  .object({
    status: z.enum(["CLAIMED", "APPROVED", "REJECTED"]).optional(),
    proformaId: z.string().min(1).optional(),
    customerId: z.string().min(1).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

const createSchema = z
  .object({
    proformaId: z.string().trim().min(1),
    amount: decimalField({ min: "0.01", max: "9999999999.99", scale: 2 }),
    mode: z.enum(PAYMENT_MODES),
    reference: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
    paidOn: z
      .string()
      .trim()
      .refine(isValidDateOnly, "Must be a valid date (YYYY-MM-DD)")
      .refine(
        (value) => !isValidDateOnly(value) || value <= todayIstDateString(),
        "paidOn cannot be in the future",
      ),
  })
  .strict();

const rejectSchema = z
  .object({
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

interface PaymentCursor {
  c: Date;
  i: string;
}

function decodePaymentCursor(raw: string): PaymentCursor {
  return decodeCursor(raw, (record) => {
    if (typeof record.c === "string" && typeof record.i === "string" && record.i.length > 0) {
      const date = new Date(record.c);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
}

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

interface PushPlan {
  userIds: string[];
  payload: NotificationPayload;
}

export function createPaymentsRouter(): Router {
  const router = Router();
  router.use(authenticate());

  // ------------------------------------------------------------------ list
  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const auth = req.auth!;
      const limit = parseLimit(query.limit);
      const cursor =
        query.cursor !== undefined ? decodePaymentCursor(query.cursor) : undefined;

      const and: Prisma.PaymentWhereInput[] = [];
      if (!canSeeAllPayments(auth)) {
        and.push(paymentScopeWhere(auth));
      }
      if (query.status !== undefined) and.push({ status: query.status });
      if (query.proformaId !== undefined) and.push({ proformaId: query.proformaId });
      if (query.customerId !== undefined) and.push({ customerId: query.customerId });
      if (cursor !== undefined) {
        and.push({
          OR: [
            { createdAt: { lt: cursor.c } },
            { createdAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const rows = await prisma.payment.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: paymentInclude,
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({ c: last.createdAt.toISOString(), i: last.id })
          : null;

      res.status(200).json({
        items: pageRows.map(serializePayment),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ claim
  router.post("/", validateBody(createSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createSchema>;
      const auth = req.auth!;
      const paidOnDate = new Date(`${body.paidOn}T00:00:00.000Z`);
      const amountStr = formatMoney(body.amount);
      const pushPlan: { value: PushPlan | null } = { value: null };

      const result = await withIdempotency({
        req,
        endpoint: "POST /api/v1/payments",
        entityType: "payment",
        statusCode: 201,
        create: async (tx, ctx) => {
          const where: Prisma.ProformaWhereInput = canViewAllProformas(auth)
            ? { id: body.proformaId }
            : { id: body.proformaId, createdBy: auth.user.id };
          const proforma = await tx.proforma.findFirst({
            where,
            select: {
              id: true,
              customerId: true,
              createdBy: true,
              piNo: true,
              status: true,
            },
          });
          if (!proforma) throw notFound();
          if (proforma.status !== "ISSUED") {
            throw conflict("Only issued proformas can accept payment claims");
          }

          const id = newId();
          await tx.payment.create({
            data: {
              id,
              proformaId: proforma.id,
              customerId: proforma.customerId,
              amount: body.amount,
              mode: body.mode,
              reference: body.reference ?? null,
              paidOn: paidOnDate,
              source: "EXEC",
              status: "CLAIMED",
              createdBy: auth.user.id,
              idempotencyKey: ctx.entityIdempotencyKey,
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "payment.claimed",
              entityType: "payment",
              entityId: id,
              meta: {
                proformaId: proforma.id,
                amount: amountStr,
                mode: body.mode,
                reference: body.reference ?? null,
                paidOn: body.paidOn,
              },
            },
            tx,
          );

          const notified = await notifyPaymentClaimRaised(tx, {
            proformaId: proforma.id,
            proformaCreatedBy: proforma.createdBy,
            piNo: proforma.piNo,
            paymentId: id,
            amount: amountStr,
          });
          pushPlan.value = { userIds: notified.userIds, payload: notified.payload };

          const row = await tx.payment.findUniqueOrThrow({
            where: { id },
            include: paymentInclude,
          });
          return { entityId: id, body: serializePayment(row) };
        },
        replay: async (entityId) => {
          const row = await prisma.payment.findUnique({
            where: { id: entityId },
            include: paymentInclude,
          });
          if (!row) return null;
          return serializePayment(row);
        },
      });

      if (!result.replayed && pushPlan.value !== null) {
        const plan = pushPlan.value;
        void pushToUsers(plan.userIds, plan.payload);
      }

      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ approve
  router.post(
    "/:id/approve",
    requirePermission("payments.approve"),
    async (req, res, next) => {
      try {
        parseEmptyBody(req);
        const id = param(req, "id");
        const auth = req.auth!;

        const outcome = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id} FOR UPDATE`;
          const payment = await tx.payment.findUnique({
            where: { id },
            select: {
              id: true,
              proformaId: true,
              status: true,
              createdBy: true,
              amount: true,
            },
          });
          if (!payment) throw notFound();
          if (payment.status !== "CLAIMED") {
            throw conflict("Only claimed payments can be approved");
          }

          await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${payment.proformaId} FOR UPDATE`;
          const proforma = await tx.proforma.findUnique({
            where: { id: payment.proformaId },
            include: {
              dispatch: { select: { id: true } },
              payments: { select: { id: true, amount: true, status: true } },
            },
          });
          if (!proforma) throw notFound();
          if (proforma.status !== "ISSUED") {
            throw conflict("Only payments for issued proformas can be approved");
          }

          const paidBefore = computePaid(proforma, proforma.payments);
          const paidAfter = computePaid(
            proforma,
            proforma.payments.map((p) =>
              p.id === payment.id ? { amount: p.amount, status: "APPROVED" as const } : p,
            ),
          );
          const amountStr = formatMoney(payment.amount);
          const now = new Date();

          await tx.payment.update({
            where: { id: payment.id },
            data: { status: "APPROVED", approvedBy: auth.user.id, decidedAt: now },
          });

          await audit(
            {
              ...auditBase(req),
              action: "payment.approved",
              entityType: "payment",
              entityId: payment.id,
              meta: {
                proformaId: proforma.id,
                piNo: proforma.piNo,
                amount: amountStr,
              },
            },
            tx,
          );

          const pushes: PushPlan[] = [];

          if (payment.createdBy !== null) {
            const payload = paymentApprovedPayload(payment.id, proforma.piNo, amountStr);
            const userIds = await createNotifications(tx, [payment.createdBy], payload);
            if (userIds.length > 0) pushes.push({ userIds, payload });
          }

          if (
            !paidBefore.gateMet &&
            paidAfter.gateMet &&
            proforma.status === "ISSUED" &&
            proforma.dispatch === null
          ) {
            const recipients = await dispatchRecipients(tx);
            const payload = gateMetPayload(proforma.id, proforma.piNo);
            const userIds = await createNotifications(tx, recipients, payload);
            if (userIds.length > 0) pushes.push({ userIds, payload });
          }

          const row = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id },
            include: paymentInclude,
          });
          return { body: serializePayment(row), pushes };
        });

        for (const push of outcome.pushes) {
          void pushToUsers(push.userIds, push.payload);
        }
        res.status(200).json(outcome.body);
      } catch (err) {
        next(err);
      }
    },
  );

  // ------------------------------------------------------------------ reject
  router.post(
    "/:id/reject",
    requirePermission("payments.approve"),
    validateBody(rejectSchema),
    async (req, res, next) => {
      try {
        const id = param(req, "id");
        const body = req.body as z.infer<typeof rejectSchema>;
        const auth = req.auth!;

        const outcome = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id} FOR UPDATE`;
          const payment = await tx.payment.findUnique({
            where: { id },
            select: {
              id: true,
              proformaId: true,
              status: true,
              createdBy: true,
              amount: true,
              proforma: { select: { piNo: true } },
            },
          });
          if (!payment) throw notFound();
          if (payment.status !== "CLAIMED") {
            throw conflict("Only claimed payments can be rejected");
          }

          const amountStr = formatMoney(payment.amount);
          const now = new Date();
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "REJECTED",
              approvedBy: auth.user.id,
              decidedAt: now,
              rejectionReason: body.reason,
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "payment.rejected",
              entityType: "payment",
              entityId: payment.id,
              meta: {
                proformaId: payment.proformaId,
                piNo: payment.proforma.piNo,
                reason: body.reason,
              },
            },
            tx,
          );

          let push: PushPlan | null = null;
          if (payment.createdBy !== null) {
            const payload = paymentRejectedPayload(
              payment.id,
              payment.proforma.piNo,
              amountStr,
              body.reason,
            );
            const userIds = await createNotifications(tx, [payment.createdBy], payload);
            if (userIds.length > 0) push = { userIds, payload };
          }

          const row = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id },
            include: paymentInclude,
          });
          return { body: serializePayment(row), push };
        });

        if (outcome.push !== null) {
          void pushToUsers(outcome.push.userIds, outcome.push.payload);
        }
        res.status(200).json(outcome.body);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
