import { Router, type Request } from "express";
import { z } from "zod";
import type { AuditLog, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow } from "../middleware/validate.js";

export function isValidDateOnly(value: string): boolean {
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

export function parseUtcDay(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("Invalid date-only value");
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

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

interface AuditCursor {
  c: Date;
  i: string;
}

function decodeAuditCursor(raw: string): AuditCursor {
  return decodeCursor(raw, (record) => {
    if (typeof record.c === "string" && typeof record.i === "string" && record.i.length > 0) {
      const date = new Date(record.c);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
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
          range.lt = new Date(to.getTime() + 24 * 60 * 60 * 1000);
        }
        and.push({ createdAt: range });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { createdAt: { lt: cursor.c } },
            { createdAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const rows = await prisma.auditLog.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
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
        items: pageRows.map(serializeAuditRow),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
