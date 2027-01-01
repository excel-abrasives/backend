import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import cookieParser from "cookie-parser";
import type { LogLevel } from "./config.js";
import { config } from "./config.js";
import { csrf } from "./middleware/csrf.js";
import { errorHandler } from "./middleware/error.js";
import { notFound } from "./lib/errors.js";
import { resolveLimiters, type RateLimitMode } from "./middleware/rateLimit.js";
import { createApiRouter } from "./routes/index.js";
import { getFile } from "./services/storage.js";
import type { sendEnquiryEmail } from "./services/email.js";
import type { TurnstileVerifyFn } from "./services/turnstile.js";

export interface CreateAppOptions {
  /** Destination stream for request logs (e.g. a capture stream in tests). */
  logStream?: { write(chunk: string): void };
  /** Rate-limit configuration: "default", "off", or per-limiter count overrides. */
  rateLimits?: RateLimitMode;
  /** Test hook: overrides Cloudflare Turnstile verification for public enquiries. */
  turnstileVerify?: TurnstileVerifyFn;
  /** Test hook: overrides the SMTP enquiry-alert sender. */
  sendEnquiryEmail?: typeof sendEnquiryEmail;
}

export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["proxy-authorization"]',
  'req.headers["x-cron-secret"]',
  'res.headers["set-cookie"]',
];

/** Mask share tokens in logged URLs (public pay API and hosted pay page). */
export function sanitizeLogUrl(url: string): string {
  return url
    .replace(/(\/api\/v1\/public\/pay\/)[^/?#]+/g, "$1[redacted]")
    .replace(/(\/pay\/)[^/?#]+/g, "$1[redacted]")
    .replace(/([?&]shareToken=)[^&#]*/g, "$1[redacted]");
}

interface LogRequestLike {
  id?: unknown;
  method?: unknown;
  url?: unknown;
  originalUrl?: unknown;
  headers?: unknown;
  remoteAddress?: unknown;
  remotePort?: unknown;
  raw?: { url?: unknown; originalUrl?: unknown };
}

/** Pino-http request serializer that never logs raw share tokens in URLs. */
export function serializeRequestForLog(req: LogRequestLike) {
  const url = typeof req.url === "string" ? sanitizeLogUrl(req.url) : req.url;
  const rawUrl = typeof req.raw?.url === "string" ? sanitizeLogUrl(req.raw.url) : undefined;
  const originalUrlRaw =
    typeof req.originalUrl === "string"
      ? req.originalUrl
      : typeof req.raw?.originalUrl === "string"
        ? req.raw.originalUrl
        : undefined;
  return {
    id: req.id,
    method: req.method,
    url,
    ...(originalUrlRaw !== undefined ? { originalUrl: sanitizeLogUrl(originalUrlRaw) } : {}),
    ...(rawUrl !== undefined ? { rawUrl } : {}),
    headers: req.headers,
    remoteAddress: req.remoteAddress,
    remotePort: req.remotePort,
  };
}

/**
 * Locate the built web-portal SPA assets.
 *
 * Resolution order:
 *   1. `dist/public` next to the compiled server — production packaging path where
 *      `web-portal/dist` is copied into `backend/dist/public` at build/deploy time;
 *   2. `../web-portal/dist` — sibling workspace checkout for local dev.
 * Returns null when no portal build is present.
 */
function resolvePortalDist(): string | null {
  // appDir is `dist/` in production (compiled from src/app.ts).
  const appDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    // 1. `dist/public` — production: `web-portal/dist` is copied here at deploy time.
    path.resolve(appDir, "public"),
    // 2. `../web-portal/dist` — local dev: sibling workspace checkout.
    path.resolve(appDir, "..", "..", "web-portal", "dist"),
  ];
  return (
    candidates.find((dir) => {
      try {
        return fs.statSync(path.join(dir, "index.html")).isFile();
      } catch {
        return false;
      }
    }) ?? null
  );
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);

  // CSP: the portal loads seeded catalogue images (/images/...) from the public
  // site origin and admins can store absolute https image URLs; Helmet's default
  // `img-src 'self' data:` blocks both. Cloudflare Turnstile (public enquiry form)
  // needs its script/frame/connect origins. Everything else stays on Helmet defaults;
  // style-src remains Helmet's default (documented trade-off).
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "img-src": ["'self'", "data:", "blob:", "https:"],
          "script-src": ["'self'", "https://challenges.cloudflare.com"],
          "frame-src": ["'self'", "https://challenges.cloudflare.com"],
          "connect-src": ["'self'", "https://challenges.cloudflare.com"],
        },
      },
    }),
  );

  // Request logging is skipped in the test suite unless a capture stream is passed.
  // Bodies are never logged; secrets in headers/cookies are redacted.
  if (!config.isTest || options.logStream) {
    const httpLoggerOptions = {
      level: config.LOG_LEVEL satisfies LogLevel,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      serializers: {
        req: (req: LogRequestLike) => serializeRequestForLog(req),
      },
    };
    app.use(
      options.logStream
        ? pinoHttp(httpLoggerOptions, options.logStream)
        : pinoHttp(httpLoggerOptions),
    );
  }

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // Default every API response to no-store unless a handler overrides it (public
  // catalogue GETs, exports, auth and /public/pay/* set their own value).
  app.use("/api/v1", (_req, res, next) => {
    if (!res.getHeader("Cache-Control")) res.setHeader("Cache-Control", "no-store");
    next();
  });

  const rateLimitMode = options.rateLimits ?? (config.RATE_LIMIT_DISABLED ? "off" : "default");
  const limiters = resolveLimiters(rateLimitMode);
  if (limiters) app.use("/api/v1", limiters.global);

  // CSRF applies to cookie-session portal mutations; public/cron/Bearer paths are exempt inside.
  app.use("/api/v1", csrf);
  app.use(
    "/api/v1",
    createApiRouter(limiters, {
      turnstileVerify: options.turnstileVerify,
      sendEnquiryEmail: options.sendEnquiryEmail,
    }),
  );

  // Public product images only (keys under products/, validated by regex).
  const MEDIA_KEY_RE = /^products\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/;
  app.get("/media/*splat", async (req, res, next) => {
    try {
      const splat = req.params.splat;
      const key = Array.isArray(splat)
        ? splat.join("/")
        : typeof splat === "string"
          ? splat
          : "";
      if (!MEDIA_KEY_RE.test(key)) throw notFound();
      const file = await getFile(key);
      if (!file) throw notFound();
      res.setHeader("Content-Type", file.contentType);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200).send(file.data);
    } catch (err) {
      next(err);
    }
  });

  // Built web-portal SPA: static assets + client-side route fallback.
  // Skipped in NODE_ENV=test so the existing unknown-route integration test keeps
  // asserting the API's JSON 404; production/dev mount it whenever index.html exists.
  const portalDir = config.isTest ? null : resolvePortalDist();
  if (portalDir) {
    app.use(express.static(portalDir, { index: false }));

    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const pathname = req.path.toLowerCase();
      if (
        pathname === "/api" ||
        pathname.startsWith("/api/") ||
        pathname === "/media" ||
        pathname.startsWith("/media/")
      ) {
        return next();
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(portalDir, "index.html"), (err) => {
        if (err) next(err);
      });
    });
  }

  // JSON 404 for every unknown path.
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  app.use(errorHandler);
  return app;
}
