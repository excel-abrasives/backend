import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

let app: Express;
let execCookie: string;
let adminCookie: string;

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

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const adminId = newId();
  await prisma.user.create({
    data: {
      id: adminId,
      name: "Transporter Admin",
      email: "transporters-admin@test.local",
      phone: null,
      passwordHash: await hashPassword("TransporterAdminPass123!"),
      role: "ADMIN",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  const execId = newId();
  await prisma.user.create({
    data: {
      id: execId,
      name: "Transporter Exec",
      email: "transporters-exec@test.local",
      phone: null,
      passwordHash: await hashPassword("TransporterExecPass123!"),
      role: "SALES_EXEC",
      permissions: ["sales.work"],
      isActive: true,
      mustChangePassword: false,
    },
  });
  adminCookie = await login("transporters-admin@test.local", "TransporterAdminPass123!");
  execCookie = await login("transporters-exec@test.local", "TransporterExecPass123!");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Transporters master data", () => {
  it("requires authentication and lets any authenticated user list", async () => {
    expect((await request(app).get(`${API}/transporters`)).status).toBe(401);
    const res = await withCookie(request(app).get(`${API}/transporters`), execCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("creates, audits, and rejects duplicate names case-insensitively", async () => {
    const created = await withCookie(
      request(app).post(`${API}/transporters`),
      adminCookie,
    ).send({ name: "  Shree Roadlines  " });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      name: "Shree Roadlines",
      isActive: true,
    });

    const audits = await prisma.auditLog.findMany({
      where: { action: "transporter.created", entityId: created.body.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.entityType).toBe("transporter");

    const duplicate = await withCookie(
      request(app).post(`${API}/transporters`),
      adminCookie,
    ).send({ name: "shree roadlines" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toEqual({
      code: "CONFLICT",
      message: "A transporter with this name already exists",
    });

    const empty = await withCookie(
      request(app).post(`${API}/transporters`),
      adminCookie,
    ).send({ name: "   " });
    expect(empty.status).toBe(400);

    const unknown = await withCookie(
      request(app).post(`${API}/transporters`),
      adminCookie,
    ).send({ name: "Valid", extra: true });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.extra).toBe("Unknown field");
  });

  it("requires settings.manage for create and patch", async () => {
    const create = await withCookie(
      request(app).post(`${API}/transporters`),
      execCookie,
    ).send({ name: "Forbidden Transport" });
    expect(create.status).toBe(403);
    expect(create.body.error.code).toBe("FORBIDDEN");

    const patch = await withCookie(
      request(app).patch(`${API}/transporters/01J00000000000000000000000`),
      execCookie,
    ).send({ isActive: false });
    expect(patch.status).toBe(403);
  });

  it("lists case-insensitively ordered and filters by active", async () => {
    await prisma.transporter.createMany({
      data: [
        { id: newId(), name: "zeta Transport", isActive: true },
        { id: newId(), name: "Alpha Logistics", isActive: false },
        { id: newId(), name: "beta Carriers", isActive: true },
      ],
    });

    const all = await withCookie(request(app).get(`${API}/transporters`), execCookie);
    expect(all.status).toBe(200);
    const names = all.body.items.map((item: { name: string }) => item.name);
    expect(names).toEqual(["Alpha Logistics", "beta Carriers", "Shree Roadlines", "zeta Transport"]);

    const active = await withCookie(
      request(app).get(`${API}/transporters?active=true`),
      execCookie,
    );
    expect(active.status).toBe(200);
    expect(active.body.items.map((item: { name: string }) => item.name)).toEqual([
      "beta Carriers",
      "Shree Roadlines",
      "zeta Transport",
    ]);

    const inactive = await withCookie(
      request(app).get(`${API}/transporters?active=false`),
      execCookie,
    );
    expect(inactive.status).toBe(200);
    expect(inactive.body.items.map((item: { name: string }) => item.name)).toEqual([
      "Alpha Logistics",
    ]);

    const badQuery = await withCookie(
      request(app).get(`${API}/transporters?active=yes`),
      execCookie,
    );
    expect(badQuery.status).toBe(400);

    const unknownQuery = await withCookie(
      request(app).get(`${API}/transporters?bogus=1`),
      execCookie,
    );
    expect(unknownQuery.status).toBe(400);
  });

  it("patches name/isActive with audit before/after, duplicate 409, validation and 404", async () => {
    const created = await withCookie(
      request(app).post(`${API}/transporters`),
      adminCookie,
    ).send({ name: "Patch Transport" });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const renamed = await withCookie(
      request(app).patch(`${API}/transporters/${id}`),
      adminCookie,
    ).send({ name: "Renamed Transport", isActive: false });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toEqual({ id, name: "Renamed Transport", isActive: false });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "transporter.updated", entityId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit.meta).toEqual({
      before: { name: "Patch Transport", isActive: true },
      after: { name: "Renamed Transport", isActive: false },
    });

    const duplicate = await withCookie(
      request(app).patch(`${API}/transporters/${id}`),
      adminCookie,
    ).send({ name: "shree roadlines" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.message).toBe("A transporter with this name already exists");

    const emptyPatch = await withCookie(
      request(app).patch(`${API}/transporters/${id}`),
      adminCookie,
    ).send({});
    expect(emptyPatch.status).toBe(400);

    const missing = await withCookie(
      request(app).patch(`${API}/transporters/01J00000000000000000000000`),
      adminCookie,
    ).send({ name: "Nope" });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");
  });
});
