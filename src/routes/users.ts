import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma, User } from "@prisma/client";
import { prisma } from "../db.js";
import { AppError, conflict, notFound, validationError } from "../lib/errors.js";
import { param } from "../lib/http.js";
import {
  effectivePermissions,
  PERMISSION_FLAGS,
  ROLE_DEFAULT_PERMISSIONS,
  type Permission,
} from "../lib/permissions.js";
import { newId } from "../lib/ulid.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import { hashPassword, serializeUser } from "../services/auth.js";

const ROLES = ["ADMIN", "EDITOR", "SALES_EXEC", "DISPATCH", "MANAGER"] as const;

const permissionSchema = z.enum(PERMISSION_FLAGS);

const emailField = z.string().trim().email().max(190).nullable().optional();
const phoneField = z.string().trim().min(3).max(20).nullable().optional();

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: emailField,
    phone: phoneField,
    role: z.enum(ROLES),
    permissions: z.array(permissionSchema).optional(),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    email: emailField,
    phone: phoneField,
    role: z.enum(ROLES).optional(),
    permissions: z.array(permissionSchema).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

function normalizeEmail(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

function normalizePhone(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function dedupePermissions(values: readonly string[]): Permission[] {
  const out: Permission[] = [];
  for (const value of values) {
    if (!out.includes(value as Permission)) out.push(value as Permission);
  }
  return out;
}

function storedPermissions(user: Pick<User, "permissions">): Permission[] {
  if (!Array.isArray(user.permissions)) return [];
  return dedupePermissions(
    user.permissions.filter((value): value is string => typeof value === "string"),
  );
}

function samePermissionSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((value) => setA.has(value));
}

function generateTemporaryPassword(): string {
  return randomBytes(12).toString("base64url");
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

export function createUsersRouter(): Router {
  const router = Router();
  router.use(authenticate(), requirePermission("users.manage"));

  router.get("/", async (_req, res, next) => {
    try {
      const users = await prisma.user.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      res.status(200).json({ items: users.map(serializeUser) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", validateBody(createSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createSchema>;
      const email = normalizeEmail(body.email) ?? null;
      const phone = normalizePhone(body.phone) ?? null;
      if (!email && !phone) {
        throw validationError("Validation failed", { email: "Email or phone is required" });
      }

      const permissions = dedupePermissions(
        body.permissions ?? ROLE_DEFAULT_PERMISSIONS[body.role] ?? [],
      );
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      const id = newId();

      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            id,
            name: body.name,
            email,
            phone,
            passwordHash,
            role: body.role,
            permissions: permissions as Prisma.InputJsonValue,
            isActive: body.isActive,
            mustChangePassword: true,
          },
        });

        await audit(
          {
            ...auditBase(req),
            action: "user.created",
            entityType: "user",
            entityId: id,
            meta: { role: body.role, email, phone, permissions },
          },
          tx,
        );

        return created;
      });

      res.status(201).json({ ...serializeUser(user), temporaryPassword });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", validateBody(patchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof patchSchema>;

      const user = await prisma.$transaction(async (tx) => {
        const target = await tx.user.findUnique({ where: { id } });
        if (!target) throw notFound();

        const nextEmail =
          body.email !== undefined ? normalizeEmail(body.email) ?? null : target.email;
        const nextPhone =
          body.phone !== undefined ? normalizePhone(body.phone) ?? null : target.phone;
        if (!nextEmail && !nextPhone) {
          throw validationError("Validation failed", { email: "Email or phone is required" });
        }

        const nextRole = body.role ?? target.role;
        const nextIsActive = body.isActive ?? target.isActive;
        const roleChanged = nextRole !== target.role;
        const storedBefore = storedPermissions(target);
        const storedAfter =
          body.permissions !== undefined
            ? dedupePermissions(body.permissions)
            : roleChanged
              ? dedupePermissions(ROLE_DEFAULT_PERMISSIONS[nextRole] ?? [])
              : storedBefore;
        const effectiveBefore = effectivePermissions(target);
        const effectiveAfter = effectivePermissions({ role: nextRole, permissions: storedAfter });

        // Self guard: cannot remove your own ADMIN role or users.manage permission.
        if (target.id === req.auth!.user.id) {
          if (
            (target.role === "ADMIN" && nextRole !== "ADMIN") ||
            (effectiveBefore.includes("users.manage") && !effectiveAfter.includes("users.manage"))
          ) {
            throw conflict("You cannot remove your own users.manage/ADMIN role");
          }
        }

        // Last active ADMIN guard.
        const wouldRemoveActiveAdmin =
          target.role === "ADMIN" &&
          target.isActive &&
          (nextRole !== "ADMIN" || nextIsActive === false);
        if (wouldRemoveActiveAdmin) {
          const otherAdmins = await tx.user.count({
            where: { role: "ADMIN", isActive: true, id: { not: target.id } },
          });
          if (otherAdmins === 0) {
            throw conflict("Cannot deactivate or demote the last active ADMIN");
          }
        }

        const data: Prisma.UserUncheckedUpdateInput = {};
        if (body.name !== undefined) data.name = body.name;
        if (body.email !== undefined) data.email = nextEmail;
        if (body.phone !== undefined) data.phone = nextPhone;
        if (body.role !== undefined) data.role = nextRole;
        if (
          body.permissions !== undefined ||
          !samePermissionSet(storedBefore, storedAfter)
        ) {
          data.permissions = storedAfter as Prisma.InputJsonValue;
        }
        if (body.isActive !== undefined) data.isActive = nextIsActive;

        const updated = await tx.user.update({ where: { id: target.id }, data });

        const permissionsChanged = !samePermissionSet(effectiveBefore, effectiveAfter);
        if (permissionsChanged) {
          await audit(
            {
              ...auditBase(req),
              action: "user.permission_changed",
              entityType: "user",
              entityId: target.id,
              meta: { before: effectiveBefore, after: effectiveAfter },
            },
            tx,
          );
        }

        const deactivated = target.isActive && !nextIsActive;
        if (deactivated) {
          const now = new Date();
          await tx.session.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.refreshToken.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: now },
          });
          await audit(
            {
              ...auditBase(req),
              action: "user.deactivated",
              entityType: "user",
              entityId: target.id,
              meta: { email: target.email, phone: target.phone },
            },
            tx,
          );
        }

        const profileChanged =
          body.name !== undefined ||
          body.email !== undefined ||
          body.phone !== undefined ||
          (body.role !== undefined && nextRole !== target.role);
        if (profileChanged) {
          await audit(
            {
              ...auditBase(req),
              action: "user.updated",
              entityType: "user",
              entityId: target.id,
              meta: {
                before: {
                  name: target.name,
                  email: target.email,
                  phone: target.phone,
                  role: target.role,
                },
                after: {
                  name: updated.name,
                  email: updated.email,
                  phone: updated.phone,
                  role: updated.role,
                },
              },
            },
            tx,
          );
        }

        return updated;
      });

      res.status(200).json(serializeUser(user));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");

      await prisma.$transaction(async (tx) => {
        const target = await tx.user.findUnique({ where: { id } });
        if (!target) throw notFound();
        if (target.isActive) throw conflict("Deactivate the user before deleting");

        const [
          customers,
          proformas,
          proformaRevisions,
          payments,
          dispatchEntries,
          shares,
          ledgerAdjustments,
          visits,
          visitPhotos,
        ] = await Promise.all([
          tx.customer.count({ where: { OR: [{ createdBy: id }, { ownerId: id }] } }),
          tx.proforma.count({ where: { createdBy: id } }),
          tx.proformaRevision.count({ where: { createdBy: id } }),
          tx.payment.count({ where: { OR: [{ createdBy: id }, { approvedBy: id }] } }),
          tx.dispatchEntry.count({ where: { markedBy: id } }),
          tx.share.count({ where: { sentBy: id } }),
          tx.ledgerAdjustment.count({ where: { createdBy: id } }),
          tx.visit.count({ where: { execId: id } }),
          tx.visitPhoto.count({ where: { execId: id } }),
        ]);

        const records: Record<string, number> = {};
        const counts: Array<[string, number]> = [
          ["customers", customers],
          ["proformas", proformas],
          ["proformaRevisions", proformaRevisions],
          ["payments", payments],
          ["dispatchEntries", dispatchEntries],
          ["shares", shares],
          ["ledgerAdjustments", ledgerAdjustments],
          ["visits", visits],
          ["visitPhotos", visitPhotos],
        ];
        for (const [name, count] of counts) {
          if (count > 0) records[name] = count;
        }
        if (Object.keys(records).length > 0) {
          throw new AppError("CONFLICT", 409, "User has business records and cannot be deleted", {
            records,
          });
        }

        await tx.session.deleteMany({ where: { userId: id } });
        await tx.refreshToken.deleteMany({ where: { userId: id } });
        await tx.device.deleteMany({ where: { userId: id } });
        await tx.idempotencyKey.deleteMany({ where: { userId: id } });
        await tx.notification.deleteMany({ where: { userId: id } });

        await audit(
          {
            ...auditBase(req),
            action: "user.deleted",
            entityType: "user",
            entityId: id,
            meta: { email: target.email, phone: target.phone, role: target.role },
          },
          tx,
        );

        await tx.user.delete({ where: { id } });
      });

      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/reset-password", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      await prisma.$transaction(async (tx) => {
        const target = await tx.user.findUnique({
          where: { id },
          select: { id: true, email: true, phone: true },
        });
        if (!target) throw notFound();

        const now = new Date();
        await tx.user.update({
          where: { id },
          data: { passwordHash, mustChangePassword: true },
        });
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });

        await audit(
          {
            ...auditBase(req),
            action: "user.password_reset",
            entityType: "user",
            entityId: id,
            meta: { email: target.email, phone: target.phone },
          },
          tx,
        );
      });

      res.status(200).json({ temporaryPassword });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
