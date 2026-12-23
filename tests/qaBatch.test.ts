import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword, signAccessToken } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";
const PASS = "QaBatchPass123!";

let app: Express;
let adminId: string;
let adminCookie: string;
let categoryId: string;
let productId: string;

function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post(`${API}/auth/login`)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  return extractCookie(res, "ea_session")!;
}

function withCookie(req: request.Test, cookie: string): request.Test {
  return req
    .set("Cookie", cookie)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN);
}

async function createUser(input: {
  email: string;
  phone?: string | null;
  role: "ADMIN" | "EDITOR" | "MANAGER" | "SALES_EXEC";
  permissions?: string[];
  mustChangePassword?: boolean;
}): Promise<{ id: string; accessToken: string }> {
  const id = newId();
  const row = await prisma.user.create({
    data: {
      id,
      name: `QA ${input.role}`,
      email: input.email,
      phone: input.phone ?? null,
      passwordHash: await hashPassword(PASS),
      role: input.role,
      permissions: input.permissions ?? [],
      isActive: true,
      mustChangePassword: input.mustChangePassword ?? false,
    },
  });
  return { id, accessToken: signAccessToken(row) };
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const admin = await createUser({
    email: "qa-admin@test.local",
    role: "ADMIN",
    permissions: [],
  });
  adminId = admin.id;
  adminCookie = await login("qa-admin@test.local", PASS);

  categoryId = newId();
  await prisma.category.create({
    data: {
      id: categoryId,
      slug: "qa-category",
      name: "QA Category",
      short: "QA",
      blurb: "QA category",
      sortIndex: 0,
    },
  });
  productId = newId();
  await prisma.product.create({
    data: {
      id: productId,
      slug: "qa-product",
      categoryId,
      name: "QA Product",
      tagline: "Tagline",
      summary: "Summary",
      intro: [] as Prisma.InputJsonValue,
      highlights: [] as Prisma.InputJsonValue,
      facts: [] as Prisma.InputJsonValue,
      applications: [] as Prisma.InputJsonValue,
      image: "/images/qa.jpg",
      sortIndex: 0,
      onSite: true,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("BE-03 mustChangePassword enforcement + same-password change (D-56)", () => {
  it("blocks cookie and Bearer endpoints with 403 PASSWORD_CHANGE_REQUIRED until changed", async () => {
    const temp = await createUser({
      email: "qa-temp@test.local",
      phone: "+919700000111",
      role: "SALES_EXEC",
      permissions: ["sales.work"],
      mustChangePassword: true,
    });
    const cookie = await login("qa-temp@test.local", PASS);

    const me = await request(app).get(`${API}/auth/me`).set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);

    // Public route is unaffected.
    expect((await request(app).get(`${API}/public/redirects?path=/x`)).status).toBe(404);

    const blockedCookie = await withCookie(
      request(app).get(`${API}/notifications`),
      cookie,
    );
    expect(blockedCookie.status).toBe(403);
    expect(blockedCookie.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect(blockedCookie.body.error.message).toBe(
      "You must change your temporary password before continuing",
    );

    const blockedBearer = await request(app)
      .get(`${API}/notifications`)
      .set("Authorization", `Bearer ${temp.accessToken}`);
    expect(blockedBearer.status).toBe(403);
    expect(blockedBearer.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const logout = await withCookie(
      request(app).post(`${API}/auth/logout`),
      cookie,
    ).send();
    expect(logout.status).toBe(204);

    // Same password → 400 with field detail.
    const loginAgain = await login("qa-temp@test.local", PASS);
    const same = await withCookie(
      request(app).post(`${API}/auth/change-password`),
      loginAgain,
    ).send({ currentPassword: PASS, newPassword: PASS });
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe("VALIDATION_ERROR");
    expect(same.body.error.details.newPassword).toBe(
      "New password must be different from the current password",
    );

    const changed = await withCookie(
      request(app).post(`${API}/auth/change-password`),
      loginAgain,
    ).send({ currentPassword: PASS, newPassword: "QaBatchNewPass123!" });
    expect(changed.status).toBe(204);

    const allowed = await withCookie(
      request(app).get(`${API}/notifications`),
      loginAgain,
    );
    expect(allowed.status).toBe(200);
  });
});

describe("BE-04 derived-slug concurrency (D-51/D-56)", () => {
  it("6 parallel creates of the same derived name all succeed with unique slugs", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        withCookie(request(app).post(`${API}/admin/categories`), adminCookie).send({
          name: "QA-FIX Slug Race",
          short: `Race ${i}`,
          blurb: "Race blurb",
          sortIndex: 50 + i,
        }),
      ),
    );
    for (const res of responses) {
      expect(res.status).toBe(201);
    }
    const slugs = responses.map((r) => r.body.slug as string);
    expect(new Set(slugs).size).toBe(6);
    expect(slugs).toEqual(
      expect.arrayContaining([
        "qa-fix-slug-race",
        "qa-fix-slug-race-2",
        "qa-fix-slug-race-3",
        "qa-fix-slug-race-4",
        "qa-fix-slug-race-5",
        "qa-fix-slug-race-6",
      ]),
    );
  });
});

describe("BE-07 literal q search across list routes", () => {
  it("escapes % and _ in admin catalogue and customers search", async () => {
    const adminSearch = await withCookie(
      request(app).get(`${API}/admin/products`).query({ q: "%" }),
      adminCookie,
    );
    expect(adminSearch.status).toBe(200);
    expect(adminSearch.body.items).toEqual([]);

    const salesSearch = await withCookie(
      request(app).get(`${API}/products`).query({ q: "_" }),
      adminCookie,
    );
    expect(salesSearch.status).toBe(200);
    expect(salesSearch.body.items).toEqual([]);
  });
});

describe("PTL-04 plain validation messages + BE-16 details prototype safety", () => {
  it("maps Zod defaults to plain sentences and preserves custom messages", async () => {
    const tooLong = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send({
      name: "x".repeat(161),
      mobile: "9800001234",
      billingAddress: "Addr",
    });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details.name).toBe("Must be at most 160 characters");

    const badEmail = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send({
      name: "Mail Co",
      mobile: "9800001235",
      billingAddress: "Addr",
      email: "not-an-email",
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.details.email).toBe("Enter a valid email address");

    const badType = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send({
      name: "Type Co",
      mobile: "9800001236",
      billingAddress: "Addr",
      creditDays: "abc",
    });
    expect(badType.status).toBe(400);
    expect(badType.body.error.details.creditDays).toBe("Invalid value");

    const badEnum = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send({
      name: "Enum Co",
      mobile: "9800001237",
      billingAddress: "Addr",
      dispatchRule: "BOGUS",
    });
    expect(badEnum.status).toBe(400);
    expect(badEnum.body.error.details.dispatchRule).toBe("Choose a valid option");

    const tooSmall = await withCookie(
      request(app).patch(`${API}/users/${adminId}`),
      adminCookie,
    ).send({ name: "" });
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.body.error.details.name).toBe("Must be at least 1 characters");

    const unknown = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send({
      name: "Unknown Co",
      mobile: "9800001238",
      billingAddress: "Addr",
      extra: true,
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.extra).toBe("Unknown field");

    const proto = await withCookie(
      request(app).post(`${API}/customers`).set("Content-Type", "application/json"),
      adminCookie,
    ).send('{"name":"Proto Co","mobile":"9800001239","billingAddress":"Addr","__proto__":{"polluted":true}}');
    expect(proto.status).toBe(400);
    expect(proto.body.error.code).toBe("VALIDATION_ERROR");
    expect(proto.body.error.details.__proto__).toBe("Unknown field");
  });
});
