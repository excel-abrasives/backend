import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { notFound, validationError } from "../lib/errors.js";
import { hashToken } from "../lib/tokens.js";
import { newId } from "../lib/ulid.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { sendEnquiryEmail, type EmailLogger } from "../services/email.js";
import { verifyTurnstileToken, type TurnstileVerifyFn } from "../services/turnstile.js";

export const PUBLIC_CACHE_CONTROL =
  "public, max-age=0, s-maxage=300, stale-while-revalidate=600";

export interface PublicRouterOptions {
  turnstileVerify?: TurnstileVerifyFn;
}

const passThrough: RequestHandler = (_req, _res, next) => next();

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// ------------------------------------------------------------------ query schemas

const productsQuerySchema = z
  .object({
    category: z.string().optional(),
    q: z.string().optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

interface ProductCursor {
  s: number;
  i: string;
}

function encodeCursor(item: { sortIndex: number; id: string }): string {
  return Buffer.from(JSON.stringify({ s: item.sortIndex, i: item.id }), "utf8").toString(
    "base64url",
  );
}

function decodeCursor(raw: string): ProductCursor {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("bad base64url");
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("bad shape");
    }
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.s !== "number" ||
      !Number.isInteger(record.s) ||
      typeof record.i !== "string" ||
      record.i.length === 0
    ) {
      throw new Error("bad fields");
    }
    return { s: record.s, i: record.i };
  } catch {
    throw validationError("Validation failed", { cursor: "Invalid cursor" });
  }
}

const redirectsQuerySchema = z
  .object({
    path: z
      .string()
      .min(1)
      .max(255)
      .refine((value) => value.startsWith("/"), "Path must start with /"),
  })
  .strict();

// ------------------------------------------------------------------ enquiry schema

const enquirySchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    company: z.string().trim().max(160).optional(),
    phone: z.string().trim().min(3).max(20),
    email: z.string().trim().max(190).optional(),
    productId: z.string().trim().max(26).optional(),
    message: z.string().trim().min(1).max(5000),
    sourcePage: z.string().trim().max(255).optional(),
    turnstileToken: z.string().max(2048).optional(),
    website: z.string().max(255).optional(),
  })
  .strict();

function toNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

function emailLogger(req: Request): EmailLogger | undefined {
  const log = req.log;
  if (!log) return undefined;
  return {
    info: (obj, msg) => log.info(obj, msg),
    error: (obj, msg) => log.error(obj, msg),
  };
}

// ------------------------------------------------------------------ router

export function createPublicRouter(
  limiters: AppLimiters | null,
  options: PublicRouterOptions = {},
): Router {
  const router = Router();

  // Public GETs are cacheable; enquiry POST (and any other mutation) is never cached.
  router.use((req, res, next) => {
    if (req.method === "GET") res.setHeader("Cache-Control", PUBLIC_CACHE_CONTROL);
    else res.setHeader("Cache-Control", "no-store");
    next();
  });

  router.get("/site", async (_req, res, next) => {
    try {
      const rows = await prisma.setting.findMany({
        where: { key: { in: ["company", "contact", "socials", "analytics"] } },
      });
      const byKey = new Map(rows.map((row) => [row.key, row.value]));
      const company = asObject(byKey.get("company"));
      const contact = asObject(byKey.get("contact"));

      res.status(200).json({
        company: {
          name: str(company.name),
          legalName: str(company.legalName),
          tagline: str(company.tagline),
          description: str(company.description),
          address: str(company.address),
          phone: str(contact.phone),
          whatsapp: str(contact.whatsapp),
          email: str(contact.email) || str(company.email),
          hours: str(contact.hours),
          url: str(company.website),
        },
        socials: asObject(byKey.get("socials")),
        analytics: asObject(byKey.get("analytics")),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/categories", async (_req, res, next) => {
    try {
      const items = await prisma.category.findMany({
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        select: { id: true, slug: true, name: true, short: true, blurb: true, sortIndex: true },
      });
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get("/industries", async (_req, res, next) => {
    try {
      const rows = await prisma.industry.findMany({
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          image: true,
          sortIndex: true,
          industryProducts: {
            orderBy: [{ sortIndex: "asc" }, { productId: "asc" }],
            select: { product: { select: { slug: true, onSite: true } } },
          },
        },
      });
      const items = rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        image: row.image,
        sortIndex: row.sortIndex,
        productSlugs: row.industryProducts
          .filter((link) => link.product.onSite)
          .map((link) => link.product.slug),
      }));
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get("/products", async (req, res, next) => {
    try {
      const parsed = parseOrThrow(productsQuerySchema, req.query);

      const category = parsed.category?.trim() ? parsed.category.trim() : undefined;
      const q = parsed.q?.trim() ? parsed.q.trim() : undefined;
      if (q !== undefined && q.length > 100) {
        throw validationError("Validation failed", { q: "q must be at most 100 characters" });
      }

      let limit = 20;
      if (parsed.limit !== undefined) {
        if (!/^\d+$/.test(parsed.limit)) {
          throw validationError("Validation failed", {
            limit: "limit must be an integer between 1 and 100",
          });
        }
        const n = Number(parsed.limit);
        if (!Number.isInteger(n) || n < 1 || n > 100) {
          throw validationError("Validation failed", {
            limit: "limit must be an integer between 1 and 100",
          });
        }
        limit = n;
      }

      const cursor =
        parsed.cursor !== undefined ? decodeCursor(parsed.cursor) : undefined;

      const and: Prisma.ProductWhereInput[] = [];
      if (q !== undefined) {
        and.push({
          OR: [
            { name: { contains: q } },
            { tagline: { contains: q } },
            { slug: { contains: q } },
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
        onSite: true,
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
          category: { select: { slug: true, name: true, short: true } },
        },
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        tagline: row.tagline,
        summary: row.summary,
        image: row.image,
        imageTone: row.imageTone,
        category: {
          slug: row.category.slug,
          name: row.category.name,
          short: row.category.short,
        },
        sortIndex: row.sortIndex,
      }));
      const last = items[items.length - 1];
      const nextCursor = hasMore && last ? encodeCursor(last) : null;

      res.status(200).json({ items, nextCursor });
    } catch (err) {
      next(err);
    }
  });

  router.get("/products/:slug", async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (!slug) throw notFound();

      const product = await prisma.product.findFirst({
        where: { slug, onSite: true },
        include: {
          category: { select: { id: true, slug: true, name: true, short: true, blurb: true } },
          variants: {
            orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
            include: {
              specGroups: {
                orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
                include: {
                  rows: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
                },
              },
              specTables: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
            },
          },
          images: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
          industryProducts: {
            select: { industry: { select: { slug: true, name: true } } },
          },
        },
      });
      if (!product) throw notFound();

      const industries = product.industryProducts
        .map((link) => ({ slug: link.industry.slug, name: link.industry.name }))
        .sort((a, b) => {
          if (a.name < b.name) return -1;
          if (a.name > b.name) return 1;
          return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
        });

      res.status(200).json({
        id: product.id,
        slug: product.slug,
        name: product.name,
        tagline: product.tagline,
        summary: product.summary,
        intro: product.intro,
        highlights: product.highlights,
        facts: product.facts,
        applications: product.applications,
        image: product.image,
        imageTone: product.imageTone,
        altImage: product.altImage,
        closeNote: product.closeNote,
        seoTitle: product.seoTitle,
        seoDescription: product.seoDescription,
        sortIndex: product.sortIndex,
        updatedAt: product.updatedAt.toISOString(),
        category: {
          id: product.category.id,
          slug: product.category.slug,
          name: product.category.name,
          short: product.category.short,
          blurb: product.category.blurb,
        },
        variants: product.variants.map((variant) => ({
          id: variant.id,
          variantKey: variant.variantKey,
          name: variant.name,
          group: variant.group,
          description: variant.description,
          features: variant.features,
          image: variant.image,
          note: variant.note,
          sortIndex: variant.sortIndex,
          specGroups: variant.specGroups.map((group) => ({
            title: group.title,
            sortIndex: group.sortIndex,
            rows: group.rows.map((row) => ({
              label: row.label,
              value: row.value,
              sortIndex: row.sortIndex,
            })),
          })),
          specTables: variant.specTables.map((table) => ({
            title: table.title,
            columns: table.columns,
            rows: table.rows,
            note: table.note,
            sortIndex: table.sortIndex,
          })),
        })),
        images: product.images.map((image) => ({
          url: image.url,
          alt: image.alt,
          sortIndex: image.sortIndex,
        })),
        industries,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/pages/:slug", async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (!slug) throw notFound();
      const page = await prisma.page.findFirst({
        where: { slug, isPublished: true },
        select: {
          slug: true,
          title: true,
          body: true,
          seoTitle: true,
          seoDescription: true,
          updatedAt: true,
        },
      });
      if (!page) throw notFound();
      res.status(200).json({
        slug: page.slug,
        title: page.title,
        body: page.body,
        seoTitle: page.seoTitle,
        seoDescription: page.seoDescription,
        updatedAt: page.updatedAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/redirects", async (req, res, next) => {
    try {
      const query = parseOrThrow(redirectsQuerySchema, req.query);
      const redirect = await prisma.redirect.findUnique({
        where: { fromPath: query.path },
        select: { toPath: true, statusCode: true },
      });
      if (!redirect) throw notFound();
      res.status(200).json({ toPath: redirect.toPath, statusCode: redirect.statusCode });
    } catch (err) {
      next(err);
    }
  });

  const enquiriesLimiter = limiters?.publicEnquiries ?? passThrough;
  const injectedVerify = options.turnstileVerify;
  const configuredKey = (config.TURNSTILE_SECRET_KEY ?? "").trim();

  router.post(
    "/enquiries",
    enquiriesLimiter,
    validateBody(enquirySchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof enquirySchema>;

        // 1. Honeypot: silently accept and drop, no DB row, no email, no audit.
        if (body.website !== undefined && body.website.trim() !== "") {
          res.status(201).json({ id: null });
          return;
        }

        const ip = req.ip ?? null;

        // 2. Turnstile: dev bypass when no key and no injected verifier; otherwise fail closed.
        const verifyRequired = injectedVerify !== undefined || configuredKey !== "";
        if (verifyRequired) {
          const token =
            typeof body.turnstileToken === "string" && body.turnstileToken.trim() !== ""
              ? body.turnstileToken
              : null;
          if (!token) {
            throw validationError("Validation failed", {
              turnstileToken: "Verification failed",
            });
          }
          let ok = false;
          try {
            ok = injectedVerify
              ? await injectedVerify(token, ip)
              : await verifyTurnstileToken(token, ip);
          } catch {
            ok = false;
          }
          if (!ok) {
            throw validationError("Validation failed", {
              turnstileToken: "Verification failed",
            });
          }
        }

        const company = toNull(body.company);
        const sourcePage = toNull(body.sourcePage);
        const productId = toNull(body.productId);
        const email = toNull(body.email);
        if (email !== null && !z.string().email().safeParse(email).success) {
          throw validationError("Validation failed", { email: "Invalid email" });
        }

        // 3. productId may reference any existing product (public or hidden).
        let product: { name: string; slug: string } | null = null;
        if (productId !== null) {
          const found = await prisma.product.findUnique({
            where: { id: productId },
            select: { name: true, slug: true },
          });
          if (!found) {
            throw validationError("Validation failed", { productId: "Unknown product" });
          }
          product = found;
        }

        // 4. Store enquiry with HMAC-hashed IP (never the raw IP).
        const rawUserAgent = req.headers["user-agent"];
        const userAgent =
          typeof rawUserAgent === "string" && rawUserAgent !== ""
            ? rawUserAgent.slice(0, 255)
            : null;
        const ipHash = hashToken(ip ?? "unknown");

        const created = await prisma.enquiry.create({
          data: {
            id: newId(),
            name: body.name,
            company,
            phone: body.phone,
            email,
            productId,
            message: body.message,
            status: "NEW",
            sourcePage,
            ipHash,
            userAgent,
          },
          select: { id: true, createdAt: true },
        });

        // 5. Best-effort email alert; failure never loses the enquiry or changes the 201.
        try {
          const log = emailLogger(req);
          await sendEnquiryEmail(
            {
              id: created.id,
              name: body.name,
              company,
              phone: body.phone,
              email,
              product,
              message: body.message,
              sourcePage,
              createdAt: created.createdAt,
            },
            log ? { log } : {},
          );
        } catch (err) {
          const log = emailLogger(req);
          if (log) log.error({ err, enquiryId: created.id }, "enquiry email failed");
          else console.error("enquiry email failed", err);
        }

        res.status(201).json({ id: created.id });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
