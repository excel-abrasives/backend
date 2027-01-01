import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { ALL_PERMISSIONS } from "../src/lib/permissions.js";
import { resetDb } from "./db.js";
import { extractCookie } from "./helpers.ts";

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "admin@test.local";
const ADMIN_PASSWORD = "AdminTestPass123!";
const EXEC_EMAIL = "exec@test.local";
const EXEC_PHONE = "+919990000001";
const EXEC_PASSWORD = "ExecTestPass123!";
const EXEC_DEVICE = "device-test-1";
const PLAIN_PHONE_EMAIL = "plain-phone@test.local";
const PLAIN_PHONE = "9876543210";
const PLAIN_PHONE_PASSWORD = "PlainPhonePass123!";
const INACTIVE_PHONE_EMAIL = "inactive-phone@test.local";
const INACTIVE_PHONE = "9888888888";
const INACTIVE_PHONE_PASSWORD = "InactivePhonePass123!";

let app: Express;
let adminId: string;
let execId: string;
async function portalLogin(): Promise<request.Response> {
  return request(app)
    .post("/api/v1/auth/login")
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
}

beforeAll(async () => {
  app = createApp();
  await resetDb();

  adminId = newId();
  await prisma.user.create({
    data: {
      id: adminId,
      name: "Test Admin",
      email: ADMIN_EMAIL,
      phone: null,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      role: "ADMIN",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });

  execId = newId();
  await prisma.user.create({
    data: {
      id: execId,
      name: "Test Exec",
      email: EXEC_EMAIL,
      phone: EXEC_PHONE,
      passwordHash: await hashPassword(EXEC_PASSWORD),
      role: "SALES_EXEC",
      permissions: ["dispatch.mark"],
      isActive: true,
      mustChangePassword: true,
    },
  });

  await prisma.user.create({
    data: {
      id: newId(),
      name: "Plain Phone Exec",
      email: PLAIN_PHONE_EMAIL,
      phone: PLAIN_PHONE,
      passwordHash: await hashPassword(PLAIN_PHONE_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });

  await prisma.user.create({
    data: {
      id: newId(),
      name: "Inactive Phone Exec",
      email: INACTIVE_PHONE_EMAIL,
      phone: INACTIVE_PHONE,
      passwordHash: await hashPassword(INACTIVE_PHONE_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: false,
      mustChangePassword: false,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("health", () => {
  it("GET /api/v1/health returns ok with db ok and ISO time", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.db).toBe("ok");
    expect(typeof res.body.time).toBe("string");
    expect(new Date(res.body.time).toISOString()).toBe(res.body.time);
  });
});

describe("portal auth", () => {
  it("login sets ea_session cookie and returns user + all ADMIN permissions", async () => {
    const res = await portalLogin();
    expect(res.status).toBe(200);
    const cookie = extractCookie(res, "ea_session");
    expect(cookie).toBeTruthy();
    expect(res.headers["set-cookie"]?.[0]).toContain("HttpOnly");
    expect(res.headers["set-cookie"]?.[0]).toContain("SameSite=Lax");
    expect(res.headers["set-cookie"]?.[0]).toContain("Path=/");
    expect(res.headers["set-cookie"]?.[0]).not.toContain("Secure");
    expect(res.headers["cache-control"]).toBe("no-store");

    expect(res.body.user.email).toBe(ADMIN_EMAIL);
    expect(res.body.user.role).toBe("ADMIN");
    expect(res.body.user.isActive).toBe(true);
    expect(res.body.user.mustChangePassword).toBe(false);
    expect(res.body.permissions).toEqual(ALL_PERMISSIONS);
    expect(res.body.user.permissions).toEqual(ALL_PERMISSIONS);
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.lastLoginAt).toBeTruthy();
  });

  it("wrong password returns 401 UNAUTHENTICATED", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: ADMIN_EMAIL, password: "wrong-password" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("unknown field in login body is rejected with 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, extra: "nope" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toBeTruthy();
  });

  it("login by identifier email, legacy email, and phone in plain/+91 formats", async () => {
    const byIdentifierEmail = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ identifier: `  ${ADMIN_EMAIL.toUpperCase()}  `, password: ADMIN_PASSWORD });
    expect(byIdentifierEmail.status).toBe(200);
    expect(byIdentifierEmail.body.user.email).toBe(ADMIN_EMAIL);
    expect(extractCookie(byIdentifierEmail, "ea_session")).toBeTruthy();

    const legacyEmail = await portalLogin();
    expect(legacyEmail.status).toBe(200);
    expect(extractCookie(legacyEmail, "ea_session")).toBeTruthy();

    // Stored plain phone matches +91/dashed/0-prefixed input.
    for (const phoneInput of ["9876543210", "+91 98765-43210", "09876543210", "919876543210"]) {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send({ identifier: phoneInput, password: PLAIN_PHONE_PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(PLAIN_PHONE_EMAIL);
      expect(extractCookie(res, "ea_session")).toBeTruthy();
    }

    // Stored +91-formatted phone matches plain input.
    const plainAgainstFormatted = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ identifier: "9990000001", password: EXEC_PASSWORD });
    expect(plainAgainstFormatted.status).toBe(200);
    expect(plainAgainstFormatted.body.user.id).toBe(execId);
    expect(extractCookie(plainAgainstFormatted, "ea_session")).toBeTruthy();
  });

  it("phone login failures are generic 401: wrong password, unknown phone, inactive user", async () => {
    const genericMessage = "Invalid email or mobile or password";
    const cases = [
      { identifier: "9876543210", password: "wrong-password" },
      { identifier: "9000000000", password: PLAIN_PHONE_PASSWORD },
      { identifier: INACTIVE_PHONE, password: INACTIVE_PHONE_PASSWORD },
      { identifier: INACTIVE_PHONE, password: "wrong-password" },
    ];
    for (const body of cases) {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send(body);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHENTICATED");
      expect(res.body.error.message).toBe(genericMessage);
      expect(extractCookie(res, "ea_session")).toBeUndefined();
    }

    const emailFailure = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ identifier: ADMIN_EMAIL, password: "wrong-password" });
    expect(emailFailure.status).toBe(401);
    expect(emailFailure.body.error.message).toBe(genericMessage);
  });

  it("strictly requires exactly one of identifier or email", async () => {
    for (const send of [
      { password: ADMIN_PASSWORD },
      { identifier: ADMIN_EMAIL, email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      { identifier: "x", password: ADMIN_PASSWORD },
      { identifier: "not-an-email@", password: ADMIN_PASSWORD },
      { identifier: "a".repeat(33), password: ADMIN_PASSWORD },
    ]) {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send(send);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("CSRF: login without X-Requested-With / Origin is 403", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("me without cookie is 401", async () => {
    const res = await request(app).get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("me with cookie returns user + permissions; logout revokes and clears", async () => {
    const login = await portalLogin();
    const cookie = extractCookie(login, "ea_session")!;

    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(adminId);
    expect(me.body.permissions).toEqual(ALL_PERMISSIONS);
    expect(me.headers["cache-control"]).toBe("no-store");

    const logout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN);
    expect(logout.status).toBe(204);
    const cleared = String(logout.headers["set-cookie"] ?? "");
    expect(cleared).toContain("ea_session=;");
    // Clear uses the SAME attributes as setSessionCookie (HttpOnly, SameSite=Lax, Path=/, Max-Age=0).
    expect(cleared).toContain("HttpOnly");
    expect(cleared).toContain("SameSite=Lax");
    expect(cleared).toContain("Path=/");
    expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

    const meAfter = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(meAfter.status).toBe(401);
  });

  it("expired session cookie is rejected with 401 on /me and authenticated routes", async () => {
    const login = await portalLogin();
    const cookie = extractCookie(login, "ea_session")!;
    await prisma.session.updateMany({
      where: { userId: adminId, revokedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe("UNAUTHENTICATED");

    const protectedRoute = await request(app)
      .get("/api/v1/customers")
      .set("Cookie", cookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN);
    expect(protectedRoute.status).toBe(401);
    expect(protectedRoute.body.error.code).toBe("UNAUTHENTICATED");
  });
});

describe("android app auth", () => {
  let accessToken = "";
  let refreshToken = "";

  it("app login returns tokens + expiresIn 900 + effective permissions", async () => {
    const res = await request(app).post("/api/v1/auth/app/login").send({
      phone: EXEC_PHONE,
      password: EXEC_PASSWORD,
      device: { deviceId: EXEC_DEVICE, platform: "ANDROID", fcmToken: "fcm-test-token", appVersion: "1.0.0" },
    });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.expiresIn).toBe(900);
    expect(res.body.user.id).toBe(execId);
    expect(res.body.permissions).toEqual(["dispatch.mark"]);
    expect(res.body.user.mustChangePassword).toBe(true);

    const payload = JSON.parse(Buffer.from(res.body.accessToken.split(".")[1], "base64url").toString());
    expect(payload.sub).toBe(execId);
    expect(payload.role).toBe("SALES_EXEC");
    expect(payload.perms).toEqual(["dispatch.mark"]);

    accessToken = res.body.accessToken;
    refreshToken = res.body.refreshToken;

    const devices = await prisma.device.findMany({ where: { userId: execId } });
    expect(devices).toHaveLength(1);
    expect(devices[0]!.fcmToken).toBe("fcm-test-token");
  });

  it("app login with wrong password is 401", async () => {
    const res = await request(app).post("/api/v1/auth/app/login").send({
      phone: EXEC_PHONE,
      password: "nope-nope",
      device: { deviceId: EXEC_DEVICE, platform: "ANDROID" },
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("refresh rotates; reusing the old token returns 401 and revokes the chain", async () => {
    const first = await request(app)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken });
    expect(first.status).toBe(200);
    expect(first.body.expiresIn).toBe(900);
    expect(first.body.accessToken).toBeTruthy();
    expect(first.body.refreshToken).toBeTruthy();
    expect(first.body.refreshToken).not.toBe(refreshToken);

    const newRefresh = first.body.refreshToken as string;
    accessToken = first.body.accessToken as string;

    // Reuse old (revoked) token → 401
    const reuse = await request(app)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe("UNAUTHENTICATED");

    // The whole chain for this user+device is now revoked, including the new token.
    const afterChain = await request(app)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken: newRefresh });
    expect(afterChain.status).toBe(401);

    const live = await prisma.refreshToken.count({ where: { userId: execId, revokedAt: null } });
    expect(live).toBe(0);
  });

  it("change-password requires auth, rejects wrong current, revokes sessions and clears mustChangePassword", async () => {
    // Create a portal session for exec with a fresh login (also tests re-login works).
    const login = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: EXEC_EMAIL, password: EXEC_PASSWORD });
    expect(login.status).toBe(200);
    const cookie = extractCookie(login, "ea_session")!;

    // Wrong current password → 401
    const wrong = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: "not-it", newPassword: "NewExecPass456!" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("UNAUTHENTICATED");

    // Too-short new password → 400
    const short = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: EXEC_PASSWORD, newPassword: "short" });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe("VALIDATION_ERROR");

    // Correct change via Bearer (Android).
    const ok = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: EXEC_PASSWORD, newPassword: "NewExecPass456!" });
    expect(ok.status).toBe(204);

    // Portal session was revoked by the change.
    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);

    // mustChangePassword cleared and new password works.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: execId } });
    expect(user.mustChangePassword).toBe(false);

    const freshLogin = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: EXEC_EMAIL, password: "NewExecPass456!" });
    expect(freshLogin.status).toBe(200);
    expect(freshLogin.body.user.mustChangePassword).toBe(false);
  });
});

describe("audit log", () => {
  it("records login success and failure rows", async () => {
    const successes = await prisma.auditLog.findMany({ where: { action: "auth.login" } });
    expect(successes.length).toBeGreaterThan(0);
    const adminRow = successes.find((r) => r.actorId === adminId);
    expect(adminRow).toBeTruthy();
    expect(adminRow!.actorName).toBe("Test Admin");
    expect(adminRow!.actorRole).toBe("ADMIN");
    expect(adminRow!.ip).toBeTruthy();

    const failures = await prisma.auditLog.findMany({ where: { action: "auth.login_failed" } });
    expect(failures.length).toBeGreaterThanOrEqual(2);
    const emailFail = failures.find((r) => r.actorName === ADMIN_EMAIL);
    expect(emailFail).toBeTruthy();
    expect(emailFail!.actorId).toBeNull();
    expect(emailFail!.meta).toMatchObject({ via: "email" });

    const phoneFail = failures.find((r) => r.actorName === INACTIVE_PHONE);
    expect(phoneFail).toBeTruthy();
    expect(phoneFail!.actorId).toBeNull();
    expect(phoneFail!.meta).toMatchObject({ via: "phone" });
  });
});
