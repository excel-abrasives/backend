import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { hashToken } from "../src/lib/tokens.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword, signAccessToken } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "harden-admin@test.local";
const ADMIN_PASSWORD = "HardenAdminPass123!";
const ALPHA_EMAIL = "harden-alpha@test.local";
const ALPHA_PASSWORD = "HardenAlphaPass123!";
const ALPHA_PHONE = "+919990000201";
const ALPHA_DEVICE = "harden-device-1";
const BETA_EMAIL = "harden-beta@test.local";
const BETA_PASSWORD = "HardenBetaPass123!";
const GAMMA_EMAIL = "harden-gamma@test.local";
const GAMMA_PASSWORD = "HardenGammaPass123!";
const LONG_PASSWORD = "p".repeat(73); // 73 bytes > bcrypt 72-byte limit

let app: Express;
let adminId: string;
let adminAccessToken: string;
let alphaId: string;

function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

function portalLogin(email: string, password: string) {
  return request(app)
    .post("/api/v1/auth/login")
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email, password });
}

function appLogin(phone: string, password: string, deviceId: string) {
  return request(app)
    .post("/api/v1/auth/app/login")
    .send({ phone, password, device: { deviceId, platform: "ANDROID" } });
}

async function createUser(input: {
  email: string | null;
  phone: string | null;
  password: string;
  role?: "ADMIN" | "SALES_EXEC";
  permissions?: string[];
}): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: `Hardening User ${input.email ?? input.phone}`,
      email: input.email,
      phone: input.phone,
      passwordHash: await hashPassword(input.password),
      role: input.role ?? "SALES_EXEC",
      permissions: input.permissions ?? [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  return id;
}

beforeAll(async () => {
  app = createApp(); // RATE_LIMIT_DISABLED=1 in the test env → no limiters
  await resetDb();

  adminId = await createUser({ email: ADMIN_EMAIL, phone: null, password: ADMIN_PASSWORD, role: "ADMIN" });
  const adminRow = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
  adminAccessToken = signAccessToken(adminRow);

  alphaId = await createUser({ email: ALPHA_EMAIL, phone: ALPHA_PHONE, password: ALPHA_PASSWORD });
  await createUser({ email: BETA_EMAIL, phone: null, password: BETA_PASSWORD });
  await createUser({ email: GAMMA_EMAIL, phone: null, password: GAMMA_PASSWORD });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("atomic refresh rotation", () => {
  it("two concurrent refreshes with the same token: exactly one 200, one 401, and only ONE active token remains", async () => {
    const login = await appLogin(ALPHA_PHONE, ALPHA_PASSWORD, ALPHA_DEVICE);
    expect(login.status).toBe(200);
    const refreshToken = login.body.refreshToken as string;

    // Test that rotation is observable as a single winner even with concurrency.
    const [a, b] = await Promise.all([
      request(app).post("/api/v1/auth/app/refresh").send({ refreshToken }),
      request(app).post("/api/v1/auth/app/refresh").send({ refreshToken }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 401]);

    const loser = a.status === 401 ? a : b;
    expect(loser.body.error.code).toBe("UNAUTHENTICATED");

    // Wait deterministically for any post-claim chain revocation to settle.
    const pollUntil = async (predicate: () => Promise<boolean>, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await predicate()) return true;
        await new Promise((r) => setTimeout(r, 20));
      }
      return predicate();
    };
    expect(
      await pollUntil(async () => {
        const active = await prisma.refreshToken.count({
          where: { userId: alphaId, revokedAt: null },
        });
        const stored = await prisma.refreshToken.findMany({ where: { userId: alphaId } });
        const claimed = stored.find((r) => r.revokedAt !== null);
        const survivor = stored.find((r) => r.revokedAt === null);
        return (
          active === 1 &&
          stored.length === 2 &&
          claimed !== undefined &&
          survivor !== undefined &&
          claimed.replacedById === survivor.id
        );
      }),
    ).toBe(true);

    const active = await prisma.refreshToken.count({ where: { userId: alphaId, revokedAt: null } });
    expect(active).toBe(1);

    const stored = await prisma.refreshToken.findMany({ where: { userId: alphaId } });
    expect(stored).toHaveLength(2);
    const claimed = stored.find((r) => r.revokedAt !== null);
    const survivor = stored.find((r) => r.revokedAt === null);
    expect(claimed!.replacedById).toBe(survivor!.id);
  });

  it("reuse of an old token still revokes the chain", async () => {
    const login = await appLogin(ALPHA_PHONE, ALPHA_PASSWORD, ALPHA_DEVICE);
    const oldToken = login.body.refreshToken as string;
    const rotated = await request(app).post("/api/v1/auth/app/refresh").send({ refreshToken: oldToken });
    expect(rotated.status).toBe(200);

    const reuse = await request(app).post("/api/v1/auth/app/refresh").send({ refreshToken: oldToken });
    expect(reuse.status).toBe(401);
    const after = await request(app)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken: rotated.body.refreshToken });
    expect(after.status).toBe(401);
    expect(await prisma.refreshToken.count({ where: { userId: alphaId, revokedAt: null } })).toBe(0);
  });
});

describe("logout body validation + refresh revocation without valid Bearer", () => {
  it("rejects unknown fields with 400 and leaves the refresh token usable", async () => {
    const login = await appLogin(ALPHA_PHONE, ALPHA_PASSWORD, ALPHA_DEVICE);
    const refreshToken = login.body.refreshToken as string;

    const res = await request(app)
      .post("/api/v1/auth/logout")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .set("Content-Type", "application/json")
      .send({ refreshToken, extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.extra).toBeTruthy();

    // Token is still usable after the rejected logout.
    const still = await request(app).post("/api/v1/auth/app/refresh").send({ refreshToken });
    expect(still.status).toBe(200);
  });

  it("accepts an empty body and a missing Content-Type", async () => {
    const res = await request(app)
      .post("/api/v1/auth/logout")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN);
    expect(res.status).toBe(204);
  });

  it("revokes a presented refreshToken even with a garbage/expired Bearer (204) and clears the cookie with full attributes", async () => {
    // Expired Bearer: sign with an already-past expiry.
    const expired = jwt.sign({ role: "SALES_EXEC", perms: [] }, config.JWT_SECRET, {
      algorithm: "HS256",
      subject: alphaId,
      expiresIn: -60,
    });

    for (const bearer of ["garbage.token.here", expired]) {
      const relogin = await appLogin(ALPHA_PHONE, ALPHA_PASSWORD, ALPHA_DEVICE);
      expect(relogin.status).toBe(200);
      const token = relogin.body.refreshToken as string;

      // Android sends no Origin / X-Requested-With headers — logout must work with an
      // expired or garbage access token, so no CSRF headers are sent here.
      const res = await request(app)
        .post("/api/v1/auth/logout")
        .set("Authorization", `Bearer ${bearer}`)
        .send({ refreshToken: token });
      expect(res.status).toBe(204);

      const cleared = String(res.headers["set-cookie"] ?? "");
      expect(cleared).toContain("ea_session=;");
      expect(cleared).toContain("HttpOnly");
      expect(cleared).toContain("SameSite=Lax");
      expect(cleared).toContain("Path=/");
      expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      const after = await request(app).post("/api/v1/auth/app/refresh").send({ refreshToken: token });
      expect(after.status).toBe(401);
    }
  });
});

describe("password length limits (bcrypt 72-byte truncation)", () => {
  it("rejects a 73-byte password on portal login, app login and change-password", async () => {
    const portal = await portalLogin(BETA_EMAIL, LONG_PASSWORD);
    expect(portal.status).toBe(400);
    expect(portal.body.error.code).toBe("VALIDATION_ERROR");

    const appRes = await appLogin(ALPHA_PHONE, LONG_PASSWORD, ALPHA_DEVICE);
    expect(appRes.status).toBe(400);
    expect(appRes.body.error.code).toBe("VALIDATION_ERROR");

    const longLogin = await portalLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
    const cookie = extractCookie(longLogin, "ea_session")!;
    const longNew = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Cookie", cookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: LONG_PASSWORD });
    expect(longNew.status).toBe(400);
    expect(longNew.body.error.code).toBe("VALIDATION_ERROR");

    const longCurrent = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Cookie", cookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ currentPassword: LONG_PASSWORD, newPassword: "NewAdminPass456!" });
    expect(longCurrent.status).toBe(400);
    expect(longCurrent.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("accepts a password of exactly 72 bytes", async () => {
    const exactly72 = "q".repeat(72);
    await prisma.user.update({
      where: { email: BETA_EMAIL },
      data: { passwordHash: await hashPassword(exactly72) },
    });
    const ok = await portalLogin(BETA_EMAIL, exactly72);
    expect(ok.status).toBe(200);
  });
});

describe("CSRF tightening", () => {
  it("(a) valid session cookie + garbage Bearer without CSRF headers → 403", async () => {
    const login = await portalLogin(GAMMA_EMAIL, GAMMA_PASSWORD);
    const cookie = extractCookie(login, "ea_session")!;
    const res = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Cookie", cookie)
      .set("Authorization", "Bearer garbage")
      .send({ currentPassword: GAMMA_PASSWORD, newPassword: "NewGammaPass456!" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("(b) valid Bearer only (no cookie) on change-password still works", async () => {
    const login = await appLogin(ALPHA_PHONE, ALPHA_PASSWORD, ALPHA_DEVICE);
    expect(login.status).toBe(200);
    const accessToken = login.body.accessToken as string;

    const same = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: ALPHA_PASSWORD, newPassword: ALPHA_PASSWORD });
    expect(same.status).toBe(400);
    expect(same.body.error.details.newPassword).toBe(
      "New password must be different from the current password",
    );

    const res = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ currentPassword: ALPHA_PASSWORD, newPassword: "HardenAlphaPass456!" });
    expect(res.status).toBe(204);
  });

  it("(c) valid session cookie + valid Bearer without CSRF headers → 403", async () => {
    const login = await portalLogin(GAMMA_EMAIL, GAMMA_PASSWORD);
    const cookie = extractCookie(login, "ea_session")!;
    const res = await request(app)
      .post("/api/v1/auth/change-password")
      .set("Cookie", cookie)
      .set("Authorization", `Bearer ${adminAccessToken}`)
      .send({ currentPassword: GAMMA_PASSWORD, newPassword: "NewGammaPass456!" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

describe("body limits + unknown routes", () => {
  it(">1 MB JSON body → 413 PAYLOAD_TOO_LARGE", async () => {
    const big = JSON.stringify({ email: "x@test.local", password: "a".repeat(1_100_000) });
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .set("Content-Type", "application/json")
      .send(big);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: { code: "PAYLOAD_TOO_LARGE", message: "Payload too large" } });
  });

  it("malformed JSON → 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("unknown non-API path → JSON 404", async () => {
    for (const path of ["/nope", "/api/v1/does-not-exist", "/favicon.ico"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(404);
      expect(res.headers["content-type"]).toContain("application/json");
      expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
    }
  });
});

describe("schema + migration fidelity", () => {
  it("all app tables use utf8mb4_0900_ai_ci (only _prisma_migrations may differ)", async () => {
    const rows = await prisma.$queryRaw<Array<{ TABLE_NAME: string; TABLE_COLLATION: string }>>`
      SELECT TABLE_NAME, TABLE_COLLATION
      FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`;
    expect(rows.length).toBeGreaterThan(20);
    const bad = rows.filter(
      (r) => r.TABLE_NAME !== "_prisma_migrations" && r.TABLE_COLLATION !== "utf8mb4_0900_ai_ci",
    );
    expect(bad).toEqual([]);
  });

  it("idempotency_keys PK is (user_id, key) and the same key can be used by two users", async () => {
    const pkRows = await prisma.$queryRaw<
      Array<{ COLUMN_NAME: string; ORDINAL_POSITION: number }>
    >`
      SELECT COLUMN_NAME, ORDINAL_POSITION
      FROM information_schema.key_column_usage
      WHERE table_schema = DATABASE()
        AND table_name = 'idempotency_keys'
        AND constraint_name = 'PRIMARY'`;
    const pk = [...pkRows]
      .sort((a, b) => Number(a.ORDINAL_POSITION) - Number(b.ORDINAL_POSITION))
      .map((r) => r.COLUMN_NAME);
    expect(pk).toEqual(["user_id", "key"]);

    const base = {
      key: "shared-idem-key",
      endpoint: "POST /api/v1/enquiries",
      entityType: "enquiry",
      entityId: "ENT-1",
      statusCode: 201,
    };
    await prisma.idempotencyKey.create({ data: { ...base, userId: adminId } });
    await prisma.idempotencyKey.create({ data: { ...base, userId: alphaId } });
    const count = await prisma.idempotencyKey.count({ where: { key: "shared-idem-key" } });
    expect(count).toBe(2);
  });

  it("audit_log.entity_id and notifications.entity_id are VARCHAR(26)", async () => {
    const rows = await prisma.$queryRaw<Array<{ TABLE_NAME: string; DATA_TYPE: string; CHARACTER_MAXIMUM_LENGTH: number }>>`
      SELECT TABLE_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND COLUMN_NAME = 'entity_id'
        AND TABLE_NAME IN ('audit_log', 'notifications')`;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.DATA_TYPE).toBe("varchar");
      expect(Number(r.CHARACTER_MAXIMUM_LENGTH)).toBe(26);
    }
  });
});

describe("token hashing", () => {
  it("hashToken is a 64-char HMAC-SHA256 digest keyed with SESSION_SECRET", async () => {
    const { hashToken: ht } = await import("../src/lib/tokens.js");
    const { createHmac } = await import("node:crypto");
    const token = "sample-token-value";
    const digest = ht(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(createHmac("sha256", config.SESSION_SECRET).update(token).digest("hex"));
    expect(digest).not.toBe(ht(`${token}x`));
  });

  it("sessions are stored using the HMAC hash", async () => {
    const login = await portalLogin(GAMMA_EMAIL, GAMMA_PASSWORD);
    expect(login.status).toBe(200);
    const row = await prisma.session.findFirst({ where: { tokenHash: hashToken("no-such-token") } });
    expect(row).toBeNull();
    const any = await prisma.session.findFirst({ orderBy: { createdAt: "desc" } });
    expect(any!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("P10 hardening: CSP allows Cloudflare Turnstile", () => {
  it("includes challenges.cloudflare.com in script/frame/connect-src without unsafe-inline in script-src", async () => {
    const res = await request(app).get("/api/v1/definitely-not-a-route");
    expect(res.status).toBe(404);
    const csp = String(res.headers["content-security-policy"] ?? "");
    expect(csp.length).toBeGreaterThan(0);
    const directives = new Map<string, string[]>();
    for (const part of csp.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [name, ...tokens] = trimmed.split(/\s+/);
      directives.set(name!.toLowerCase(), tokens);
    }
    for (const name of ["script-src", "frame-src", "connect-src"]) {
      const tokens = directives.get(name);
      expect(tokens, name).toBeDefined();
      expect(tokens, name).toContain("'self'");
      expect(tokens, name).toContain("https://challenges.cloudflare.com");
    }
    const scriptSrc = directives.get("script-src")!;
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    const imgSrc = directives.get("img-src")!;
    expect(imgSrc).toContain("'self'");
    expect(imgSrc).toContain("data:");
    expect(imgSrc).toContain("blob:");
    expect(imgSrc).toContain("https:");
  });
});
