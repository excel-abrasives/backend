import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { buildCsv, escapeCsvField } from "../src/services/exports.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

let app: Express;
let adminId: string;
let managerId: string;
let managerName: string;
let exec1Id: string;
let exec2Id: string;

let adminCookie: string;
let managerCookie: string;
let execCookie: string;

let customer1Id: string;
let customer2Id: string;
let pi1Id: string;
let pi2Id: string;
let payment1Id: string;
let payment2Id: string;
let dispatch1Id: string;
let visit1Id: string;
let visit2Id: string;

const AUDIT_KEYS = [
  "id",
  "actorId",
  "actorName",
  "actorRole",
  "action",
  "entityType",
  "entityId",
  "meta",
  "ip",
  "createdAt",
].sort();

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

function auditSeedId(n: number): string {
  return `01JTESTAUDIT${String(n).padStart(14, "0")}`;
}

async function seedAudit(input: {
  id?: string;
  actorId?: string | null;
  actorName?: string;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  meta?: Record<string, unknown> | null;
  ip?: string | null;
  createdAt: Date;
}): Promise<string> {
  const id = input.id ?? newId();
  await prisma.auditLog.create({
    data: {
      id,
      actorId: input.actorId ?? null,
      actorName: input.actorName ?? "Seeder",
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      meta:
        input.meta === undefined || input.meta === null
          ? undefined
          : (input.meta as Prisma.InputJsonValue),
      ip: input.ip ?? null,
      createdAt: input.createdAt,
    },
  });
  return id;
}

async function createUser(input: {
  email: string;
  password: string;
  role: "ADMIN" | "MANAGER" | "SALES_EXEC";
  permissions: string[];
  name: string;
}): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: input.name,
      email: input.email,
      phone: null,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      permissions: input.permissions,
      isActive: true,
      mustChangePassword: false,
    },
  });
  return id;
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUser({
    email: "exp-admin@test.local",
    password: "ExpAdminPass123!",
    role: "ADMIN",
    permissions: [],
    name: "Admin",
  });
  managerName = "Reports Manager";
  managerId = await createUser({
    email: "exp-manager@test.local",
    password: "ExpManagerPass123!",
    role: "MANAGER",
    permissions: ["reports.export", "proformas.view_all", "visits.view_all", "customers.assign"],
    name: managerName,
  });
  exec1Id = await createUser({
    email: "exp-exec1@test.local",
    password: "ExpExec1Pass123!",
    role: "SALES_EXEC",
    permissions: [],
    name: "Exec One",
  });
  exec2Id = await createUser({
    email: "exp-exec2@test.local",
    password: "ExpExec2Pass123!",
    role: "SALES_EXEC",
    permissions: [],
    name: "Exec Two",
  });

  adminCookie = await login("exp-admin@test.local", "ExpAdminPass123!");
  managerCookie = await login("exp-manager@test.local", "ExpManagerPass123!");
  execCookie = await login("exp-exec1@test.local", "ExpExec1Pass123!");

  await prisma.transporter.create({
    data: { id: newId(), name: "Shree Roadlines", isActive: true },
  });
  const preferredTransport = await prisma.transporter.findFirstOrThrow({
    where: { name: "Shree Roadlines" },
  });
  customer1Id = newId();
  await prisma.customer.create({
    data: {
      id: customer1Id,
      name: 'Acme, "Steel"\nWorks',
      contacts: {
        create: [
          {
            id: newId(),
            name: 'Ravi "R"',
            mobile: "9876500001",
            email: "acme@example.test",
            sortIndex: 0,
          },
          {
            id: newId(),
            name: "Second, Contact",
            mobile: "9876500011",
            email: "second@example.test",
            sortIndex: 1,
          },
        ],
      },
      mobile: "9876500001",
      email: "acme@example.test",
      preferredTransportId: preferredTransport.id,
      billingAddress: 'Line1, "Block"\nFaridabad',
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
      dispatchRule: "ADVANCE",
      advancePctDefault: new Prisma.Decimal("50"),
      creditLimit: new Prisma.Decimal("100000.5"),
      creditDays: 30,
      isActive: true,
      ownerId: exec1Id,
      createdBy: exec1Id,
      createdAt: new Date("2026-02-01T10:00:00.000Z"),
    },
  });
  customer2Id = newId();
  await prisma.customer.create({
    data: {
      id: customer2Id,
      name: "Beta Traders",
      mobile: "9876500002",
      email: null,
      billingAddress: "Faridabad",
      gstin: null,
      stateCode: null,
      dispatchRule: "CREDIT",
      isActive: false,
      ownerId: exec2Id,
      createdBy: exec2Id,
      createdAt: new Date("2026-03-01T10:00:00.000Z"),
    },
  });

  pi1Id = newId();
  await prisma.proforma.create({
    data: {
      id: pi1Id,
      piNo: "EA/PI/2026-27/0001",
      fiscalYear: "2026-27",
      customerId: customer1Id,
      status: "ISSUED",
      revisionNo: 1,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: new Prisma.Decimal("50"),
      subtotal: new Prisma.Decimal("1000"),
      discountTotal: new Prisma.Decimal("0"),
      taxTotal: new Prisma.Decimal("180"),
      total: new Prisma.Decimal("1180"),
      createdBy: exec1Id,
      issuedAt: new Date("2026-02-05T09:00:00.000Z"),
      createdAt: new Date("2026-02-01T11:00:00.000Z"),
    },
  });
  pi2Id = newId();
  await prisma.proforma.create({
    data: {
      id: pi2Id,
      piNo: null,
      fiscalYear: null,
      customerId: customer2Id,
      status: "DRAFT",
      revisionNo: 0,
      dispatchRule: "CREDIT",
      requiredAdvancePct: null,
      subtotal: new Prisma.Decimal("500"),
      discountTotal: new Prisma.Decimal("0"),
      taxTotal: new Prisma.Decimal("0"),
      total: new Prisma.Decimal("500"),
      createdBy: exec2Id,
      issuedAt: null,
      createdAt: new Date("2026-03-02T11:00:00.000Z"),
    },
  });

  payment1Id = newId();
  await prisma.payment.create({
    data: {
      id: payment1Id,
      proformaId: pi1Id,
      customerId: customer1Id,
      amount: new Prisma.Decimal("590"),
      mode: "UPI",
      reference: 'UTR, "123"\nline',
      paidOn: new Date("2026-02-06T00:00:00.000Z"),
      source: "EXEC",
      status: "APPROVED",
      createdBy: exec1Id,
      approvedBy: adminId,
      decidedAt: new Date("2026-02-06T12:00:00.000Z"),
      rejectionReason: null,
      createdAt: new Date("2026-02-06T11:00:00.000Z"),
    },
  });
  payment2Id = newId();
  await prisma.payment.create({
    data: {
      id: payment2Id,
      proformaId: pi1Id,
      customerId: customer1Id,
      amount: new Prisma.Decimal("100"),
      mode: "CASH",
      reference: null,
      paidOn: new Date("2026-03-07T00:00:00.000Z"),
      source: "CUSTOMER_LINK",
      status: "REJECTED",
      createdBy: null,
      approvedBy: null,
      decidedAt: null,
      rejectionReason: 'not, "valid"',
      createdAt: new Date("2026-03-07T11:00:00.000Z"),
    },
  });

  dispatch1Id = newId();
  await prisma.dispatchEntry.create({
    data: {
      id: dispatch1Id,
      proformaId: pi1Id,
      dispatchedAt: new Date("2026-02-10T08:00:00.000Z"),
      dispatchRef: 'DISP/1, "A"',
      transport: "Truck\nFast",
      notes: "Line1\r\nLine2",
      markedBy: adminId,
      createdAt: new Date("2026-02-10T12:00:00.000Z"),
    },
  });

  visit1Id = newId();
  await prisma.visit.create({
    data: {
      id: visit1Id,
      execId: exec1Id,
      customerId: customer1Id,
      placeName: 'Site, "One"',
      lat: new Prisma.Decimal("28.4089123"),
      lng: new Prisma.Decimal("77.3177894"),
      accuracyM: new Prisma.Decimal("12.5"),
      notes: "note\nline",
      checkedInAt: new Date("2026-02-15T09:00:00.000Z"),
      checkedOutAt: null,
      receivedAt: new Date("2026-02-15T09:05:00.000Z"),
    },
  });
  await prisma.visitPhoto.create({
    data: {
      id: newId(),
      visitId: visit1Id,
      execId: exec1Id,
      storageKey: `visits/${exec1Id}/2026-02/photo1.jpg`,
      takenAtDevice: new Date("2026-02-15T09:01:00.000Z"),
      lat: new Prisma.Decimal("28.4089123"),
      lng: new Prisma.Decimal("77.3177894"),
      accuracyM: new Prisma.Decimal("5.00"),
      deviceId: "device-1",
      width: 1280,
      height: 720,
      bytes: 12345,
      sha256: "a".repeat(64),
      receivedAt: new Date("2026-02-15T09:05:00.000Z"),
    },
  });
  visit2Id = newId();
  await prisma.visit.create({
    data: {
      id: visit2Id,
      execId: exec2Id,
      customerId: null,
      placeName: "Site Two",
      lat: new Prisma.Decimal("29.1234567"),
      lng: new Prisma.Decimal("78.7654321"),
      accuracyM: null,
      notes: null,
      checkedInAt: new Date("2026-03-15T09:00:00.000Z"),
      checkedOutAt: new Date("2026-03-15T10:00:00.000Z"),
      receivedAt: new Date("2026-03-15T09:05:00.000Z"),
    },
  });
});

describe("CSV helpers", () => {
  it("escapes commas, quotes, CR and LF and emits CRLF rows", () => {
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(undefined)).toBe("");
    expect(escapeCsvField("plain")).toBe("plain");
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('a"b')).toBe('"a""b"');
    expect(escapeCsvField("a\nb")).toBe('"a\nb"');
    expect(escapeCsvField("a\rb")).toBe('"a\rb"');
    expect(escapeCsvField(true)).toBe("true");
    const csv = buildCsv(["a", "b"], [["x,y", 'q"z']]);
    expect(csv).toBe('a,b\r\n"x,y","q""z"\r\n');
  });
});

describe("GET /api/v1/audit-log", () => {
  beforeEach(async () => {
    await prisma.auditLog.deleteMany({});
  });

  it("enforces auth + reports.export (ADMIN passes) and returns 401/403", async () => {
    const anon = await request(app).get(`${API}/audit-log`);
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("UNAUTHENTICATED");

    const exec = await withCookie(request(app).get(`${API}/audit-log`), execCookie);
    expect(exec.status).toBe(403);
    expect(exec.body.error.code).toBe("FORBIDDEN");

    const manager = await withCookie(request(app).get(`${API}/audit-log`), managerCookie);
    expect(manager.status).toBe(200);
    expect(manager.body).toEqual({ items: [], nextCursor: null });

    const admin = await withCookie(request(app).get(`${API}/audit-log`), adminCookie);
    expect(admin.status).toBe(200);
  });

  it("lists newest first with the exact item shape and filters", async () => {
    const r1 = await seedAudit({
      id: auditSeedId(1),
      actorId: exec1Id,
      actorName: "Exec One",
      actorRole: "SALES_EXEC",
      action: "customer.created",
      entityType: "customer",
      entityId: "ENT0000000000000000000001",
      meta: { a: 1 },
      ip: "1.1.1.1",
      createdAt: new Date("2026-01-01T10:00:00.000Z"),
    });
    const r2 = await seedAudit({
      id: auditSeedId(2),
      actorId: managerId,
      actorName: managerName,
      actorRole: "MANAGER",
      action: "payment.approved",
      entityType: "payment",
      entityId: "ENT0000000000000000000002",
      createdAt: new Date("2026-01-02T10:00:00.000Z"),
    });
    const r3 = await seedAudit({
      id: auditSeedId(3),
      action: "export.customers",
      entityType: "export",
      actorName: "cron",
      actorId: null,
      meta: { resource: "customers", rows: 2 },
      createdAt: new Date("2026-01-03T10:00:00.000Z"),
    });

    const all = await withCookie(request(app).get(`${API}/audit-log`), managerCookie);
    expect(all.status).toBe(200);
    expect(all.body.items.map((i: { id: string }) => i.id)).toEqual([r3, r2, r1]);
    expect(all.body.nextCursor).toBeNull();
    expect(Object.keys(all.body.items[0]).sort()).toEqual(AUDIT_KEYS);
    expect(all.body.items[0]).toMatchObject({
      id: r3,
      actorId: null,
      actorName: "cron",
      actorRole: null,
      action: "export.customers",
      entityType: "export",
      entityId: null,
      meta: { resource: "customers", rows: 2 },
      ip: null,
      createdAt: "2026-01-03T10:00:00.000Z",
    });
    expect(all.body.items[2]).toMatchObject({
      id: r1,
      actorId: exec1Id,
      actorName: "Exec One",
      actorRole: "SALES_EXEC",
      meta: { a: 1 },
      ip: "1.1.1.1",
    });

    const byActor = await withCookie(
      request(app).get(`${API}/audit-log?actorId=${exec1Id}`),
      managerCookie,
    );
    expect(byActor.body.items.map((i: { id: string }) => i.id)).toEqual([r1]);

    const byAction = await withCookie(
      request(app).get(`${API}/audit-log?action=payment.approved`),
      managerCookie,
    );
    expect(byAction.body.items.map((i: { id: string }) => i.id)).toEqual([r2]);

    const byEntity = await withCookie(
      request(app).get(
        `${API}/audit-log?entityType=payment&entityId=ENT0000000000000000000002`,
      ),
      managerCookie,
    );
    expect(byEntity.body.items.map((i: { id: string }) => i.id)).toEqual([r2]);

    // Date-only UTC day bounds: [from 00:00Z, to+1day 00:00Z).
    const day = await withCookie(
      request(app).get(`${API}/audit-log?from=2026-01-02&to=2026-01-02`),
      managerCookie,
    );
    expect(day.body.items.map((i: { id: string }) => i.id)).toEqual([r2]);

    const fromOnly = await withCookie(
      request(app).get(`${API}/audit-log?from=2026-01-02`),
      managerCookie,
    );
    expect(fromOnly.body.items.map((i: { id: string }) => i.id)).toEqual([r3, r2]);

    const toOnly = await withCookie(
      request(app).get(`${API}/audit-log?to=2026-01-02`),
      managerCookie,
    );
    expect(toOnly.body.items.map((i: { id: string }) => i.id)).toEqual([r2, r1]);
  });

  it("includes rows on UTC day boundaries and paginates with cursor", async () => {
    const startOfDay = await seedAudit({
      action: "a.day_start",
      entityType: "x",
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    const endOfDay = await seedAudit({
      action: "a.day_end",
      entityType: "x",
      createdAt: new Date("2026-01-02T23:59:59.999Z"),
    });
    const nextDay = await seedAudit({
      action: "a.next_day",
      entityType: "x",
      createdAt: new Date("2026-01-03T00:00:00.000Z"),
    });

    const day = await withCookie(
      request(app).get(`${API}/audit-log?from=2026-01-02&to=2026-01-02`),
      managerCookie,
    );
    expect(day.body.items.map((i: { id: string }) => i.id)).toEqual([endOfDay, startOfDay]);

    const page1 = await withCookie(
      request(app).get(`${API}/audit-log?limit=2`),
      managerCookie,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((i: { id: string }) => i.id)).toEqual([nextDay, endOfDay]);
    expect(typeof page1.body.nextCursor).toBe("string");

    const page2 = await withCookie(
      request(app).get(`${API}/audit-log?limit=2&cursor=${page1.body.nextCursor}`),
      managerCookie,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((i: { id: string }) => i.id)).toEqual([startOfDay]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("rejects unknown query fields and invalid dates/cursor/limit with 400", async () => {
    const unknown = await withCookie(
      request(app).get(`${API}/audit-log?foo=bar`),
      managerCookie,
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.foo).toBeDefined();

    for (const bad of ["2026-02-30", "2026-1-1", "not-a-date"]) {
      const res = await withCookie(
        request(app).get(`${API}/audit-log?from=${encodeURIComponent(bad)}`),
        managerCookie,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details.from).toBeDefined();
    }

    const badCursor = await withCookie(
      request(app).get(`${API}/audit-log?cursor=not-a-cursor!`),
      managerCookie,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBe("Invalid cursor");

    for (const limit of ["0", "101", "abc"]) {
      const res = await withCookie(
        request(app).get(`${API}/audit-log?limit=${limit}`),
        managerCookie,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details.limit).toBeDefined();
    }

    const duplicate = await withCookie(
      request(app).get(`${API}/audit-log?action=a&action=b`),
      managerCookie,
    );
    expect(duplicate.status).toBe(400);
  });
});

describe("GET /api/v1/exports/:resource.csv", () => {
  beforeEach(async () => {
    await prisma.auditLog.deleteMany({});
  });

  it("enforces auth and reports.export", async () => {
    const anon = await request(app).get(`${API}/exports/customers.csv`);
    expect(anon.status).toBe(401);

    const exec = await withCookie(
      request(app).get(`${API}/exports/customers.csv`),
      execCookie,
    );
    expect(exec.status).toBe(403);
    expect(exec.body.error.code).toBe("FORBIDDEN");

    const admin = await withCookie(
      request(app).get(`${API}/exports/customers.csv`),
      adminCookie,
    );
    expect(admin.status).toBe(200);
  });

  it("exports all 5 resources with headers, rows, escaping and an audit row", async () => {
    const cases: Array<{
      resource: string;
      header: string;
      mustContain: string[];
      rows: number;
    }> = [
      {
        resource: "customers",
        header:
          "id,name,contactPerson,mobile,email,billingAddress,gstin,stateCode,dispatchRule,advancePctDefault,creditLimit,creditDays,isActive,createdAt,contact2Name,contact2Mobile,contact2Email,preferredTransport",
        mustContain: [
          customer1Id,
          customer2Id,
          '"Acme, ""Steel""\nWorks"',
          '"Line1, ""Block""\nFaridabad"',
          "50.00",
          "100000.50",
          "false",
          '"Second, Contact"',
          "9876500011",
          "second@example.test",
          "Shree Roadlines",
        ],
        rows: 2,
      },
      {
        resource: "proformas",
        header:
          "id,piNo,fiscalYear,status,revisionNo,customerId,customerName,dispatchRule,requiredAdvancePct,subtotal,discountTotal,taxTotal,total,issuedAt,createdAt",
        mustContain: [
          pi1Id,
          pi2Id,
          "EA/PI/2026-27/0001",
          "1180.00",
          "2026-02-05T09:00:00.000Z",
          "2026-03-02T11:00:00.000Z",
        ],
        rows: 2,
      },
      {
        resource: "payments",
        header:
          "id,proformaId,piNo,customerId,customerName,amount,mode,reference,paidOn,source,status,createdById,createdByName,approvedById,approvedByName,decidedAt,rejectionReason,createdAt",
        mustContain: [
          payment1Id,
          payment2Id,
          "590.00",
          "2026-02-06",
          "2026-02-06T12:00:00.000Z",
          '"UTR, ""123""\nline"',
          '"not, ""valid"""',
        ],
        rows: 2,
      },
      {
        resource: "dispatch",
        header:
          "id,proformaId,piNo,customerId,customerName,dispatchedAt,dispatchRef,transport,notes,markedById,markedByName,createdAt,item,qty,unit",
        mustContain: [
          dispatch1Id,
          "DISP/1",
          '"DISP/1, ""A"""',
          '"Truck\nFast"',
          '"Line1\r\nLine2"',
          adminId,
        ],
        rows: 1,
      },
      {
        resource: "visits",
        header:
          "id,execId,execName,customerId,placeName,lat,lng,accuracyM,notes,checkedInAt,checkedOutAt,receivedAt,photoCount,createdAt",
        mustContain: [
          visit1Id,
          visit2Id,
          "28.4089123",
          "77.3177894",
          "12.50",
          '"Site, ""One"""',
          "2026-02-15T09:05:00.000Z",
        ],
        rows: 2,
      },
    ];

    for (const c of cases) {
      const res = await withCookie(
        request(app).get(`${API}/exports/${c.resource}.csv`),
        managerCookie,
      );
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/csv");
      expect(res.headers["content-type"]).toContain("charset=utf-8");
      expect(res.headers["content-disposition"]).toBe(
        `attachment; filename="${c.resource}.csv"`,
      );
      expect(res.headers["cache-control"]).toBe("no-store");
      const text = res.text;
      expect(text.startsWith(`${c.header}\r\n`)).toBe(true);
      for (const needle of c.mustContain) {
        expect(text).toContain(needle);
      }

      const auditRow = await prisma.auditLog.findFirst({
        where: { action: `export.${c.resource}` },
        orderBy: [{ createdAt: "desc" }],
      });
      expect(auditRow).not.toBeNull();
      expect(auditRow).toMatchObject({
        actorId: managerId,
        actorName: managerName,
        actorRole: "MANAGER",
        action: `export.${c.resource}`,
        entityType: "export",
        entityId: null,
        meta: {
          resource: c.resource,
          from: null,
          to: null,
          rows: c.rows,
        },
      });
      expect(auditRow!.ip).toBeTruthy();
    }
  });

  it("filters each resource by from/to on its date column", async () => {
    // customers createdAt
    let res = await withCookie(
      request(app).get(`${API}/exports/customers.csv?from=2026-02-01&to=2026-02-01`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain(customer1Id);
    expect(res.text).not.toContain(customer2Id);
    let auditRow = await prisma.auditLog.findFirst({
      where: { action: "export.customers" },
    });
    expect(auditRow!.meta).toMatchObject({
      from: "2026-02-01",
      to: "2026-02-01",
      rows: 1,
    });

    // proformas createdAt
    res = await withCookie(
      request(app).get(`${API}/exports/proformas.csv?from=2026-03-01`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).not.toContain(pi1Id);
    expect(res.text).toContain(pi2Id);

    // payments createdAt
    res = await withCookie(
      request(app).get(`${API}/exports/payments.csv?to=2026-02-28`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain(payment1Id);
    expect(res.text).not.toContain(payment2Id);

    // dispatch createdAt
    res = await withCookie(
      request(app).get(`${API}/exports/dispatch.csv?from=2026-02-10&to=2026-02-10`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain(dispatch1Id);

    res = await withCookie(
      request(app).get(`${API}/exports/dispatch.csv?from=2026-02-11`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).not.toContain(dispatch1Id);

    // visits filtered on checkedInAt (not createdAt/receivedAt)
    res = await withCookie(
      request(app).get(`${API}/exports/visits.csv?from=2026-02-01&to=2026-02-28`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain(visit1Id);
    expect(res.text).not.toContain(visit2Id);
    auditRow = await prisma.auditLog.findFirst({
      where: { action: "export.visits" },
    });
    expect(auditRow!.meta).toMatchObject({
      resource: "visits",
      from: "2026-02-01",
      to: "2026-02-28",
      rows: 1,
    });
  });

  it("scopes CSV exports to owned customers for callers without view_all", async () => {
    const scopedId = await createUser({
      email: "exp-scoped@test.local",
      password: "ExpScopedPass123!",
      role: "SALES_EXEC",
      permissions: ["reports.export"],
      name: "Scoped Exporter",
    });
    const scopedCookie = await login("exp-scoped@test.local", "ExpScopedPass123!");
    const ownedCustomerId = newId();
    await prisma.customer.create({
      data: {
        id: ownedCustomerId,
        name: "Scoped Export Customer",
        mobile: "9876500098",
        billingAddress: "Faridabad",
        ownerId: scopedId,
        createdBy: scopedId,
      },
    });

    const customersRes = await withCookie(
      request(app).get(`${API}/exports/customers.csv`),
      scopedCookie,
    );
    expect(customersRes.status).toBe(200);
    expect(customersRes.text).toContain(ownedCustomerId);
    expect(customersRes.text).not.toContain(customer1Id);
    expect(customersRes.text).not.toContain(customer2Id);

    const proformasRes = await withCookie(
      request(app).get(`${API}/exports/proformas.csv`),
      scopedCookie,
    );
    expect(proformasRes.status).toBe(200);
    expect(proformasRes.text).not.toContain(pi1Id);
    expect(proformasRes.text).not.toContain(pi2Id);

    const paymentsRes = await withCookie(
      request(app).get(`${API}/exports/payments.csv`),
      scopedCookie,
    );
    expect(paymentsRes.status).toBe(200);
    expect(paymentsRes.text).not.toContain(payment1Id);
    expect(paymentsRes.text).not.toContain(payment2Id);

    const visitsRes = await withCookie(
      request(app).get(`${API}/exports/visits.csv`),
      scopedCookie,
    );
    expect(visitsRes.status).toBe(200);
    expect(visitsRes.text).not.toContain(visit1Id);
    expect(visitsRes.text).not.toContain(visit2Id);
  });

  it("returns 404 for unknown resources/bad paths and 400 for bad query", async () => {
    for (const path of [
      "unknown.csv",
      "customers.txt",
      "customers",
      "..%2Fcustomers.csv",
    ]) {
      const res = await withCookie(
        request(app).get(`${API}/exports/${path}`),
        managerCookie,
      );
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }

    const unknownQuery = await withCookie(
      request(app).get(`${API}/exports/customers.csv?foo=bar`),
      managerCookie,
    );
    expect(unknownQuery.status).toBe(400);

    const badDate = await withCookie(
      request(app).get(`${API}/exports/customers.csv?from=2026-02-30`),
      managerCookie,
    );
    expect(badDate.status).toBe(400);
    expect(badDate.body.error.details.from).toBeDefined();

    const duplicate = await withCookie(
      request(app).get(
        `${API}/exports/customers.csv?from=2026-02-01&from=2026-02-02`,
      ),
      managerCookie,
    );
    expect(duplicate.status).toBe(400);

    const reversed = await withCookie(
      request(app).get(`${API}/exports/customers.csv?from=2026-03-01&to=2026-02-01`),
      managerCookie,
    );
    expect(reversed.status).toBe(400);
    expect(reversed.body.error.code).toBe("VALIDATION_ERROR");
    expect(reversed.body.error.details.from).toBeTruthy();

    // No audit row for rejected requests.
    expect(await prisma.auditLog.count({ where: { entityType: "export" } })).toBe(0);
  });
});

describe("P2 hardening: CSV formula injection", () => {
  it("escapeCsvField prefixes formula starters with a single quote and still quotes when needed", () => {
    expect(escapeCsvField("=1+1")).toBe("'=1+1");
    expect(escapeCsvField("+1+1")).toBe("'+1+1");
    expect(escapeCsvField("-1+1")).toBe("'-1+1");
    expect(escapeCsvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvField("\t=1")).toBe("'\t=1");
    expect(escapeCsvField("\r=1")).toBe("\"'\r=1\"");
    expect(escapeCsvField("Normal text")).toBe("Normal text");
    expect(escapeCsvField("Acme, Ltd")).toBe('"Acme, Ltd"');
  });

  it("neutralises a customer name that looks like a formula in customers.csv", async () => {
    const evilName = '=HYPERLINK("http://evil","x")';
    const created = await withCookie(request(app).post(`${API}/customers`), adminCookie).send({
      name: evilName,
      mobile: "9876500099",
      contacts: [{ name: "Formula Person", mobile: "9876500099" }],
      billingAddress: "Formula Street",
      dispatchRule: "FULL",
    });
    expect(created.status).toBe(201);

    const res = await withCookie(
      request(app).get(`${API}/exports/customers.csv`),
      managerCookie,
    );
    expect(res.status).toBe(200);
    const line = res.text
      .split("\r\n")
      .find((row) => row.includes(created.body.id as string));
    expect(line).toBeTruthy();
    expect(line).toContain('"\'=HYPERLINK(""http://evil"",""x"")"');
  });
});
