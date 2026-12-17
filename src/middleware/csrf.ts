import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { forbidden } from "../lib/errors.js";

/**
 * CSRF defence for cookie-session portal mutations:
 * requires `X-Requested-With: fetch` and `Origin` matching APP_ORIGIN.
 * Safe methods, public routes, cron routes and Android Bearer routes are exempt.
 */
export function csrf(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();

  const path = req.path;
  if (path.startsWith("/public/") || path.startsWith("/cron/") || path.startsWith("/auth/app/")) {
    return next();
  }
  // Android app uses Bearer tokens, not cookies, so CSRF does not apply.
  if (typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")) {
    return next();
  }

  const xrw = req.headers["x-requested-with"];
  const origin = req.headers.origin;
  if (xrw === "fetch" && origin === config.APP_ORIGIN) return next();

  next(forbidden("CSRF check failed: X-Requested-With and Origin headers are required"));
}
