import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import {
  dateIdKeysetBefore,
  decodeDateIdCursor,
  encodeDateIdCursor,
  paginate,
  parseLimit,
} from "../lib/pagination.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit, auditActor } from "../services/audit.js";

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

function decodeEnquiryCursor(raw: string): { t: Date; i: string } {
  const cursor = decodeDateIdCursor(raw, "t");
  return { t: cursor.c, i: cursor.i };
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
          ? dateIdKeysetBefore<Prisma.EnquiryWhereInput>("createdAt", {
              c: cursor.t,
              i: cursor.i,
            })
          : {}),
      };

      const rows = await prisma.enquiry.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        include: enquiryInclude,
      });

      const { pageRows, nextCursor } = paginate(rows, limit, (last) =>
        encodeDateIdCursor({ c: last.createdAt, i: last.id }, "t"),
      );
      const items = pageRows.map(serializeEnquiry);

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

  router.delete("/closed", async (req, res, next) => {
    try {
      const deleted = await prisma.$transaction(async (tx) => {
        const result = await tx.enquiry.deleteMany({ where: { status: "CLOSED" } });
        await audit(
          {
            ...auditActor(req),
            action: "enquiry.closed_cleared",
            entityType: "enquiry",
            entityId: null,
            meta: { deleted: result.count },
          },
          tx,
        );
        return result.count;
      });

      res.status(200).json({ deleted });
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
            ...auditActor(req),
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
