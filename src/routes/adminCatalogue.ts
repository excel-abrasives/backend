import { Router, type Request } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { conflict, notFound, validationError } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { newId } from "../lib/ulid.js";
import { deriveUniqueSlug, withDerivedSlugRetry } from "../lib/slug.js";
import { escapeLike } from "../lib/search.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import {
  productDetailInclude,
  serializeAdminProductDetail,
  serializeProductCard,
  serializeSpecGroup,
  serializeSpecRow,
  serializeSpecTable,
  serializeVariant,
  variantDetailInclude,
} from "../services/catalogue.js";
import { scheduleRevalidate } from "../services/revalidate.js";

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

// ------------------------------------------------------------------ schemas

const listQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    category: z.string().max(120).optional(),
    onSite: z.enum(["true", "false"]).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

interface ProductCursor {
  s: number;
  i: string;
}

function decodeProductCursor(raw: string): ProductCursor {
  return decodeCursor(raw, (record) => {
    if (
      typeof record.s === "number" &&
      Number.isInteger(record.s) &&
      typeof record.i === "string" &&
      record.i.length > 0
    ) {
      return { s: record.s, i: record.i };
    }
    return null;
  });
}

const factSchema = z
  .object({
    label: z.string().trim().min(1).max(500),
    value: z.string().max(4000),
  })
  .strict();

const specRowInput = z
  .object({
    label: z.string().trim().min(1).max(160),
    value: z.string().max(4000),
    sortIndex: z.number().int(),
  })
  .strict();

const specGroupInput = z
  .object({
    title: nullableString(160),
    sortIndex: z.number().int(),
    rows: z.array(specRowInput).optional().default([]),
  })
  .strict();

const specTableInput = z
  .object({
    title: nullableString(160),
    columns: z.array(z.string().max(500)).max(100),
    rows: z.array(z.array(z.string().max(2000)).max(100)).max(500),
    note: nullableString(4000),
    sortIndex: z.number().int(),
  })
  .strict();

const variantInput = z
  .object({
    variantKey: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(160),
    group: nullableString(80),
    description: z.string().max(4000),
    features: z.array(z.string().max(500)).optional().default([]),
    image: nullableString(255),
    note: nullableString(4000),
    sortIndex: z.number().int().default(0),
    specGroups: z.array(specGroupInput).optional().default([]),
    specTables: z.array(specTableInput).optional().default([]),
  })
  .strict();

const imageInput = z
  .object({
    url: z.string().trim().min(1).max(255),
    alt: nullableString(255),
    sortIndex: z.number().int().default(0),
  })
  .strict();

const productCreateSchema = z
  .object({
    slug: slugField(160).optional(),
    categoryId: z.string().trim().min(1).max(26),
    name: z.string().trim().min(1).max(160),
    tagline: z.string().max(255),
    summary: z.string().max(12000),
    intro: z.array(z.string().max(4000)).optional().default([]),
    highlights: z.array(z.string().max(500)).optional().default([]),
    facts: z.array(factSchema).optional().default([]),
    applications: z.array(z.string().max(500)).optional().default([]),
    image: z.string().trim().min(1).max(255),
    imageTone: nullableString(20),
    altImage: nullableString(255),
    closeNote: nullableString(4000),
    seoTitle: nullableString(200),
    seoDescription: nullableString(320),
    sortIndex: z.number().int().default(0),
    onSite: z.boolean().default(true),
    industryIds: z.array(z.string().trim().min(1).max(26)).optional().default([]),
    images: z.array(imageInput).optional().default([]),
    variants: z.array(variantInput).optional().default([]),
  })
  .strict();

const productPatchSchema = z
  .object({
    slug: slugField(160).optional(),
    categoryId: z.string().trim().min(1).max(26).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    tagline: z.string().max(255).optional(),
    summary: z.string().max(12000).optional(),
    intro: z.array(z.string().max(4000)).optional(),
    highlights: z.array(z.string().max(500)).optional(),
    facts: z.array(factSchema).optional(),
    applications: z.array(z.string().max(500)).optional(),
    image: z.string().trim().min(1).max(255).optional(),
    imageTone: nullableString(20),
    altImage: nullableString(255),
    closeNote: nullableString(4000),
    seoTitle: nullableString(200),
    seoDescription: nullableString(320),
    sortIndex: z.number().int().optional(),
    onSite: z.boolean().optional(),
    industryIds: z.array(z.string().trim().min(1).max(26)).optional(),
    images: z.array(imageInput).optional(),
  })
  .strict();

const variantPatchSchema = z
  .object({
    variantKey: z.string().trim().min(1).max(80).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    group: nullableString(80),
    description: z.string().max(4000).optional(),
    features: z.array(z.string().max(500)).optional(),
    image: nullableString(255),
    note: nullableString(4000),
    sortIndex: z.number().int().optional(),
  })
  .strict();

const specGroupPatchSchema = z
  .object({
    title: nullableString(160),
    sortIndex: z.number().int().optional(),
  })
  .strict();

const specRowPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(160).optional(),
    value: z.string().max(4000).optional(),
    sortIndex: z.number().int().optional(),
  })
  .strict();

const specTablePatchSchema = z
  .object({
    title: nullableString(160),
    columns: z.array(z.string().max(500)).max(100).optional(),
    rows: z.array(z.array(z.string().max(2000)).max(100)).max(500).optional(),
    note: nullableString(4000),
    sortIndex: z.number().int().optional(),
  })
  .strict();

const categoryCreateSchema = z
  .object({
    slug: slugField(120).optional(),
    name: z.string().trim().min(1).max(160),
    short: z.string().trim().min(1).max(120),
    blurb: z.string().max(4000),
    sortIndex: z.number().int(),
  })
  .strict();

const categoryPatchSchema = z
  .object({
    slug: slugField(120).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    short: z.string().trim().min(1).max(120).optional(),
    blurb: z.string().max(4000).optional(),
    sortIndex: z.number().int().optional(),
  })
  .strict();

const industryCreateSchema = z
  .object({
    slug: slugField(120).optional(),
    name: z.string().trim().min(1).max(160),
    description: z.string().max(4000),
    image: nullableString(255),
    sortIndex: z.number().int(),
    productIds: z.array(z.string().trim().min(1).max(26)).optional().default([]),
  })
  .strict();

const industryPatchSchema = z
  .object({
    slug: slugField(120).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().max(4000).optional(),
    image: nullableString(255),
    sortIndex: z.number().int().optional(),
    productIds: z.array(z.string().trim().min(1).max(26)).optional(),
  })
  .strict();

// ------------------------------------------------------------------ helpers

async function assertCategoryExists(tx: Prisma.TransactionClient, categoryId: string) {
  const row = await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } });
  if (!row) {
    throw validationError("Validation failed", { categoryId: "Unknown category" });
  }
}

async function assertIndustriesExist(tx: Prisma.TransactionClient, industryIds: string[]) {
  const unique = [...new Set(industryIds)];
  if (unique.length === 0) return unique;
  const rows = await tx.industry.findMany({
    where: { id: { in: unique } },
    select: { id: true },
  });
  if (rows.length !== unique.length) {
    throw validationError("Validation failed", { industryIds: "Unknown industry" });
  }
  return unique;
}

async function assertProductsExist(tx: Prisma.TransactionClient, productIds: string[]) {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return unique;
  const rows = await tx.product.findMany({
    where: { id: { in: unique } },
    select: { id: true },
  });
  if (rows.length !== unique.length) {
    throw validationError("Validation failed", { productIds: "Unknown product" });
  }
  return unique;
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

function serializeCategory(row: {
  id: string;
  slug: string;
  name: string;
  short: string;
  blurb: string;
  sortIndex: number;
  products?: unknown[];
}) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    short: row.short,
    blurb: row.blurb,
    sortIndex: row.sortIndex,
    productCount: Array.isArray(row.products) ? row.products.length : 0,
  };
}

const categoryInclude = { products: { select: { id: true } } } satisfies Prisma.CategoryInclude;

function serializeIndustry(row: {
  id: string;
  slug: string;
  name: string;
  description: string;
  image: string | null;
  sortIndex: number;
  industryProducts: Array<{ productId: string }>;
}) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    image: row.image,
    sortIndex: row.sortIndex,
    productIds: row.industryProducts.map((link) => link.productId),
  };
}

const industryInclude = {
  industryProducts: {
    orderBy: [{ sortIndex: "asc" }, { productId: "asc" }],
    select: { productId: true },
  },
} satisfies Prisma.IndustryInclude;

// ------------------------------------------------------------------ router

export function createAdminCatalogueRouter(): Router {
  const router = Router();
  router.use(authenticate(), requirePermission("products.manage"));

  // ---------------- products

  router.get("/products", async (req, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const q = query.q?.trim() ? query.q.trim() : undefined;
      const category = query.category?.trim() ? query.category.trim() : undefined;
      const onSite = query.onSite !== undefined ? query.onSite === "true" : undefined;
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeProductCursor(query.cursor) : undefined;

      const and: Prisma.ProductWhereInput[] = [];
      if (q !== undefined) {
        const needle = escapeLike(q);
        and.push({
          OR: [
            { name: { contains: needle } },
            { tagline: { contains: needle } },
            { slug: { contains: needle } },
          ],
        });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { sortIndex: { gt: cursor.s } },
            { sortIndex: cursor.s, id: { gt: cursor.i } },
          ],
        });
      }

      const where: Prisma.ProductWhereInput = {
        ...(onSite !== undefined ? { onSite } : {}),
        ...(category !== undefined ? { category: { slug: category } } : {}),
        ...(and.length > 0 ? { AND: and } : {}),
      };

      const rows = await prisma.product.findMany({
        where,
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        take: limit + 1,
        select: {
          id: true,
          slug: true,
          name: true,
          tagline: true,
          summary: true,
          image: true,
          imageTone: true,
          sortIndex: true,
          onSite: true,
          updatedAt: true,
          category: { select: { slug: true, name: true, short: true } },
          _count: { select: { variants: true } },
        },
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map((row) => ({
        ...serializeProductCard(row),
        onSite: row.onSite,
        variantCount: row._count.variants,
        updatedAt: row.updatedAt.toISOString(),
      }));
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last ? encodeCursor({ s: last.sortIndex, i: last.id }) : null;

      res.status(200).json({ items, nextCursor });
    } catch (err) {
      next(err);
    }
  });

  router.post("/products", validateBody(productCreateSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof productCreateSchema>;
      const derived = body.slug === undefined;
      const product = await withDerivedSlugRetry(derived, () =>
        prisma.$transaction(async (tx) => {
          await assertCategoryExists(tx, body.categoryId);
          const industryIds = await assertIndustriesExist(tx, body.industryIds);
          const productId = newId();
          const slug =
            body.slug ?? (await deriveUniqueSlug(tx, "product", body.name, 160, "product"));

          await tx.product.create({
            data: {
              id: productId,
              slug,
              categoryId: body.categoryId,
              name: body.name,
              tagline: body.tagline,
              summary: body.summary,
              intro: body.intro as Prisma.InputJsonValue,
              highlights: body.highlights as Prisma.InputJsonValue,
              facts: body.facts as Prisma.InputJsonValue,
              applications: body.applications as Prisma.InputJsonValue,
              image: body.image,
              imageTone: body.imageTone ?? null,
              altImage: body.altImage ?? null,
              closeNote: body.closeNote ?? null,
              seoTitle: body.seoTitle ?? null,
              seoDescription: body.seoDescription ?? null,
              sortIndex: body.sortIndex,
              onSite: body.onSite,
              images: {
                create: body.images.map((img) => ({
                  id: newId(),
                  url: img.url,
                  alt: img.alt ?? null,
                  sortIndex: img.sortIndex,
                })),
              },
              industryProducts: {
                create: industryIds.map((industryId, sortIndex) => ({ industryId, sortIndex })),
              },
              variants: {
                create: body.variants.map((variant) => ({
                  id: newId(),
                  variantKey: variant.variantKey,
                  name: variant.name,
                  group: variant.group ?? null,
                  description: variant.description,
                  features: variant.features as Prisma.InputJsonValue,
                  image: variant.image ?? null,
                  note: variant.note ?? null,
                  sortIndex: variant.sortIndex,
                  specGroups: {
                    create: variant.specGroups.map((group) => ({
                      id: newId(),
                      title: group.title ?? null,
                      sortIndex: group.sortIndex,
                      rows: {
                        create: group.rows.map((row) => ({
                          id: newId(),
                          label: row.label,
                          value: row.value,
                          sortIndex: row.sortIndex,
                        })),
                      },
                    })),
                  },
                  specTables: {
                    create: variant.specTables.map((table) => ({
                      id: newId(),
                      title: table.title ?? null,
                      columns: table.columns as Prisma.InputJsonValue,
                      rows: table.rows as Prisma.InputJsonValue,
                      note: table.note ?? null,
                      sortIndex: table.sortIndex,
                    })),
                  },
                })),
              },
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "product.created",
              entityType: "product",
              entityId: productId,
              meta: { slug, name: body.name },
            },
            tx,
          );

          return tx.product.findUniqueOrThrow({
            where: { id: productId },
            include: productDetailInclude,
          });
        }),
      );

      res.status(201).json(serializeAdminProductDetail(product));
      void scheduleRevalidate([`product:${product.slug}`]);
    } catch (err) {
      next(err);
    }
  });

  router.get("/products/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const product = await prisma.product.findUnique({
        where: { id },
        include: productDetailInclude,
      });
      if (!product) throw notFound();
      res.status(200).json(serializeAdminProductDetail(product));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/products/:id", validateBody(productPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof productPatchSchema>;

      const product = await prisma.$transaction(async (tx) => {
        const existing = await tx.product.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();

        if (body.categoryId !== undefined) {
          await assertCategoryExists(tx, body.categoryId);
        }
        let industryIds: string[] | undefined;
        if (body.industryIds !== undefined) {
          industryIds = await assertIndustriesExist(tx, body.industryIds);
        }

        const data: Prisma.ProductUncheckedUpdateInput = {};
        if (body.slug !== undefined) data.slug = body.slug;
        if (body.categoryId !== undefined) data.categoryId = body.categoryId;
        if (body.name !== undefined) data.name = body.name;
        if (body.tagline !== undefined) data.tagline = body.tagline;
        if (body.summary !== undefined) data.summary = body.summary;
        if (body.intro !== undefined) data.intro = body.intro as Prisma.InputJsonValue;
        if (body.highlights !== undefined) data.highlights = body.highlights as Prisma.InputJsonValue;
        if (body.facts !== undefined) data.facts = body.facts as Prisma.InputJsonValue;
        if (body.applications !== undefined) {
          data.applications = body.applications as Prisma.InputJsonValue;
        }
        if (body.image !== undefined) data.image = body.image;
        if (body.imageTone !== undefined) data.imageTone = body.imageTone;
        if (body.altImage !== undefined) data.altImage = body.altImage;
        if (body.closeNote !== undefined) data.closeNote = body.closeNote;
        if (body.seoTitle !== undefined) data.seoTitle = body.seoTitle;
        if (body.seoDescription !== undefined) data.seoDescription = body.seoDescription;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        if (body.onSite !== undefined) data.onSite = body.onSite;

        if (industryIds !== undefined) {
          await tx.industryProduct.deleteMany({ where: { productId: id } });
          if (industryIds.length > 0) {
            await tx.industryProduct.createMany({
              data: industryIds.map((industryId, sortIndex) => ({
                industryId,
                productId: id,
                sortIndex,
              })),
            });
          }
        }

        if (body.images !== undefined) {
          await tx.productImage.deleteMany({ where: { productId: id } });
          if (body.images.length > 0) {
            await tx.productImage.createMany({
              data: body.images.map((img) => ({
                id: newId(),
                productId: id,
                url: img.url,
                alt: img.alt ?? null,
                sortIndex: img.sortIndex,
              })),
            });
          }
        }

        await tx.product.update({ where: { id }, data });

        if (body.slug !== undefined && body.slug !== existing.slug) {
          await upsertRedirect(tx, `/products/${existing.slug}`, `/products/${body.slug}`, 301);
        }

        await audit(
          {
            ...auditBase(req),
            action: "product.updated",
            entityType: "product",
            entityId: id,
            meta: {
              before: { slug: existing.slug, name: existing.name },
              after: { slug: body.slug ?? existing.slug, name: body.name ?? existing.name },
            },
          },
          tx,
        );

        return tx.product.findUniqueOrThrow({
          where: { id },
          include: productDetailInclude,
        });
      });

      res.status(200).json(serializeAdminProductDetail(product));
      void scheduleRevalidate([`product:${product.slug}`]);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/products/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.product.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();

        const refs = await tx.proformaItem.count({ where: { productId: id } });
        if (refs > 0) {
          throw conflict("Product is referenced by proforma items; hide it with onSite=false instead");
        }

        await tx.product.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "product.deleted",
            entityType: "product",
            entityId: id,
            meta: { slug: existing.slug, name: existing.name },
          },
          tx,
        );
        void scheduleRevalidate([`product:${existing.slug}`]);
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- variants

  router.post(
    "/products/:id/variants",
    validateBody(variantInput),
    async (req, res, next) => {
      try {
        const productId = param(req, "id");
        const body = req.body as z.infer<typeof variantInput>;

        const variant = await prisma.$transaction(async (tx) => {
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true },
          });
          if (!product) throw notFound();

          const variantId = newId();
          await tx.productVariant.create({
            data: {
              id: variantId,
              productId,
              variantKey: body.variantKey,
              name: body.name,
              group: body.group ?? null,
              description: body.description,
              features: body.features as Prisma.InputJsonValue,
              image: body.image ?? null,
              note: body.note ?? null,
              sortIndex: body.sortIndex,
              specGroups: {
                create: body.specGroups.map((group) => ({
                  id: newId(),
                  title: group.title ?? null,
                  sortIndex: group.sortIndex,
                  rows: {
                    create: group.rows.map((row) => ({
                      id: newId(),
                      label: row.label,
                      value: row.value,
                      sortIndex: row.sortIndex,
                    })),
                  },
                })),
              },
              specTables: {
                create: body.specTables.map((table) => ({
                  id: newId(),
                  title: table.title ?? null,
                  columns: table.columns as Prisma.InputJsonValue,
                  rows: table.rows as Prisma.InputJsonValue,
                  note: table.note ?? null,
                  sortIndex: table.sortIndex,
                })),
              },
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "variant.created",
              entityType: "variant",
              entityId: variantId,
              meta: { productId, variantKey: body.variantKey, name: body.name },
            },
            tx,
          );

          return tx.productVariant.findUniqueOrThrow({
            where: { id: variantId },
            include: variantDetailInclude,
          });
        });

        res.status(201).json(serializeVariant(variant));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch("/variants/:id", validateBody(variantPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof variantPatchSchema>;

      const variant = await prisma.$transaction(async (tx) => {
        const existing = await tx.productVariant.findUnique({
          where: { id },
          select: { id: true, productId: true, variantKey: true, name: true },
        });
        if (!existing) throw notFound();

        const data: Prisma.ProductVariantUncheckedUpdateInput = {};
        if (body.variantKey !== undefined) data.variantKey = body.variantKey;
        if (body.name !== undefined) data.name = body.name;
        if (body.group !== undefined) data.group = body.group;
        if (body.description !== undefined) data.description = body.description;
        if (body.features !== undefined) data.features = body.features as Prisma.InputJsonValue;
        if (body.image !== undefined) data.image = body.image;
        if (body.note !== undefined) data.note = body.note;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;

        await tx.productVariant.update({ where: { id }, data });

        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: id,
            meta: {
              productId: existing.productId,
              before: { variantKey: existing.variantKey, name: existing.name },
              after: { variantKey: body.variantKey ?? existing.variantKey, name: body.name ?? existing.name },
            },
          },
          tx,
        );

        return tx.productVariant.findUniqueOrThrow({
          where: { id },
          include: variantDetailInclude,
        });
      });

      res.status(200).json(serializeVariant(variant));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/variants/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.productVariant.findUnique({
          where: { id },
          select: { id: true, productId: true, variantKey: true, name: true },
        });
        if (!existing) throw notFound();

        const refs = await tx.proformaItem.count({ where: { variantId: id } });
        if (refs > 0) {
          throw conflict("Variant is referenced by proforma items");
        }

        await tx.productVariant.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "variant.deleted",
            entityType: "variant",
            entityId: id,
            meta: {
              productId: existing.productId,
              variantKey: existing.variantKey,
              name: existing.name,
            },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- spec groups + rows

  router.post(
    "/variants/:id/spec-groups",
    validateBody(specGroupInput),
    async (req, res, next) => {
      try {
        const variantId = param(req, "id");
        const body = req.body as z.infer<typeof specGroupInput>;

        const group = await prisma.$transaction(async (tx) => {
          const variant = await tx.productVariant.findUnique({
            where: { id: variantId },
            select: { id: true, productId: true },
          });
          if (!variant) throw notFound();

          const groupId = newId();
          await tx.variantSpecGroup.create({
            data: {
              id: groupId,
              variantId,
              title: body.title ?? null,
              sortIndex: body.sortIndex,
              rows: {
                create: body.rows.map((row) => ({
                  id: newId(),
                  label: row.label,
                  value: row.value,
                  sortIndex: row.sortIndex,
                })),
              },
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "variant.updated",
              entityType: "variant",
              entityId: variantId,
              meta: {
                productId: variant.productId,
                change: "spec_group.created",
                specGroupId: groupId,
              },
            },
            tx,
          );

          return tx.variantSpecGroup.findUniqueOrThrow({
            where: { id: groupId },
            include: { rows: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] } },
          });
        });

        res.status(201).json(serializeSpecGroup(group));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch("/spec-groups/:id", validateBody(specGroupPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof specGroupPatchSchema>;

      const group = await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecGroup.findUnique({
          where: { id },
          select: { id: true, variantId: true, variant: { select: { productId: true } } },
        });
        if (!existing) throw notFound();

        const data: Prisma.VariantSpecGroupUncheckedUpdateInput = {};
        if (body.title !== undefined) data.title = body.title;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        await tx.variantSpecGroup.update({ where: { id }, data });

        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.variantId,
            meta: {
              productId: existing.variant.productId,
              change: "spec_group.updated",
              specGroupId: id,
            },
          },
          tx,
        );

        return tx.variantSpecGroup.findUniqueOrThrow({
          where: { id },
          include: { rows: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] } },
        });
      });

      res.status(200).json(serializeSpecGroup(group));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/spec-groups/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecGroup.findUnique({
          where: { id },
          select: { id: true, variantId: true, variant: { select: { productId: true } } },
        });
        if (!existing) throw notFound();
        await tx.variantSpecGroup.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.variantId,
            meta: {
              productId: existing.variant.productId,
              change: "spec_group.deleted",
              specGroupId: id,
            },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/spec-groups/:id/rows",
    validateBody(specRowInput),
    async (req, res, next) => {
      try {
        const groupId = param(req, "id");
        const body = req.body as z.infer<typeof specRowInput>;

        const row = await prisma.$transaction(async (tx) => {
          const group = await tx.variantSpecGroup.findUnique({
            where: { id: groupId },
            select: { id: true, variantId: true, variant: { select: { productId: true } } },
          });
          if (!group) throw notFound();

          const rowId = newId();
          const created = await tx.variantSpecRow.create({
            data: {
              id: rowId,
              groupId,
              label: body.label,
              value: body.value,
              sortIndex: body.sortIndex,
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "variant.updated",
              entityType: "variant",
              entityId: group.variantId,
              meta: {
                productId: group.variant.productId,
                change: "spec_row.created",
                specGroupId: groupId,
                specRowId: rowId,
              },
            },
            tx,
          );

          return created;
        });

        res.status(201).json(serializeSpecRow(row));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch("/spec-rows/:id", validateBody(specRowPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof specRowPatchSchema>;

      const row = await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecRow.findUnique({
          where: { id },
          select: {
            id: true,
            groupId: true,
            group: {
              select: { variantId: true, variant: { select: { productId: true } } },
            },
          },
        });
        if (!existing) throw notFound();

        const data: Prisma.VariantSpecRowUncheckedUpdateInput = {};
        if (body.label !== undefined) data.label = body.label;
        if (body.value !== undefined) data.value = body.value;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        const updated = await tx.variantSpecRow.update({ where: { id }, data });

        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.group.variantId,
            meta: {
              productId: existing.group.variant.productId,
              change: "spec_row.updated",
              specGroupId: existing.groupId,
              specRowId: id,
            },
          },
          tx,
        );

        return updated;
      });

      res.status(200).json(serializeSpecRow(row));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/spec-rows/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecRow.findUnique({
          where: { id },
          select: {
            id: true,
            groupId: true,
            group: {
              select: { variantId: true, variant: { select: { productId: true } } },
            },
          },
        });
        if (!existing) throw notFound();
        await tx.variantSpecRow.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.group.variantId,
            meta: {
              productId: existing.group.variant.productId,
              change: "spec_row.deleted",
              specGroupId: existing.groupId,
              specRowId: id,
            },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- spec tables

  router.post(
    "/variants/:id/spec-tables",
    validateBody(specTableInput),
    async (req, res, next) => {
      try {
        const variantId = param(req, "id");
        const body = req.body as z.infer<typeof specTableInput>;

        const table = await prisma.$transaction(async (tx) => {
          const variant = await tx.productVariant.findUnique({
            where: { id: variantId },
            select: { id: true, productId: true },
          });
          if (!variant) throw notFound();

          const tableId = newId();
          const created = await tx.variantSpecTable.create({
            data: {
              id: tableId,
              variantId,
              title: body.title ?? null,
              columns: body.columns as Prisma.InputJsonValue,
              rows: body.rows as Prisma.InputJsonValue,
              note: body.note ?? null,
              sortIndex: body.sortIndex,
            },
          });

          await audit(
            {
              ...auditBase(req),
              action: "variant.updated",
              entityType: "variant",
              entityId: variantId,
              meta: {
                productId: variant.productId,
                change: "spec_table.created",
                specTableId: tableId,
              },
            },
            tx,
          );

          return created;
        });

        res.status(201).json(serializeSpecTable(table));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch("/spec-tables/:id", validateBody(specTablePatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof specTablePatchSchema>;

      const table = await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecTable.findUnique({
          where: { id },
          select: { id: true, variantId: true, variant: { select: { productId: true } } },
        });
        if (!existing) throw notFound();

        const data: Prisma.VariantSpecTableUncheckedUpdateInput = {};
        if (body.title !== undefined) data.title = body.title;
        if (body.columns !== undefined) data.columns = body.columns as Prisma.InputJsonValue;
        if (body.rows !== undefined) data.rows = body.rows as Prisma.InputJsonValue;
        if (body.note !== undefined) data.note = body.note;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        const updated = await tx.variantSpecTable.update({ where: { id }, data });

        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.variantId,
            meta: {
              productId: existing.variant.productId,
              change: "spec_table.updated",
              specTableId: id,
            },
          },
          tx,
        );

        return updated;
      });

      res.status(200).json(serializeSpecTable(table));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/spec-tables/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.variantSpecTable.findUnique({
          where: { id },
          select: { id: true, variantId: true, variant: { select: { productId: true } } },
        });
        if (!existing) throw notFound();
        await tx.variantSpecTable.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "variant.updated",
            entityType: "variant",
            entityId: existing.variantId,
            meta: {
              productId: existing.variant.productId,
              change: "spec_table.deleted",
              specTableId: id,
            },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- categories

  router.get("/categories", async (_req, res, next) => {
    try {
      const rows = await prisma.category.findMany({
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        include: categoryInclude,
      });
      res.status(200).json({ items: rows.map(serializeCategory) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/categories", validateBody(categoryCreateSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof categoryCreateSchema>;
      const derived = body.slug === undefined;
      const category = await withDerivedSlugRetry(derived, () =>
        prisma.$transaction(async (tx) => {
          const slug =
            body.slug ?? (await deriveUniqueSlug(tx, "category", body.name, 120, "category"));
          const id = newId();
          await tx.category.create({
            data: {
              id,
              slug,
              name: body.name,
              short: body.short,
              blurb: body.blurb,
              sortIndex: body.sortIndex,
            },
          });
          await audit(
            {
              ...auditBase(req),
              action: "category.created",
              entityType: "category",
              entityId: id,
              meta: { slug, name: body.name },
            },
            tx,
          );
          return tx.category.findUniqueOrThrow({ where: { id }, include: categoryInclude });
        }),
      );
      res.status(201).json(serializeCategory(category));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/categories/:id", validateBody(categoryPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof categoryPatchSchema>;

      const category = await prisma.$transaction(async (tx) => {
        const existing = await tx.category.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();

        const data: Prisma.CategoryUncheckedUpdateInput = {};
        if (body.slug !== undefined) data.slug = body.slug;
        if (body.name !== undefined) data.name = body.name;
        if (body.short !== undefined) data.short = body.short;
        if (body.blurb !== undefined) data.blurb = body.blurb;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        await tx.category.update({ where: { id }, data });

        if (body.slug !== undefined && body.slug !== existing.slug) {
          await upsertRedirect(
            tx,
            `/products?category=${existing.slug}`,
            `/products?category=${body.slug}`,
            301,
          );
        }

        await audit(
          {
            ...auditBase(req),
            action: "category.updated",
            entityType: "category",
            entityId: id,
            meta: {
              before: { slug: existing.slug, name: existing.name },
              after: { slug: body.slug ?? existing.slug, name: body.name ?? existing.name },
            },
          },
          tx,
        );

        return tx.category.findUniqueOrThrow({ where: { id }, include: categoryInclude });
      });

      res.status(200).json(serializeCategory(category));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/categories/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.category.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();
        const count = await tx.product.count({ where: { categoryId: id } });
        if (count > 0) {
          throw conflict("Category still has products; move or delete them first");
        }
        await tx.category.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "category.deleted",
            entityType: "category",
            entityId: id,
            meta: { slug: existing.slug, name: existing.name },
          },
          tx,
        );
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- industries

  router.get("/industries", async (_req, res, next) => {
    try {
      const rows = await prisma.industry.findMany({
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        include: industryInclude,
      });
      res.status(200).json({ items: rows.map(serializeIndustry) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/industries", validateBody(industryCreateSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof industryCreateSchema>;
      const derived = body.slug === undefined;
      const industry = await withDerivedSlugRetry(derived, () =>
        prisma.$transaction(async (tx) => {
          const productIds = await assertProductsExist(tx, body.productIds);
          const slug =
            body.slug ?? (await deriveUniqueSlug(tx, "industry", body.name, 120, "industry"));
          const id = newId();
          await tx.industry.create({
            data: {
              id,
              slug,
              name: body.name,
              description: body.description,
              image: body.image ?? null,
              sortIndex: body.sortIndex,
              industryProducts: {
                create: productIds.map((productId, sortIndex) => ({ productId, sortIndex })),
              },
            },
          });
          await audit(
            {
              ...auditBase(req),
              action: "industry.created",
              entityType: "industry",
              entityId: id,
              meta: { slug, name: body.name },
            },
            tx,
          );
          return tx.industry.findUniqueOrThrow({ where: { id }, include: industryInclude });
        }),
      );
      res.status(201).json(serializeIndustry(industry));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/industries/:id", validateBody(industryPatchSchema), async (req, res, next) => {
    try {
      const id = param(req, "id");
      const body = req.body as z.infer<typeof industryPatchSchema>;

      const industry = await prisma.$transaction(async (tx) => {
        const existing = await tx.industry.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();

        let productIds: string[] | undefined;
        if (body.productIds !== undefined) {
          productIds = await assertProductsExist(tx, body.productIds);
        }

        const data: Prisma.IndustryUncheckedUpdateInput = {};
        if (body.slug !== undefined) data.slug = body.slug;
        if (body.name !== undefined) data.name = body.name;
        if (body.description !== undefined) data.description = body.description;
        if (body.image !== undefined) data.image = body.image;
        if (body.sortIndex !== undefined) data.sortIndex = body.sortIndex;
        await tx.industry.update({ where: { id }, data });

        if (productIds !== undefined) {
          await tx.industryProduct.deleteMany({ where: { industryId: id } });
          if (productIds.length > 0) {
            await tx.industryProduct.createMany({
              data: productIds.map((productId, sortIndex) => ({ industryId: id, productId, sortIndex })),
            });
          }
        }

        await audit(
          {
            ...auditBase(req),
            action: "industry.updated",
            entityType: "industry",
            entityId: id,
            meta: {
              before: { slug: existing.slug, name: existing.name },
              after: { slug: body.slug ?? existing.slug, name: body.name ?? existing.name },
            },
          },
          tx,
        );

        return tx.industry.findUniqueOrThrow({ where: { id }, include: industryInclude });
      });

      res.status(200).json(serializeIndustry(industry));
    } catch (err) {
      next(err);
    }
  });

  router.delete("/industries/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      await prisma.$transaction(async (tx) => {
        const existing = await tx.industry.findUnique({
          where: { id },
          select: { id: true, slug: true, name: true },
        });
        if (!existing) throw notFound();
        await tx.industry.delete({ where: { id } });
        await audit(
          {
            ...auditBase(req),
            action: "industry.deleted",
            entityType: "industry",
            entityId: id,
            meta: { slug: existing.slug, name: existing.name },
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
