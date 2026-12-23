import type { NextFunction, Request, Response } from "express";
import { prisma } from "../db.js";
import { forbidden, passwordChangeRequired, unauthenticated } from "../lib/errors.js";
import { effectivePermissions, type Permission } from "../lib/permissions.js";
import { hashToken } from "../lib/tokens.js";
import { verifyAccessToken } from "../services/auth.js";
import type { AuthContext } from "../types.js";

async function sessionAuth(req: Request): Promise<AuthContext | null> {
  const token = req.cookies?.ea_session;
  if (typeof token !== "string" || !token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
    return null;
  }
  return {
    user: session.user,
    permissions: effectivePermissions(session.user),
    method: "session",
    sessionId: session.id,
  };
}

async function bearerAuth(req: Request): Promise<AuthContext | null> {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const claims = verifyAccessToken(header.slice(7).trim());
  if (!claims) return null;
  const user = await prisma.user.findUnique({ where: { id: claims.sub } });
  if (!user || !user.isActive) return null;
  return {
    user,
    permissions: effectivePermissions(user),
    method: "bearer",
  };
}

/** Paths a user with a temporary password may still use (D-56). */
function allowedWhilePasswordChangeRequired(req: Request): boolean {
  const method = req.method.toUpperCase();
  const rawPath = (req.originalUrl ?? req.url).split("?")[0] ?? "";
  const path = rawPath.startsWith("/api/v1")
    ? rawPath.slice("/api/v1".length)
    : `${req.baseUrl}${req.path}`;
  if (method === "GET" && path === "/auth/me") return true;
  if (method === "POST") {
    return (
      path === "/auth/change-password" ||
      path === "/auth/logout" ||
      path === "/auth/app/refresh"
    );
  }
  return false;
}

/**
 * Resolve the caller from the portal cookie or Android Bearer JWT.
 * `allowBearer=false` restricts to cookie sessions (portal-only routes).
 */
export function authenticate(options: { allowBearer?: boolean } = {}) {
  const { allowBearer = true } = options;
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = (await sessionAuth(req)) ?? (allowBearer ? await bearerAuth(req) : null);
      if (!ctx) return next(unauthenticated());
      if (ctx.user.mustChangePassword && !allowedWhilePasswordChangeRequired(req)) {
        return next(passwordChangeRequired());
      }
      req.auth = ctx;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) return next(unauthenticated());
    if (!req.auth.permissions.includes(permission)) {
      return next(forbidden(`Missing permission: ${permission}`));
    }
    next();
  };
}
