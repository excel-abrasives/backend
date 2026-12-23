import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { forbidden } from "../lib/errors.js";

/**
 * CSRF defence for cookie-session portal mutations:
 * requires `X-Requested-With: fetch` and `Origin` matching APP_ORIGIN.
 *
 * Exempt:
 *  - safe methods (GET/HEAD/OPTIONS)
 *  - public, cron and Android app routes
 *  - requests with NO ea_session cookie: they carry no ambient credential
 *    (a cross-site page cannot attach an Authorization header without a CORS
 *    preflight), so CSRF is skipped and `authenticate()` decides 401 vs allow.
 *
 * If an ea_session cookie is present the CSRF headers are always required,
 * regardless of any Authorization header (the browser would attach the cookie).
 */
export function csrf(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();

  const path = req.path;
  if (path.startsWith("/public/") || path.startsWith("/cron/") || path.startsWith("/auth/app/")) {
    return next();
  }

  const hasSessionCookie = typeof req.cookies?.ea_session === "string" && req.cookies.ea_session !== "";

  if (!hasSessionCookie) {
    // Logout with no cookie: no ambient credential to forge (body refreshToken only).
    if (path === "/auth/logout") return next();
    // Android Bearer requests carry no cookie; any Bearer value (valid, expired
    // or garbage) skips CSRF so authenticate() returns 401 vs allow. All other
    // cookie-less mutations (e.g. login, unknown routes) keep the CSRF check.
    const header = req.headers.authorization;
    if (typeof header === "string" && header.startsWith("Bearer ")) return next();
  }

  const xrw = req.headers["x-requested-with"];
  const origin = req.headers.origin;
  if (xrw === "fetch" && origin === config.APP_ORIGIN) return next();

  next(forbidden("CSRF check failed: X-Requested-With and Origin headers are required"));
}
