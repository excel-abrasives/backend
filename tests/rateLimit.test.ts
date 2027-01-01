import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express, Request } from "express";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { portalAccountKey } from "../src/middleware/rateLimit.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const APP_A_EMAIL = "acct-a@test.local";
const APP_B_EMAIL = "acct-b@test.local";
const PORTAL_A_PASSWORD = "AccountAPass123!";
const PORTAL_B_PASSWORD = "AccountBPass123!";
const APP_A_PHONE = "+919990000101";
const APP_B_PHONE = "+919990000102";
const APP_A_PASSWORD = "AppAccountAPass123!";
const APP_B_PASSWORD = "AppAccountBPass123!";
const DEVICE = { deviceId: "rl-device-1", platform: "ANDROID" as const };

let limitedApp: Express;

async function createUser(email: string | null, phone: string | null, password: string): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: `User ${email ?? phone}`,
      email,
      phone,
      passwordHash: await hashPassword(password),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  return id;
}

beforeAll(async () => {
  await resetDb();
  // Portal (email) accounts and app (phone) accounts are separate users here.
  await createUser(APP_A_EMAIL, null, PORTAL_A_PASSWORD);
  await createUser(APP_B_EMAIL, null, PORTAL_B_PASSWORD);
  await createUser(null, APP_A_PHONE, APP_A_PASSWORD);
  await createUser(null, APP_B_PHONE, APP_B_PASSWORD);

  limitedApp = createApp({ rateLimits: "default" });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("portalAccountKey", () => {
  const keyFor = (body: unknown): string =>
    portalAccountKey({ body } as Request);

  it("hashes formatted phone variants to the same key", () => {
    const keys = [
      "9876543210",
      "+91 98765-43210",
      "09876543210",
      "919876543210",
      " +91 (98765) 43210 ",
    ].map((identifier) => keyFor({ identifier }));
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^phone:[0-9a-f]{64}$/);
  });

  it("gives different phones different keys", () => {
    expect(keyFor({ identifier: "9876543210" })).not.toBe(
      keyFor({ identifier: "9876543211" }),
    );
  });

  it("hashes email variants differing only by case/spacing to the same key", () => {
    const a = keyFor({ identifier: "  Admin@Test.Local  " });
    const b = keyFor({ identifier: "admin@test.local" });
    const legacy = keyFor({ email: "ADMIN@TEST.LOCAL" });
    expect(a).toBe(b);
    expect(a).toBe(legacy);
    expect(a).toMatch(/^email:[0-9a-f]{64}$/);
  });

  it("keeps phone and email keys distinct", () => {
    expect(keyFor({ identifier: "9876543210" })).not.toBe(
      keyFor({ identifier: "9876543210@test.local" }),
    );
    expect(keyFor({ identifier: "9876543210" }).startsWith("phone:")).toBe(true);
    expect(keyFor({ identifier: "a@b.test" }).startsWith("email:")).toBe(true);
  });

  it("returns a stable missing key for missing/blank/non-string bodies", () => {
    const missing = keyFor(undefined);
    expect(missing).toMatch(/^missing:[0-9a-f]{64}$/);
    expect(keyFor(null)).toBe(missing);
    expect(keyFor("not-an-object")).toBe(missing);
    expect(keyFor({})).toBe(missing);
    expect(keyFor({ identifier: "   " })).toBe(missing);
    expect(keyFor({ identifier: 123 })).toBe(missing);
    expect(keyFor({ email: "" })).toBe(missing);
  });
});

describe("rate limiting (limiters enabled)", () => {
  it("portal per-account limiter buckets formatted phone identifier variants and isolates other accounts", async () => {
    const app = createApp({ rateLimits: "default" });
    const variants = [
      "+91 90000-00123",
      "09000000123",
      "919000000123",
      "9000000123",
      " +91 90000 00123 ",
    ];
    for (const identifier of variants) {
      const res = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send({ identifier, password: "wrong-password" });
      expect(res.status).toBe(401);
    }
    const locked = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ identifier: "9000000123", password: "wrong-password" });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("RATE_LIMITED");

    const okB = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ identifier: APP_B_EMAIL, password: PORTAL_B_PASSWORD });
    expect(okB.status).toBe(200);
  });

  it("portal per-account limiter: 5 failed attempts lock account A, account B still logs in, 429 has contract shape", async () => {
    // Account A (email A) with wrong password: 5 failures then 429 on the 6th.
    for (let i = 0; i < 5; i++) {
      const res = await request(limitedApp)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send({ email: APP_A_EMAIL, password: "wrong-password" });
      expect(res.status).toBe(401);
    }
    const locked = await request(limitedApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: APP_A_EMAIL, password: "wrong-password" });
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many failed login attempts. Try again later." },
    });
    // Contract-shaped, no details field.
    expect(locked.body.error.details).toBeUndefined();
    expect(locked.body.error.code).toBe("RATE_LIMITED");

    // Account B on the SAME IP is not locked (per-account key isolation).
    const okB = await request(limitedApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: APP_B_EMAIL, password: PORTAL_B_PASSWORD });
    expect(okB.status).toBe(200);
    expect(okB.headers["cache-control"]).toBe("no-store");
  });

  it("app per-account limiter: 5 failed attempts lock phone A, phone B still logs in", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(limitedApp)
        .post("/api/v1/auth/app/login")
        .send({ phone: APP_A_PHONE, password: "wrong-password", device: DEVICE });
      expect(res.status).toBe(401);
    }
    const locked = await request(limitedApp)
      .post("/api/v1/auth/app/login")
      .send({ phone: APP_A_PHONE, password: "wrong-password", device: DEVICE });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("RATE_LIMITED");
    expect(locked.body.error.details).toBeUndefined();

    const okB = await request(limitedApp)
      .post("/api/v1/auth/app/login")
      .send({ phone: APP_B_PHONE, password: APP_B_PASSWORD, device: DEVICE });
    expect(okB.status).toBe(200);
    expect(okB.body.refreshToken).toBeTruthy();
  });

  it("rate limit headers use the standard RateLimit headers only (no legacy X-RateLimit)", async () => {
    const res = await request(limitedApp)
      .post("/api/v1/auth/app/login")
      .send({ phone: APP_B_PHONE, password: APP_B_PASSWORD, device: DEVICE });
    expect(res.status).toBe(200);
    expect(res.headers["ratelimit-limit"]).toBeTruthy();
    expect(res.headers["x-ratelimit-limit"]).toBeUndefined();
  });
});

describe("rate limiting: fixed small limits (per-IP window isolation)", () => {
  it("portal login per-IP limiter: 2/min on a fresh app; 3rd attempt on the same IP is 429", async () => {
    const tinyApp = createApp({
      rateLimits: { portalLoginPerMin: 2, appLoginPerMin: 100, refreshPerMin: 100, globalPerMin: 1000 },
    });
    // Fresh unseen email each time so the per-account limiter cannot interfere.
    for (let i = 0; i < 2; i++) {
      const res = await request(tinyApp)
        .post("/api/v1/auth/login")
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send({ email: `ip-limit-${i}@test.local`, password: "wrong-password" });
      expect(res.status).toBe(401);
    }
    const third = await request(tinyApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: "ip-limit-3@test.local", password: "wrong-password" });
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many login attempts. Try again later." },
    });
  });

  it("global /api/v1 baseline limiter: 3/min on a fresh app; 4th GET is 429 RATE_LIMITED", async () => {
    const tinyApp = createApp({
      rateLimits: { portalLoginPerMin: 100, appLoginPerMin: 100, accountFailedLimit: 100, refreshPerMin: 100, globalPerMin: 3 },
    });
    for (let i = 0; i < 3; i++) {
      const res = await request(tinyApp).get("/api/v1/health");
      expect(res.status).toBe(200);
    }
    const fourth = await request(tinyApp).get("/api/v1/health");
    expect(fourth.status).toBe(429);
    expect(fourth.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
  });

  it("refresh limiter: fresh app with refreshPerMin=1 allows one refresh then 429", async () => {
    const tinyApp = createApp({
      rateLimits: { portalLoginPerMin: 100, appLoginPerMin: 100, accountFailedLimit: 100, refreshPerMin: 1, globalPerMin: 1000 },
    });
    const login = await request(tinyApp)
      .post("/api/v1/auth/app/login")
      .send({ phone: APP_B_PHONE, password: APP_B_PASSWORD, device: DEVICE });
    expect(login.status).toBe(200);

    const first = await request(tinyApp)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken: login.body.refreshToken });
    expect(first.status).toBe(200);

    const second = await request(tinyApp)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken: first.body.refreshToken });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe("RATE_LIMITED");
  });
});

describe("P13 hardening: change-password and cron limiter", () => {
  it("change-password limiter: 2/min per IP then 429 contract shape", async () => {
    const tinyApp = createApp({
      rateLimits: {
        portalLoginPerMin: 100,
        appLoginPerMin: 100,
        accountFailedLimit: 100,
        refreshPerMin: 100,
        globalPerMin: 1000,
        changePasswordPerMin: 2,
      },
    });
    const login = await request(tinyApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: APP_B_EMAIL, password: PORTAL_B_PASSWORD });
    expect(login.status).toBe(200);
    const raw = login.headers["set-cookie"];
    const cookie = (Array.isArray(raw) ? raw : [raw])
      .find((c) => typeof c === "string" && c.startsWith("ea_session="))!
      .split(";")[0]!;

    for (let i = 0; i < 2; i++) {
      const res = await request(tinyApp)
        .post("/api/v1/auth/change-password")
        .set("Cookie", cookie)
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .send({});
      expect(res.status).toBe(400);
    }
    const third = await request(tinyApp)
      .post("/api/v1/auth/change-password")
      .set("Cookie", cookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({});
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many password change attempts. Try again later.",
      },
    });
    expect(third.body.error.details).toBeUndefined();
  });

  it("cron limiter: 2/min per IP then 429 contract shape before secret check", async () => {
    const tinyApp = createApp({
      rateLimits: {
        portalLoginPerMin: 100,
        appLoginPerMin: 100,
        accountFailedLimit: 100,
        refreshPerMin: 100,
        globalPerMin: 1000,
        cronPerMin: 2,
      },
    });
    for (let i = 0; i < 2; i++) {
      const res = await request(tinyApp).post("/api/v1/cron/overdue");
      expect(res.status).toBe(401);
    }
    const third = await request(tinyApp).post("/api/v1/cron/overdue");
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
    expect(third.body.error.details).toBeUndefined();
  });
});
