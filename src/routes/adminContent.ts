import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { newId } from "../lib/ulid.js";
import { deriveUniqueSlug, withDerivedSlugRetry } from "../lib/slug.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function slugField(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(SLUG_RE, "Invalid slug");
}

function nullableString(max: number) {
  return z.string().max(max).nullable().optional();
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

const pageCreateSchema = z
  .object({
    slug: slugField(160).optional(),
    title: z.string().trim().min(1).max(200),
    body: z.string().max(4000),
    seoTitle: nullableString(200),
    seoDescription: nullableString(320),
    isPublished: z.boolean().optional().default(false),
  })
  .strict();

const pagePatchSchema = z
  .object({
    slug: slugField(160).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().max(4000).optional(),
    seoTitle: nullableString(200),
    seoDescription: nullableString(320),
    isPublished: z.boolean().optional(),
  })
  .strict();

function isInternalPath(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function internalPathField() {
  return z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine(isInternalPath, "Must be an internal path starting with /");
}

const redirectCreateSchema = z
  .object({
    fromPath: internalPathField(),
    toPath: internalPathField(),
    statusCode: z.number().int().min(301).max(308).optional().default(301),
    note: nullableString(255),
  })
  .strict();

const redirectPatchSchema = z
  .object({
    fromPath: internalPathField().optional(),
    toPath: internalPathField().optional(),
    statusCode: z.number().int().min(301).max(308).optional(),
    note: nullableString(255),
  })
  .strict();

type PageRow = {
  id: string;
  slug: string;
  title: string;
  body: string;
  seoTitle: string | null;
  seoDescription: string | null;
  isPublished: boolean;
  updatedAt: Date;
  createdAt: Date;
};

function serializePage(page: PageRow) {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    body: page.body,
    seoTitle: page.seoTitle,
    seoDescription: page.seoDescription,
    isPublished: page.isPublished,
    updatedAt: page.updatedAt.toISOString(),
    createdAt: page.createdAt.toISOString(),
  };
}

function serializeRedirect(row: {
  id: string;
  fromPath: string;
  toPath: string;
  statusCode: number;
  note: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    fromPath: row.fromPath,
    toPath: row.toPath,
    statusCode: row.statusCode,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

async function upsertRedirect(
  tx: Prisma.TransactionClient,
  fromPath: string,
  toPath: string,
  statusCode = 301,
) {
  await tx.redirect.upsert({
    where: { fromPath },
    create: { id: newId(), fromPath, toPath, statusCode },
    update: { toPath, statusCode },
  });
}

export function createAdminContentRouter(): Router {
  const router = Router();
  router.use(authenticate(), requirePermission("products.manage"));

  // ---------------- pages

  router.get("/pages", async (_req, res, next) => {
    try {
      const rows = await prisma.page.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      res.status(200).json({ items: rows.map(serializePage) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/pages", validateBody(pageCreateSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof pageCreateSchema>;
      const derived = body.slug === undefined;
      const page = await withDerivedSlugRetry(derived, () =>
        prisma.$transaction(async (tx) => {
          const slug =
            body.slug ?? (await deriveUniqueSlug(tx, "page", body.title, 160, "page"));
          const id = newId();
          await tx.page.create({
            data: {
              id,
              slug,
              title: body.title,
              body: body.body,
              seoTitle: body.seoTitle ?? null,
              seoDescription: body.seoDescription ?? null,
              isPublished: body.isPublished,
            },
          });
          await audit(
            {
              ...auditBase(req),
              action: "page.created",
              entityType: "page",
              entityId: id,
              meta: { slug, title: body.title },
            },
            tx,
          );
          return tx.page.findUniqueOrThrow({ where: { id } });
        }),
      );
      res.status(201).json(serializePage(page));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/pages/:id", validateBody(pagePatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof pagePatchSchema>;

      const page = await prisma.$transaction(async (tx) => {
        const existing = await tx.page.findUnique({
          where: { id },
          select: { id: true, slug: true, title: true },
        });
        if (!existing) throw notFound();

        const data: Prisma.PageUncheckedUpdateInput = {};
        if (body.slug !== undefined) data.slug = body.slug;
        if (body.title !== undefined) data.title = body.title;
        if (body.body !== undefined) data.body = body.body;
        if (body.seoTitle !== undefined) data.seoTitle = body.seoTitle;
        if (body.seoDescription !== undefined) data.seoDescription = body.seoDescription;
        if (body.isPublished !== undefined) data.isPublished = body.isPublished;
        await tx.page.update({ where: { id }, data });

        if (body.slug !== undefined && body.slug !== existing.slug) {
          await upsertRedirect(tx, `/pages/${existing.slug}`, `/pages/${body.slug}`, 301);
        }

        await audit(
          {
            ...auditBase(req),
            action: "page.updated",
            entityType: "page",
            entityId: id,
            meta: {
              before: { slug: existing.slug, title: existing.title },
              after: { slug: body.slug ?? existing.slug, title: body.title ?? existing.title },
            },
          },
          tx,
        );

        return tx.page.findUniqueOrThrow({ where: { id } });
      });

      res.status(200).json(serializePage(page));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/pages/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.page.findUnique({
          where: { id },
          select: { id: true, slug: true, title: true },
        });
        if (!existing) throw notFound();
        await tx.page.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "page.deleted",
            entityType: "page",
            entityId: id,
            meta: { slug: existing.slug, title: existing.title },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- redirects

  router.get("/redirects", async (_req, res, next) => {
    try {
      const rows = await prisma.redirect.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      res.status(200).json({ items: rows.map(serializeRedirect) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/redirects", validateBody(redirectCreateSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof redirectCreateSchema>;
      const redirect = await prisma.$transaction(async (tx) => {
        const id = newId();
        const created = await tx.redirect.create({
          data: {
            id,
            fromPath: body.fromPath,
            toPath: body.toPath,
            statusCode: body.statusCode,
            note: body.note ?? null,
          },
        });
        await audit(
          {
            ...auditBase(req),
            action: "redirect.created",
            entityType: "redirect",
            entityId: id,
            meta: { fromPath: body.fromPath, toPath: body.toPath, statusCode: body.statusCode },
          },
          tx,
        );
        return created;
      });
      res.status(201).json(serializeRedirect(redirect));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/redirects/:id", validateBody(redirectPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof redirectPatchSchema>;

      const redirect = await prisma.$transaction(async (tx) => {
        const existing = await tx.redirect.findUnique({
          where: { id },
          select: { id: true, fromPath: true, toPath: true, statusCode: true },
        });
        if (!existing) throw notFound();

        const data: Prisma.RedirectUncheckedUpdateInput = {};
        if (body.fromPath !== undefined) data.fromPath = body.fromPath;
        if (body.toPath !== undefined) data.toPath = body.toPath;
        if (body.statusCode !== undefined) data.statusCode = body.statusCode;
        if (body.note !== undefined) data.note = body.note;
        const updated = await tx.redirect.update({ where: { id }, data });

        await audit(
          {
            ...auditBase(req),
            action: "redirect.updated",
            entityType: "redirect",
            entityId: id,
            meta: {
              before: { fromPath: existing.fromPath, toPath: existing.toPath },
              after: { fromPath: updated.fromPath, toPath: updated.toPath },
            },
          },
          tx,
        );
        return updated;
      });

      res.status(200).json(serializeRedirect(redirect));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/redirects/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.redirect.findUnique({
          where: { id },
          select: { id: true, fromPath: true, toPath: true },
        });
        if (!existing) throw notFound();
        await tx.redirect.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "redirect.deleted",
            entityType: "redirect",
            entityId: id,
            meta: { fromPath: existing.fromPath, toPath: existing.toPath },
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
