import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { forbidden, notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { validateDecimalInput, type DecimalInputOptions } from "../lib/money.js";
import { newId } from "../lib/ulid.js";
import { isValidMobile, normalizeMobile } from "../lib/mobile.js";
import { escapeLike } from "../lib/search.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import {
  canAssignCustomers,
  canViewAllProformas,
  customerScopeWhere,
  scopedCustomerWhere,
} from "../lib/scope.js";
import { withIdempotency } from "../middleware/idempotency.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import {
  assertAssignableExec,
  customerInclude,
  findDuplicateCustomers,
  serializeCustomer,
  serializeCustomerListItem,
  type CustomerResponse,
} from "../services/customers.js";
import { customerLedgerEntries, customerLedgerSummary } from "../services/ledger.js";

const DISPATCH_RULES = ["FULL", "ADVANCE", "CREDIT"] as const;

function emptyToNull(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

function optionalNullableText(max?: number) {
  const base = max !== undefined ? z.string().trim().max(max) : z.string().trim();
  return z.preprocess(emptyToNull, base.nullable().optional());
}

function optionalNullableEmail() {
  return z.preprocess(
    emptyToNull,
    z.string().trim().email().max(190).nullable().optional(),
  );
}

function optionalNullableDecimal(options: DecimalInputOptions) {
  const decimal = z
    .union([z.string(), z.number()])
    .transform((value, ctx) => {
      const result = validateDecimalInput(value, options);
      if (!result.ok) {
        ctx.addIssue({ code: "custom", message: result.message });
        return z.NEVER;
      }
      return result.value;
    });
  return z.preprocess(emptyToNull, decimal.nullable().optional());
}

const optionalNullableCreditDays = z.preprocess(
  emptyToNull,
  z.number().int().min(0).nullable().optional(),
);

const ownerIdSchema = z.preprocess(
  emptyToNull,
  z.string().trim().min(1).nullable().optional(),
);

const advancePctSchema = optionalNullableDecimal({ min: "0.01", max: "100", scale: 2 });
const creditLimitSchema = optionalNullableDecimal({
  min: "0",
  max: "9999999999.99",
  scale: 2,
});

const mobileSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeMobile(value);
  if (!isValidMobile(normalized)) {
    ctx.addIssue({
      code: "custom",
      message: "Enter a valid mobile number (3-20 digits)",
    });
    return z.NEVER;
  }
  return normalized;
});

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    contactPerson: optionalNullableText(120),
    mobile: mobileSchema,
    email: optionalNullableEmail(),
    billingAddress: z.string().trim().min(1).max(4000),
    gstin: optionalNullableText(20),
    pan: optionalNullableText(20),
    stateCode: optionalNullableText(4),
    dispatchRule: z.enum(DISPATCH_RULES).default("ADVANCE"),
    advancePctDefault: advancePctSchema,
    creditLimit: creditLimitSchema,
    creditDays: optionalNullableCreditDays,
    notes: optionalNullableText(4000),
    ownerId: ownerIdSchema,
  })
  .strict();

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    contactPerson: optionalNullableText(120),
    mobile: mobileSchema.optional(),
    email: optionalNullableEmail(),
    billingAddress: z.string().trim().min(1).max(4000).optional(),
    gstin: optionalNullableText(20),
    pan: optionalNullableText(20),
    stateCode: optionalNullableText(4),
    dispatchRule: z.enum(DISPATCH_RULES).optional(),
    advancePctDefault: advancePctSchema,
    creditLimit: creditLimitSchema,
    creditDays: optionalNullableCreditDays,
    notes: optionalNullableText(4000),
    isActive: z.boolean().optional(),
    ownerId: ownerIdSchema,
  })
  .strict();

const listQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    active: z.enum(["true", "false"]).optional(),
    ownerId: z.string().trim().min(1).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

interface CustomerCursor {
  c: Date;
  i: string;
}

function decodeCustomerCursor(raw: string): CustomerCursor {
  return decodeCursor(raw, (record) => {
    if (typeof record.c === "string" && typeof record.i === "string" && record.i.length > 0) {
      const date = new Date(record.c);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
}

const MUTABLE_FIELDS = [
  "name",
  "contactPerson",
  "mobile",
  "email",
  "billingAddress",
  "gstin",
  "pan",
  "stateCode",
  "dispatchRule",
  "advancePctDefault",
  "creditLimit",
  "creditDays",
  "notes",
  "isActive",
] as const satisfies readonly (keyof CustomerResponse)[];

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

function scopedCustomerWhereReq(req: Request, id: string): Prisma.CustomerWhereInput {
  return scopedCustomerWhere(req.auth!, id);
}

const requireSalesWorkOrAssign: RequestHandler = (req, _res, next) => {
  const auth = req.auth!;
  if (auth.permissions.includes("sales.work")) return next();
  if (auth.permissions.includes("customers.assign")) {
    const raw = req.body as unknown;
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      const hasNonOwnerField = Object.keys(raw as Record<string, unknown>).some(
        (key) => key !== "ownerId",
      );
      if (hasNonOwnerField) return next(forbidden("Missing permission: sales.work"));
    }
    return next();
  }
  next(forbidden("Missing permission: sales.work"));
};

export function createCustomersRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const auth = req.auth!;
      const q = query.q?.trim() ? query.q.trim() : undefined;
      const active = query.active !== undefined ? query.active === "true" : undefined;
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeCustomerCursor(query.cursor) : undefined;

      const and: Prisma.CustomerWhereInput[] = [];
      const scopeWhere = customerScopeWhere(auth);
      if (!canViewAllProformas(auth)) {
        and.push(scopeWhere);
      }
      if (q !== undefined) {
        const needle = escapeLike(q);
        and.push({ OR: [{ name: { contains: needle } }, { mobile: { contains: needle } }] });
      }
      if (active !== undefined) {
        and.push({ isActive: active });
      }
      if (query.ownerId !== undefined) {
        and.push({ ownerId: query.ownerId });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { createdAt: { lt: cursor.c } },
            { createdAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const rows = await prisma.customer.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: customerInclude,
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
        items: pageRows.map(serializeCustomerListItem),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requirePermission("sales.work"), validateBody(createSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createSchema>;
      const auth = req.auth!;
      const canAssign = canAssignCustomers(auth);
      if (body.ownerId !== undefined && !canAssign) {
        throw forbidden("Missing permission: customers.assign");
      }
      const ownerId = canAssign ? (body.ownerId ?? null) : auth.user.id;

      const result = await withIdempotency({
        req,
        endpoint: "POST /api/v1/customers",
        entityType: "customer",
        statusCode: 201,
        create: async (tx, ctx) => {
          await assertAssignableExec(tx, ownerId);
          const id = newId();
          const created = await tx.customer.create({
            data: {
              id,
              name: body.name,
              contactPerson: body.contactPerson ?? null,
              mobile: body.mobile,
              email: body.email ?? null,
              billingAddress: body.billingAddress,
              gstin: body.gstin ?? null,
              pan: body.pan ?? null,
              stateCode: body.stateCode ?? null,
              dispatchRule: body.dispatchRule,
              advancePctDefault: body.advancePctDefault ?? null,
              creditLimit: body.creditLimit ?? null,
              creditDays: body.creditDays ?? null,
              notes: body.notes ?? null,
              ownerId,
              createdBy: auth.user.id,
              idempotencyKey: ctx.entityIdempotencyKey,
            },
            include: customerInclude,
          });

          const duplicates = await findDuplicateCustomers(
            created.name,
            created.mobile,
            created.id,
            tx,
          );
          await audit(
            {
              ...auditBase(req),
              action: "customer.created",
              entityType: "customer",
              entityId: created.id,
              meta: {
                name: created.name,
                mobile: created.mobile,
                dispatchRule: created.dispatchRule,
                ownerId: created.ownerId,
              },
            },
            tx,
          );

          return {
            entityId: created.id,
            body: {
              ...serializeCustomer(created),
              duplicateWarning: duplicates.length > 0,
              duplicates,
            },
          };
        },
        replay: async (entityId) => {
          const existing = await prisma.customer.findUnique({
            where: { id: entityId },
            include: customerInclude,
          });
          if (!existing) return null;
          const duplicates = await findDuplicateCustomers(
            existing.name,
            existing.mobile,
            existing.id,
          );
          return {
            ...serializeCustomer(existing),
            duplicateWarning: duplicates.length > 0,
            duplicates,
          };
        },
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
  });

  router.get(
    "/assignable-executives",
    requirePermission("customers.assign"),
    async (_req, res, next) => {
      try {
        const users = await prisma.user.findMany({
          where: { role: "SALES_EXEC", isActive: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true },
        });
        res.status(200).json({ items: users });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/:id/ledger", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const customer = await prisma.customer.findFirst({
        where: scopedCustomerWhereReq(req, id),
        select: { id: true },
      });
      if (!customer) throw notFound();

      const entries = await customerLedgerEntries(id);
      const balance = entries.length > 0 ? entries[entries.length - 1]!.balance : "0.00";
      res.status(200).json({ customerId: id, balance, entries });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const customer = await prisma.customer.findFirst({
        where: scopedCustomerWhereReq(req, id),
        include: customerInclude,
      });
      if (!customer) throw notFound();

      const summary = await customerLedgerSummary(id);
      res.status(200).json({ ...serializeCustomer(customer), ledgerSummary: summary });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    "/:id",
    requireSalesWorkOrAssign,
    validateBody(patchSchema),
    async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof patchSchema>;
      const auth = req.auth!;
      if (body.ownerId !== undefined && !canAssignCustomers(auth)) {
        throw forbidden("Missing permission: customers.assign");
      }

      const updated = await prisma.$transaction(async (tx) => {
        const target = await tx.customer.findFirst({
          where: scopedCustomerWhereReq(req, id),
          include: customerInclude,
        });
        if (!target) throw notFound();
        if (body.ownerId !== undefined) {
          await assertAssignableExec(tx, body.ownerId);
        }

        const data: Prisma.CustomerUncheckedUpdateInput = {};
        if (body.name !== undefined) data.name = body.name;
        if (body.contactPerson !== undefined) data.contactPerson = body.contactPerson;
        if (body.mobile !== undefined) data.mobile = body.mobile;
        if (body.email !== undefined) data.email = body.email;
        if (body.billingAddress !== undefined) data.billingAddress = body.billingAddress;
        if (body.gstin !== undefined) data.gstin = body.gstin;
        if (body.pan !== undefined) data.pan = body.pan;
        if (body.stateCode !== undefined) data.stateCode = body.stateCode;
        if (body.dispatchRule !== undefined) data.dispatchRule = body.dispatchRule;
        if (body.advancePctDefault !== undefined) {
          data.advancePctDefault = body.advancePctDefault;
        }
        if (body.creditLimit !== undefined) data.creditLimit = body.creditLimit;
        if (body.creditDays !== undefined) data.creditDays = body.creditDays;
        if (body.notes !== undefined) data.notes = body.notes;
        if (body.isActive !== undefined) data.isActive = body.isActive;
        const ownerChanged =
          body.ownerId !== undefined && body.ownerId !== target.ownerId;
        if (ownerChanged) data.ownerId = body.ownerId;

        const next = await tx.customer.update({
          where: { id: target.id },
          data,
          include: customerInclude,
        });

        if (ownerChanged) {
          await audit(
            {
              ...auditBase(req),
              action: "customer.owner_changed",
              entityType: "customer",
              entityId: target.id,
              meta: { before: target.ownerId, after: body.ownerId ?? null },
            },
            tx,
          );
        }

        const beforeValues = serializeCustomer(target);
        const afterValues = serializeCustomer(next);
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        for (const field of MUTABLE_FIELDS) {
          if (beforeValues[field] !== afterValues[field]) {
            before[field] = beforeValues[field];
            after[field] = afterValues[field];
          }
        }

        if (Object.keys(after).length > 0) {
          await audit(
            {
              ...auditBase(req),
              action: "customer.updated",
              entityType: "customer",
              entityId: target.id,
              meta: { before, after },
            },
            tx,
          );
        }

        return next;
      });

      res.status(200).json(serializeCustomer(updated));
    } catch (err) {
      next(err);
    }
    },
  );

  return router;
}
