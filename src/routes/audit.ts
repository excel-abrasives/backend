import { Router, type Request } from "express";
import { z } from "zod";
import type { AuditLog, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import {
  dateIdKeysetBefore,
  decodeDateIdCursor,
  encodeDateIdCursor,
  paginate,
  parseLimit,
  type DateIdCursor,
} from "../lib/pagination.js";
import { DAY_MS, isValidDateOnly, parseUtcDay } from "../lib/dates.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow } from "../middleware/validate.js";

export { isValidDateOnly, parseUtcDay };

const listQuerySchema = z
  .object({
    actorId: z.string().min(1).optional(),
    action: z.string().min(1).optional(),
    entityType: z.string().min(1).optional(),
    entityId: z.string().min(1).optional(),
    from: z
      .string()
      .refine(isValidDateOnly, "Must be a valid date (YYYY-MM-DD)")
      .optional(),
    to: z
      .string()
      .refine(isValidDateOnly, "Must be a valid date (YYYY-MM-DD)")
      .optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

function decodeAuditCursor(raw: string): DateIdCursor {
  return decodeDateIdCursor(raw);
}

function serializeAuditRow(row: AuditLog) {
  return {
    id: row.id,
    actorId: row.actorId,
    actorName: row.actorName,
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    meta: row.meta ?? null,
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createAuditLogRouter(): Router {
  const router = Router();
  router.use(authenticate());
  router.use(requirePermission("reports.export"));

  router.get("/", async (req: Request, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeAuditCursor(query.cursor) : undefined;

      const and: Prisma.AuditLogWhereInput[] = [];
      if (query.actorId !== undefined) and.push({ actorId: query.actorId });
      if (query.action !== undefined) and.push({ action: query.action });
      if (query.entityType !== undefined) and.push({ entityType: query.entityType });
      if (query.entityId !== undefined) and.push({ entityId: query.entityId });
      if (query.from !== undefined || query.to !== undefined) {
        const range: Prisma.DateTimeFilter = {};
        if (query.from !== undefined) range.gte = parseUtcDay(query.from);
        if (query.to !== undefined) {
          const to = parseUtcDay(query.to);
          range.lt = new Date(to.getTime() + DAY_MS);
        }
        and.push({ createdAt: range });
      }
      if (cursor !== undefined) {
        and.push(dateIdKeysetBefore<Prisma.AuditLogWhereInput>("createdAt", cursor));
      }

      const rows = await prisma.auditLog.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      });

      const { pageRows, nextCursor } = paginate(rows, limit, (last) =>
        encodeDateIdCursor({ c: last.createdAt, i: last.id }),
      );

      res.status(200).json({
        items: pageRows.map(serializeAuditRow),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
