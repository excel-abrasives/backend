import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { unauthenticated } from "../lib/errors.js";
import { effectivePermissions } from "../lib/permissions.js";
import { hashToken } from "../lib/tokens.js";
import { authenticate } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { prisma } from "../db.js";
import {
  changePassword,
  loginApp,
  loginPortal,
  refreshAppTokens,
  revokeRefreshToken,
  revokeSessionByToken,
  SESSION_TTL_MS,
  serializeUser,
  verifyAccessToken,
  type DeviceInput,
} from "../services/auth.js";

export const authRouter = Router();

const COOKIE_NAME = "ea_session";

// Login rate limit: 10/min/IP, contract-shaped 429.
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      error: { code: "RATE_LIMITED", message: "Too many login attempts. Try again later." },
    });
  },
});

const loginSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  })
  .strict();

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
    password: z.string().min(1),
    device: deviceSchema,
  })
  .strict();

const refreshSchema = z.object({ refreshToken: z.string().min(1) }).strict();

const logoutSchema = z.object({ refreshToken: z.string().min(1).optional() }).strict();

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8, "newPassword must be at least 8 characters"),
  })
  .strict();

function clientIp(req: Request): string | null {
  return req.ip ?? null;
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS,
    secure: config.cookieSecure,
  });
}

authRouter.post("/login", loginLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof loginSchema>;
    const result = await loginPortal({
      email: body.email,
      password: body.password,
      ip: clientIp(req),
      userAgent: req.headers["user-agent"] ?? null,
    });
    setSessionCookie(res, result.token);
    res.status(200).json({ user: result.user, permissions: result.permissions });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (typeof token !== "string" || !token) throw unauthenticated();
    const session = await prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
      throw unauthenticated();
    }
    res.status(200).json({
      user: serializeUser(session.user),
      permissions: effectivePermissions(session.user),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/app/login", loginLimiter, validateBody(appLoginSchema), async (req, res, next) => {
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
});

authRouter.post("/app/refresh", validateBody(refreshSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof refreshSchema>;
    const result = await refreshAppTokens(body.refreshToken);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/logout", async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    const parsedBody = logoutSchema.safeParse(req.body ?? {});
    const refreshToken = parsedBody.success ? parsedBody.data.refreshToken : undefined;

    if (typeof token === "string" && token) {
      await revokeSessionByToken(token);
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ") && refreshToken) {
      const claims = verifyAccessToken(authHeader.slice(7).trim());
      if (claims) await revokeRefreshToken(refreshToken, claims.sub);
    }

    res.clearCookie(COOKIE_NAME, { path: "/" });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  "/change-password",
  authenticate(),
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
