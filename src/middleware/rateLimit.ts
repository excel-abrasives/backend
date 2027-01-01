import { createHash } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { config } from "../config.js";
import { normalizePhoneForMatch } from "../lib/mobile.js";

export interface LimitOptions {
  windowMs: number;
  limit: number;
  message: string;
  /** Custom key generator; omit for the default IP key (supports IPv6 subnets). */
  keyGenerator?: (req: Request) => string;
  /** Do not count successful (2xx/3xx) responses toward the limit. */
  skipSuccessfulRequests?: boolean;
}

/** Contract-shaped limiter factory. Each call creates its own in-memory store. */
export function createLimiter(opts: LimitOptions): RequestHandler {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: true,
    legacyHeaders: false,
    ...(opts.keyGenerator ? { keyGenerator: opts.keyGenerator } : {}),
    ...(opts.skipSuccessfulRequests ? { skipSuccessfulRequests: true } : {}),
    handler: (_req: Request, res: Response, _next: NextFunction, options) => {
      const status = options.statusCode;
      res.status(status).json({
        error: { code: "RATE_LIMITED", message: opts.message },
      });
    },
  });
}

/** IP key generator using express-rate-limit's IPv6-safe helper. */
export function ipKey(req: Request): string {
  return ipKeyGenerator(req.ip ?? "unknown");
}

/** Per-account failed-attempt key: sha256 of the normalised email or phone, never the raw value. */
export function accountKey(kind: "email" | "phone"): (req: Request) => string {
  return (req: Request) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = kind === "email" ? body.email : body.phone;
    const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : `missing-${kind}`;
    return `${kind}:${createHash("sha256").update(normalized).digest("hex")}`;
  };
}

/**
 * Portal per-account failed-attempt key: reads `identifier` (or legacy `email`),
 * hashes email case-insensitively or the normalised phone so phone formatting
 * variants share one bucket.
 */
export function portalAccountKey(req: Request): string {
  const body =
    req.body !== null && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  const raw = body.identifier ?? body.email;
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed === "") {
    return `missing:${createHash("sha256").update("missing").digest("hex")}`;
  }
  if (trimmed.includes("@")) {
    const normalized = trimmed.toLowerCase();
    return `email:${createHash("sha256").update(normalized).digest("hex")}`;
  }
  const normalized = normalizePhoneForMatch(trimmed);
  return `phone:${createHash("sha256").update(normalized).digest("hex")}`;
}

export interface RateLimitConfig {
  portalLoginPerMin: number;
  appLoginPerMin: number;
  accountFailedLimit: number;
  refreshPerMin: number;
  globalPerMin: number;
  enquiriesPerHour: number;
  payPerMin: number;
  claimsPerHour: number;
  uploadsPerMin: number;
  changePasswordPerMin: number;
  cronPerMin: number;
}

export interface AppLimiters {
  portalLogin: RequestHandler;
  appLogin: RequestHandler;
  portalAccount: RequestHandler;
  appAccount: RequestHandler;
  appRefresh: RequestHandler;
  global: RequestHandler;
  publicEnquiries: RequestHandler;
  publicPay: RequestHandler;
  payClaims: RequestHandler;
  uploads: RequestHandler;
  changePassword: RequestHandler;
  cron: RequestHandler;
}

export function defaultRateLimits(): RateLimitConfig {
  return {
    portalLoginPerMin: 10,
    appLoginPerMin: 10,
    accountFailedLimit: 5,
    refreshPerMin: 60,
    globalPerMin: config.GLOBAL_RATE_LIMIT_PER_MIN,
    enquiriesPerHour: 5,
    payPerMin: 30,
    claimsPerHour: 5,
    uploadsPerMin: 60,
    changePasswordPerMin: 10,
    cronPerMin: 30,
  };
}

const LOGIN_MSG = "Too many login attempts. Try again later.";
const ACCOUNT_MSG = "Too many failed login attempts. Try again later.";
const REFRESH_MSG = "Too many requests. Try again later.";
const GLOBAL_MSG = "Too many requests. Try again later.";
const ENQUIRY_MSG = "Too many enquiries. Try again later.";
const PAY_MSG = "Too many requests. Try again later.";
const CLAIMS_MSG = "Too many payment reports. Try again later.";
const UPLOAD_MSG = "Too many uploads. Try again later.";
const CHANGE_PASSWORD_MSG = "Too many password change attempts. Try again later.";

export function buildLimiters(cfg: RateLimitConfig): AppLimiters {
  return {
    portalLogin: createLimiter({
      windowMs: 60_000,
      limit: cfg.portalLoginPerMin,
      message: LOGIN_MSG,
      keyGenerator: ipKey,
    }),
    appLogin: createLimiter({
      windowMs: 60_000,
      limit: cfg.appLoginPerMin,
      message: LOGIN_MSG,
      keyGenerator: ipKey,
    }),
    portalAccount: createLimiter({
      windowMs: 15 * 60_000,
      limit: cfg.accountFailedLimit,
      message: ACCOUNT_MSG,
      keyGenerator: portalAccountKey,
      skipSuccessfulRequests: true,
    }),
    appAccount: createLimiter({
      windowMs: 15 * 60_000,
      limit: cfg.accountFailedLimit,
      message: ACCOUNT_MSG,
      keyGenerator: accountKey("phone"),
      skipSuccessfulRequests: true,
    }),
    appRefresh: createLimiter({
      windowMs: 60_000,
      limit: cfg.refreshPerMin,
      message: REFRESH_MSG,
      keyGenerator: ipKey,
    }),
    global: createLimiter({
      windowMs: 60_000,
      limit: cfg.globalPerMin,
      message: GLOBAL_MSG,
      keyGenerator: ipKey,
    }),
    publicEnquiries: createLimiter({
      windowMs: 60 * 60_000,
      limit: cfg.enquiriesPerHour,
      message: ENQUIRY_MSG,
      keyGenerator: ipKey,
    }),
    publicPay: createLimiter({
      windowMs: 60_000,
      limit: cfg.payPerMin,
      message: PAY_MSG,
      keyGenerator: ipKey,
    }),
    payClaims: createLimiter({
      windowMs: 60 * 60_000,
      limit: cfg.claimsPerHour,
      message: CLAIMS_MSG,
      keyGenerator: ipKey,
    }),
    uploads: createLimiter({
      windowMs: 60_000,
      limit: cfg.uploadsPerMin,
      message: UPLOAD_MSG,
      keyGenerator: (req: Request) => `user:${req.auth?.user.id ?? ipKey(req)}`,
    }),
    changePassword: createLimiter({
      windowMs: 60_000,
      limit: cfg.changePasswordPerMin,
      message: CHANGE_PASSWORD_MSG,
      keyGenerator: ipKey,
    }),
    cron: createLimiter({
      windowMs: 60_000,
      limit: cfg.cronPerMin,
      message: GLOBAL_MSG,
      keyGenerator: ipKey,
    }),
  };
}

export type RateLimitMode = "default" | "off" | Partial<RateLimitConfig>;

/** Resolve the per-app limiter set. `"off"` returns null (no limiter middleware attached). */
export function resolveLimiters(mode: RateLimitMode | undefined): AppLimiters | null {
  if (mode === "off") return null;
  if (mode === undefined || mode === "default") return buildLimiters(defaultRateLimits());
  return buildLimiters({ ...defaultRateLimits(), ...mode });
}
