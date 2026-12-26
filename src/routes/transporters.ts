import { Router, type Request } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { conflict, notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { newId } from "../lib/ulid.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";

const listQuerySchema = z
  .object({
    active: z.enum(["true", "false"]).optional(),
  })
  .strict();

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
  })
  .strict();

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.isActive !== undefined, {
    message: "Provide at least one field",
    path: ["_root"],
  });

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

function serializeTransporter(row: { id: string; name: string; isActive: boolean }) {
  return { id: row.id, name: row.name, isActive: row.isActive };
}

function isDuplicateNameError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  );
}

const DUPLICATE_MESSAGE = "A transporter with this name already exists";

export function createTransportersRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const where =
        query.active !== undefined ? { isActive: query.active === "true" } : {};
      const rows = await prisma.transporter.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, isActive: true },
      });
      res.status(200).json({ items: rows.map(serializeTransporter) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/",
    requirePermission("settings.manage"),
    validateBody(createSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createSchema>;
        const duplicate = await prisma.transporter.findFirst({
          where: { name: { equals: body.name } },
          select: { id: true },
        });
        if (duplicate) throw conflict(DUPLICATE_MESSAGE);

        const id = newId();
        try {
          const created = await prisma.$transaction(async (tx) => {
            const row = await tx.transporter.create({
              data: { id, name: body.name, isActive: true },
            });
            await audit(
              {
                ...auditBase(req),
                action: "transporter.created",
                entityType: "transporter",
                entityId: row.id,
                meta: { name: row.name, isActive: row.isActive },
              },
              tx,
            );
            return row;
          });
          res.status(201).json(serializeTransporter(created));
        } catch (err) {
          if (isDuplicateNameError(err)) throw conflict(DUPLICATE_MESSAGE);
          throw err;
        }
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:id",
    requirePermission("settings.manage"),
    validateBody(patchSchema),
    async (req, res, next) => {
      try {
        const id = param(req, "id");
        const body = req.body as z.infer<typeof patchSchema>;
        const target = await prisma.transporter.findUnique({ where: { id } });
        if (!target) throw notFound();

        if (body.name !== undefined) {
          const duplicate = await prisma.transporter.findFirst({
            where: { name: { equals: body.name }, id: { not: id } },
            select: { id: true },
          });
          if (duplicate) throw conflict(DUPLICATE_MESSAGE);
        }

        try {
          const updated = await prisma.$transaction(async (tx) => {
            const row = await tx.transporter.update({
              where: { id },
              data: {
                ...(body.name !== undefined ? { name: body.name } : {}),
                ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
              },
            });
            await audit(
              {
                ...auditBase(req),
                action: "transporter.updated",
                entityType: "transporter",
                entityId: row.id,
                meta: {
                  before: { name: target.name, isActive: target.isActive },
                  after: { name: row.name, isActive: row.isActive },
                },
              },
              tx,
            );
            return row;
          });
          res.status(200).json(serializeTransporter(updated));
        } catch (err) {
          if (isDuplicateNameError(err)) throw conflict(DUPLICATE_MESSAGE);
          throw err;
        }
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
