import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Device, User } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { unauthenticated } from "../lib/errors.js";
import { effectivePermissions, type Permission } from "../lib/permissions.js";
import { hashToken, randomToken } from "../lib/tokens.js";
import { newId } from "../lib/ulid.js";
import { audit } from "./audit.js";

export const BCRYPT_COST = 12;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ACCESS_TOKEN_TTL_SECONDS = 900;

// Used to keep timing roughly constant when the account does not exist.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_COST);

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  return bcrypt.compare(password, hash ?? DUMMY_HASH);
}

export interface UserResponse {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  permissions: Permission[];
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

export function serializeUser(user: User): UserResponse {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    permissions: effectivePermissions(user),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
  };
}

export interface AccessClaims {
  sub: string;
  role: string;
  perms: string[];
}

export function verifyAccessToken(token: string): AccessClaims | null {
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"] });
    if (typeof payload !== "object" || payload === null) return null;
    const { sub, role, perms } = payload as Partial<AccessClaims>;
    if (typeof sub !== "string" || typeof role !== "string" || !Array.isArray(perms)) return null;
    return { sub, role, perms };
  } catch {
    return null;
  }
}

export function signAccessToken(user: User): string {
  const perms = effectivePermissions(user);
  return jwt.sign({ role: user.role, perms }, config.JWT_SECRET, {
    algorithm: "HS256",
    subject: user.id,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export interface PortalLoginResult {
  token: string;
  user: UserResponse;
  permissions: Permission[];
}

export async function loginPortal(input: {
  email: string;
  password: string;
  ip: string | null;
  userAgent: string | null;
}): Promise<PortalLoginResult> {
  const email = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  const ok = await verifyPassword(input.password, user?.passwordHash);
  if (!user || !ok || !user.isActive) {
    await audit({
      actorId: null,
      actorName: email,
      action: "auth.login_failed",
      entityType: "user",
      entityId: user?.id ?? null,
      meta: { method: "portal" },
      ip: input.ip,
    });
    throw unauthenticated("Invalid email or password");
  }

  const token = randomToken();
  const now = new Date();
  await prisma.$transaction([
    prisma.session.create({
      data: {
        id: newId(),
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
        ip: input.ip,
        userAgent: input.userAgent ? input.userAgent.slice(0, 255) : null,
      },
    }),
    prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } }),
  ]);

  const updated = { ...user, lastLoginAt: now };
  await audit({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    action: "auth.login",
    entityType: "user",
    entityId: user.id,
    meta: { method: "portal" },
    ip: input.ip,
  });

  const permissions = effectivePermissions(updated);
  return { token, user: serializeUser(updated), permissions };
}

export async function getSessionAuth(token: string) {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
    return null;
  }
  return session;
}

export async function revokeSessionByToken(token: string): Promise<void> {
  await prisma.session.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export interface AppLoginResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: UserResponse;
  permissions: Permission[];
}

export interface DeviceInput {
  deviceId: string;
  platform: "ANDROID";
  fcmToken?: string;
  appVersion?: string;
}

export async function loginApp(input: {
  phone: string;
  password: string;
  device: DeviceInput;
  ip: string | null;
}): Promise<AppLoginResult> {
  const phone = input.phone.trim();
  const user = await prisma.user.findUnique({ where: { phone } });

  const ok = await verifyPassword(input.password, user?.passwordHash);
  if (!user || !ok || !user.isActive) {
    await audit({
      actorId: null,
      actorName: phone,
      action: "auth.login_failed",
      entityType: "user",
      entityId: user?.id ?? null,
      meta: { method: "app", deviceId: input.device.deviceId },
      ip: input.ip,
    });
    throw unauthenticated("Invalid phone or password");
  }

  const refreshToken = randomToken();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.create({
      data: {
        id: newId(),
        userId: user.id,
        deviceId: input.device.deviceId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
      },
    });
    await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
    if (input.device.fcmToken) {
      const deviceData: Omit<Device, "id" | "createdAt"> = {
        userId: user.id,
        platform: "ANDROID",
        deviceId: input.device.deviceId,
        fcmToken: input.device.fcmToken,
        appVersion: input.device.appVersion ?? null,
        lastSeenAt: now,
      };
      await tx.device.upsert({
        where: { userId_fcmToken: { userId: user.id, fcmToken: input.device.fcmToken } },
        update: deviceData,
        create: { id: newId(), ...deviceData },
      });
    }
  });

  const updated = { ...user, lastLoginAt: now };
  await audit({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    action: "auth.login",
    entityType: "user",
    entityId: user.id,
    meta: { method: "app", deviceId: input.device.deviceId },
    ip: input.ip,
  });

  return {
    accessToken: signAccessToken(updated),
    refreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: serializeUser(updated),
    permissions: effectivePermissions(updated),
  };
}

export async function refreshAppTokens(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
  if (!row) throw unauthenticated("Invalid refresh token");

  const now = new Date();
  if (row.revokedAt) {
    // Reuse of a revoked token: revoke the whole chain for this user + device.
    await prisma.refreshToken.updateMany({
      where: { userId: row.userId, deviceId: row.deviceId, revokedAt: null },
      data: { revokedAt: now },
    });
    throw unauthenticated("Refresh token revoked");
  }
  if (row.expiresAt <= now) {
    await prisma.refreshToken.updateMany({
      where: { userId: row.userId, deviceId: row.deviceId, revokedAt: null },
      data: { revokedAt: now },
    });
    throw unauthenticated("Refresh token expired");
  }

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user || !user.isActive) throw unauthenticated("Account is inactive");

  const newToken = randomToken();
  const newRowId = newId();
  const nextExpiresAt = new Date(now.getTime() + REFRESH_TTL_MS);

  await prisma.$transaction([
    prisma.refreshToken.create({
      data: {
        id: newRowId,
        userId: row.userId,
        deviceId: row.deviceId,
        tokenHash: hashToken(newToken),
        expiresAt: nextExpiresAt,
      },
    }),
    prisma.refreshToken.update({
      where: { id: row.id },
      data: { revokedAt: now, replacedById: newRowId },
    }),
  ]);

  return {
    accessToken: signAccessToken(user),
    refreshToken: newToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  };
}

export async function revokeRefreshToken(refreshToken: string, userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function changePassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  keepSessionId?: string;
  ip: string | null;
}): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) throw unauthenticated();

  const ok = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!ok) throw unauthenticated("Current password is incorrect");

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false },
    }),
    prisma.session.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
        ...(input.keepSessionId ? { id: { not: input.keepSessionId } } : {}),
      },
      data: { revokedAt: now },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);

  await audit({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    action: "auth.password_changed",
    entityType: "user",
    entityId: user.id,
    ip: input.ip,
  });
}
