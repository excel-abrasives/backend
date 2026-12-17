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
import type { TurnstileVerifyFn } from "./services/turnstile.js";

export interface CreateAppOptions {
  /** Destination stream for request logs (e.g. a capture stream in tests). */
  logStream?: { write(chunk: string): void };
  /** Rate-limit configuration: "default", "off", or per-limiter count overrides. */
  rateLimits?: RateLimitMode;
  /** Test hook: overrides Cloudflare Turnstile verification for public enquiries. */
  turnstileVerify?: TurnstileVerifyFn;
}

export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["proxy-authorization"]',
  'req.headers["x-cron-secret"]',
  'res.headers["set-cookie"]',
];

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);

  app.use(helmet());

  // Request logging is skipped in the test suite unless a capture stream is passed.
  // Bodies are never logged; secrets in headers/cookies are redacted.
  if (!config.isTest || options.logStream) {
    const httpLoggerOptions = {
      level: config.LOG_LEVEL satisfies LogLevel,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    };
    app.use(
      options.logStream
        ? pinoHttp(httpLoggerOptions, options.logStream)
        : pinoHttp(httpLoggerOptions),
    );
  }

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  const rateLimitMode = options.rateLimits ?? (config.RATE_LIMIT_DISABLED ? "off" : "default");
  const limiters = resolveLimiters(rateLimitMode);
  if (limiters) app.use("/api/v1", limiters.global);

  // CSRF applies to cookie-session portal mutations; public/cron/Bearer paths are exempt inside.
  app.use("/api/v1", csrf);
  app.use("/api/v1", createApiRouter(limiters, { turnstileVerify: options.turnstileVerify }));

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

  // JSON 404 for every unknown path.
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  app.use(errorHandler);
  return app;
}
