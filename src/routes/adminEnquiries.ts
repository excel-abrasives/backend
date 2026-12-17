import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";

const ENQUIRY_STATUSES = ["NEW", "READ", "CLOSED"] as const;

const listQuerySchema = z
  .object({
    status: z.enum(ENQUIRY_STATUSES).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

const patchSchema = z
  .object({
    status: z.enum(ENQUIRY_STATUSES),
  })
  .strict();

interface EnquiryCursor {
  t: string;
  i: string;
}

function decodeEnquiryCursor(raw: string): { t: Date; i: string } {
  const cursor = decodeCursor(raw, (record): EnquiryCursor | null => {
    if (
      typeof record.t === "string" &&
      record.t.length > 0 &&
      typeof record.i === "string" &&
      record.i.length > 0 &&
      !Number.isNaN(Date.parse(record.t))
    ) {
      return { t: record.t, i: record.i };
    }
    return null;
  });
  return { t: new Date(cursor.t), i: cursor.i };
}

const enquiryInclude = {
  product: { select: { id: true, slug: true, name: true } },
} satisfies Prisma.EnquiryInclude;

type EnquiryWithProduct = Prisma.EnquiryGetPayload<{ include: typeof enquiryInclude }>;

function serializeEnquiry(row: EnquiryWithProduct) {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    phone: row.phone,
    email: row.email,
    productId: row.productId,
    product: row.product
      ? { id: row.product.id, slug: row.product.slug, name: row.product.name }
      : null,
    message: row.message,
    status: row.status,
    sourcePage: row.sourcePage,
    createdAt: row.createdAt.toISOString(),
  };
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

export function createAdminEnquiriesRouter(): Router {
  const router = Router();
  router.use(authenticate(), requirePermission("enquiries.manage"));

  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeEnquiryCursor(query.cursor) : undefined;

      const where: Prisma.EnquiryWhereInput = {
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(cursor !== undefined
          ? {
              OR: [
                { createdAt: { lt: cursor.t } },
                { createdAt: cursor.t, id: { lt: cursor.i } },
              ],
            }
          : {}),
      };

      const rows = await prisma.enquiry.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        include: enquiryInclude,
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map(serializeEnquiry);
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id })
          : null;

      res.status(200).json({ items, nextCursor });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const row = await prisma.enquiry.findUnique({ where: { id }, include: enquiryInclude });
      if (!row) throw notFound();
      res.status(200).json(serializeEnquiry(row));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", validateBody(patchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof patchSchema>;

      const row = await prisma.$transaction(async (tx) => {
        const existing = await tx.enquiry.findUnique({
          where: { id },
          select: { id: true, status: true },
        });
        if (!existing) throw notFound();

        const updated = await tx.enquiry.update({
          where: { id },
          data: { status: body.status },
          include: enquiryInclude,
        });

        await audit(
          {
            ...auditBase(req),
            action: "enquiry.status_changed",
            entityType: "enquiry",
            entityId: id,
            meta: { from: existing.status, to: body.status },
          },
          tx,
        );

        return updated;
      });

      res.status(200).json(serializeEnquiry(row));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
