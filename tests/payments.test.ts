import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";
import { withCookie, login, anonMutation, createUserDirect } from "./helpers.ts";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const ADMIN_EMAIL = "pay-admin@test.local";
const ADMIN_PASSWORD = "PayAdminPass123!";
const APPROVER_EMAIL = "pay-approver@test.local";
const APPROVER_PASSWORD = "PayApproverPass123!";
const EXEC1_EMAIL = "pay-exec1@test.local";
const EXEC1_PASSWORD = "PayExec1Pass123!";
const EXEC2_EMAIL = "pay-exec2@test.local";
const EXEC2_PASSWORD = "PayExec2Pass123!";
const MANAGER_EMAIL = "pay-manager@test.local";
const MANAGER_PASSWORD = "PayManagerPass123!";
const DISPATCH_EMAIL = "pay-dispatch@test.local";
const DISPATCH_PASSWORD = "PayDispatchPass123!";

let app: Express;
let adminId: string;
let approverId: string;
let approverName: string;
let exec1Id: string;
let exec1Name: string;
let exec2Id: string;
let dispatchId: string;

let adminCookie: string;
let approverCookie: string;
let exec1Cookie: string;
let exec2Cookie: string;
let managerCookie: string;

let piSeq = 0;

const PAYMENT_KEYS = [
  "id",
  "proformaId",
  "piNo",
  "customerId",
  "customerName",
  "amount",
  "mode",
  "reference",
  "paidOn",
  "source",
  "status",
  "createdBy",
  "approvedBy",
  "decidedAt",
  "rejectionReason",
  "createdAt",
].sort();
async function createCustomerDirect(
  createdBy: string,
  name?: string,
  ownerId: string | null = createdBy,
): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: name ?? `Customer ${id}`,
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
      dispatchRule: "ADVANCE",
      advancePctDefault: new Prisma.Decimal("50"),
      ownerId,
      createdBy,
    },
  });
  return id;
}

async function createProformaDirect(input: {
  customerId: string;
  createdBy: string;
  status?: "DRAFT" | "ISSUED" | "CANCELLED";
  dispatchRule?: "FULL" | "ADVANCE" | "CREDIT";
  requiredAdvancePct?: string | null;
  total?: string;
  piNo?: string | null;
  shareToken?: string | null;
}): Promise<{ id: string; piNo: string | null }> {
  const id = newId();
  const status = input.status ?? "ISSUED";
  const dispatchRule = input.dispatchRule ?? "ADVANCE";
  const piNo =
    input.piNo === undefined
      ? status === "DRAFT"
        ? null
        : `EA/PI/2026-27/${String(++piSeq).padStart(4, "0")}`
      : input.piNo;
  const total = input.total ?? "10000.00";
  const requiredAdvancePct =
    input.requiredAdvancePct !== undefined
      ? input.requiredAdvancePct
      : dispatchRule === "ADVANCE"
        ? "50"
        : null;

  await prisma.proforma.create({
    data: {
      id,
      piNo,
      fiscalYear: piNo ? "2026-27" : null,
      customerId: input.customerId,
      status,
      revisionNo: 0,
      dispatchRule,
      requiredAdvancePct:
        requiredAdvancePct === null ? null : new Prisma.Decimal(requiredAdvancePct),
      subtotal: new Prisma.Decimal(total),
      discountTotal: new Prisma.Decimal(0),
      taxTotal: new Prisma.Decimal(0),
      total: new Prisma.Decimal(total),
      createdBy: input.createdBy,
      issuedAt: status === "ISSUED" ? new Date() : null,
      cancelledAt: status === "CANCELLED" ? new Date() : null,
      shareToken: input.shareToken ?? null,
    },
  });
  return { id, piNo };
}

async function createPaymentDirect(input: {
  proformaId: string;
  customerId: string;
  createdBy: string | null;
  amount?: string;
  status?: "CLAIMED" | "APPROVED" | "REJECTED";
  createdAt?: Date;
  source?: "EXEC" | "CUSTOMER_LINK";
}): Promise<string> {
  const id = newId();
  await prisma.payment.create({
    data: {
      id,
      proformaId: input.proformaId,
      customerId: input.customerId,
      amount: new Prisma.Decimal(input.amount ?? "1000.00"),
      mode: "UPI",
      reference: null,
      paidOn: new Date("2026-12-01T00:00:00.000Z"),
      source: input.source ?? "EXEC",
      status: input.status ?? "CLAIMED",
      createdBy: input.createdBy,
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    },
  });
  return id;
}

function paymentBody(proformaId: string, overrides: Record<string, unknown> = {}) {
  return {
    proformaId,
    amount: "2500.00",
    mode: "UPI",
    reference: "UTR123",
    paidOn: "2026-12-01",
    ...overrides,
  };
}

async function claimAs(
  cookie: string,
  proformaId: string,
  amount = "3000.00",
  idemKey?: string,
): Promise<request.Response> {
  const req = withCookie(request(app).post(`${API}/payments`), cookie, ORIGIN);
  if (idemKey) req.set("Idempotency-Key", idemKey);
  return req.send(paymentBody(proformaId, { amount }));
}

async function approveAs(
  cookie: string,
  paymentId: string,
): Promise<request.Response> {
  return withCookie(
    request(app).post(`${API}/payments/${paymentId}/approve`),
    cookie,
    ORIGIN,
  ).send();
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = (
    await createUserDirect({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      role: "ADMIN",
      name: "Admin User",
    })
  ).id;
  const approver = await createUserDirect({
    email: APPROVER_EMAIL,
    password: APPROVER_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["payments.approve", "sales.work"],
    name: "Asha Approver",
  });
  approverId = approver.id;
  approverName = approver.name;
  const exec1 = await createUserDirect({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec One",
  });
  exec1Id = exec1.id;
  exec1Name = exec1.name;
  exec2Id = (
    await createUserDirect({
      email: EXEC2_EMAIL,
      password: EXEC2_PASSWORD,
      role: "SALES_EXEC",
      permissions: ["sales.work"],
      name: "Exec Two",
    })
  ).id;
  await createUserDirect({
    email: MANAGER_EMAIL,
    password: MANAGER_PASSWORD,
    role: "MANAGER",
    permissions: ["proformas.view_all"],
    name: "Mohan Manager",
  });
  dispatchId = (
    await createUserDirect({
      email: DISPATCH_EMAIL,
      password: DISPATCH_PASSWORD,
      role: "DISPATCH",
      name: "Deepa Dispatch",
    })
  ).id;

  adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
  approverCookie = await login(app, APPROVER_EMAIL, APPROVER_PASSWORD, ORIGIN);
  exec1Cookie = await login(app, EXEC1_EMAIL, EXEC1_PASSWORD, ORIGIN);
  exec2Cookie = await login(app, EXEC2_EMAIL, EXEC2_PASSWORD, ORIGIN);
  managerCookie = await login(app, MANAGER_EMAIL, MANAGER_PASSWORD, ORIGIN);
});

describe("Payments authentication", () => {
  it("returns 401 UNAUTHENTICATED for all payment endpoints without a session", async () => {
    const list = await request(app).get(`${API}/payments`);
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("UNAUTHENTICATED");

    const create = await anonMutation(request(app).post(`${API}/payments`), ORIGIN).send({
      proformaId: "x",
      amount: "10.00",
      mode: "UPI",
      paidOn: "2026-12-01",
    });
    expect(create.status).toBe(401);

    const approve = await anonMutation(
      request(app).post(`${API}/payments/x/approve`),
      ORIGIN,
    ).send();
    expect(approve.status).toBe(401);

    const reject = await anonMutation(
      request(app).post(`${API}/payments/x/reject`),
      ORIGIN,
    ).send({ reason: "nope" });
    expect(reject.status).toBe(401);
  });
});

describe("POST /api/v1/payments (exec claim)", () => {
  it("creates a CLAIMED EXEC payment with exact shape, audit and claim notifications", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Acme Abrasives");
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "ISSUED",
      total: "10000.00",
    });

    const res = await withCookie(request(app).post(`${API}/payments`), exec1Cookie, ORIGIN).send(
      paymentBody(proforma.id, {
        amount: "2500.5",
        reference: "  UTR123  ",
      }),
    );
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(PAYMENT_KEYS);
    expect(res.body).toMatchObject({
      proformaId: proforma.id,
      piNo: proforma.piNo,
      customerId,
      customerName: "Acme Abrasives",
      amount: "2500.50",
      mode: "UPI",
      reference: "UTR123",
      paidOn: "2026-12-01",
      source: "EXEC",
      status: "CLAIMED",
      createdBy: { id: exec1Id, name: exec1Name },
      approvedBy: null,
      decidedAt: null,
      rejectionReason: null,
    });
    expect(new Date(res.body.createdAt).toISOString()).toBe(res.body.createdAt);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "payment.claimed", entityId: res.body.id },
    });
    expect(auditRow.actorId).toBe(exec1Id);
    expect(auditRow.entityType).toBe("payment");
    expect(auditRow.meta).toEqual({
      proformaId: proforma.id,
      amount: "2500.50",
      mode: "UPI",
      reference: "UTR123",
      paidOn: "2026-12-01",
    });

    const notifications = await prisma.notification.findMany({
      where: { entityType: "payment", entityId: res.body.id },
      orderBy: { userId: "asc" },
    });
    expect(notifications).toHaveLength(3);
    expect(new Set(notifications.map((n) => n.userId))).toEqual(
      new Set([adminId, approverId, exec1Id]),
    );
    for (const n of notifications) {
      expect(n.type).toBe("payment.claim_raised");
      expect(n.title).toBe("New payment claim");
      expect(n.body).toBe(`Rs. 2500.50 claimed on ${proforma.piNo}`);
      expect(n.readAt).toBeNull();
    }
    expect(
      await prisma.notification.count({ where: { userId: exec2Id, entityId: res.body.id } }),
    ).toBe(0);
  });

  it("stores an empty reference as null", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });
    const res = await withCookie(request(app).post(`${API}/payments`), exec1Cookie, ORIGIN).send(
      paymentBody(proforma.id, { reference: "   " }),
    );
    expect(res.status).toBe(201);
    expect(res.body.reference).toBeNull();
  });

  it("dedupes claim notifications when the PI creator is also an approver", async () => {
    const customerId = await createCustomerDirect(approverId);
    const proforma = await createProformaDirect({ customerId, createdBy: approverId });

    const res = await withCookie(request(app).post(`${API}/payments`), approverCookie, ORIGIN).send(
      paymentBody(proforma.id, { amount: "100.00" }),
    );
    expect(res.status).toBe(201);

    const rows = await prisma.notification.findMany({
      where: { entityType: "payment", entityId: res.body.id },
    });
    // ADMIN + approver(PI creator, has payments.approve) — creator counted once.
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.userId))).toEqual(new Set([adminId, approverId]));
  });

  it("validates the body strictly", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });

    const cases: Array<{ body: Record<string, unknown>; detail: string }> = [
      { body: paymentBody(proforma.id, { amount: "0" }), detail: "amount" },
      { body: paymentBody(proforma.id, { amount: "-5" }), detail: "amount" },
      { body: paymentBody(proforma.id, { amount: "12.345" }), detail: "amount" },
      { body: paymentBody(proforma.id, { amount: "abc" }), detail: "amount" },
      {
        body: paymentBody(proforma.id, { amount: "10000000000.00" }),
        detail: "amount",
      },
      { body: paymentBody(proforma.id, { mode: "CARD" }), detail: "mode" },
      {
        body: paymentBody(proforma.id, { paidOn: "2026-02-30" }),
        detail: "paidOn",
      },
      {
        body: paymentBody(proforma.id, { paidOn: "01-12-2026" }),
        detail: "paidOn",
      },
      {
        body: paymentBody(proforma.id, { reference: "x".repeat(121) }),
        detail: "reference",
      },
      {
        body: { ...paymentBody(proforma.id), extra: true },
        detail: "extra",
      },
    ];

    for (const c of cases) {
      const res = await withCookie(request(app).post(`${API}/payments`), exec1Cookie, ORIGIN).send(
        c.body,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details[c.detail]).toBeDefined();
    }
  });

  it("hides out-of-scope proformas as 404 and rejects non-ISSUED proformas with 409", async () => {
    const customer1 = await createCustomerDirect(exec1Id);
    const issued = await createProformaDirect({ customerId: customer1, createdBy: exec1Id });

    const outOfScope = await claimAs(exec2Cookie, issued.id);
    expect(outOfScope.status).toBe(404);
    expect(outOfScope.body.error.code).toBe("NOT_FOUND");

    // An approver without proformas.view_all cannot claim on someone else's PI.
    const approverClaim = await claimAs(approverCookie, issued.id);
    expect(approverClaim.status).toBe(404);

    const missing = await claimAs(exec1Cookie, newId());
    expect(missing.status).toBe(404);

    const draft = await createProformaDirect({
      customerId: customer1,
      createdBy: exec1Id,
      status: "DRAFT",
    });
    const draftRes = await claimAs(exec1Cookie, draft.id);
    expect(draftRes.status).toBe(409);
    expect(draftRes.body.error.code).toBe("CONFLICT");

    const cancelled = await createProformaDirect({
      customerId: customer1,
      createdBy: exec1Id,
      status: "CANCELLED",
    });
    const cancelledRes = await claimAs(exec1Cookie, cancelled.id);
    expect(cancelledRes.status).toBe(409);

    // proformas.view_all (manager) without sales.work cannot record a claim (D-53).
    const managerClaim = await claimAs(managerCookie, issued.id, "500.00");
    expect(managerClaim.status).toBe(403);
    expect(managerClaim.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: sales.work",
    });

    const adminClaim = await claimAs(adminCookie, issued.id, "600.00");
    expect(adminClaim.status).toBe(201);
    expect(adminClaim.body.createdBy).toEqual({ id: adminId, name: "Admin User" });
  });

  it("supports Idempotency-Key replay (same user) and scopes keys per user", async () => {
    const customer1 = await createCustomerDirect(exec1Id);
    const proforma1 = await createProformaDirect({ customerId: customer1, createdBy: exec1Id });
    const first = await claimAs(exec1Cookie, proforma1.id, "1200.00", "claim-key-1");
    expect(first.status).toBe(201);

    const notifCount = await prisma.notification.count({
      where: { entityType: "payment", entityId: first.body.id },
    });
    const auditCount = await prisma.auditLog.count({
      where: { action: "payment.claimed", entityId: first.body.id },
    });

    const replay = await claimAs(exec1Cookie, proforma1.id, "9999.00", "claim-key-1");
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    expect(await prisma.payment.count({ where: { proformaId: proforma1.id } })).toBe(1);
    expect(
      await prisma.notification.count({
        where: { entityType: "payment", entityId: first.body.id },
      }),
    ).toBe(notifCount);
    expect(
      await prisma.auditLog.count({
        where: { action: "payment.claimed", entityId: first.body.id },
      }),
    ).toBe(auditCount);

    // Same key for a different user is independent.
    const customer2 = await createCustomerDirect(exec2Id);
    const proforma2 = await createProformaDirect({ customerId: customer2, createdBy: exec2Id });
    const otherUser = await claimAs(exec2Cookie, proforma2.id, "700.00", "claim-key-1");
    expect(otherUser.status).toBe(201);
    expect(otherUser.body.id).not.toBe(first.body.id);
  });

  it("replay revalidates current ownership scope and returns 409 when the customer is reassigned", async () => {
    const customer = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId: customer, createdBy: exec1Id });
    const first = await claimAs(exec1Cookie, proforma.id, "1100.00", "claim-scope-replay-1");
    expect(first.status).toBe(201);

    const reassigned = await withCookie(
      request(app).patch(`${API}/customers/${customer}`),
      adminCookie,
      ORIGIN,
    ).send({ ownerId: exec2Id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.owner.id).toBe(exec2Id);

    const replay = await claimAs(exec1Cookie, proforma.id, "1100.00", "claim-scope-replay-1");
    expect(replay.status).toBe(409);
    expect(replay.body.error).toEqual({
      code: "CONFLICT",
      message: "Idempotency key points to a record that no longer exists",
    });
    expect(replay.body.id).toBeUndefined();
    expect(replay.body.proformaId).toBeUndefined();
    expect(await prisma.payment.count({ where: { proformaId: proforma.id } })).toBe(1);
  });
});

describe("GET /api/v1/payments", () => {
  it("scopes visibility by creator/proforma creator unless approver or view_all", async () => {
    const customer1 = await createCustomerDirect(exec1Id, "Cust One");
    const proforma1 = await createProformaDirect({ customerId: customer1, createdBy: exec1Id });
    const customer2 = await createCustomerDirect(exec2Id, "Cust Two");
    const proforma2 = await createProformaDirect({ customerId: customer2, createdBy: exec2Id });

    const pExec1 = await createPaymentDirect({
      proformaId: proforma1.id,
      customerId: customer1,
      createdBy: exec1Id,
    });
    const pLink = await createPaymentDirect({
      proformaId: proforma1.id,
      customerId: customer1,
      createdBy: null,
      source: "CUSTOMER_LINK",
    });
    const pExec2 = await createPaymentDirect({
      proformaId: proforma2.id,
      customerId: customer2,
      createdBy: exec2Id,
    });

    const exec1List = await withCookie(
      request(app).get(`${API}/payments?limit=100`),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1List.status).toBe(200);
    const exec1Ids = exec1List.body.items.map((p: { id: string }) => p.id);
    expect(exec1Ids).toContain(pExec1);
    expect(exec1Ids).toContain(pLink);
    expect(exec1Ids).not.toContain(pExec2);

    const exec2List = await withCookie(
      request(app).get(`${API}/payments?limit=100`),
      exec2Cookie,
      ORIGIN,
    );
    const exec2Ids = exec2List.body.items.map((p: { id: string }) => p.id);
    expect(exec2Ids).toContain(pExec2);
    expect(exec2Ids).not.toContain(pExec1);
    expect(exec2Ids).not.toContain(pLink);

    const approverList = await withCookie(
      request(app).get(`${API}/payments?limit=100`),
      approverCookie,
      ORIGIN,
    );
    const approverIds = approverList.body.items.map((p: { id: string }) => p.id);
    for (const id of [pExec1, pLink, pExec2]) expect(approverIds).toContain(id);

    const managerList = await withCookie(
      request(app).get(`${API}/payments?limit=100`),
      managerCookie,
      ORIGIN,
    );
    const managerIds = managerList.body.items.map((p: { id: string }) => p.id);
    for (const id of [pExec1, pLink, pExec2]) expect(managerIds).toContain(id);
  });

  it("filters by status, proformaId, customerId and paginates with an opaque cursor", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Paged Customer");
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });

    const p1 = await createPaymentDirect({
      proformaId: proforma.id,
      customerId,
      createdBy: exec1Id,
      status: "CLAIMED",
      amount: "100.00",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const p2 = await createPaymentDirect({
      proformaId: proforma.id,
      customerId,
      createdBy: exec1Id,
      status: "APPROVED",
      amount: "200.00",
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    const p3 = await createPaymentDirect({
      proformaId: proforma.id,
      customerId,
      createdBy: exec1Id,
      status: "CLAIMED",
      amount: "300.00",
      createdAt: new Date("2026-01-03T00:00:00.000Z"),
    });
    await prisma.payment.update({
      where: { id: p2 },
      data: { approvedBy: approverId, decidedAt: new Date("2026-01-04T00:00:00.000Z") },
    });

    const page1 = await withCookie(
      request(app).get(`${API}/payments?proformaId=${proforma.id}&limit=2`),
      exec1Cookie,
      ORIGIN,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((p: { id: string }) => p.id)).toEqual([p3, p2]);
    expect(page1.body.items[1]).toMatchObject({
      amount: "200.00",
      status: "APPROVED",
      approvedBy: { id: approverId, name: approverName },
    });
    expect(typeof page1.body.nextCursor).toBe("string");

    const page2 = await withCookie(
      request(app).get(
        `${API}/payments?proformaId=${proforma.id}&limit=2&cursor=${page1.body.nextCursor}`,
      ),
      exec1Cookie,
      ORIGIN,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((p: { id: string }) => p.id)).toEqual([p1]);
    expect(page2.body.nextCursor).toBeNull();

    const claimed = await withCookie(
      request(app).get(`${API}/payments?proformaId=${proforma.id}&status=CLAIMED`),
      exec1Cookie,
      ORIGIN,
    );
    expect(new Set(claimed.body.items.map((p: { id: string }) => p.id))).toEqual(
      new Set([p1, p3]),
    );

    const byCustomer = await withCookie(
      request(app).get(`${API}/payments?customerId=${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(byCustomer.body.items).toHaveLength(3);
  });

  it("rejects unknown params, bad filters, bad cursors and bad limits with 400", async () => {
    const unknown = await withCookie(
      request(app).get(`${API}/payments?foo=bar`),
      exec1Cookie,
      ORIGIN,
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.foo).toBeDefined();

    const badStatus = await withCookie(
      request(app).get(`${API}/payments?status=PENDING`),
      exec1Cookie,
      ORIGIN,
    );
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.error.details.status).toBeDefined();

    const badCursor = await withCookie(
      request(app).get(`${API}/payments?cursor=%%%`),
      exec1Cookie,
      ORIGIN,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBe("Invalid cursor");

    for (const limit of ["0", "101", "abc"]) {
      const res = await withCookie(
        request(app).get(`${API}/payments?limit=${limit}`),
        exec1Cookie,
        ORIGIN,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details.limit).toBeDefined();
    }
  });
});

describe("POST /api/v1/payments/:id/approve", () => {
  it("forbids callers without payments.approve with 403", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });
    const claim = await claimAs(exec1Cookie, proforma.id);
    const res = await approveAs(exec1Cookie, claim.body.id);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("approves atomically, audits, notifies creator and recomputes ledger/gate", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Ledger Customer");
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    const claim = await claimAs(exec1Cookie, proforma.id, "3000.00");
    expect(claim.status).toBe(201);

    const approved = await approveAs(approverCookie, claim.body.id);
    expect(approved.status).toBe(200);
    expect(Object.keys(approved.body).sort()).toEqual(PAYMENT_KEYS);
    expect(approved.body).toMatchObject({
      id: claim.body.id,
      status: "APPROVED",
      approvedBy: { id: approverId, name: approverName },
      rejectionReason: null,
    });
    expect(approved.body.decidedAt).not.toBeNull();
    expect(new Date(approved.body.decidedAt).toISOString()).toBe(approved.body.decidedAt);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "payment.approved", entityId: claim.body.id },
    });
    expect(auditRow.actorId).toBe(approverId);
    expect(auditRow.entityType).toBe("payment");
    expect(auditRow.meta).toEqual({
      proformaId: proforma.id,
      piNo: proforma.piNo,
      amount: "3000.00",
    });

    const creatorNotif = await prisma.notification.findMany({
      where: { userId: exec1Id, entityType: "payment", entityId: claim.body.id },
    });
    const approvedNotif = creatorNotif.find((n) => n.type === "payment.approved");
    expect(approvedNotif).toBeDefined();
    expect(approvedNotif!.title).toBe("Payment approved");
    expect(approvedNotif!.body).toBe(`Rs. 3000.00 approved on ${proforma.piNo}`);
    expect(approvedNotif!.readAt).toBeNull();

    // 3000 < 5000 gate: no gate_met notification for DISPATCH.
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(0);

    const detail = await withCookie(
      request(app).get(`${API}/proformas/${proforma.id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.paid).toMatchObject({
      approvedTotal: "3000.00",
      claimedTotal: "0.00",
      paidStatus: "PARTLY_PAID",
      requiredAmount: "5000.00",
      gateMet: false,
    });

    const customer = await withCookie(
      request(app).get(`${API}/customers/${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(customer.status).toBe(200);
    expect(customer.body.ledgerSummary).toMatchObject({
      billed: "10000.00",
      received: "3000.00",
      balance: "7000.00",
    });

    const again = await approveAs(approverCookie, claim.body.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("CONFLICT");

    const missing = await approveAs(approverCookie, newId());
    expect(missing.status).toBe(404);
  });

  it("notifies active DISPATCH users only when the gate transitions to met", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });

    const inactiveDispatch = await createUserDirect({
      email: "pay-dispatch-inactive@test.local",
      password: "PayDispatchInactive123!",
      role: "DISPATCH",
      name: "Inactive Dispatch",
      isActive: false,
    });

    const c1 = await claimAs(exec1Cookie, proforma.id, "3000.00");
    expect((await approveAs(approverCookie, c1.body.id)).status).toBe(200);
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(0);

    const c2 = await claimAs(exec1Cookie, proforma.id, "2000.00");
    expect((await approveAs(approverCookie, c2.body.id)).status).toBe(200);

    const gateRows = await prisma.notification.findMany({
      where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
    });
    expect(gateRows).toHaveLength(1);
    expect(gateRows[0]).toMatchObject({
      title: "Ready to dispatch",
      body: `${proforma.piNo} has met its payment terms and is ready for dispatch`,
      entityType: "proforma",
      entityId: proforma.id,
    });
    expect(
      await prisma.notification.count({
        where: { userId: inactiveDispatch.id, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(0);

    // Further approved payments do not re-fire the gate transition.
    const c3 = await claimAs(exec1Cookie, proforma.id, "1000.00");
    expect((await approveAs(approverCookie, c3.body.id)).status).toBe(200);
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(1);

    // Already-dispatched PI: gate transition does not notify DISPATCH.
    const dispatchedCustomer = await createCustomerDirect(exec1Id);
    const dispatchedProforma = await createProformaDirect({
      customerId: dispatchedCustomer,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    await prisma.dispatchEntry.create({
      data: {
        id: newId(),
        proformaId: dispatchedProforma.id,
        dispatchedAt: new Date(),
        dispatchRef: "LR-1",
        markedBy: dispatchId,
      },
    });
    const dc = await claimAs(exec1Cookie, dispatchedProforma.id, "6000.00");
    expect((await approveAs(approverCookie, dc.body.id)).status).toBe(200);
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: dispatchedProforma.id },
      }),
    ).toBe(0);

    // Non-ISSUED PI: no gate_met even though approved total crosses the threshold.
    const cancelledCustomer = await createCustomerDirect(exec1Id);
    const cancelledProforma = await createProformaDirect({
      customerId: cancelledCustomer,
      createdBy: exec1Id,
      status: "CANCELLED",
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    const cancelledClaim = await createPaymentDirect({
      proformaId: cancelledProforma.id,
      customerId: cancelledCustomer,
      createdBy: exec1Id,
      amount: "6000.00",
      status: "CLAIMED",
    });
    const cancelledApprove = await approveAs(approverCookie, cancelledClaim);
    expect(cancelledApprove.status).toBe(409);
    expect(cancelledApprove.body.error.code).toBe("CONFLICT");
    expect(cancelledApprove.body.error.message).toBe(
      "Only payments for issued proformas can be approved",
    );
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { id: cancelledClaim } })).status,
    ).toBe("CLAIMED");
    expect(
      await prisma.auditLog.count({
        where: { action: "payment.approved", entityId: cancelledClaim },
      }),
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: cancelledProforma.id },
      }),
    ).toBe(0);
  });
});

describe("POST /api/v1/payments/:id/reject", () => {
  it("forbids callers without payments.approve with 403", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });
    const claim = await claimAs(exec1Cookie, proforma.id);
    const res = await withCookie(
      request(app).post(`${API}/payments/${claim.body.id}/reject`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "nope" });
    expect(res.status).toBe(403);
  });

  it("validates the reason strictly", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });
    const claim = await claimAs(exec1Cookie, proforma.id);

    const reject = (body: Record<string, unknown>) =>
      withCookie(
        request(app).post(`${API}/payments/${claim.body.id}/reject`),
        approverCookie,
        ORIGIN,
      ).send(body);

    const missing = await reject({});
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.reason).toBeDefined();

    const blank = await reject({ reason: "   " });
    expect(blank.status).toBe(400);
    expect(blank.body.error.details.reason).toBeDefined();

    const extra = await reject({ reason: "ok", extra: 1 });
    expect(extra.status).toBe(400);
    expect(extra.body.error.details.extra).toBeDefined();
  });

  it("rejects atomically, audits, notifies the creator with reason and leaves ledger/gate unchanged", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    const claim = await claimAs(exec1Cookie, proforma.id, "5000.00");

    const rejected = await withCookie(
      request(app).post(`${API}/payments/${claim.body.id}/reject`),
      approverCookie,
      ORIGIN,
    ).send({ reason: "  UTR not found  " });
    expect(rejected.status).toBe(200);
    expect(Object.keys(rejected.body).sort()).toEqual(PAYMENT_KEYS);
    expect(rejected.body).toMatchObject({
      id: claim.body.id,
      status: "REJECTED",
      approvedBy: { id: approverId, name: approverName },
      rejectionReason: "UTR not found",
    });
    expect(rejected.body.decidedAt).not.toBeNull();

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "payment.rejected", entityId: claim.body.id },
    });
    expect(auditRow.actorId).toBe(approverId);
    expect(auditRow.meta).toEqual({
      proformaId: proforma.id,
      piNo: proforma.piNo,
      reason: "UTR not found",
    });

    const notif = await prisma.notification.findFirstOrThrow({
      where: {
        userId: exec1Id,
        entityType: "payment",
        entityId: claim.body.id,
        type: "payment.rejected",
      },
    });
    expect(notif.title).toBe("Payment rejected");
    expect(notif.body).toBe(
      `Payment of Rs. 5000.00 on ${proforma.piNo} was rejected: UTR not found`,
    );

    // Rejected payment does not count toward ledger or gate.
    const detail = await withCookie(
      request(app).get(`${API}/proformas/${proforma.id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.body.paid).toMatchObject({
      approvedTotal: "0.00",
      paidStatus: "UNPAID",
      gateMet: false,
    });
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(0);

    const again = await withCookie(
      request(app).post(`${API}/payments/${claim.body.id}/reject`),
      approverCookie,
      ORIGIN,
    ).send({ reason: "again" });
    expect(again.status).toBe(409);

    const approveDecided = await approveAs(approverCookie, claim.body.id);
    expect(approveDecided.status).toBe(409);

    const missing = await withCookie(
      request(app).post(`${API}/payments/${newId()}/reject`),
      approverCookie,
      ORIGIN,
    ).send({ reason: "missing" });
    expect(missing.status).toBe(404);
  });
});

describe("Customer-link claims notifications", () => {
  it("creates payment.claim_raised rows on the public claim route and notifies approvers + PI creator", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Public Buyer");
    const shareToken = `token-${newId().toLowerCase()}`;
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "ISSUED",
      total: "10000.00",
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      shareToken,
    });

    const res = await request(app)
      .post(`${API}/public/pay/${shareToken}/claims`)
      .send({ name: "Asha Buyer", reference: "UTR999" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      message: "Payment reported — awaiting confirmation from Excel Abrasives",
    });

    const payment = await prisma.payment.findFirstOrThrow({
      where: { proformaId: proforma.id },
    });
    expect(payment.createdBy).toBeNull();
    expect(payment.status).toBe("CLAIMED");

    const rows = await prisma.notification.findMany({
      where: { entityType: "payment", entityId: payment.id },
    });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.userId))).toEqual(
      new Set([adminId, approverId, exec1Id]),
    );
    for (const row of rows) {
      expect(row.type).toBe("payment.claim_raised");
      expect(row.title).toBe("New payment claim");
      expect(row.body).toBe(`Rs. 10000.00 claimed on ${proforma.piNo}`);
      expect(row.readAt).toBeNull();
    }

    // Approving a customer-link claim notifies no claim creator (createdBy null)
    // but does notify DISPATCH on the gate transition.
    const approved = await approveAs(approverCookie, payment.id);
    expect(approved.status).toBe(200);
    expect(
      await prisma.notification.count({
        where: { entityId: payment.id, type: "payment.approved" },
      }),
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: { userId: dispatchId, type: "pi.gate_met", entityId: proforma.id },
      }),
    ).toBe(1);
  });
});

function istDateOffset(days: number): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000);
  return ist.toISOString().slice(0, 10);
}

describe("P3 hardening: reject still works on a cancelled proforma", () => {
  it("rejects a CLAIMED payment on a CANCELLED PI and clears the queue", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "CANCELLED",
      total: "10000.00",
    });
    const claimId = await createPaymentDirect({
      proformaId: proforma.id,
      customerId,
      createdBy: exec1Id,
      amount: "1000.00",
      status: "CLAIMED",
    });
    const res = await withCookie(
      request(app).post(`${API}/payments/${claimId}/reject`),
      approverCookie,
      ORIGIN,
    ).send({ reason: "PI cancelled" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("REJECTED");
    expect(res.body.rejectionReason).toBe("PI cancelled");
    expect(
      await prisma.auditLog.count({
        where: { action: "payment.rejected", entityId: claimId },
      }),
    ).toBe(1);
    const row = await prisma.proforma.findUniqueOrThrow({ where: { id: proforma.id } });
    expect(row.status).toBe("CANCELLED");
  });
});

describe("P14 hardening: paidOn cannot be in the future", () => {
  it("rejects tomorrow (IST) with 400 and accepts today", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });

    const future = await withCookie(request(app).post(`${API}/payments`), exec1Cookie, ORIGIN).send(
      paymentBody(proforma.id, { paidOn: istDateOffset(1), amount: "100.00" }),
    );
    expect(future.status).toBe(400);
    expect(future.body.error.code).toBe("VALIDATION_ERROR");
    expect(future.body.error.details.paidOn).toBe("paidOn cannot be in the future");
    expect(await prisma.payment.count({ where: { proformaId: proforma.id } })).toBe(0);

    const today = await withCookie(request(app).post(`${API}/payments`), exec1Cookie, ORIGIN).send(
      paymentBody(proforma.id, { paidOn: istDateOffset(0), amount: "100.00" }),
    );
    expect(today.status).toBe(201);
    expect(today.body.paidOn).toBe(istDateOffset(0));
  });
});

describe("P17 hardening: strict empty body on approve", () => {
  it("accepts absent body and {} and rejects unknown fields/non-object bodies", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const proforma = await createProformaDirect({ customerId, createdBy: exec1Id });
    const claim1 = await claimAs(exec1Cookie, proforma.id, "100.00");
    expect(claim1.status).toBe(201);
    const approveEmpty = await withCookie(
      request(app).post(`${API}/payments/${claim1.body.id}/approve`),
      approverCookie,
      ORIGIN,
    ).send({});
    expect(approveEmpty.status).toBe(200);

    const claim2 = await claimAs(exec1Cookie, proforma.id, "100.00");
    expect(claim2.status).toBe(201);
    const extra = await withCookie(
      request(app).post(`${API}/payments/${claim2.body.id}/approve`),
      approverCookie,
      ORIGIN,
    ).send({ extra: true });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe("VALIDATION_ERROR");
    expect(extra.body.error.details.extra).toBe("Unknown field");
    const stillClaimed = await prisma.payment.findUniqueOrThrow({
      where: { id: claim2.body.id as string },
    });
    expect(stillClaimed.status).toBe("CLAIMED");

    const arrayBody = await withCookie(
      request(app).post(`${API}/payments/${claim2.body.id}/approve`),
      approverCookie,
      ORIGIN,
    ).send([1]);
    expect(arrayBody.status).toBe(400);
    expect(arrayBody.body.error.code).toBe("VALIDATION_ERROR");

    const noBody = await withCookie(
      request(app).post(`${API}/payments/${claim2.body.id}/approve`),
      approverCookie,
      ORIGIN,
    ).send();
    expect(noBody.status).toBe(200);
  });
});
