import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { unauthenticated, validationError } from "../lib/errors.js";
import { effectivePermissions } from "../lib/permissions.js";
import { authenticate } from "../middleware/auth.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { passThrough } from "../middleware/upload.js";
import { parseOrThrow, validateBody } from "../middleware/validate.js";
import {
  changePassword,
  loadLiveSession,
  loginApp,
  loginPortal,
  refreshAppTokens,
  revokeRefreshToken,
  revokeSessionByToken,
  SESSION_TTL_MS,
  serializeUser,
  type DeviceInput,
} from "../services/auth.js";

const COOKIE_NAME = "ea_session";
const MAX_PASSWORD_BYTES = 72;

function passwordBytesOk(value: string): boolean {
  return Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES;
}

const passwordField = z
  .string()
  .min(1)
  .refine(passwordBytesOk, `password must be at most ${MAX_PASSWORD_BYTES} bytes (UTF-8)`);

const emailStringSchema = z.string().email();

const portalIdentifierSchema = z
  .string()
  .transform((value) => value.trim())
  .superRefine((value, ctx) => {
    if (value === "") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Identifier is required" });
      return;
    }
    if (value.includes("@")) {
      if (value.length > 190 || !emailStringSchema.safeParse(value).success) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid email" });
      }
    } else if (value.length < 3 || value.length > 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Mobile must be 3-32 characters",
      });
    }
  });

const loginSchema = z
  .object({
    identifier: portalIdentifierSchema.optional(),
    email: z.string().trim().email().optional(),
    password: passwordField,
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasIdentifier = value.identifier !== undefined;
    const hasEmail = value.email !== undefined;
    if (hasIdentifier === hasEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identifier"],
        message: "Provide exactly one of identifier or email",
      });
    }
  });

const deviceSchema = z
  .object({
    deviceId: z.string().trim().min(1).max(120),
    platform: z.literal("ANDROID"),
    fcmToken: z.string().trim().min(1).max(255).optional(),
    appVersion: z.string().trim().max(40).optional(),
  })
  .strict();

const appLoginSchema = z
  .object({
    phone: z.string().trim().min(3).max(20),
    password: passwordField,
    device: deviceSchema,
  })
  .strict();

const refreshSchema = z.object({ refreshToken: z.string().min(1) }).strict();

const logoutSchema = z.object({ refreshToken: z.string().min(1).optional() }).strict();

const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1)
      .refine(passwordBytesOk, `currentPassword must be at most ${MAX_PASSWORD_BYTES} bytes (UTF-8)`),
    newPassword: z
      .string()
      .min(8, "newPassword must be at least 8 characters")
      .refine(passwordBytesOk, `newPassword must be at most ${MAX_PASSWORD_BYTES} bytes (UTF-8)`),
  })
  .strict();

function clientIp(req: Request): string | null {
  return req.ip ?? null;
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: config.cookieSecure,
  };
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, { ...sessionCookieOptions(), maxAge: SESSION_TTL_MS });
}

function clearSessionCookie(res: Response): void {
  res.cookie(COOKIE_NAME, "", { ...sessionCookieOptions(), maxAge: 0 });
}

/** Strict logout body: absent/empty body is allowed; any provided body must match the schema. */
function parseLogoutBody(req: Request): z.infer<typeof logoutSchema> {
  const raw = req.body as unknown;
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw validationError("Validation failed", { _root: "Expected a JSON object" });
  }
  if (Object.keys(raw as Record<string, unknown>).length === 0) return {};
  return parseOrThrow(logoutSchema, raw);
}

export function createAuthRouter(limiters: AppLimiters | null): Router {
  const authRouter = Router();

  // Never cache auth responses.
  authRouter.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const portalAccountLimiter = limiters?.portalAccount ?? passThrough;
  const portalLoginLimiter = limiters?.portalLogin ?? passThrough;
  const appAccountLimiter = limiters?.appAccount ?? passThrough;
  const appLoginLimiter = limiters?.appLogin ?? passThrough;
  const appRefreshLimiter = limiters?.appRefresh ?? passThrough;
  const changePasswordLimiter = limiters?.changePassword ?? passThrough;

  authRouter.post(
    "/login",
    portalLoginLimiter,
    portalAccountLimiter,
    validateBody(loginSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof loginSchema>;
        const result = await loginPortal({
          identifier: body.identifier ?? body.email ?? "",
          password: body.password,
          ip: clientIp(req),
          userAgent: req.headers["user-agent"] ?? null,
        });
        setSessionCookie(res, result.token);
        res.status(200).json({ user: result.user, permissions: result.permissions });
      } catch (err) {
        next(err);
      }
    },
  );

  authRouter.get("/me", async (req, res, next) => {
    try {
      const token = req.cookies?.[COOKIE_NAME];
      if (typeof token !== "string" || !token) throw unauthenticated();
      const session = await loadLiveSession(token);
      if (!session) throw unauthenticated();
      res.status(200).json({
        user: serializeUser(session.user),
        permissions: effectivePermissions(session.user),
      });
    } catch (err) {
      next(err);
    }
  });

  authRouter.post(
    "/app/login",
    appLoginLimiter,
    appAccountLimiter,
    validateBody(appLoginSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof appLoginSchema>;
        const device: DeviceInput = {
          deviceId: body.device.deviceId,
          platform: body.device.platform,
          ...(body.device.fcmToken !== undefined ? { fcmToken: body.device.fcmToken } : {}),
          ...(body.device.appVersion !== undefined ? { appVersion: body.device.appVersion } : {}),
        };
        const result = await loginApp({
          phone: body.phone,
          password: body.password,
          device,
          ip: clientIp(req),
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  authRouter.post(
    "/app/refresh",
    appRefreshLimiter,
    validateBody(refreshSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof refreshSchema>;
        const result = await refreshAppTokens(body.refreshToken);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  authRouter.post("/logout", async (req, res, next) => {
    try {
      const parsedBody = parseLogoutBody(req);
      const token = req.cookies?.[COOKIE_NAME];

      // Revoke the presented cookie session (possession is sufficient).
      if (typeof token === "string" && token) {
        await revokeSessionByToken(token);
      }

      // Revoke a presented refresh token by possession, even when the Bearer token is
      // expired/invalid. If a valid Bearer is present, behaviour is the same.
      if (parsedBody.refreshToken) {
        await revokeRefreshToken(parsedBody.refreshToken);
      }

      clearSessionCookie(res);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  authRouter.post(
    "/change-password",
    authenticate(),
    changePasswordLimiter,
    validateBody(changePasswordSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof changePasswordSchema>;
        const auth = req.auth!;
        await changePassword({
          userId: auth.user.id,
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
          keepSessionId: auth.sessionId,
          ip: clientIp(req),
        });
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  return authRouter;
}
