import { Router } from "express";
import { z } from "zod";
import type { Notification, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { authenticate } from "../middleware/auth.js";
import { parseEmptyBody, parseOrThrow } from "../middleware/validate.js";

const listQuerySchema = z
  .object({
    unread: z.enum(["true", "false"]).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

interface NotificationCursor {
  c: Date;
  i: string;
}

function decodeNotificationCursor(raw: string): NotificationCursor {
  return decodeCursor(raw, (record) => {
    if (typeof record.c === "string" && typeof record.i === "string" && record.i.length > 0) {
      const date = new Date(record.c);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
}

interface NotificationResponse {
  id: string;
  type: string;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

function serializeNotification(row: Notification): NotificationResponse {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    entityType: row.entityType,
    entityId: row.entityId,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createNotificationsRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const auth = req.auth!;
      const limit = parseLimit(query.limit);
      const cursor =
        query.cursor !== undefined ? decodeNotificationCursor(query.cursor) : undefined;

      const and: Prisma.NotificationWhereInput[] = [{ userId: auth.user.id }];
      if (query.unread === "true") {
        and.push({ readAt: null });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { createdAt: { lt: cursor.c } },
            { createdAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const [rows, unreadCount] = await Promise.all([
        prisma.notification.findMany({
          where: { AND: and },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
        }),
        prisma.notification.count({ where: { userId: auth.user.id, readAt: null } }),
      ]);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({ c: last.createdAt.toISOString(), i: last.id })
          : null;

      res.status(200).json({
        items: pageRows.map(serializeNotification),
        nextCursor,
        unreadCount,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/", async (req, res, next) => {
    try {
      parseEmptyBody(req);
      const auth = req.auth!;
      await prisma.notification.deleteMany({
        where: { userId: auth.user.id, readAt: { not: null } },
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post("/read-all", async (req, res, next) => {
    try {
      parseEmptyBody(req);
      const auth = req.auth!;
      await prisma.notification.updateMany({
        where: { userId: auth.user.id, readAt: null },
        data: { readAt: new Date() },
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/read", async (req, res, next) => {
    try {
      parseEmptyBody(req);
      const auth = req.auth!;
      const id = param(req, "id");
      const existing = await prisma.notification.findFirst({
        where: { id, userId: auth.user.id },
        select: { id: true, readAt: true },
      });
      if (!existing) throw notFound();
      if (existing.readAt === null) {
        await prisma.notification.update({
          where: { id: existing.id },
          data: { readAt: new Date() },
        });
      }
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
