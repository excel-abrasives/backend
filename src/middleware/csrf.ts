import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { forbidden } from "../lib/errors.js";
import { verifyAccessToken } from "../services/auth.js";

/**
 * CSRF defence for cookie-session portal mutations:
 * requires `X-Requested-With: fetch` and `Origin` matching APP_ORIGIN.
 *
 * Exempt:
 *  - safe methods (GET/HEAD/OPTIONS)
 *  - public, cron and Android app routes
 *  - Bearer-only requests: NO ea_session cookie AND the Bearer token verifies.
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

  // Logout with no session cookie: the request carries only credentials it presents
  // itself (body refreshToken) — there is no ambient cookie credential to forge, and
  // Android logs out with an expired/absent access token (no Origin header).
  if (path === "/auth/logout" && !hasSessionCookie) return next();

  if (!hasSessionCookie) {
    const header = req.headers.authorization;
    if (typeof header === "string" && header.startsWith("Bearer ")) {
      const claims = verifyAccessToken(header.slice(7).trim());
      if (claims) return next();
    }
  }

  const xrw = req.headers["x-requested-with"];
  const origin = req.headers.origin;
  if (xrw === "fetch" && origin === config.APP_ORIGIN) return next();

  next(forbidden("CSRF check failed: X-Requested-With and Origin headers are required"));
}
