import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";
import { withCookie, login, createUserDirect } from "./helpers.ts";

const createUserId = async (input: Parameters<typeof createUserDirect>[0]): Promise<string> =>
  (await createUserDirect(input)).id;

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "customers-admin@test.local";
const ADMIN_PASSWORD = "CustomersAdminPass123!";
const EXEC1_EMAIL = "customers-exec1@test.local";
const EXEC1_PASSWORD = "CustomersExec1Pass123!";
const EXEC2_EMAIL = "customers-exec2@test.local";
const EXEC2_PASSWORD = "CustomersExec2Pass123!";
const MANAGER_EMAIL = "customers-manager@test.local";
const MANAGER_PASSWORD = "CustomersManagerPass123!";

let app: Express;
let adminId: string;
let exec1Id: string;
let exec2Id: string;
let adminCookie: string;
let exec1Cookie: string;
let exec2Cookie: string;
let managerCookie: string;
function customerBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "Acme Tools",
    contactPerson: "Ravi Kumar",
    mobile: "9876500001",
    email: "sales@acme.test",
    billingAddress: "12 Industrial Area, Faridabad",
    gstin: "06ABCDE1234F1Z5",
    pan: "ABCDE1234F",
    stateCode: "06",
    dispatchRule: "ADVANCE",
    advancePctDefault: "50",
    creditLimit: "12500.5",
    creditDays: 15,
    notes: "Priority customer",
    ...overrides,
  };
}

async function createCustomerAs(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<request.Response> {
  return withCookie(request(app).post("/api/v1/customers"), cookie, ORIGIN).send(customerBody(overrides));
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUserId({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "ADMIN",
  });
  exec1Id = await createUserId({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
  });
  exec2Id = await createUserId({
    email: EXEC2_EMAIL,
    password: EXEC2_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
  });
  await createUserId({
    email: MANAGER_EMAIL,
    password: MANAGER_PASSWORD,
    role: "MANAGER",
    permissions: ["proformas.view_all", "customers.assign"],
  });

  adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
  exec1Cookie = await login(app, EXEC1_EMAIL, EXEC1_PASSWORD, ORIGIN);
  exec2Cookie = await login(app, EXEC2_EMAIL, EXEC2_PASSWORD, ORIGIN);
  managerCookie = await login(app, MANAGER_EMAIL, MANAGER_PASSWORD, ORIGIN);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/v1/customers", () => {
  it("creates a customer with the full shape, normalises decimals, and audits customer.created", async () => {
    const res = await createCustomerAs(exec1Cookie, {
      name: "  Acme Tools  ",
      mobile: " 9876500001 ",
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: "Acme Tools",
      mobile: "9876500001",
      contactPerson: "Ravi Kumar",
      contacts: [
        { name: "Ravi Kumar", mobile: "9876500001", email: "sales@acme.test" },
      ],
      preferredTransport: null,
      email: "sales@acme.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      stateCode: "06",
      dispatchRule: "ADVANCE",
      advancePctDefault: "50.00",
      creditLimit: "12500.50",
      creditDays: 15,
      notes: "Priority customer",
      isActive: true,
      createdBy: exec1Id,
      owner: { id: exec1Id, name: "User customers-exec1@test.local" },
      duplicateWarning: false,
      duplicates: [],
    });
    expect(Object.keys(res.body).sort()).toEqual(
      [
        "id",
        "name",
        "contactPerson",
        "contacts",
        "mobile",
        "email",
        "billingAddress",
        "gstin",
        "pan",
        "stateCode",
        "dispatchRule",
        "advancePctDefault",
        "creditLimit",
        "creditDays",
        "notes",
        "preferredTransport",
        "isActive",
        "createdBy",
        "owner",
        "createdAt",
        "updatedAt",
        "duplicateWarning",
        "duplicates",
      ].sort(),
    );
    expect(new Date(res.body.createdAt).toISOString()).toBe(res.body.createdAt);
    expect(new Date(res.body.updatedAt).toISOString()).toBe(res.body.updatedAt);

    const audits = await prisma.auditLog.findMany({
      where: { action: "customer.created", entityId: res.body.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(exec1Id);
    expect(audits[0]!.entityType).toBe("customer");
    expect(audits[0]!.actorRole).toBe("SALES_EXEC");
    expect(audits[0]!.ip).toBeTruthy();
    expect((audits[0]!.meta as { ownerId: string }).ownerId).toBe(exec1Id);
  });

  it("normalises empty optional strings to null and defaults dispatchRule to ADVANCE", async () => {
    const res = await createCustomerAs(exec1Cookie, {
      name: "Null Fields Co",
      mobile: "9876500002",
      contactPerson: undefined,
      contacts: [{ name: "Null Contact", mobile: "9876500002" }],
      email: "",
      gstin: "",
      pan: "",
      stateCode: "",
      advancePctDefault: "",
      creditLimit: "",
      creditDays: "",
      notes: "",
      dispatchRule: undefined,
    });
    expect(res.status).toBe(201);
    expect(res.body.contactPerson).toBe("Null Contact");
    expect(res.body.contacts).toEqual([
      { name: "Null Contact", mobile: "9876500002", email: null },
    ]);
    expect(res.body.email).toBeNull();
    expect(res.body.gstin).toBeNull();
    expect(res.body.pan).toBeNull();
    expect(res.body.stateCode).toBeNull();
    expect(res.body.advancePctDefault).toBeNull();
    expect(res.body.creditLimit).toBeNull();
    expect(res.body.creditDays).toBeNull();
    expect(res.body.notes).toBeNull();
    expect(res.body.dispatchRule).toBe("ADVANCE");
  });

  it("returns 400 VALIDATION_ERROR for unknown fields and invalid values", async () => {
    const unknown = await createCustomerAs(exec1Cookie, {
      name: "Unknown Field Co",
      mobile: "9876500003",
      createdBy: adminId,
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.createdBy).toBe("Unknown field");

    const zeroPct = await createCustomerAs(exec1Cookie, {
      name: "Bad Pct Co",
      mobile: "9876500004",
      advancePctDefault: "0",
    });
    expect(zeroPct.status).toBe(400);
    expect(zeroPct.body.error.details.advancePctDefault).toBeTruthy();

    const highPct = await createCustomerAs(exec1Cookie, {
      name: "Bad Pct Co 2",
      mobile: "9876500005",
      advancePctDefault: "100.01",
    });
    expect(highPct.status).toBe(400);
    expect(highPct.body.error.details.advancePctDefault).toBeTruthy();

    const scalePct = await createCustomerAs(exec1Cookie, {
      name: "Bad Pct Co 3",
      mobile: "9876500006",
      advancePctDefault: "50.123",
    });
    expect(scalePct.status).toBe(400);
    expect(scalePct.body.error.details.advancePctDefault).toBeTruthy();

    const badEmail = await createCustomerAs(exec1Cookie, {
      name: "Bad Email Co",
      mobile: "9876500007",
      email: "not-an-email",
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.details.email).toBeTruthy();

    const missingRequired = await createCustomerAs(exec1Cookie, {
      name: "Missing Address Co",
      mobile: "9876500008",
      billingAddress: undefined,
    });
    expect(missingRequired.status).toBe(400);
    expect(missingRequired.body.error.details.billingAddress).toBeTruthy();

    const longKey = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", "k".repeat(81)),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Long Key Co", mobile: "9876500009" }));
    expect(longKey.status).toBe(400);
    expect(longKey.body.error.details.idempotencyKey).toBeTruthy();
  });

  it("normalises mobile to digits on create/patch, rejects invalid lengths and matches duplicate warnings", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Formatted Mobile Co",
      mobile: " +91 (97000)-02040 ",
    });
    expect(created.status).toBe(201);
    expect(created.body.mobile).toBe("919700002040");

    const patched = await withCookie(
      request(app).patch(`/api/v1/customers/${created.body.id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ mobile: "91-97000-02041" });
    expect(patched.status).toBe(200);
    expect(patched.body.mobile).toBe("919700002041");

    const duplicate = await createCustomerAs(exec2Cookie, {
      name: "Formatted Dup Co",
      mobile: "+91 97000 02041",
    });
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.mobile).toBe("919700002041");
    expect(duplicate.body.duplicateWarning).toBe(true);
    expect(duplicate.body.duplicates).toContainEqual({
      id: created.body.id,
      name: "Formatted Mobile Co",
      mobile: "919700002041",
    });

    const invalid = await createCustomerAs(exec1Cookie, {
      name: "Bad Mobile Co",
      mobile: "12-ab",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
    expect(invalid.body.error.details.mobile).toBeTruthy();
  });

  it("soft duplicate warning matches exact mobile or name without blocking", async () => {
    const first = await createCustomerAs(exec1Cookie, {
      name: "Alpha Traders",
      mobile: "9111111111",
    });
    expect(first.status).toBe(201);

    const byMobile = await createCustomerAs(exec2Cookie, {
      name: "Beta Traders",
      mobile: "9111111111",
    });
    expect(byMobile.status).toBe(201);
    expect(byMobile.body.duplicateWarning).toBe(true);
    expect(byMobile.body.duplicates).toEqual([
      { id: first.body.id, name: "Alpha Traders", mobile: "9111111111" },
    ]);

    const byName = await createCustomerAs(exec2Cookie, {
      name: "alpha traders",
      mobile: "9222222222",
    });
    expect(byName.status).toBe(201);
    expect(byName.body.duplicateWarning).toBe(true);
    expect(byName.body.duplicates).toEqual(
      expect.arrayContaining([
        { id: first.body.id, name: "Alpha Traders", mobile: "9111111111" },
      ]),
    );
  });

  it("replays Idempotency-Key per user/endpoint: same id, one row, one audit; other user gets own row", async () => {
    const key = "idem-customer-1";
    const body = { name: "Idem Customer One", mobile: "9333333331" };

    const first = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody(body));
    expect(first.status).toBe(201);

    const second = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody(body));
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body).toEqual(first.body);

    expect(await prisma.customer.count({ where: { id: first.body.id } })).toBe(1);
    const keyRow = await prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId: exec1Id, key } },
    });
    expect(keyRow).toBeTruthy();
    expect(keyRow!.entityId).toBe(first.body.id);
    expect(keyRow!.statusCode).toBe(201);
    expect(keyRow!.entityType).toBe("customer");
    expect(
      await prisma.auditLog.count({
        where: { action: "customer.created", entityId: first.body.id },
      }),
    ).toBe(1);

    const otherUser = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec2Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Idem Customer Two", mobile: "9333333332" }));
    expect(otherUser.status).toBe(201);
    expect(otherUser.body.id).not.toBe(first.body.id);
    expect(
      await prisma.idempotencyKey.count({ where: { key } }),
    ).toBe(2);
  });

  it("replay with a missing entity returns 409 CONFLICT", async () => {
    const key = "idem-stale-1";
    const created = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Stale Idem Co", mobile: "9333333333" }));
    expect(created.status).toBe(201);
    await prisma.customer.delete({ where: { id: created.body.id } });

    const replay = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Stale Idem Co", mobile: "9333333333" }));
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe("CONFLICT");
  });

  it("replay revalidates current ownership scope and returns 409 when reassigned away", async () => {
    const key = "idem-scope-reassigned-1";
    const created = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Reassigned Idem Co", mobile: "9333333334" }));
    expect(created.status).toBe(201);

    const reassigned = await withCookie(
      request(app).patch(`/api/v1/customers/${created.body.id}`),
      managerCookie,
      ORIGIN,
    ).send({ ownerId: exec2Id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.owner.id).toBe(exec2Id);

    const replay = await withCookie(
      request(app).post("/api/v1/customers").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(customerBody({ name: "Reassigned Idem Co", mobile: "9333333334" }));
    expect(replay.status).toBe(409);
    expect(replay.body.error).toEqual({
      code: "CONFLICT",
      message: "Idempotency key points to a record that no longer exists",
    });
    expect(replay.body.id).toBeUndefined();
    expect(replay.body.owner).toBeUndefined();
  });
});

describe("GET /api/v1/customers", () => {
  it("lists light items scoped to own customers unless proformas.view_all", async () => {
    const own = await createCustomerAs(exec1Cookie, {
      name: "Scope Own Customer",
      mobile: "9444444441",
    });
    const other = await createCustomerAs(exec2Cookie, {
      name: "Scope Other Customer",
      mobile: "9444444442",
    });
    expect(own.status).toBe(201);
    expect(other.status).toBe(201);

    const exec1List = await withCookie(
      request(app).get("/api/v1/customers?limit=100"),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1List.status).toBe(200);
    expect(exec1List.body.items.length).toBeGreaterThan(0);
    expect(Object.keys(exec1List.body.items[0]).sort()).toEqual(
      [
        "id",
        "name",
        "contactPerson",
        "contacts",
        "mobile",
        "email",
        "preferredTransport",
        "dispatchRule",
        "advancePctDefault",
        "isActive",
        "createdAt",
        "owner",
      ].sort(),
    );
    const expectedOwnIds = (
      await prisma.customer.findMany({ where: { ownerId: exec1Id }, select: { id: true } })
    ).map((c) => c.id);
    expect(exec1List.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
      expectedOwnIds.sort(),
    );
    expect(exec1List.body.items.map((i: { id: string }) => i.id)).not.toContain(other.body.id);

    const exec2List = await withCookie(
      request(app).get("/api/v1/customers?limit=100"),
      exec2Cookie,
      ORIGIN,
    );
    const exec2Ids = exec2List.body.items.map((i: { id: string }) => i.id);
    expect(exec2Ids).toContain(other.body.id);
    expect(exec2Ids).not.toContain(own.body.id);

    const managerList = await withCookie(
      request(app).get("/api/v1/customers?limit=100"),
      managerCookie,
      ORIGIN,
    );
    const managerIds = managerList.body.items.map((i: { id: string }) => i.id);
    expect(managerIds).toEqual(expect.arrayContaining([own.body.id, other.body.id]));
    expect(managerList.body.nextCursor).toBeNull();

    const adminList = await withCookie(
      request(app).get("/api/v1/customers?limit=100"),
      adminCookie,
      ORIGIN,
    );
    const adminIds = adminList.body.items.map((i: { id: string }) => i.id);
    expect(adminIds).toEqual(expect.arrayContaining([own.body.id, other.body.id]));
  });

  it("supports q, active, cursor pagination and rejects unknown/invalid params", async () => {
    const p1 = await createCustomerAs(exec1Cookie, {
      name: "PaginationCo One",
      mobile: "9555555501",
    });
    const p2 = await createCustomerAs(exec1Cookie, {
      name: "PaginationCo Two",
      mobile: "9555555502",
    });
    const p3 = await createCustomerAs(exec1Cookie, {
      name: "PaginationCo Three",
      mobile: "9555555503",
    });
    expect([p1.status, p2.status, p3.status]).toEqual([201, 201, 201]);

    const search = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "PaginationCo" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(search.status).toBe(200);
    expect(search.body.items).toHaveLength(3);

    const byMobile = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "555555502" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(byMobile.status).toBe(200);
    expect(byMobile.body.items.map((i: { id: string }) => i.id)).toEqual([p2.body.id]);

    const page1 = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "PaginationCo", limit: "2" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await withCookie(
      request(app)
        .get("/api/v1/customers")
        .query({ q: "PaginationCo", limit: "2", cursor: page1.body.nextCursor }),
      exec1Cookie,
      ORIGIN,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
    const pagedIds = [
      ...page1.body.items.map((i: { id: string }) => i.id),
      ...page2.body.items.map((i: { id: string }) => i.id),
    ];
    expect(pagedIds.sort()).toEqual(
      [p1.body.id, p2.body.id, p3.body.id].sort(),
    );

    const inactive = await withCookie(
      request(app).patch(`/api/v1/customers/${p1.body.id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ isActive: false });
    expect(inactive.status).toBe(200);
    expect(inactive.body.isActive).toBe(false);

    const activeFalse = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "PaginationCo", active: "false" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(activeFalse.status).toBe(200);
    expect(activeFalse.body.items.map((i: { id: string }) => i.id)).toEqual([p1.body.id]);

    const activeTrue = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "PaginationCo", active: "true" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(activeTrue.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
      [p2.body.id, p3.body.id].sort(),
    );

    const unknownQuery = await withCookie(
      request(app).get("/api/v1/customers").query({ bogus: "1" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(unknownQuery.status).toBe(400);
    expect(unknownQuery.body.error.code).toBe("VALIDATION_ERROR");

    const badCursor = await withCookie(
      request(app).get("/api/v1/customers").query({ cursor: "not-a-cursor" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBeTruthy();

    const badActive = await withCookie(
      request(app).get("/api/v1/customers").query({ active: "maybe" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badActive.status).toBe(400);

    const badLimit = await withCookie(
      request(app).get("/api/v1/customers").query({ limit: "0" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.details.limit).toBeTruthy();
  });

  it("treats q as a literal substring (% and _ escaped) and rejects q over 100 chars", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Literal 100% Pure_Co",
      mobile: "9555555599",
    });
    expect(created.status).toBe(201);
    try {
      const percent = await withCookie(
        request(app).get("/api/v1/customers").query({ q: "%" }),
        exec1Cookie,
        ORIGIN,
      );
      expect(percent.status).toBe(200);
      expect(percent.body.items.map((i: { id: string }) => i.id)).toEqual([created.body.id]);

      const underscore = await withCookie(
        request(app).get("/api/v1/customers").query({ q: "_" }),
        exec1Cookie,
        ORIGIN,
      );
      expect(underscore.status).toBe(200);
      expect(underscore.body.items.map((i: { id: string }) => i.id)).toEqual([created.body.id]);

      const tooLong = await withCookie(
        request(app).get("/api/v1/customers").query({ q: "a".repeat(101) }),
        exec1Cookie,
        ORIGIN,
      );
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error.code).toBe("VALIDATION_ERROR");
      expect(tooLong.body.error.details.q).toBeTruthy();
    } finally {
      await prisma.customer.delete({ where: { id: created.body.id } });
    }
  });

  it("requires authentication", async () => {
    const list = await request(app).get("/api/v1/customers");
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("UNAUTHENTICATED");

    const create = await request(app)
      .post("/api/v1/customers")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send(customerBody({ name: "Anon Co", mobile: "9666666666" }));
    expect(create.status).toBe(401);
    expect(create.body.error.code).toBe("UNAUTHENTICATED");
  });
});

describe("GET/PATCH /api/v1/customers/:id", () => {
  it("enforces scope: owner/manager only, out-of-scope and missing are 404", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Detail Scope Co",
      mobile: "9777777771",
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const otherGet = await withCookie(
      request(app).get(`/api/v1/customers/${id}`),
      exec2Cookie,
      ORIGIN,
    );
    expect(otherGet.status).toBe(404);
    expect(otherGet.body.error.code).toBe("NOT_FOUND");

    const otherPatch = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec2Cookie,
      ORIGIN,
    ).send({ notes: "should not apply" });
    expect(otherPatch.status).toBe(404);

    const otherLedger = await withCookie(
      request(app).get(`/api/v1/customers/${id}/ledger`),
      exec2Cookie,
      ORIGIN,
    );
    expect(otherLedger.status).toBe(404);

    const missing = await withCookie(
      request(app).get("/api/v1/customers/01JUNKNOWNCUSTOMER000000000"),
      exec1Cookie,
      ORIGIN,
    );
    expect(missing.status).toBe(404);

    const ownerGet = await withCookie(
      request(app).get(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(ownerGet.status).toBe(200);
    expect(Object.keys(ownerGet.body).sort()).toEqual(
      [
        "id",
        "name",
        "contactPerson",
        "contacts",
        "mobile",
        "email",
        "billingAddress",
        "gstin",
        "pan",
        "stateCode",
        "dispatchRule",
        "advancePctDefault",
        "creditLimit",
        "creditDays",
        "notes",
        "preferredTransport",
        "isActive",
        "createdBy",
        "owner",
        "createdAt",
        "updatedAt",
        "ledgerSummary",
      ].sort(),
    );
    expect(ownerGet.body.ledgerSummary).toEqual({
      billed: "0.00",
      received: "0.00",
      adjustments: "0.00",
      balance: "0.00",
      overdueCount: 0,
      overdueAmount: "0.00",
    });

    const managerGet = await withCookie(
      request(app).get(`/api/v1/customers/${id}`),
      managerCookie,
      ORIGIN,
    );
    expect(managerGet.status).toBe(200);
    expect(managerGet.body.id).toBe(id);

    const managerPatch = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      managerCookie,
      ORIGIN,
    ).send({ notes: "Manager note" });
    expect(managerPatch.status).toBe(403);
    expect(managerPatch.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: sales.work",
    });

    const managerAssign = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      managerCookie,
      ORIGIN,
    ).send({ ownerId: exec2Id });
    expect(managerAssign.status).toBe(200);
    expect(managerAssign.body.owner.id).toBe(exec2Id);
  });

  it("updates provided fields only, audits customer.updated before/after, and rejects createdBy", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Patch Original Co",
      mobile: "9777777772",
      dispatchRule: "ADVANCE",
      advancePctDefault: "50",
      creditLimit: "1000",
      creditDays: 10,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const forbiddenField = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ createdBy: exec2Id });
    expect(forbiddenField.status).toBe(400);
    expect(forbiddenField.body.error.details.createdBy).toBe("Unknown field");

    const updated = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({
      name: "Patch Renamed Co",
      contactPerson: "",
      dispatchRule: "CREDIT",
      advancePctDefault: "",
      creditLimit: "5000",
      creditDays: "",
      isActive: false,
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      id,
      name: "Patch Renamed Co",
      contactPerson: null,
      mobile: "9777777772",
      dispatchRule: "CREDIT",
      advancePctDefault: null,
      creditLimit: "5000.00",
      creditDays: null,
      isActive: false,
      createdBy: exec1Id,
    });

    const audits = await prisma.auditLog.findMany({
      where: { action: "customer.updated", entityId: id },
    });
    expect(audits).toHaveLength(1);
    const meta = audits[0]!.meta as { before: Record<string, unknown>; after: Record<string, unknown> };
    expect(meta.before.name).toBe("Patch Original Co");
    expect(meta.after.name).toBe("Patch Renamed Co");
    expect(meta.before.advancePctDefault).toBe("50.00");
    expect(meta.after.advancePctDefault).toBeNull();
    expect(meta.before.isActive).toBe(true);
    expect(meta.after.isActive).toBe(false);
    expect(meta.before.mobile).toBeUndefined();
    expect(meta.after.mobile).toBeUndefined();
  });
});

describe("GET /api/v1/customers/:id/ledger", () => {
  it("computes summary, chronological entries, running balance, overdue and ignores non-approved/unissued docs", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Ledger Customer",
      mobile: "9888888881",
      creditDays: 30,
    });
    expect(created.status).toBe(201);
    const customerId = created.body.id as string;

    const pi1Id = newId();
    const pi2Id = newId();
    const pi3Id = newId();
    const piDraftId = newId();
    const piCancelledId = newId();
    const pay1Id = newId();
    const pay2Id = newId();
    const payClaimedId = newId();
    const adj1Id = newId();
    const adj2Id = newId();

    const baseProforma = {
      customerId,
      dispatchRule: "CREDIT" as const,
      subtotal: new Prisma.Decimal(0),
      taxTotal: new Prisma.Decimal(0),
      createdBy: exec1Id,
    };

    await prisma.proforma.createMany({
      data: [
        {
          ...baseProforma,
          id: pi1Id,
          piNo: "EA/PI/2026-27/0001",
          status: "ISSUED",
          total: new Prisma.Decimal("1000.00"),
          issuedAt: new Date("2026-01-10T10:00:00.000Z"),
        },
        {
          ...baseProforma,
          id: pi2Id,
          piNo: "EA/PI/2026-27/0002",
          status: "ISSUED",
          total: new Prisma.Decimal("500.00"),
          issuedAt: new Date("2026-01-12T10:00:00.000Z"),
        },
        {
          ...baseProforma,
          id: pi3Id,
          piNo: "EA/PI/2026-27/0003",
          status: "ISSUED",
          total: new Prisma.Decimal("200.00"),
          issuedAt: new Date("2026-12-15T10:00:00.000Z"),
        },
        {
          ...baseProforma,
          id: piDraftId,
          piNo: null,
          status: "DRAFT",
          total: new Prisma.Decimal("300.00"),
          issuedAt: null,
        },
        {
          ...baseProforma,
          id: piCancelledId,
          piNo: "EA/PI/2026-27/0004",
          status: "CANCELLED",
          total: new Prisma.Decimal("400.00"),
          issuedAt: new Date("2026-01-05T10:00:00.000Z"),
        },
      ],
    });

    const basePayment = {
      customerId,
      source: "EXEC" as const,
      createdBy: exec1Id,
      approvedBy: adminId,
      decidedAt: new Date("2026-01-21T10:00:00.000Z"),
    };
    await prisma.payment.createMany({
      data: [
        {
          ...basePayment,
          id: pay1Id,
          proformaId: pi1Id,
          amount: new Prisma.Decimal("400.00"),
          mode: "UPI",
          reference: "UTR12345",
          paidOn: new Date("2026-01-10T00:00:00.000Z"),
          status: "APPROVED",
        },
        {
          ...basePayment,
          id: pay2Id,
          proformaId: pi2Id,
          amount: new Prisma.Decimal("500.00"),
          mode: "NEFT",
          reference: null,
          paidOn: new Date("2026-01-20T00:00:00.000Z"),
          status: "APPROVED",
        },
        {
          ...basePayment,
          id: payClaimedId,
          proformaId: pi1Id,
          amount: new Prisma.Decimal("100.00"),
          mode: "UPI",
          reference: "CLAIMED-UTR",
          paidOn: new Date("2026-01-16T00:00:00.000Z"),
          status: "CLAIMED",
          approvedBy: null,
          decidedAt: null,
        },
      ],
    });

    await prisma.ledgerAdjustment.createMany({
      data: [
        {
          id: adj1Id,
          customerId,
          amount: new Prisma.Decimal("50.00"),
          reason: "Round-off discount",
          entryDate: new Date("2026-01-18T00:00:00.000Z"),
          createdBy: exec1Id,
        },
        {
          id: adj2Id,
          customerId,
          amount: new Prisma.Decimal("-25.00"),
          reason: "Credit note",
          entryDate: new Date("2026-01-19T00:00:00.000Z"),
          createdBy: exec1Id,
        },
      ],
    });

    const detail = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.ledgerSummary).toEqual({
      billed: "1700.00",
      received: "900.00",
      adjustments: "25.00",
      balance: "775.00",
      overdueCount: 1,
      overdueAmount: "600.00",
    });

    const ledger = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}/ledger`),
      exec1Cookie,
      ORIGIN,
    );
    expect(ledger.status).toBe(200);
    expect(ledger.body).toEqual({
      customerId,
      balance: "775.00",
      entries: [
        {
          date: "2026-01-10",
          type: "PI",
          ref: "EA/PI/2026-27/0001",
          proformaId: pi1Id,
          debit: "1000.00",
          credit: "0.00",
          balance: "1000.00",
        },
        {
          date: "2026-01-10",
          type: "PAYMENT",
          ref: "UTR12345",
          proformaId: pi1Id,
          paymentId: pay1Id,
          debit: "0.00",
          credit: "400.00",
          balance: "600.00",
        },
        {
          date: "2026-01-12",
          type: "PI",
          ref: "EA/PI/2026-27/0002",
          proformaId: pi2Id,
          debit: "500.00",
          credit: "0.00",
          balance: "1100.00",
        },
        {
          date: "2026-01-18",
          type: "ADJUSTMENT",
          ref: "Round-off discount",
          debit: "0.00",
          credit: "50.00",
          balance: "1050.00",
        },
        {
          date: "2026-01-19",
          type: "ADJUSTMENT",
          ref: "Credit note",
          debit: "25.00",
          credit: "0.00",
          balance: "1075.00",
        },
        {
          date: "2026-01-20",
          type: "PAYMENT",
          ref: "NEFT",
          proformaId: pi2Id,
          paymentId: pay2Id,
          debit: "0.00",
          credit: "500.00",
          balance: "575.00",
        },
        {
          date: "2026-12-15",
          type: "PI",
          ref: "EA/PI/2026-27/0003",
          proformaId: pi3Id,
          debit: "200.00",
          credit: "0.00",
          balance: "775.00",
        },
      ],
    });
  });

  it("reports no overdue when customer.creditDays is null", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "No Credit Days Co",
      mobile: "9888888882",
      creditDays: null,
    });
    expect(created.status).toBe(201);
    const customerId = created.body.id as string;

    await prisma.proforma.create({
      data: {
        id: newId(),
        piNo: "EA/PI/2026-27/0099",
        customerId,
        status: "ISSUED",
        dispatchRule: "CREDIT",
        subtotal: new Prisma.Decimal("100.00"),
        taxTotal: new Prisma.Decimal(0),
        total: new Prisma.Decimal("100.00"),
        createdBy: exec1Id,
        issuedAt: new Date("2026-01-01T10:00:00.000Z"),
      },
    });

    const detail = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.ledgerSummary).toEqual({
      billed: "100.00",
      received: "0.00",
      adjustments: "0.00",
      balance: "100.00",
      overdueCount: 0,
      overdueAmount: "0.00",
    });

    const ledger = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}/ledger`),
      exec1Cookie,
      ORIGIN,
    );
    expect(ledger.status).toBe(200);
    expect(ledger.body.balance).toBe("100.00");
    expect(ledger.body.entries).toHaveLength(1);
  });
});

describe("D-50 customer ownership binding", () => {
  it("assigns ownerId on create, rejects exec-supplied ownerId and exec PATCH ownerId with 403", async () => {
    const own = await createCustomerAs(exec1Cookie, {
      name: "D50 Own Created Co",
      mobile: "9111100001",
    });
    expect(own.status).toBe(201);
    expect(own.body.owner).toEqual({
      id: exec1Id,
      name: "User customers-exec1@test.local",
    });
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: own.body.id } }))
      .toMatchObject({ ownerId: exec1Id, createdBy: exec1Id });

    const createWithOwner = await createCustomerAs(exec1Cookie, {
      name: "D50 Forbidden Owner Co",
      mobile: "9111100002",
      ownerId: exec2Id,
    });
    expect(createWithOwner.status).toBe(403);
    expect(createWithOwner.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: customers.assign",
    });

    const createWithNullOwner = await createCustomerAs(exec1Cookie, {
      name: "D50 Forbidden Null Owner Co",
      mobile: "9111100003",
      ownerId: null,
    });
    expect(createWithNullOwner.status).toBe(403);

    const patchOwner = await withCookie(
      request(app).patch(`/api/v1/customers/${own.body.id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ ownerId: exec2Id });
    expect(patchOwner.status).toBe(403);
    expect(patchOwner.body.error.message).toBe("Missing permission: customers.assign");

    const clearOwner = await withCookie(
      request(app).patch(`/api/v1/customers/${own.body.id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ ownerId: null });
    expect(clearOwner.status).toBe(403);
    expect(
      (await prisma.customer.findUniqueOrThrow({ where: { id: own.body.id } })).ownerId,
    ).toBe(exec1Id);
  });

  it("lets admin reassign owner, audits before/after, and moves customer/PI/payment/visit visibility", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "D50 Reassign Customer",
      mobile: "9111100010",
    });
    expect(created.status).toBe(201);
    const customerId = created.body.id as string;

    const proformaId = newId();
    await prisma.proforma.create({
      data: {
        id: proformaId,
        piNo: "EA/PI/2026-27/D50001",
        fiscalYear: "2026-27",
        customerId,
        status: "ISSUED",
        revisionNo: 0,
        dispatchRule: "CREDIT",
        subtotal: new Prisma.Decimal("1000.00"),
        discountTotal: new Prisma.Decimal("0.00"),
        taxTotal: new Prisma.Decimal("0.00"),
        total: new Prisma.Decimal("1000.00"),
        createdBy: exec1Id,
        issuedAt: new Date(),
      },
    });
    const paymentId = newId();
    await prisma.payment.create({
      data: {
        id: paymentId,
        proformaId,
        customerId,
        amount: new Prisma.Decimal("500.00"),
        mode: "UPI",
        reference: "D50-UTR",
        paidOn: new Date("2026-12-01T00:00:00.000Z"),
        source: "EXEC",
        status: "CLAIMED",
        createdBy: exec1Id,
      },
    });
    const visitId = newId();
    await prisma.visit.create({
      data: {
        id: visitId,
        execId: adminId,
        customerId,
        placeName: "D50 Owned Site",
        lat: new Prisma.Decimal("28.4089123"),
        lng: new Prisma.Decimal("77.3177894"),
        checkedInAt: new Date("2026-12-01T10:00:00.000Z"),
        receivedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    });

    const beforeExec1 = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(beforeExec1.status).toBe(200);
    expect((await withCookie(request(app).get(`/api/v1/proformas/${proformaId}`), exec1Cookie, ORIGIN)).status).toBe(200);
    const listBefore1 = await withCookie(
      request(app).get("/api/v1/proformas?execId=" + exec1Id + "&limit=100"),
      exec1Cookie,
      ORIGIN,
    );
    expect(listBefore1.body.items.map((i: { id: string }) => i.id)).toContain(proformaId);
    expect((await withCookie(request(app).get(`/api/v1/visits/${visitId}`), exec1Cookie, ORIGIN)).status).toBe(200);
    const paymentsBefore1 = await withCookie(
      request(app).get("/api/v1/payments?limit=100"),
      exec1Cookie,
      ORIGIN,
    );
    expect(paymentsBefore1.body.items.map((p: { id: string }) => p.id)).toContain(paymentId);
    const paymentsBefore2 = await withCookie(
      request(app).get("/api/v1/payments?limit=100"),
      exec2Cookie,
      ORIGIN,
    );
    expect(paymentsBefore2.body.items.map((p: { id: string }) => p.id)).not.toContain(paymentId);
    const foreignClaim = await withCookie(request(app).post("/api/v1/payments"), exec2Cookie, ORIGIN).send({
      proformaId,
      amount: "100.00",
      mode: "UPI",
      paidOn: "2026-12-01",
    });
    expect(foreignClaim.status).toBe(404);
    expect(foreignClaim.body.error.code).toBe("NOT_FOUND");

    const reassigned = await withCookie(
      request(app).patch(`/api/v1/customers/${customerId}`),
      adminCookie,
      ORIGIN,
    ).send({ ownerId: exec2Id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.owner).toEqual({
      id: exec2Id,
      name: "User customers-exec2@test.local",
    });

    const auditRows = await prisma.auditLog.findMany({
      where: { action: "customer.owner_changed", entityId: customerId },
    });
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actorId: adminId,
      entityType: "customer",
      entityId: customerId,
      meta: { before: exec1Id, after: exec2Id },
    });

    // OwnerId query filter combines with scope.
    const filtered = await withCookie(
      request(app).get("/api/v1/customers").query({ ownerId: exec2Id, limit: "100" }),
      adminCookie,
      ORIGIN,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.map((i: { id: string }) => i.id)).toContain(customerId);
    for (const item of filtered.body.items) {
      expect(item.owner.id).toBe(exec2Id);
    }
    const filteredExec1 = await withCookie(
      request(app).get("/api/v1/customers").query({ ownerId: exec2Id, limit: "100" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(filteredExec1.body.items).toEqual([]);

    // First exec loses all visibility; second exec gains it.
    expect((await withCookie(request(app).get(`/api/v1/customers/${customerId}`), exec1Cookie, ORIGIN)).status).toBe(404);
    expect((await withCookie(request(app).get(`/api/v1/customers/${customerId}/ledger`), exec1Cookie, ORIGIN)).status).toBe(404);
    expect((await withCookie(request(app).patch(`/api/v1/customers/${customerId}`), exec1Cookie, ORIGIN).send({ notes: "x" })).status).toBe(404);
    expect((await withCookie(request(app).get(`/api/v1/proformas/${proformaId}`), exec1Cookie, ORIGIN)).status).toBe(404);
    const listAfter1 = await withCookie(
      request(app).get("/api/v1/proformas?execId=" + exec1Id + "&limit=100"),
      exec1Cookie,
      ORIGIN,
    );
    expect(listAfter1.body.items.map((i: { id: string }) => i.id)).not.toContain(proformaId);
    expect((await withCookie(request(app).get(`/api/v1/visits/${visitId}`), exec1Cookie, ORIGIN)).status).toBe(404);
    const paymentsAfter1 = await withCookie(request(app).get("/api/v1/payments?limit=100"), exec1Cookie, ORIGIN);
    expect(paymentsAfter1.body.items.map((p: { id: string }) => p.id)).not.toContain(paymentId);

    const afterExec2 = await withCookie(request(app).get(`/api/v1/customers/${customerId}`), exec2Cookie, ORIGIN);
    expect(afterExec2.status).toBe(200);
    expect(afterExec2.body.owner.id).toBe(exec2Id);
    expect((await withCookie(request(app).get(`/api/v1/customers/${customerId}/ledger`), exec2Cookie, ORIGIN)).status).toBe(200);
    expect((await withCookie(request(app).get(`/api/v1/proformas/${proformaId}`), exec2Cookie, ORIGIN)).status).toBe(200);
    const listAfter2 = await withCookie(
      request(app).get("/api/v1/proformas?limit=100"),
      exec2Cookie,
      ORIGIN,
    );
    expect(listAfter2.body.items.map((i: { id: string }) => i.id)).toContain(proformaId);
    expect((await withCookie(request(app).get(`/api/v1/visits/${visitId}`), exec2Cookie, ORIGIN)).status).toBe(200);
    const paymentsAfter2 = await withCookie(request(app).get("/api/v1/payments?limit=100"), exec2Cookie, ORIGIN);
    expect(paymentsAfter2.body.items.map((p: { id: string }) => p.id)).toContain(paymentId);

    const notesUpdate = await withCookie(
      request(app).patch(`/api/v1/customers/${customerId}`),
      exec2Cookie,
      ORIGIN,
    ).send({ notes: "Updated by new owner" });
    expect(notesUpdate.status).toBe(200);
    expect(notesUpdate.body.owner.id).toBe(exec2Id);

    // Unassign clears ownership: invisible to both execs, visible to view_all with owner null.
    const unassigned = await withCookie(
      request(app).patch(`/api/v1/customers/${customerId}`),
      adminCookie,
      ORIGIN,
    ).send({ ownerId: null });
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.owner).toBeNull();
    const unassignAudits = await prisma.auditLog.findMany({
      where: { action: "customer.owner_changed", entityId: customerId },
      orderBy: { createdAt: "asc" },
    });
    expect(unassignAudits).toHaveLength(2);
    expect(unassignAudits[1]!.meta).toEqual({ before: exec2Id, after: null });
    expect((await withCookie(request(app).get(`/api/v1/customers/${customerId}`), exec2Cookie, ORIGIN)).status).toBe(404);
    expect((await withCookie(request(app).get(`/api/v1/customers/${customerId}`), exec1Cookie, ORIGIN)).status).toBe(404);
    const managerView = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}`),
      managerCookie,
      ORIGIN,
    );
    expect(managerView.status).toBe(200);
    expect(managerView.body.owner).toBeNull();
  });

  it("validates ownerId as an active SALES_EXEC on create and patch", async () => {
    const inactiveExecId = await createUserId({
      email: "customers-inactive-exec@test.local",
      password: "CustomersInactivePass123!",
      role: "SALES_EXEC",
      isActive: false,
    });

    for (const ownerId of [adminId, inactiveExecId, "01JUNKNOWNEXEC000000000000"]) {
      const created = await createCustomerAs(adminCookie, {
        name: `D50 Bad Owner Co ${ownerId.slice(-4)}`,
        mobile: "9111100020",
        ownerId,
      });
      expect(created.status).toBe(400);
      expect(created.body.error.code).toBe("VALIDATION_ERROR");
      expect(created.body.error.details.ownerId).toBe("Unknown or inactive sales executive");
    }

    const good = await createCustomerAs(exec1Cookie, {
      name: "D50 Patch Owner Validate Co",
      mobile: "9111100021",
    });
    expect(good.status).toBe(201);
    for (const ownerId of [adminId, inactiveExecId, "01JUNKNOWNEXEC000000000000"]) {
      const patched = await withCookie(
        request(app).patch(`/api/v1/customers/${good.body.id}`),
        adminCookie,
        ORIGIN,
      ).send({ ownerId });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("VALIDATION_ERROR");
      expect(patched.body.error.details.ownerId).toBe("Unknown or inactive sales executive");
    }
  });

  it("lists assignable active sales executives for customers.assign holders only", async () => {
    const inactiveExecId = await createUserId({
      email: "customers-assign-inactive@test.local",
      password: "CustomersAssignInactive123!",
      role: "SALES_EXEC",
      isActive: false,
    });

    const forbidden = await withCookie(
      request(app).get("/api/v1/customers/assignable-executives"),
      exec1Cookie,
      ORIGIN,
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.message).toBe("Missing permission: customers.assign");

    for (const cookie of [managerCookie, adminCookie]) {
      const res = await withCookie(
        request(app).get("/api/v1/customers/assignable-executives"),
        cookie,
        ORIGIN,
      );
      expect(res.status).toBe(200);
      const ids = res.body.items.map((item: { id: string }) => item.id);
      expect(ids).toEqual(expect.arrayContaining([exec1Id, exec2Id]));
      expect(ids).not.toContain(inactiveExecId);
      expect(ids).not.toContain(adminId);
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(["id", "name"]);
      }
      const names = res.body.items.map((item: { name: string }) => item.name);
      expect(names).toEqual([...names].sort());
    }
  });

  it("rejects PI creation for a customer outside the caller's scope", async () => {
    const ownedByExec1 = await createCustomerAs(exec1Cookie, {
      name: "D50 Foreign PI Customer",
      mobile: "9111100030",
    });
    expect(ownedByExec1.status).toBe(201);
    const res = await withCookie(request(app).post("/api/v1/proformas"), exec2Cookie, ORIGIN).send({
      customerId: ownedByExec1.body.id,
      dispatchRule: "CREDIT",
      items: [
        {
          productId: "01JUNKNOWNPRODUCT000000000",
          itemName: "Thing",
          spec: {},
          qty: "1.000",
          unit: "PCS",
          rate: "100.00",
          taxPct: "18.00",
        },
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.customerId).toBe("Unknown customer");
  });
});

describe("D-52 customer PAN", () => {
  it("persists PAN on create and patch, audits the change, and rejects over-length values", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Pan Customer",
      mobile: "9876512341",
      pan: "AAAAA1111A",
    });
    expect(created.status).toBe(201);
    expect(created.body.pan).toBe("AAAAA1111A");
    const id = created.body.id as string;

    const omitted = await createCustomerAs(exec1Cookie, {
      name: "No Pan Customer",
      mobile: "9876512342",
      pan: undefined,
    });
    expect(omitted.status).toBe(201);
    expect(omitted.body.pan).toBeNull();

    const patched = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ pan: "BBBBB2222B" });
    expect(patched.status).toBe(200);
    expect(patched.body.pan).toBe("BBBBB2222B");
    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "customer.updated", entityId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow!.meta).toEqual({
      before: { pan: "AAAAA1111A" },
      after: { pan: "BBBBB2222B" },
    });

    const cleared = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ pan: "" });
    expect(cleared.status).toBe(200);
    expect(cleared.body.pan).toBeNull();

    const tooLong = await createCustomerAs(exec1Cookie, {
      name: "Long Pan Customer",
      mobile: "9876512343",
      pan: "x".repeat(21),
    });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe("VALIDATION_ERROR");
    expect(tooLong.body.error.details.pan).toBeTruthy();

    const patchTooLong = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ pan: "x".repeat(21) });
    expect(patchTooLong.status).toBe(400);
    expect(patchTooLong.body.error.details.pan).toBeTruthy();
  });
});

describe("P11 hardening: text field caps", () => {
  it("rejects a 70,000-char billingAddress with 400 VALIDATION_ERROR details", async () => {
    const res = await createCustomerAs(exec1Cookie, {
      name: "Long Address Co",
      mobile: "9876999001",
      billingAddress: "x".repeat(70_000),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.billingAddress).toBeDefined();
  });
});

describe("P16 hardening: API Cache-Control default", () => {
  it("authenticated GET /api/v1/customers carries cache-control: no-store", async () => {
    const res = await withCookie(request(app).get("/api/v1/customers"), exec1Cookie, ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("P18 hardening: Idempotency-Key reuse across endpoints", () => {
  it("rejects the same key on a different endpoint with 409 CONFLICT and does not create a record", async () => {
    const key = "cross-endpoint-reuse-key";
    const first = await withCookie(request(app).post("/api/v1/customers"), exec1Cookie, ORIGIN)
      .set("Idempotency-Key", key)
      .send(customerBody({ name: "Idem Cross Co", mobile: "9876999002" }));
    expect(first.status).toBe(201);

    const rowBefore = await prisma.idempotencyKey.findUniqueOrThrow({
      where: { userId_key: { userId: exec1Id, key } },
    });

    const cross = await withCookie(request(app).post("/api/v1/visits"), exec1Cookie, ORIGIN)
      .set("Idempotency-Key", key)
      .send({
        placeName: "Should Not Exist",
        lat: "28.4089123",
        lng: "77.3177894",
        checkedInAt: "2026-12-01T10:00:00.000Z",
      });
    expect(cross.status).toBe(409);
    expect(cross.body.error).toEqual({
      code: "CONFLICT",
      message: "Idempotency-Key was already used for a different request",
    });
    expect(await prisma.visit.count({ where: { placeName: "Should Not Exist" } })).toBe(0);

    const rowAfter = await prisma.idempotencyKey.findUniqueOrThrow({
      where: { userId_key: { userId: exec1Id, key } },
    });
    expect(rowAfter).toEqual(rowBefore);

    const replay = await withCookie(request(app).post("/api/v1/customers"), exec1Cookie, ORIGIN)
      .set("Idempotency-Key", key)
      .send(customerBody({ name: "Idem Cross Co", mobile: "9876999002" }));
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
  });
});

describe("Customer contacts + preferred transporter", () => {
  it("creates a customer with two contacts and an active preferred transporter", async () => {
    const transport = await prisma.transporter.create({
      data: { id: newId(), name: "Contacts Two Transport", isActive: true },
    });
    const res = await createCustomerAs(exec1Cookie, {
      name: "Two Contacts Co",
      mobile: "+91 98000 00001",
      email: "biz@two.test",
      contactPerson: undefined,
      preferredTransportId: transport.id,
      contacts: [
        { name: "  Primary Contact  ", mobile: "+91 98000 00011", email: "p@two.test" },
        { name: "Second Contact", mobile: "98000-00012", email: "" },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.contactPerson).toBe("Primary Contact");
    expect(res.body.contacts).toEqual([
      { name: "Primary Contact", mobile: "919800000011", email: "p@two.test" },
      { name: "Second Contact", mobile: "9800000012", email: null },
    ]);
    expect(res.body.preferredTransport).toEqual({
      id: transport.id,
      name: "Contacts Two Transport",
    });

    const stored = await prisma.customerContact.findMany({
      where: { customerId: res.body.id },
      orderBy: [{ sortIndex: "asc" }],
    });
    expect(stored.map((contact) => [contact.sortIndex, contact.name, contact.mobile])).toEqual([
      [0, "Primary Contact", "919800000011"],
      [1, "Second Contact", "9800000012"],
    ]);

    const detail = await withCookie(
      request(app).get(`/api/v1/customers/${res.body.id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.contacts).toEqual(res.body.contacts);
    expect(detail.body.contactPerson).toBe("Primary Contact");
    expect(detail.body.preferredTransport).toEqual(res.body.preferredTransport);

    const list = await withCookie(
      request(app).get("/api/v1/customers").query({ q: "Two Contacts Co" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(list.status).toBe(200);
    expect(list.body.items[0].contacts).toEqual(res.body.contacts);
    expect(list.body.items[0].preferredTransport).toEqual(res.body.preferredTransport);
  });

  it("accepts one contact and validates contact arrays with exact messages", async () => {
    const single = await createCustomerAs(exec1Cookie, {
      name: "One Contact Co",
      mobile: "9800000002",
      contactPerson: undefined,
      contacts: [{ name: "Only Contact", mobile: "9800000012" }],
    });
    expect(single.status).toBe(201);
    expect(single.body.contacts).toEqual([
      { name: "Only Contact", mobile: "9800000012", email: null },
    ]);

    const base = {
      name: "Bad Contacts Co",
      mobile: "9800000003",
      contactPerson: undefined,
    };

    const empty = await createCustomerAs(exec1Cookie, { ...base, contacts: [] });
    expect(empty.status).toBe(400);
    expect(empty.body.error.details.contacts).toBe("Add at least one contact person");

    const neither = await withCookie(
      request(app).post("/api/v1/customers"),
      exec1Cookie,
      ORIGIN,
    ).send({
      name: "No Contacts Co",
      mobile: "9800000004",
      billingAddress: "12 Industrial Area, Faridabad",
    });
    expect(neither.status).toBe(400);
    expect(neither.body.error.details.contacts).toBe("Add at least one contact person");

    const halfSecond = await createCustomerAs(exec1Cookie, {
      ...base,
      contacts: [
        { name: "First", mobile: "9800000013" },
        { name: "Second Only Name" },
      ],
    });
    expect(halfSecond.status).toBe(400);
    expect(halfSecond.body.error.details.contacts).toBe("Contact 2 needs a name and mobile");

    const halfFirst = await createCustomerAs(exec1Cookie, {
      ...base,
      contacts: [{ name: "First Only Name" }],
    });
    expect(halfFirst.status).toBe(400);
    expect(halfFirst.body.error.details.contacts).toBe("Contact 1 needs a name and mobile");

    const badMobile = await createCustomerAs(exec1Cookie, {
      ...base,
      contacts: [{ name: "Bad Mobile", mobile: "12-ab" }],
    });
    expect(badMobile.status).toBe(400);
    expect(badMobile.body.error.details.contacts).toBe("Mobile must be 3-20 digits");

    const both = await createCustomerAs(exec1Cookie, {
      ...base,
      contactPerson: "Legacy Person",
      contacts: [{ name: "First", mobile: "9800000013" }],
    });
    expect(both.status).toBe(400);
    expect(both.body.error.details.contacts).toBe("Send contacts, not contactPerson");

    const tooMany = await createCustomerAs(exec1Cookie, {
      ...base,
      contacts: [
        { name: "One", mobile: "9800000013" },
        { name: "Two", mobile: "9800000014" },
        { name: "Three", mobile: "9800000015" },
      ],
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.details.contacts).toBeTruthy();
  });

  it("rejects unknown or inactive preferredTransportId on create", async () => {
    const inactive = await prisma.transporter.create({
      data: { id: newId(), name: "Inactive Create Transport", isActive: false },
    });
    for (const preferredTransportId of [
      inactive.id,
      "01J00000000000000000000000",
    ]) {
      const res = await createCustomerAs(exec1Cookie, {
        name: "Bad Transport Co",
        mobile: "9800000021",
        contactPerson: undefined,
        contacts: [{ name: "Primary", mobile: "9800000022" }],
        preferredTransportId,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details.preferredTransportId).toBe(
        "Unknown or inactive transporter",
      );
    }
  });

  it("replaces contacts on PATCH, supports legacy contactPerson, and creates contact 1 when absent", async () => {
    const created = await createCustomerAs(exec1Cookie, {
      name: "Patch Contacts Co",
      mobile: "9800000031",
      email: "stored@patch.test",
      contactPerson: undefined,
      contacts: [
        { name: "First Contact", mobile: "9800000032" },
        { name: "Second Contact", mobile: "9800000033" },
      ],
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const replaced = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({
      contacts: [{ name: "Replacement", mobile: "+91 98000-0034" }],
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.contactPerson).toBe("Replacement");
    expect(replaced.body.contacts).toEqual([
      { name: "Replacement", mobile: "91980000034", email: null },
    ]);

    const emptyPatch = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ contacts: [] });
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.body.error.details.contacts).toBe("Add at least one contact person");

    const bothPatch = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({
      contactPerson: "Legacy",
      contacts: [{ name: "New", mobile: "9800000035" }],
    });
    expect(bothPatch.status).toBe(400);
    expect(bothPatch.body.error.details.contacts).toBe("Send contacts, not contactPerson");

    const legacyRename = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ contactPerson: "Legacy Renamed" });
    expect(legacyRename.status).toBe(200);
    expect(legacyRename.body.contactPerson).toBe("Legacy Renamed");
    expect(legacyRename.body.contacts).toEqual([
      { name: "Legacy Renamed", mobile: "9800000031", email: "stored@patch.test" },
    ]);

    const noContactsId = newId();
    await prisma.customer.create({
      data: {
        id: noContactsId,
        name: "No Contacts Existing",
        mobile: "9800000041",
        email: "existing@patch.test",
        billingAddress: "Faridabad",
        ownerId: exec1Id,
        createdBy: exec1Id,
      },
    });
    const noContactsDetail = await withCookie(
      request(app).get(`/api/v1/customers/${noContactsId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(noContactsDetail.status).toBe(200);
    expect(noContactsDetail.body.contacts).toEqual([]);
    expect(noContactsDetail.body.contactPerson).toBeNull();

    const legacyCreate = await withCookie(
      request(app).patch(`/api/v1/customers/${noContactsId}`),
      exec1Cookie,
      ORIGIN,
    ).send({ contactPerson: "Fresh Contact" });
    expect(legacyCreate.status).toBe(200);
    expect(legacyCreate.body.contactPerson).toBe("Fresh Contact");
    expect(legacyCreate.body.contacts).toEqual([
      { name: "Fresh Contact", mobile: "9800000041", email: "existing@patch.test" },
    ]);
  });

  it("validates preferredTransportId changes on PATCH and allows keeping an inactive current value", async () => {
    const activeA = await prisma.transporter.create({
      data: { id: newId(), name: "Patch Transport A", isActive: true },
    });
    const activeB = await prisma.transporter.create({
      data: { id: newId(), name: "Patch Transport B", isActive: true },
    });
    const inactive = await prisma.transporter.create({
      data: { id: newId(), name: "Patch Transport Inactive", isActive: false },
    });
    const created = await createCustomerAs(exec1Cookie, {
      name: "Pref Transport Co",
      mobile: "9800000051",
      contactPerson: undefined,
      contacts: [{ name: "Primary", mobile: "9800000052" }],
      preferredTransportId: activeA.id,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const switched = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ preferredTransportId: activeB.id });
    expect(switched.status).toBe(200);
    expect(switched.body.preferredTransport).toEqual({
      id: activeB.id,
      name: "Patch Transport B",
    });

    await prisma.transporter.update({
      where: { id: activeB.id },
      data: { isActive: false },
    });
    const keepInactive = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: "keep current preferred", preferredTransportId: activeB.id });
    expect(keepInactive.status).toBe(200);
    expect(keepInactive.body.preferredTransport.id).toBe(activeB.id);
    expect(keepInactive.body.notes).toBe("keep current preferred");

    for (const badId of [inactive.id, "01J00000000000000000000000"]) {
      const bad = await withCookie(
        request(app).patch(`/api/v1/customers/${id}`),
        exec1Cookie,
        ORIGIN,
      ).send({ preferredTransportId: badId });
      expect(bad.status).toBe(400);
      expect(bad.body.error.details.preferredTransportId).toBe("Transporter is inactive");
    }

    const cleared = await withCookie(
      request(app).patch(`/api/v1/customers/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ preferredTransportId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.preferredTransport).toBeNull();
  });
});
