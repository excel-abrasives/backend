import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Device, User } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { unauthenticated, validationError } from "../lib/errors.js";
import { normalizePhoneForMatch } from "../lib/mobile.js";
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
  identifier: string;
  password: string;
  ip: string | null;
  userAgent: string | null;
}): Promise<PortalLoginResult> {
  const entered = input.identifier.trim();
  const via: "email" | "phone" = entered.includes("@") ? "email" : "phone";
  let actorName = entered;
  let user: User | null = null;

  if (via === "email") {
    actorName = entered.toLowerCase();
    user = await prisma.user.findUnique({ where: { email: actorName } });
  } else {
    const normalized = normalizePhoneForMatch(entered);
    if (normalized !== "") {
      const candidates = await prisma.user.findMany({
        where: { phone: { not: null } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, phone: true },
      });
      const matching = candidates.filter(
        (candidate) =>
          candidate.phone !== null &&
          normalizePhoneForMatch(candidate.phone) === normalized,
      );
      const exact = matching.filter((candidate) => candidate.phone!.trim() === entered);
      const picked = (exact.length > 0 ? exact : matching)[0];
      if (picked) {
        user = await prisma.user.findUnique({ where: { id: picked.id } });
      }
    }
  }

  const ok = await verifyPassword(input.password, user?.passwordHash);
  if (!user || !ok || !user.isActive) {
    await audit({
      actorId: null,
      actorName,
      action: "auth.login_failed",
      entityType: "user",
      entityId: user?.id ?? null,
      meta: { method: "portal", via },
      ip: input.ip,
    });
    throw unauthenticated("Invalid email or mobile or password");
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
    meta: { method: "portal", via },
    ip: input.ip,
  });

  const permissions = effectivePermissions(updated);
  return { token, user: serializeUser(updated), permissions };
}

/** Load a live portal session + user for a raw cookie token (null when invalid/expired/revoked). */
export async function loadLiveSession(token: string) {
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

/**
 * Prisma reports a write conflict/deadlock as P2034 (e.g. two app logins racing
 * on the same `users.lastLoginAt` row). Retrying the whole transaction is the
 * documented remedy and keeps concurrent logins from returning 500.
 */
export async function withWriteConflictRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
  delayMs = 25,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code !== "P2034") throw err;
      lastError = err;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
      }
    }
  }
  throw lastError;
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

  const loginTx = () =>
    prisma.$transaction(async (tx) => {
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

  await withWriteConflictRetry(loginTx);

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

async function revokeChain(
  userId: string,
  deviceId: string,
  now = new Date(),
  excludeId?: string,
): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: {
      userId,
      deviceId,
      revokedAt: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    data: { revokedAt: now },
  });
}

export async function refreshAppTokens(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}> {
  const now = new Date();
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
  if (!row) throw unauthenticated("Invalid refresh token");

  // Already revoked or expired: revoke the whole chain for this user + device.
  if (row.revokedAt) {
    await revokeChain(row.userId, row.deviceId, now);
    throw unauthenticated("Refresh token revoked");
  }
  if (row.expiresAt <= now) {
    await revokeChain(row.userId, row.deviceId, now);
    throw unauthenticated("Refresh token expired");
  }

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user || !user.isActive) throw unauthenticated("Account is inactive");

  const newToken = randomToken();
  const newRowId = newId();
  const nextExpiresAt = new Date(now.getTime() + REFRESH_TTL_MS);

  let rotated = false;
  await prisma.$transaction(async (tx) => {
    // Atomic claim: only ONE concurrent request can flip revoked_at from NULL.
    // The conditional update takes a row lock in InnoDB, so the loser sees count === 0
    // (or blocks until the winner commits, then sees revoked_at set and count === 0).
    const claim = await tx.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, replacedById: newRowId },
    });
    if (claim.count !== 1) {
      rotated = false;
      return;
    }
    await tx.refreshToken.create({
      data: {
        id: newRowId,
        userId: row.userId,
        deviceId: row.deviceId,
        tokenHash: hashToken(newToken),
        expiresAt: nextExpiresAt,
      },
    });
    rotated = true;
  });

  if (!rotated) {
    // Lost the race (or the row expired between the read and the claim): revoke the chain.
    // If the row was claimed by a concurrent request that issued a successor, keep that
    // successor alive — the original token is already spent, so the chain is not reused.
    const fresh = await prisma.refreshToken.findUnique({
      where: { id: row.id },
      select: { replacedById: true },
    });
    await revokeChain(row.userId, row.deviceId, new Date(), fresh?.replacedById ?? undefined);
    throw unauthenticated("Refresh token revoked");
  }

  return {
    accessToken: signAccessToken(user),
    refreshToken: newToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  };
}

/**
 * Revoke a presented refresh token by possession alone (logout path).
 * Revokes the whole chain for that user + device when the token is found.
 * Does not require a valid access token.
 */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  const now = new Date();
  const row = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    select: { userId: true, deviceId: true },
  });
  if (!row) return;
  await revokeChain(row.userId, row.deviceId, now);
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
  if (input.newPassword === input.currentPassword) {
    throw validationError("Validation failed", {
      newPassword: "New password must be different from the current password",
    });
  }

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
