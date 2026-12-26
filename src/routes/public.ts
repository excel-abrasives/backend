import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { conflict, notFound, validationError } from "../lib/errors.js";
import { todayIstDate } from "../lib/dates.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { formatMoney } from "../lib/money.js";
import { escapeLike } from "../lib/search.js";
import { param } from "../lib/http.js";
import { hashToken } from "../lib/tokens.js";
import { newId } from "../lib/ulid.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import {
  productDetailInclude,
  serializeProductCard,
  serializeProductDetail,
} from "../services/catalogue.js";
import { sendEnquiryEmail, type EmailLogger } from "../services/email.js";
import { notifyPaymentClaimRaised } from "../services/notifications.js";
import { computePaid, formatQty } from "../services/proformas.js";
import { pushToUsers } from "../services/push.js";
import { getSettings } from "../services/settings.js";
import { verifyTurnstileToken, type TurnstileVerifyFn } from "../services/turnstile.js";
import { buildUpiUri, generateQrDataUrl } from "../services/upi.js";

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
    message: z.string().trim().min(1).max(4000),
    sourcePage: z.string().trim().max(255).optional(),
    turnstileToken: z.string().max(2048).optional(),
    website: z.string().max(255).optional(),
  })
  .strict();

function toNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

function emptyToNull(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

const claimSchema = z
  .object({
    name: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
    reference: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();

const payInclude = {
  customer: { select: { name: true } },
  payments: { select: { amount: true, status: true } },
} satisfies Prisma.ProformaInclude;

function amountDueFor(
  total: Prisma.Decimal,
  payments: Array<{ amount: Prisma.Decimal; status: string }>,
): Prisma.Decimal {
  let approved = new Prisma.Decimal(0);
  for (const payment of payments) {
    if (payment.status === "APPROVED") approved = approved.plus(payment.amount);
  }
  const due = new Prisma.Decimal(total).minus(approved);
  return due.gt(0) ? due : new Prisma.Decimal(0);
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
  // The payment page is dynamic (amount due / claims) and always no-store.
  router.use((req, res, next) => {
    if (req.path.startsWith("/pay/")) {
      res.setHeader("Cache-Control", "no-store");
    } else if (req.method === "GET" || req.method === "HEAD") {
      res.setHeader("Cache-Control", PUBLIC_CACHE_CONTROL);
    } else {
      res.setHeader("Cache-Control", "no-store");
    }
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
          addressLine1: str(contact.addressLine1),
          addressLine2: str(contact.addressLine2),
          region: str(contact.region),
          mapQuery: str(contact.mapQuery),
          gstin: str(company.gstin),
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

      const limit = parseLimit(parsed.limit);
      const cursor =
        parsed.cursor !== undefined ? decodeProductCursor(parsed.cursor) : undefined;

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
      const items = pageRows.map(serializeProductCard);
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last ? encodeCursor({ s: last.sortIndex, i: last.id }) : null;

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
        include: productDetailInclude,
      });
      if (!product) throw notFound();

      res.status(200).json(serializeProductDetail(product));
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
  const publicPayLimiter = limiters?.publicPay ?? passThrough;
  const payClaimsLimiter = limiters?.payClaims ?? passThrough;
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

  // ------------------------------------------------------------------ public payment page

  router.get("/pay/:shareToken", publicPayLimiter, async (req, res, next) => {
    try {
      const shareToken = param(req, "shareToken");
      const proforma = await prisma.proforma.findUnique({
        where: { shareToken },
        include: payInclude,
      });
      if (!proforma) throw notFound();

      const settings = await getSettings();
      const amountDue = amountDueFor(proforma.total, proforma.payments);
      const amountDueStr = formatMoney(amountDue);
      const paid = computePaid(proforma, proforma.payments);
      const claimPending = proforma.payments.some((payment) => payment.status === "CLAIMED");
      const canClaim =
        amountDue.gt(0) && proforma.status !== "CANCELLED" && !claimPending;
      const paymentPayable = proforma.status === "ISSUED" && amountDue.gt(0);
      const upiUri = paymentPayable
        ? buildUpiUri({
            upiVpa: settings.payment.upiVpa,
            payeeName: settings.payment.payeeName,
            amountDue: amountDueStr,
            piNo: proforma.piNo ?? "",
            upiNoteTemplate: settings.payment.upiNoteTemplate,
          })
        : null;
      const qrDataUrl = upiUri ? await generateQrDataUrl(upiUri) : null;

      res.status(200).json({
        companyName: settings.company.name || settings.company.legalName || "",
        piNo: proforma.piNo ?? "",
        customerName: proforma.customer.name,
        total: formatMoney(proforma.total),
        approvedPaid: paid.approvedTotal,
        amountDue: amountDueStr,
        paidStatus: paid.paidStatus,
        status: proforma.status,
        upiUri,
        qrDataUrl,
        canClaim,
        claimPending,
        updatedAt: proforma.updatedAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/pay/:shareToken/claims",
    payClaimsLimiter,
    validateBody(claimSchema),
    async (req, res, next) => {
      try {
        const shareToken = param(req, "shareToken");
        const body = req.body as z.infer<typeof claimSchema>;
        const ip = req.ip ?? null;

        // Turnstile: dev bypass when no key and no injected verifier; otherwise fail closed.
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

        const claimNotify = await prisma.$transaction(async (tx) => {
          const proforma = await tx.proforma.findUnique({
            where: { shareToken },
            include: { customer: { select: { name: true } } },
          });
          if (!proforma) throw notFound();

          // Serialise concurrent claims against the same PI.
          await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${proforma.id} FOR UPDATE`;

          const payments = await tx.payment.findMany({
            where: {
              proformaId: proforma.id,
              status: { in: ["APPROVED", "CLAIMED"] },
            },
            select: { amount: true, status: true },
          });
          const claimPending = payments.some((p) => p.status === "CLAIMED");
          const amountDue = amountDueFor(proforma.total, payments);

          if (claimPending) {
            throw conflict("A payment report is already awaiting confirmation");
          }
          if (proforma.status !== "ISSUED") {
            throw conflict("This proforma invoice cannot accept payment claims");
          }
          if (amountDue.lte(0)) {
            throw conflict("Nothing is due on this proforma invoice");
          }

          const created = await tx.payment.create({
            data: {
              id: newId(),
              proformaId: proforma.id,
              customerId: proforma.customerId,
              amount: amountDue,
              mode: "UPI",
              reference: body.reference ?? null,
              paidOn: todayIstDate(),
              source: "CUSTOMER_LINK",
              status: "CLAIMED",
              createdBy: null,
            },
          });

          await audit(
            {
              actorId: null,
              actorName: body.name ?? "Customer link",
              actorRole: null,
              action: "payment.claimed",
              entityType: "payment",
              entityId: created.id,
              meta: {
                proformaId: proforma.id,
                amount: formatMoney(amountDue),
                source: "CUSTOMER_LINK",
              },
              ip,
            },
            tx,
          );

          return notifyPaymentClaimRaised(tx, {
            proformaId: proforma.id,
            proformaCreatedBy: proforma.createdBy,
            piNo: proforma.piNo,
            paymentId: created.id,
            amount: formatMoney(amountDue),
          });
        });

        void pushToUsers(claimNotify.userIds, claimNotify.payload);

        res.setHeader("Cache-Control", "no-store");
        res.status(201).json({
          message: "Payment reported — awaiting confirmation from Excel Abrasives",
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/pay/:shareToken/pi", publicPayLimiter, async (req, res, next) => {
    try {
      const shareToken = param(req, "shareToken");
      const proforma = await prisma.proforma.findUnique({
        where: { shareToken },
        include: {
          customer: {
            select: {
              name: true,
              contacts: {
                orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
                take: 1,
                select: { name: true },
              },
              mobile: true,
              email: true,
              billingAddress: true,
              gstin: true,
              stateCode: true,
            },
          },
          items: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
        },
      });
      if (!proforma || proforma.status !== "ISSUED") throw notFound();

      const settings = await getSettings();
      const company = settings.company;
      const contact = settings.contact;

      res.status(200).json({
        company: {
          name: str(company.name),
          legalName: str(company.legalName),
          address: str(company.address),
          phone: str(contact.phone) || str(company.phone),
          email: str(contact.email) || str(company.email),
          gstin: str(company.gstin),
        },
        piNo: proforma.piNo ?? "",
        revisionNo: proforma.revisionNo,
        issuedAt: proforma.issuedAt ? proforma.issuedAt.toISOString() : null,
        status: proforma.status,
        customer: {
          name: proforma.customer.name,
          contactPerson: proforma.customer.contacts[0]?.name ?? null,
          mobile: proforma.customer.mobile,
          email: proforma.customer.email,
          billingAddress: proforma.customer.billingAddress,
          gstin: proforma.customer.gstin,
          stateCode: proforma.customer.stateCode,
        },
        items: proforma.items.map((item) => ({
          itemName: item.itemName,
          spec: item.spec,
          qty: formatQty(item.qty),
          unit: item.unit,
          rate: formatMoney(item.rate),
          taxPct: formatMoney(item.taxPct),
          lineTotal: formatMoney(item.lineTotal),
        })),
        subtotal: formatMoney(proforma.subtotal),
        discountTotal: formatMoney(proforma.discountTotal),
        taxTotal: formatMoney(proforma.taxTotal),
        total: formatMoney(proforma.total),
        notes: proforma.notes,
        terms: proforma.terms,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
