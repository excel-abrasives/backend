import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { Prisma, type Customer, type DispatchRule } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { businessRule, conflict, forbidden, notFound, validationError } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { formatMoney, validateDecimalInput, type DecimalInputOptions } from "../lib/money.js";
import { newId } from "../lib/ulid.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import {
  canViewAllProformas,
  proformaScopeWhere,
  scopedCustomerWhere,
  scopedProformaWhere,
} from "../lib/scope.js";
import { withIdempotency } from "../middleware/idempotency.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import { sendProformaEmail, type ProformaEmailAttachment } from "../services/email.js";
import { allocatePiNo } from "../services/numbering.js";
import { createNotifications } from "../services/notifications.js";
import {
  buildRevisionSnapshot,
  computeDispatchedQuantities,
  computeDispatchState,
  computePaid,
  computeTotals,
  formatQty,
  itemsDiffer,
  proformaDetailInclude,
  proformaListInclude,
  resolveItems,
  serializeProformaDetail,
  serializeProformaListItem,
  type ComputedItem,
  type ProformaDetailRow,
  type ResolvedItemInput,
} from "../services/proformas.js";
import { getSettings } from "../services/settings.js";
import { buildUpiUri, generateQrPngBuffer } from "../services/upi.js";

const DISPATCH_RULES = ["FULL", "ADVANCE", "CREDIT"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptyToNull(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

function optionalNullableText(max?: number) {
  const base = max !== undefined ? z.string().trim().max(max) : z.string().trim();
  return z.preprocess(emptyToNull, base.nullable().optional());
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

function optionalNullableDecimal(options: DecimalInputOptions) {
  return z.preprocess(emptyToNull, decimalField(options).nullable().optional());
}

const specSchema = z.preprocess(
  (value) => (value === undefined ? {} : value),
  z.custom<Record<string, unknown>>(isPlainObject, { message: "Must be a JSON object" }),
);

const proformaItemSchema = z
  .object({
    productId: z.string().trim().min(1),
    variantId: z.string().trim().min(1).nullable().optional(),
    itemName: z.string().trim().min(1).max(200),
    spec: specSchema,
    qty: decimalField({ min: "0.001", max: "999999999.999", scale: 3 }),
    unit: z.string().trim().min(1).max(12),
    rate: decimalField({ min: "0", max: "9999999999.99", scale: 2 }),
    taxPct: decimalField({ min: "0", max: "100", scale: 2 }),
  })
  .strict();

const itemsSchema = z.array(proformaItemSchema).min(1).max(200);

const createSchema = z
  .object({
    customerId: z.string().trim().min(1),
    dispatchRule: z.enum(DISPATCH_RULES).optional(),
    requiredAdvancePct: optionalNullableDecimal({ scale: 2 }),
    notes: optionalNullableText(4000),
    terms: optionalNullableText(4000),
    items: itemsSchema,
  })
  .strict();

const patchSchema = z
  .object({
    customerId: z.string().trim().min(1).optional(),
    dispatchRule: z.enum(DISPATCH_RULES).optional(),
    requiredAdvancePct: optionalNullableDecimal({ scale: 2 }),
    notes: optionalNullableText(4000),
    terms: optionalNullableText(4000),
    items: itemsSchema.optional(),
  })
  .strict();

const reviseSchema = z
  .object({
    reason: optionalNullableText(1000),
    dispatchRule: z.enum(DISPATCH_RULES).optional(),
    requiredAdvancePct: optionalNullableDecimal({ scale: 2 }),
    notes: optionalNullableText(4000),
    terms: optionalNullableText(4000),
    items: itemsSchema.optional(),
  })
  .strict();

const cancelSchema = z
  .object({
    reason: z.preprocess(emptyToNull, z.string().max(1000).nullable().optional()),
  })
  .strict();

const shareSchema = z
  .object({
    channel: z.enum(["WHATSAPP", "EMAIL"]),
    recipient: z.string().trim().min(1).max(190),
    shareSheet: z.boolean().optional(),
  })
  .strict();

const isoDatetime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const rawDispatchItemSchema = z
  .object({
    proformaItemId: z.string().trim().min(1),
    qty: z.union([z.string(), z.number()]),
  })
  .strict();

const dispatchSchema = z
  .object({
    dispatchedAt: isoDatetime,
    dispatchRef: z.string().trim().min(1).max(120),
    transporterId: z.preprocess(
      emptyToNull,
      z.string().trim().min(1).nullable().optional(),
    ),
    transport: optionalNullableText(120),
    notes: optionalNullableText(4000),
    items: z.preprocess(
      (value) => (value === undefined ? [] : value),
      z.array(rawDispatchItemSchema).min(1, "Select at least one item").max(200),
    ),
  })
  .strict();

const listQuerySchema = z
  .object({
    status: z.enum(["DRAFT", "ISSUED", "CANCELLED"]).optional(),
    customerId: z.string().min(1).optional(),
    execId: z.string().min(1).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

type ParsedItem = z.infer<typeof proformaItemSchema>;

function toItemInputs(items: ParsedItem[]): ResolvedItemInput[] {
  return items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId ?? null,
    itemName: item.itemName,
    spec: item.spec,
    qty: item.qty,
    unit: item.unit,
    rate: item.rate,
    taxPct: item.taxPct,
  }));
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

async function findScopedCustomer(
  client: Pick<Prisma.TransactionClient, "customer">,
  req: Request,
  customerId: string,
): Promise<Customer> {
  const auth = req.auth!;
  const customer = await client.customer.findFirst({
    where: scopedCustomerWhere(auth, customerId),
  });
  if (!customer) {
    throw validationError("Validation failed", { customerId: "Unknown customer" });
  }
  return customer;
}

async function loadDetail(
  client: Pick<Prisma.TransactionClient, "proforma">,
  req: Request,
  id: string,
): Promise<ProformaDetailRow> {
  const row = await client.proforma.findFirst({
    where: scopedProformaWhere(req.auth!, id),
    include: proformaDetailInclude,
  });
  if (!row) throw notFound();
  return row;
}

function resolveCreateRule(
  body: { dispatchRule?: DispatchRule; requiredAdvancePct?: Prisma.Decimal | null },
  customer: Customer,
): { dispatchRule: DispatchRule; requiredAdvancePct: Prisma.Decimal | null } {
  const rule = body.dispatchRule ?? customer.dispatchRule;
  if (rule === "ADVANCE") {
    const pct = body.requiredAdvancePct ?? customer.advancePctDefault ?? null;
    if (pct === null) {
      throw validationError("Validation failed", {
        requiredAdvancePct: "Required for ADVANCE rule",
      });
    }
    if (pct.lte(0) || pct.gt(100)) {
      throw validationError("Validation failed", {
        requiredAdvancePct: "Must be greater than 0 and at most 100",
      });
    }
    return { dispatchRule: rule, requiredAdvancePct: pct };
  }
  if (body.requiredAdvancePct !== undefined && body.requiredAdvancePct !== null) {
    throw validationError("Validation failed", {
      requiredAdvancePct: "Only allowed when dispatchRule is ADVANCE",
    });
  }
  return { dispatchRule: rule, requiredAdvancePct: null };
}

function resolveRuleUpdate(
  body: { dispatchRule?: DispatchRule; requiredAdvancePct?: Prisma.Decimal | null },
  current: { dispatchRule: DispatchRule; requiredAdvancePct: Prisma.Decimal | null },
): { dispatchRule: DispatchRule; requiredAdvancePct: Prisma.Decimal | null } {
  const rule = body.dispatchRule ?? current.dispatchRule;
  if (rule === "ADVANCE") {
    const pct =
      body.requiredAdvancePct !== undefined
        ? body.requiredAdvancePct
        : current.requiredAdvancePct;
    if (pct === null || pct === undefined) {
      throw validationError("Validation failed", {
        requiredAdvancePct: "Required for ADVANCE rule",
      });
    }
    if (pct.lte(0) || pct.gt(100)) {
      throw validationError("Validation failed", {
        requiredAdvancePct: "Must be greater than 0 and at most 100",
      });
    }
    return { dispatchRule: rule, requiredAdvancePct: pct };
  }
  if (body.requiredAdvancePct !== undefined && body.requiredAdvancePct !== null) {
    throw validationError("Validation failed", {
      requiredAdvancePct: "Only allowed when dispatchRule is ADVANCE",
    });
  }
  return { dispatchRule: rule, requiredAdvancePct: null };
}

function nullableDecimalEquals(
  a: Prisma.Decimal | null,
  b: Prisma.Decimal | null,
): boolean {
  if (a === null || b === null) return a === b;
  return new Prisma.Decimal(a).equals(b);
}

function parseCancelBody(req: Request): { reason?: string | null } {
  const raw = req.body as unknown;
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    throw validationError("Validation failed", { _root: "Expected a JSON object" });
  }
  if (Object.keys(raw).length === 0) return {};
  return parseOrThrow(cancelSchema, raw);
}

function parseDateOnly(raw: string, field: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) {
    throw validationError("Validation failed", {
      [field]: "Must be a valid date (YYYY-MM-DD)",
    });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw validationError("Validation failed", {
      [field]: "Must be a valid date (YYYY-MM-DD)",
    });
  }
  return date;
}

function decodeProformaCursor(raw: string): { c: Date; i: string } {
  return decodeCursor(raw, (record) => {
    if (
      typeof record.c === "string" &&
      typeof record.i === "string" &&
      record.i.length > 0
    ) {
      const date = new Date(record.c);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
}

function itemCreateRows(items: ComputedItem[]) {
  return items.map((item) => ({
    id: newId(),
    productId: item.productId,
    variantId: item.variantId,
    itemName: item.itemName,
    spec: item.spec as unknown as Prisma.InputJsonValue,
    qty: item.qty,
    unit: item.unit,
    rate: item.rate,
    taxPct: item.taxPct,
    lineTotal: item.lineTotal,
    sortIndex: item.sortIndex,
  }));
}

function itemRowsToCreate(proformaId: string, items: ComputedItem[]) {
  return itemCreateRows(items).map((row) => ({ ...row, proformaId }));
}

export function createProformasRouter(): Router {
  const router = Router();
  router.use(authenticate());

  // ------------------------------------------------------------------ list
  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const auth = req.auth!;
      const viewAll = canViewAllProformas(auth);
      const limit = parseLimit(query.limit);
      const cursor =
        query.cursor !== undefined ? decodeProformaCursor(query.cursor) : undefined;

      const and: Prisma.ProformaWhereInput[] = [];
      if (!viewAll) {
        and.push(proformaScopeWhere(auth));
      }
      if (query.execId !== undefined) {
        if (!viewAll && query.execId !== auth.user.id) {
          throw forbidden("You can only view your own proformas");
        }
        and.push({ createdBy: query.execId });
      }
      if (query.status !== undefined) and.push({ status: query.status });
      if (query.customerId !== undefined) and.push({ customerId: query.customerId });
      if (query.from !== undefined) {
        const from = parseDateOnly(query.from, "from");
        and.push({ createdAt: { gte: from } });
      }
      if (query.to !== undefined) {
        const to = parseDateOnly(query.to, "to");
        const nextDay = new Date(to.getTime() + 24 * 60 * 60 * 1000);
        and.push({ createdAt: { lt: nextDay } });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { createdAt: { lt: cursor.c } },
            { createdAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const rows = await prisma.proforma.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: proformaListInclude,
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
        items: pageRows.map(serializeProformaListItem),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ create draft
  router.post(
    "/",
    requirePermission("sales.work"),
    validateBody(createSchema),
    async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createSchema>;
      const auth = req.auth!;

      const result = await withIdempotency({
        req,
        endpoint: "POST /api/v1/proformas",
        entityType: "proforma",
        statusCode: 201,
        create: async (tx) => {
          const customer = await findScopedCustomer(tx, req, body.customerId);
          const rule = resolveCreateRule(body, customer);
          const items = await resolveItems(tx, toItemInputs(body.items));
          const totals = computeTotals(items);
          const id = newId();

          await tx.proforma.create({
            data: {
              id,
              customerId: customer.id,
              status: "DRAFT",
              revisionNo: 0,
              dispatchRule: rule.dispatchRule,
              requiredAdvancePct: rule.requiredAdvancePct,
              subtotal: totals.subtotal,
              discountTotal: totals.discountTotal,
              taxTotal: totals.taxTotal,
              total: totals.total,
              notes: body.notes ?? null,
              terms: body.terms ?? null,
              createdBy: auth.user.id,
              items: { create: itemCreateRows(items) },
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "pi.created",
              entityType: "proforma",
              entityId: id,
              meta: { customerId: customer.id, total: formatMoney(totals.total) },
            },
            tx,
          );

          const detail = await loadDetail(tx, req, id);
          return { entityId: id, body: serializeProformaDetail(detail) };
        },
        replay: async (entityId) => {
          const row = await prisma.proforma.findFirst({
            where: scopedProformaWhere(req.auth!, entityId),
            include: proformaDetailInclude,
          });
          if (!row) return null;
          return serializeProformaDetail(row);
        },
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
    },
  );

  // ------------------------------------------------------------------ revisions list
  router.get("/:id/revisions", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const proforma = await prisma.proforma.findFirst({
        where: scopedProformaWhere(req.auth!, id),
        select: { id: true },
      });
      if (!proforma) throw notFound();

      const revisions = await prisma.proformaRevision.findMany({
        where: { proformaId: id },
        orderBy: [{ revisionNo: "desc" }, { id: "desc" }],
        include: { creator: { select: { id: true, name: true } } },
      });
      res.status(200).json({
        items: revisions.map((rev) => ({
          revisionNo: rev.revisionNo,
          snapshot: rev.snapshot,
          reason: rev.reason,
          createdBy: { id: rev.creator.id, name: rev.creator.name },
          createdAt: rev.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ shares
  router.post(
    "/:id/shares",
    requirePermission("sales.work"),
    validateBody(shareSchema),
    async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof shareSchema>;
      const auth = req.auth!;

      const target = await prisma.proforma.findFirst({
        where: scopedProformaWhere(req.auth!, id),
        include: {
          customer: true,
          payments: { select: { amount: true, status: true } },
        },
      });
      if (!target) throw notFound();
      if (target.status !== "ISSUED") {
        throw conflict("Only issued proformas can be shared");
      }

      let meta: Record<string, unknown>;
      if (body.channel === "WHATSAPP") {
        meta = body.shareSheet === true ? { shareSheet: true } : {};
      } else {
        const settings = await getSettings();
        const amountDue = (() => {
          let approved = new Prisma.Decimal(0);
          for (const payment of target.payments) {
            if (payment.status === "APPROVED") approved = approved.plus(payment.amount);
          }
          const due = new Prisma.Decimal(target.total).minus(approved);
          return due.gt(0) ? due : new Prisma.Decimal(0);
        })();
        const safePiNo = (target.piNo ?? "proforma").replaceAll("/", "-");

        const attachments: ProformaEmailAttachment[] = [];
        const upiUri = buildUpiUri({
          upiVpa: settings.payment.upiVpa,
          payeeName: settings.payment.payeeName,
          amountDue: formatMoney(amountDue),
          piNo: target.piNo ?? "",
          upiNoteTemplate: settings.payment.upiNoteTemplate,
        });
        if (upiUri !== null) {
          const qrPng = await generateQrPngBuffer(upiUri);
          attachments.push({ filename: `${safePiNo}-upi-qr.png`, content: qrPng });
        }

        let emailSent = false;
        try {
          const result = await sendProformaEmail({
            piNo: target.piNo ?? "",
            companyName: settings.company.name || settings.company.legalName || "",
            customerName: target.customer.name,
            customerEmail: body.recipient,
            total: formatMoney(target.total),
            amountDue: formatMoney(amountDue),
            shareUrl: `${config.APP_ORIGIN}/pay/${target.shareToken ?? ""}`,
            notes: target.notes,
            ...(attachments.length > 0 ? { attachments } : {}),
          });
          emailSent = result.sent === true;
        } catch {
          emailSent = false;
        }
        meta = { emailSent };
      }

      const shareId = newId();
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.share.create({
          data: {
            id: shareId,
            proformaId: target.id,
            channel: body.channel,
            recipient: body.recipient,
            sentBy: auth.user.id,
            sentAt: now,
            meta: meta as Prisma.InputJsonValue,
          },
        });
        await audit(
          {
            ...auditBase(req),
            action: "pi.shared",
            entityType: "proforma",
            entityId: target.id,
            meta: { channel: body.channel, recipient: body.recipient },
          },
          tx,
        );
      });

      res.status(201).json({
        id: shareId,
        channel: body.channel,
        recipient: body.recipient,
        sentBy: { id: auth.user.id, name: auth.user.name },
        sentAt: now.toISOString(),
        meta,
      });
    } catch (err) {
      next(err);
    }
    },
  );

  // ------------------------------------------------------------------ issue
  router.post("/:id/issue", requirePermission("sales.work"), async (req, res, next) => {
    try {
      const id = param(req, "id");

      const detail = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
        const target = await loadDetail(tx, req, id);
        if (target.status !== "DRAFT") {
          throw conflict("Only draft proformas can be issued");
        }

        const settings = await getSettings(tx);
        const now = new Date();
        const allocated = await allocatePiNo(tx, settings.piNumbering, now);
        const shareToken = randomBytes(32).toString("base64url");

        const updated = await tx.proforma.update({
          where: { id: target.id },
          data: {
            piNo: allocated.piNo,
            fiscalYear: allocated.fiscalYear,
            status: "ISSUED",
            issuedAt: now,
            shareToken,
          },
        });

        await audit(
          {
            ...auditBase(req),
            action: "pi.issued",
            entityType: "proforma",
            entityId: target.id,
            meta: {
              piNo: allocated.piNo,
              fiscalYear: allocated.fiscalYear,
              total: formatMoney(updated.total),
            },
          },
          tx,
        );

        const row = await loadDetail(tx, req, id);
        return serializeProformaDetail(row);
      });

      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ revise
  router.post(
    "/:id/revise",
    requirePermission("sales.work"),
    validateBody(reviseSchema),
    async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof reviseSchema>;
      const auth = req.auth!;

      const detail = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
        const target = await loadDetail(tx, req, id);
        if (target.status !== "ISSUED") {
          throw conflict("Only issued proformas can be revised");
        }
        if (target.dispatches.length > 0) {
          throw conflict("Dispatched proformas cannot be revised");
        }

        // Snapshot the pre-change state.
        await tx.proformaRevision.create({
          data: {
            id: newId(),
            proformaId: target.id,
            revisionNo: target.revisionNo,
            snapshot: buildRevisionSnapshot(target),
            reason: body.reason ?? null,
            createdBy: auth.user.id,
          },
        });

        let dispatchRule = target.dispatchRule;
        let requiredAdvancePct = target.requiredAdvancePct;
        if (body.dispatchRule !== undefined || body.requiredAdvancePct !== undefined) {
          const resolved = resolveRuleUpdate(body, target);
          dispatchRule = resolved.dispatchRule;
          requiredAdvancePct = resolved.requiredAdvancePct;
        }

        let computedItems: ComputedItem[] | null = null;
        if (body.items !== undefined) {
          computedItems = await resolveItems(tx, toItemInputs(body.items));
          await tx.proformaItem.deleteMany({ where: { proformaId: target.id } });
          await tx.proformaItem.createMany({
            data: itemRowsToCreate(target.id, computedItems),
          });
        }

        const totals = computedItems
          ? computeTotals(computedItems)
          : {
              subtotal: new Prisma.Decimal(target.subtotal),
              discountTotal: new Prisma.Decimal(target.discountTotal),
              taxTotal: new Prisma.Decimal(target.taxTotal),
              total: new Prisma.Decimal(target.total),
            };
        const notes = body.notes !== undefined ? body.notes ?? null : target.notes;
        const terms = body.terms !== undefined ? body.terms ?? null : target.terms;
        const newRevisionNo = target.revisionNo + 1;

        await tx.proforma.update({
          where: { id: target.id },
          data: {
            revisionNo: newRevisionNo,
            dispatchRule,
            requiredAdvancePct,
            subtotal: totals.subtotal,
            discountTotal: totals.discountTotal,
            taxTotal: totals.taxTotal,
            total: totals.total,
            notes,
            terms,
          },
        });

        await audit(
          {
            ...auditBase(req),
            action: "pi.revised",
            entityType: "proforma",
            entityId: target.id,
            meta: { revisionNo: newRevisionNo, reason: body.reason ?? null },
          },
          tx,
        );

        const row = await loadDetail(tx, req, id);
        return serializeProformaDetail(row);
      });

      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
    },
  );

  // ------------------------------------------------------------------ cancel
  router.post("/:id/cancel", requirePermission("sales.work"), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = parseCancelBody(req);

      const detail = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
        const target = await loadDetail(tx, req, id);
        if (target.status !== "ISSUED") {
          throw conflict("Only issued proformas can be cancelled");
        }
        if (target.dispatches.length > 0) {
          throw conflict("Dispatched proformas cannot be cancelled");
        }
        if (target.payments.some((payment) => payment.status === "APPROVED")) {
          throw conflict("Proformas with approved payments cannot be cancelled");
        }

        const now = new Date();
        await tx.proforma.update({
          where: { id: target.id },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancelReason: body.reason ?? null,
          },
        });

        await audit(
          {
            ...auditBase(req),
            action: "pi.cancelled",
            entityType: "proforma",
            entityId: target.id,
            meta: { reason: body.reason ?? null },
          },
          tx,
        );

        const row = await loadDetail(tx, req, id);
        return serializeProformaDetail(row);
      });

      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ dispatch
  router.post(
    "/:id/dispatch",
    requirePermission("dispatch.mark"),
    validateBody(dispatchSchema),
    async (req, res, next) => {
      try {
        const id = param(req, "id");
        const body = req.body as z.infer<typeof dispatchSchema>;
        const auth = req.auth!;

        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
          const target = await loadDetail(tx, req, id);
          if (target.status !== "ISSUED") {
            throw conflict("Only issued proformas can be dispatched");
          }
          if (computeDispatchState(target.items, target.dispatches) === "FULL") {
            throw conflict("Proforma has already been dispatched");
          }

          if (
            body.transporterId !== undefined &&
            body.transporterId !== null &&
            body.transport !== undefined &&
            body.transport !== null
          ) {
            throw validationError("Validation failed", {
              transporterId: "Send transporterId or transport, not both",
            });
          }

          let transporterId: string | null = null;
          let transportSnapshot: string | null = body.transport ?? null;
          if (body.transporterId !== undefined && body.transporterId !== null) {
            const transporter = await tx.transporter.findFirst({
              where: { id: body.transporterId, isActive: true },
              select: { id: true, name: true },
            });
            if (!transporter) {
              throw validationError("Validation failed", {
                transporterId: "Unknown or inactive transporter",
              });
            }
            transporterId = transporter.id;
            transportSnapshot = transporter.name;
          }

          const dispatchedByItem = computeDispatchedQuantities(target.dispatches);
          const lines = new Map(
            target.items.map((item) => [
              item.id,
              {
                item,
                remaining: new Prisma.Decimal(item.qty).minus(
                  dispatchedByItem.get(item.id) ?? new Prisma.Decimal(0),
                ),
              },
            ]),
          );
          const seenIds = new Set<string>();
          const dispatchItems: Array<{ proformaItemId: string; qty: Prisma.Decimal }> = [];
          for (const entry of body.items) {
            const decimalResult = validateDecimalInput(entry.qty, {
              scale: 3,
              max: "999999999.999",
            });
            if (!decimalResult.ok) {
              throw validationError("Validation failed", { items: decimalResult.message });
            }
            if (seenIds.has(entry.proformaItemId)) {
              throw validationError("Validation failed", {
                items: "Duplicate item in dispatch",
              });
            }
            seenIds.add(entry.proformaItemId);
            const line = lines.get(entry.proformaItemId);
            if (!line) {
              throw validationError("Validation failed", {
                items: "Item does not belong to this proforma",
              });
            }
            if (decimalResult.value.lte(0)) {
              throw validationError("Validation failed", {
                items: "Quantity must be greater than 0",
              });
            }
            if (decimalResult.value.gt(line.remaining)) {
              throw validationError("Validation failed", {
                items: `Quantity exceeds remaining for ${line.item.itemName}`,
              });
            }
            dispatchItems.push({
              proformaItemId: entry.proformaItemId,
              qty: decimalResult.value,
            });
          }

          const paid = computePaid(target, target.payments);
          if (target.dispatchRule !== "CREDIT" && !paid.gateMet) {
            throw businessRule(`Dispatch blocked: ${paid.gateReason}`, {
              gateReason: paid.gateReason,
            });
          }

          const dispatchId = newId();
          await tx.dispatchEntry.create({
            data: {
              id: dispatchId,
              proformaId: target.id,
              dispatchedAt: body.dispatchedAt,
              dispatchRef: body.dispatchRef,
              transporterId,
              transport: transportSnapshot,
              notes: body.notes ?? null,
              markedBy: auth.user.id,
              items: {
                create: dispatchItems.map((item) => ({
                  id: newId(),
                  proformaItemId: item.proformaItemId,
                  qty: item.qty,
                })),
              },
            },
          });

          const nextState = computeDispatchState(target.items, [
            ...target.dispatches,
            { items: dispatchItems },
          ]);

          await audit(
            {
              ...auditBase(req),
              action: "dispatch.marked",
              entityType: "proforma",
              entityId: target.id,
              meta: {
                piNo: target.piNo,
                dispatchId,
                dispatchRef: body.dispatchRef,
                dispatchedAt: body.dispatchedAt.toISOString(),
                transport: transportSnapshot,
                items: dispatchItems.map((item) => ({
                  proformaItemId: item.proformaItemId,
                  qty: formatQty(item.qty),
                })),
              },
            },
            tx,
          );

          const managers = await tx.user.findMany({
            where: { isActive: true, role: { in: ["MANAGER", "ADMIN"] } },
            select: { id: true },
          });
          await createNotifications(
            tx,
            [target.createdBy, ...managers.map((manager) => manager.id)],
            {
              type: "pi.dispatched",
              title: "Proforma dispatched",
              body:
                nextState === "FULL"
                  ? `${target.piNo ?? ""} dispatched — Ref: ${body.dispatchRef}`
                  : `${target.piNo ?? ""} partially dispatched — Ref: ${body.dispatchRef}`,
              entityType: "proforma",
              entityId: target.id,
            },
          );
        });

        const row = await loadDetail(prisma, req, id);
        res.status(200).json(serializeProformaDetail(row));
      } catch (err) {
        next(err);
      }
    },
  );

  // ------------------------------------------------------------------ detail
  router.get("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const row = await loadDetail(prisma, req, id);
      res.status(200).json(serializeProformaDetail(row));
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ patch draft
  router.patch(
    "/:id",
    requirePermission("sales.work"),
    validateBody(patchSchema),
    async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof patchSchema>;

      const detail = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
        const target = await loadDetail(tx, req, id);
        if (target.status !== "DRAFT") {
          throw conflict("Only draft proformas can be updated");
        }

        const fields: string[] = [];
        const data: Prisma.ProformaUncheckedUpdateInput = {};

        if (body.customerId !== undefined) {
          const customer = await findScopedCustomer(tx, req, body.customerId);
          if (customer.id !== target.customerId) {
            data.customerId = customer.id;
            fields.push("customerId");
          }
        }

        if (body.dispatchRule !== undefined || body.requiredAdvancePct !== undefined) {
          const resolved = resolveRuleUpdate(body, target);
          if (resolved.dispatchRule !== target.dispatchRule) {
            data.dispatchRule = resolved.dispatchRule;
            fields.push("dispatchRule");
          }
          if (
            !nullableDecimalEquals(target.requiredAdvancePct, resolved.requiredAdvancePct)
          ) {
            data.requiredAdvancePct = resolved.requiredAdvancePct;
            fields.push("requiredAdvancePct");
          }
        }

        if (body.items !== undefined) {
          const computed = await resolveItems(tx, toItemInputs(body.items));
          if (itemsDiffer(target.items, computed)) {
            const totals = computeTotals(computed);
            await tx.proformaItem.deleteMany({ where: { proformaId: target.id } });
            await tx.proformaItem.createMany({
              data: itemRowsToCreate(target.id, computed),
            });
            data.subtotal = totals.subtotal;
            data.discountTotal = totals.discountTotal;
            data.taxTotal = totals.taxTotal;
            data.total = totals.total;
            fields.push("items");
          }
        }

        if (body.notes !== undefined) {
          const nextNotes = body.notes ?? null;
          if (nextNotes !== target.notes) {
            data.notes = nextNotes;
            fields.push("notes");
          }
        }
        if (body.terms !== undefined) {
          const nextTerms = body.terms ?? null;
          if (nextTerms !== target.terms) {
            data.terms = nextTerms;
            fields.push("terms");
          }
        }

        if (fields.length > 0) {
          await tx.proforma.update({ where: { id: target.id }, data });
          await audit(
            {
              ...auditBase(req),
              action: "pi.updated",
              entityType: "proforma",
              entityId: target.id,
              meta: { fields },
            },
            tx,
          );
        }

        const row = await loadDetail(tx, req, id);
        return serializeProformaDetail(row);
      });

      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
    },
  );

  // ------------------------------------------------------------------ delete draft
  router.delete("/:id", requirePermission("sales.work"), async (req, res, next) => {
    try {
      const id = param(req, "id");

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
        const target = await tx.proforma.findFirst({
          where: scopedProformaWhere(req.auth!, id),
        });
        if (!target) throw notFound();
        if (target.status !== "DRAFT") {
          throw conflict("Only draft proformas can be deleted");
        }

        await tx.proforma.delete({ where: { id: target.id } });
        await audit(
          {
            ...auditBase(req),
            action: "pi.deleted",
            entityType: "proforma",
            entityId: target.id,
            meta: {
              customerId: target.customerId,
              total: formatMoney(target.total),
            },
          },
          tx,
        );
      });

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
