import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { forbidden, notFound, payloadTooLarge, validationError } from "../lib/errors.js";
import { getImageMeta } from "../lib/imageMeta.js";
import { param } from "../lib/http.js";
import { validateDecimalInput, type DecimalInputOptions } from "../lib/money.js";
import { newId } from "../lib/ulid.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import {
  canViewAllVisits,
  scopedCustomerWhere,
  scopedVisitWhere,
  visitScopeWhere,
} from "../lib/scope.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { withIdempotency } from "../middleware/idempotency.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import { getFile, putFile } from "../services/storage.js";
import {
  serializeVisit,
  serializeVisitListItem,
  serializeVisitPhoto,
  visitDetailInclude,
  visitListInclude,
  type VisitPhotoResponse,
} from "../services/visits.js";

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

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

const isoDatetime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const optionalNullableDatetime = isoDatetime.nullable().optional();

function intStringField(min: number, max: number) {
  return z
    .string()
    .trim()
    .regex(/^\d+$/, "Must be an integer")
    .transform((value) => Number(value))
    .refine(
      (value) => Number.isSafeInteger(value) && value >= min && value <= max,
      `Must be an integer between ${min} and ${max}`,
    );
}

const createSchema = z
  .object({
    customerId: z.string().trim().min(1).nullable().optional(),
    placeName: z.string().trim().min(1).max(160),
    lat: decimalField({ min: "-90", max: "90", scale: 7 }),
    lng: decimalField({ min: "-180", max: "180", scale: 7 }),
    accuracyM: optionalNullableDecimal({ min: "0", max: "999999.99", scale: 2 }),
    notes: optionalNullableText(2000),
    checkedInAt: isoDatetime,
  })
  .strict();

const patchSchema = z
  .object({
    checkedOutAt: optionalNullableDatetime,
    notes: optionalNullableText(2000),
  })
  .strict();

const listQuerySchema = z
  .object({
    execId: z.string().min(1).optional(),
    customerId: z.string().min(1).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

const photoFieldsSchema = z
  .object({
    takenAtDevice: isoDatetime,
    lat: decimalField({ min: "-90", max: "90", scale: 7 }),
    lng: decimalField({ min: "-180", max: "180", scale: 7 }),
    accuracyM: optionalNullableDecimal({ min: "0", max: "999999.99", scale: 2 }),
    deviceId: z.string().trim().min(1).max(80),
    width: intStringField(1, 20000),
    height: intStringField(1, 20000),
  })
  .strict();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
});

const singlePhoto: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return next(payloadTooLarge("Photo exceeds the 2 MB limit"));
      }
      return next(
        validationError("Validation failed", {
          file:
            err.code === "LIMIT_UNEXPECTED_FILE"
              ? "Unexpected file field or too many files"
              : "Invalid upload",
        }),
      );
    }
    next(err);
  });
};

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

interface VisitCursor {
  c: Date;
  i: string;
}

function decodeVisitCursor(raw: string): VisitCursor {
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

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

function isJpegBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  );
}

const passThrough: RequestHandler = (_req, _res, next) => next();

export function createVisitsRouter(limiters: AppLimiters | null = null): Router {
  const router = Router();
  const uploadLimiter = limiters?.uploads ?? passThrough;
  router.use(authenticate());

  // ------------------------------------------------------------------ list
  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const auth = req.auth!;
      const viewAll = canViewAllVisits(auth);
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeVisitCursor(query.cursor) : undefined;

      const and: Prisma.VisitWhereInput[] = [];
      if (!viewAll) {
        and.push(visitScopeWhere(auth));
      }
      if (query.execId !== undefined) {
        if (!viewAll && query.execId !== auth.user.id) {
          throw forbidden("You can only view your own visits");
        }
        and.push({ execId: query.execId });
      }
      if (query.customerId !== undefined) and.push({ customerId: query.customerId });
      if (query.from !== undefined) {
        const from = parseDateOnly(query.from, "from");
        and.push({ checkedInAt: { gte: from } });
      }
      if (query.to !== undefined) {
        const to = parseDateOnly(query.to, "to");
        const nextDay = new Date(to.getTime() + 24 * 60 * 60 * 1000);
        and.push({ checkedInAt: { lt: nextDay } });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { checkedInAt: { lt: cursor.c } },
            { checkedInAt: cursor.c, id: { lt: cursor.i } },
          ],
        });
      }

      const rows = await prisma.visit.findMany({
        where: and.length > 0 ? { AND: and } : {},
        orderBy: [{ checkedInAt: "desc" }, { id: "desc" }],
        include: visitListInclude,
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({ c: last.checkedInAt.toISOString(), i: last.id })
          : null;

      res.status(200).json({
        items: pageRows.map(serializeVisitListItem),
        nextCursor,
      });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ check-in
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
        endpoint: "POST /api/v1/visits",
        entityType: "visit",
        statusCode: 201,
        create: async (tx, ctx) => {
          const customerId = body.customerId ?? null;
          if (customerId !== null) {
            const customer = await tx.customer.findFirst({
              where: scopedCustomerWhere(auth, customerId),
              select: { id: true },
            });
            if (!customer) {
              throw validationError("Validation failed", {
                customerId: "Unknown customer",
              });
            }
          }

          const id = newId();
          const receivedAt = new Date();
          const visit = await tx.visit.create({
            data: {
              id,
              execId: auth.user.id,
              customerId,
              placeName: body.placeName,
              lat: body.lat,
              lng: body.lng,
              accuracyM: body.accuracyM ?? null,
              notes: body.notes ?? null,
              checkedInAt: body.checkedInAt,
              receivedAt,
              idempotencyKey: ctx.entityIdempotencyKey,
            },
            include: visitDetailInclude,
          });

          await audit(
            {
              ...auditBase(req),
              action: "visit.created",
              entityType: "visit",
              entityId: id,
              meta: { placeName: visit.placeName, customerId },
            },
            tx,
          );

          return { entityId: id, body: serializeVisit(visit) };
        },
        replay: async (entityId) => {
          const existing = await prisma.visit.findUnique({
            where: { id: entityId },
            include: visitDetailInclude,
          });
          if (!existing) return null;
          return serializeVisit(existing);
        },
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
    },
  );

  // ------------------------------------------------------------------ photo file
  router.get("/photos/:photoId/file", async (req, res, next) => {
    try {
      const photoId = param(req, "photoId");
      const auth = req.auth!;
      const photo = await prisma.visitPhoto.findFirst({
        where: {
          id: photoId,
          ...(canViewAllVisits(auth) ? {} : { visit: visitScopeWhere(auth) }),
        },
      });
      if (!photo) throw notFound();
      const file = await getFile(photo.storageKey);
      if (!file) throw notFound();
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200).send(file.data);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ detail
  router.get("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const auth = req.auth!;
      const row = await prisma.visit.findFirst({
        where: scopedVisitWhere(auth, id),
        include: visitDetailInclude,
      });
      if (!row) throw notFound();
      res.status(200).json(serializeVisit(row));
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ check-out / notes
  router.patch("/:id", validateBody(patchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof patchSchema>;
      const auth = req.auth!;

      const detail = await prisma.$transaction(async (tx) => {
        const target = await tx.visit.findFirst({
          where: { id, execId: auth.user.id },
          include: visitDetailInclude,
        });
        if (!target) throw notFound();

        const fields: string[] = [];
        const data: Prisma.VisitUncheckedUpdateInput = {};

        if (body.checkedOutAt !== undefined) {
          const nextCheckedOutAt = body.checkedOutAt;
          if (
            nextCheckedOutAt !== null &&
            nextCheckedOutAt.getTime() < target.checkedInAt.getTime()
          ) {
            throw validationError("Validation failed", {
              checkedOutAt: "Must be on or after checkedInAt",
            });
          }
          const changed =
            nextCheckedOutAt === null
              ? target.checkedOutAt !== null
              : target.checkedOutAt === null ||
                target.checkedOutAt.getTime() !== nextCheckedOutAt.getTime();
          if (changed) {
            data.checkedOutAt = nextCheckedOutAt;
            fields.push("checkedOutAt");
          }
        }
        if (body.notes !== undefined) {
          const nextNotes = body.notes ?? null;
          if (nextNotes !== target.notes) {
            data.notes = nextNotes;
            fields.push("notes");
          }
        }

        if (fields.length === 0) {
          return serializeVisit(target);
        }

        const updated = await tx.visit.update({
          where: { id: target.id },
          data,
          include: visitDetailInclude,
        });
        await audit(
          {
            ...auditBase(req),
            action: "visit.updated",
            entityType: "visit",
            entityId: target.id,
            meta: { fields },
          },
          tx,
        );
        return serializeVisit(updated);
      });

      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ photo upload
  router.post("/:id/photos", uploadLimiter, singlePhoto, async (req, res, next) => {
    try {
      const visitId = param(req, "id");
      const auth = req.auth!;

      const owned = await prisma.visit.findFirst({
        where: { id: visitId, execId: auth.user.id },
        select: { id: true },
      });
      if (!owned) throw notFound();

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        throw validationError("Validation failed", { file: "File is required" });
      }
      const buffer = file.buffer;
      if (!isJpegBuffer(buffer)) {
        throw validationError("Validation failed", {
          file: "Only JPEG images are allowed",
        });
      }

      const rawBody: unknown =
        req.body === undefined || req.body === null ? {} : req.body;
      if (typeof rawBody !== "object" || Array.isArray(rawBody)) {
        throw validationError("Validation failed", { _root: "Expected form fields" });
      }
      const fields = parseOrThrow(photoFieldsSchema, rawBody);

      const meta = getImageMeta(buffer);
      if (!meta || meta.type !== "jpg") {
        throw validationError("Validation failed", {
          file: "Only JPEG images are allowed",
        });
      }
      const dimensionDetails: Record<string, string> = {};
      if (meta.width !== fields.width) {
        dimensionDetails.width = "Does not match image dimensions";
      }
      if (meta.height !== fields.height) {
        dimensionDetails.height = "Does not match image dimensions";
      }
      if (Object.keys(dimensionDetails).length > 0) {
        throw validationError("Validation failed", dimensionDetails);
      }

      const result = await withIdempotency<VisitPhotoResponse>({
        req,
        endpoint: `POST /api/v1/visits/${visitId}/photos`,
        entityType: "visitPhoto",
        statusCode: 201,
        create: async (tx) => {
          const visit = await tx.visit.findFirst({
            where: { id: visitId, execId: auth.user.id },
            select: { id: true },
          });
          if (!visit) throw notFound();

          const receivedAt = new Date();
          const yyyy = receivedAt.getUTCFullYear();
          const mm = String(receivedAt.getUTCMonth() + 1).padStart(2, "0");
          const photoId = newId();
          const storageKey = `visits/${auth.user.id}/${yyyy}-${mm}/${randomUUID()}.jpg`;
          const bytes = buffer.length;
          const sha256 = createHash("sha256").update(buffer).digest("hex");

          await putFile({
            key: storageKey,
            data: buffer,
            contentType: "image/jpeg",
          });

          const photo = await tx.visitPhoto.create({
            data: {
              id: photoId,
              visitId: visit.id,
              execId: auth.user.id,
              storageKey,
              takenAtDevice: fields.takenAtDevice,
              lat: fields.lat,
              lng: fields.lng,
              accuracyM: fields.accuracyM ?? null,
              deviceId: fields.deviceId,
              width: meta.width,
              height: meta.height,
              bytes,
              sha256,
              receivedAt,
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "visit.photo_uploaded",
              entityType: "visit_photo",
              entityId: photoId,
              meta: { visitId: visit.id, bytes },
            },
            tx,
          );

          return { entityId: photoId, body: serializeVisitPhoto(photo) };
        },
        replay: async (entityId) => {
          const photo = await prisma.visitPhoto.findUnique({
            where: { id: entityId },
          });
          if (!photo) return null;
          return serializeVisitPhoto(photo);
        },
      });

      res.status(result.status).json(result.body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
