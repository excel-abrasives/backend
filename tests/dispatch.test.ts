import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const ADMIN_EMAIL = "dispatch-admin@test.local";
const ADMIN_PASSWORD = "DispatchAdminPass123!";
const MANAGER_EMAIL = "dispatch-manager@test.local";
const MANAGER_PASSWORD = "DispatchManagerPass123!";
const INACTIVE_MANAGER_EMAIL = "dispatch-inactive-manager@test.local";
const INACTIVE_MANAGER_PASSWORD = "DispatchInactivePass123!";
const DISPATCH_EMAIL = "dispatch-desk@test.local";
const DISPATCH_PASSWORD = "DispatchDeskPass123!";
const DISPATCH_ONLY_EMAIL = "dispatch-only@test.local";
const DISPATCH_ONLY_PASSWORD = "DispatchOnlyPass123!";
const EXEC1_EMAIL = "dispatch-exec1@test.local";
const EXEC1_PASSWORD = "DispatchExec1Pass123!";
const EXEC2_EMAIL = "dispatch-exec2@test.local";
const EXEC2_PASSWORD = "DispatchExec2Pass123!";

let app: Express;
let adminId: string;
let managerId: string;
let inactiveManagerId: string;
let dispatchId: string;
let exec1Id: string;
let exec2Id: string;

let managerCookie: string;
let dispatchCookie: string;
let dispatchOnlyCookie: string;
let exec1Cookie: string;
let exec2Cookie: string;

let piSeq = 0;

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

async function createUserDirect(input: {
  email: string;
  password: string;
  role: "ADMIN" | "MANAGER" | "SALES_EXEC" | "DISPATCH";
  permissions?: string[];
  name: string;
  isActive?: boolean;
}): Promise<{ id: string; name: string }> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: input.name,
      email: input.email,
      phone: null,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      permissions: input.permissions ?? [],
      isActive: input.isActive ?? true,
      mustChangePassword: false,
    },
  });
  return { id, name: input.name };
}

async function createCustomerDirect(createdBy: string, name?: string): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: name ?? `Customer ${id}`,
      contactPerson: "Ravi Kumar",
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
      dispatchRule: "ADVANCE",
      advancePctDefault: new Prisma.Decimal("50"),
      ownerId: createdBy,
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
}): Promise<{ id: string; piNo: string | null }> {
  const id = newId();
  const status = input.status ?? "ISSUED";
  const dispatchRule = input.dispatchRule ?? "ADVANCE";
  const piNo =
    status === "DRAFT"
      ? null
      : `EA/PI/2026-27/${String(++piSeq).padStart(4, "0")}`;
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
      shareToken: null,
    },
  });
  return { id, piNo };
}

async function createPaymentDirect(input: {
  proformaId: string;
  customerId: string;
  createdBy: string | null;
  amount: string;
  status?: "CLAIMED" | "APPROVED" | "REJECTED";
}): Promise<string> {
  const id = newId();
  await prisma.payment.create({
    data: {
      id,
      proformaId: input.proformaId,
      customerId: input.customerId,
      amount: new Prisma.Decimal(input.amount),
      mode: "UPI",
      reference: null,
      paidOn: new Date("2026-12-01T00:00:00.000Z"),
      source: "EXEC",
      status: input.status ?? "APPROVED",
      createdBy: input.createdBy,
    },
  });
  return id;
}

function dispatchBody(overrides: Record<string, unknown> = {}) {
  return {
    dispatchedAt: "2026-12-10T09:30:00.000Z",
    dispatchRef: "DISP-001",
    transport: "Roadways",
    notes: "Handle with care",
    ...overrides,
  };
}

async function markDispatch(
  cookie: string,
  proformaId: string,
  body: Record<string, unknown> = dispatchBody(),
): Promise<request.Response> {
  return withCookie(
    request(app).post(`${API}/proformas/${proformaId}/dispatch`),
    cookie,
  ).send(body);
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
  managerId = (
    await createUserDirect({
      email: MANAGER_EMAIL,
      password: MANAGER_PASSWORD,
      role: "MANAGER",
      permissions: ["proformas.view_all"],
      name: "Mohan Manager",
    })
  ).id;
  inactiveManagerId = (
    await createUserDirect({
      email: INACTIVE_MANAGER_EMAIL,
      password: INACTIVE_MANAGER_PASSWORD,
      role: "MANAGER",
      permissions: ["proformas.view_all"],
      name: "Idle Manager",
      isActive: false,
    })
  ).id;
  dispatchId = (
    await createUserDirect({
      email: DISPATCH_EMAIL,
      password: DISPATCH_PASSWORD,
      role: "DISPATCH",
      permissions: ["dispatch.mark", "proformas.view_all"],
      name: "Deepa Dispatch",
    })
  ).id;
  await createUserDirect({
    email: DISPATCH_ONLY_EMAIL,
    password: DISPATCH_ONLY_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["dispatch.mark"],
    name: "Dinesh DispatchOnly",
  });
  const exec1 = await createUserDirect({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    name: "Exec One",
  });
  exec1Id = exec1.id;
  exec2Id = (
    await createUserDirect({
      email: EXEC2_EMAIL,
      password: EXEC2_PASSWORD,
      role: "SALES_EXEC",
      name: "Exec Two",
    })
  ).id;

  managerCookie = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  dispatchCookie = await login(DISPATCH_EMAIL, DISPATCH_PASSWORD);
  dispatchOnlyCookie = await login(DISPATCH_ONLY_EMAIL, DISPATCH_ONLY_PASSWORD);
  exec1Cookie = await login(EXEC1_EMAIL, EXEC1_PASSWORD);
  exec2Cookie = await login(EXEC2_EMAIL, EXEC2_PASSWORD);
});

describe("Dispatch authorization", () => {
  it("rejects unauthenticated requests", async () => {
    expect((await request(app).get(`${API}/dispatch/queue`)).status).toBe(401);
    expect((await request(app).get(`${API}/dispatch/waiting`)).status).toBe(401);
    const res = await request(app)
      .post(`${API}/proformas/abc/dispatch`)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send(dispatchBody());
    expect(res.status).toBe(401);
  });

  it("forbids execs without dispatch.mark or proformas.view_all", async () => {
    const queue = await withCookie(request(app).get(`${API}/dispatch/queue`), exec1Cookie);
    expect(queue.status).toBe(403);
    expect(queue.body.error.code).toBe("FORBIDDEN");

    const waiting = await withCookie(request(app).get(`${API}/dispatch/waiting`), exec1Cookie);
    expect(waiting.status).toBe(403);
    expect(waiting.body.error.code).toBe("FORBIDDEN");

    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({ customerId, createdBy: exec1Id });
    const marked = await markDispatch(exec1Cookie, pi.id);
    expect(marked.status).toBe(403);
    expect(marked.body.error.code).toBe("FORBIDDEN");
  });

  it("allows dispatch.mark only, proformas.view_all only, and both", async () => {
    const dispatchOnlyQueue = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchOnlyCookie,
    );
    expect(dispatchOnlyQueue.status).toBe(200);

    const managerQueue = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      managerCookie,
    );
    expect(managerQueue.status).toBe(200);
    const managerWaiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      managerCookie,
    );
    expect(managerWaiting.status).toBe(200);

    // Manager has proformas.view_all but not dispatch.mark.
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({ customerId, createdBy: exec1Id, dispatchRule: "CREDIT" });
    const managerMark = await markDispatch(managerCookie, pi.id);
    expect(managerMark.status).toBe(403);

    // dispatch.mark without proformas.view_all is scoped to own PIs.
    const scopedMark = await markDispatch(dispatchOnlyCookie, pi.id);
    expect(scopedMark.status).toBe(404);
  });
});

describe("GET /api/v1/dispatch/queue and /waiting", () => {
  it("places gate-met, credit, and paid PIs in queue; gate-not-met in waiting; excludes others", async () => {
    const customerId = await createCustomerDirect(exec1Id);

    const fullMet = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "FULL",
      total: "10000.00",
    });
    await createPaymentDirect({
      proformaId: fullMet.id,
      customerId,
      createdBy: exec1Id,
      amount: "10000.00",
    });

    const advanceMet = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    await createPaymentDirect({
      proformaId: advanceMet.id,
      customerId,
      createdBy: exec1Id,
      amount: "5000.00",
    });

    const creditZero = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      total: "10000.00",
    });

    const advanceWaiting = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    // CLAIMED does not count toward the gate.
    await createPaymentDirect({
      proformaId: advanceWaiting.id,
      customerId,
      createdBy: exec1Id,
      amount: "5000.00",
      status: "CLAIMED",
    });

    const draft = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "DRAFT",
    });
    const cancelled = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "CANCELLED",
    });
    const dispatched = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "FULL",
      total: "10000.00",
    });
    await createPaymentDirect({
      proformaId: dispatched.id,
      customerId,
      createdBy: exec1Id,
      amount: "10000.00",
    });
    await prisma.dispatchEntry.create({
      data: {
        id: newId(),
        proformaId: dispatched.id,
        dispatchedAt: new Date("2026-12-05T10:00:00.000Z"),
        dispatchRef: "OLD-REF",
        markedBy: dispatchId,
      },
    });

    const queueRes = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchCookie,
    );
    expect(queueRes.status).toBe(200);
    const queueIds = queueRes.body.items.map(
      (item: { proforma: { id: string } }) => item.proforma.id,
    );
    expect(queueIds).toContain(fullMet.id);
    expect(queueIds).toContain(advanceMet.id);
    expect(queueIds).toContain(creditZero.id);
    expect(queueIds).not.toContain(advanceWaiting.id);
    expect(queueIds).not.toContain(draft.id);
    expect(queueIds).not.toContain(cancelled.id);
    expect(queueIds).not.toContain(dispatched.id);

    const fullItem = queueRes.body.items.find(
      (item: { proforma: { id: string } }) => item.proforma.id === fullMet.id,
    );
    expect(fullItem.customer).toEqual({
      id: customerId,
      name: expect.any(String),
      mobile: "9876500001",
    });
    expect(fullItem.paid).toEqual({
      approvedTotal: "10000.00",
      requiredAmount: "10000.00",
      gateMet: true,
    });
    expect(fullItem.gateReason).toBeUndefined();
    expect(fullItem.proforma.id).toBe(fullMet.id);
    expect(fullItem.proforma.paid.gateMet).toBe(true);

    const creditItem = queueRes.body.items.find(
      (item: { proforma: { id: string } }) => item.proforma.id === creditZero.id,
    );
    expect(creditItem.paid).toEqual({
      approvedTotal: "0.00",
      requiredAmount: "0.00",
      gateMet: true,
    });

    const waitingRes = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      dispatchCookie,
    );
    expect(waitingRes.status).toBe(200);
    const waitingIds = waitingRes.body.items.map(
      (item: { proforma: { id: string } }) => item.proforma.id,
    );
    expect(waitingIds).toContain(advanceWaiting.id);
    expect(waitingIds).not.toContain(fullMet.id);
    expect(waitingIds).not.toContain(creditZero.id);
    expect(waitingIds).not.toContain(draft.id);
    expect(waitingIds).not.toContain(cancelled.id);
    expect(waitingIds).not.toContain(dispatched.id);

    const waitingItem = waitingRes.body.items.find(
      (item: { proforma: { id: string } }) => item.proforma.id === advanceWaiting.id,
    );
    expect(waitingItem.gateReason).toBe("Advance 50% = 5000.00 → approved 0.00");
    expect(waitingItem.paid).toEqual({
      approvedTotal: "0.00",
      requiredAmount: "5000.00",
      gateMet: false,
    });
  });
});

describe("POST /api/v1/proformas/:id/dispatch", () => {
  it("returns 422 BUSINESS_RULE when the gate is not met (FULL and ADVANCE)", async () => {
    const customerId = await createCustomerDirect(exec1Id);

    const full = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "FULL",
      total: "10000.00",
    });
    const fullRes = await markDispatch(dispatchCookie, full.id);
    expect(fullRes.status).toBe(422);
    expect(fullRes.body.error.code).toBe("BUSINESS_RULE");
    expect(fullRes.body.error.details.gateReason).toBe(
      "Full payment = 10000.00 → approved 0.00",
    );
    expect(fullRes.body.error.message).toBe(
      "Dispatch blocked: Full payment = 10000.00 → approved 0.00",
    );

    const advance = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    await createPaymentDirect({
      proformaId: advance.id,
      customerId,
      createdBy: exec1Id,
      amount: "4999.99",
    });
    const advanceRes = await markDispatch(dispatchCookie, advance.id);
    expect(advanceRes.status).toBe(422);
    expect(advanceRes.body.error.code).toBe("BUSINESS_RULE");
    expect(advanceRes.body.error.details.gateReason).toBe(
      "Advance 50% = 5000.00 → approved 4999.99",
    );

    expect(await prisma.dispatchEntry.count({ where: { proformaId: full.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "dispatch.marked" } })).toBe(0);
    expect(await prisma.notification.count({ where: { type: "pi.dispatched" } })).toBe(0);
  });

  it("marks a gate-met PI dispatched, writes audit + inbox notifications, and closes the PI", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });
    await createPaymentDirect({
      proformaId: pi.id,
      customerId,
      createdBy: exec1Id,
      amount: "5000.00",
    });

    const res = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ dispatchRef: "  REF-77  ", transport: "  ", notes: "" }),
    );
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(pi.id);
    expect(res.body.status).toBe("ISSUED");
    expect(res.body.dispatch).toEqual({
      dispatchedAt: "2026-12-10T09:30:00.000Z",
      dispatchRef: "REF-77",
      transport: null,
      notes: null,
      markedBy: { id: dispatchId, name: "Deepa Dispatch" },
      createdAt: expect.any(String),
    });
    expect(new Date(res.body.dispatch.createdAt).toISOString()).toBe(
      res.body.dispatch.createdAt,
    );
    expect(res.body.paid.gateMet).toBe(true);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "dispatch.marked", entityId: pi.id },
    });
    expect(auditRow.actorId).toBe(dispatchId);
    expect(auditRow.entityType).toBe("proforma");
    expect(auditRow.meta).toEqual({
      piNo: pi.piNo,
      dispatchRef: "REF-77",
      dispatchedAt: "2026-12-10T09:30:00.000Z",
    });

    const notifications = await prisma.notification.findMany({
      where: { type: "pi.dispatched", entityType: "proforma", entityId: pi.id },
    });
    expect(new Set(notifications.map((n) => n.userId))).toEqual(
      new Set([exec1Id, adminId, managerId]),
    );
    expect(notifications).toHaveLength(3);
    for (const n of notifications) {
      expect(n.title).toBe("Proforma dispatched");
      expect(n.body).toBe(`${pi.piNo} dispatched — Ref: REF-77`);
      expect(n.readAt).toBeNull();
    }
    expect(
      await prisma.notification.count({
        where: { entityId: pi.id, userId: { in: [inactiveManagerId, exec2Id, dispatchId] } },
      }),
    ).toBe(0);

    // Dispatched PI disappears from queue and waiting.
    const queue = await withCookie(request(app).get(`${API}/dispatch/queue`), dispatchCookie);
    expect(
      queue.body.items.map((item: { proforma: { id: string } }) => item.proforma.id),
    ).not.toContain(pi.id);
    const waiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      dispatchCookie,
    );
    expect(
      waiting.body.items.map((item: { proforma: { id: string } }) => item.proforma.id),
    ).not.toContain(pi.id);

    // Post-dispatch revise / cancel are blocked (DISPATCH lacks sales.work, D-53).
    const revise = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/revise`),
      dispatchCookie,
    ).send({});
    expect(revise.status).toBe(403);
    expect(revise.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: sales.work",
    });
    const cancel = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/cancel`),
      dispatchCookie,
    ).send({});
    expect(cancel.status).toBe(403);
    expect(cancel.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: sales.work",
    });
  });

  it("allows CREDIT dispatch at zero paid", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      total: "10000.00",
    });
    const res = await markDispatch(dispatchCookie, pi.id);
    expect(res.status).toBe(200);
    expect(res.body.dispatch.dispatchRef).toBe("DISP-001");
    expect(res.body.dispatch.transport).toBe("Roadways");
    expect(res.body.dispatch.notes).toBe("Handle with care");
    expect(res.body.paid).toMatchObject({
      approvedTotal: "0.00",
      requiredAmount: "0.00",
      gateMet: true,
    });
  });

  it("dedupes notifications when the PI creator is also an admin", async () => {
    const customerId = await createCustomerDirect(adminId);
    const pi = await createProformaDirect({
      customerId,
      createdBy: adminId,
      dispatchRule: "CREDIT",
    });
    const res = await markDispatch(dispatchCookie, pi.id);
    expect(res.status).toBe(200);
    const notifications = await prisma.notification.findMany({
      where: { type: "pi.dispatched", entityId: pi.id },
    });
    // creator/admin (adminId) + managerId
    expect(new Set(notifications.map((n) => n.userId))).toEqual(
      new Set([adminId, managerId]),
    );
    expect(notifications).toHaveLength(2);
  });

  it("returns 409 for already dispatched, draft and cancelled PIs", async () => {
    const customerId = await createCustomerDirect(exec1Id);

    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
    });
    expect((await markDispatch(dispatchCookie, pi.id)).status).toBe(200);
    const twice = await markDispatch(dispatchCookie, pi.id, dispatchBody({ dispatchRef: "REF-2" }));
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("CONFLICT");
    expect(await prisma.dispatchEntry.count({ where: { proformaId: pi.id } })).toBe(1);

    const draft = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "DRAFT",
    });
    const draftRes = await markDispatch(dispatchCookie, draft.id);
    expect(draftRes.status).toBe(409);
    expect(draftRes.body.error.code).toBe("CONFLICT");

    const cancelled = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      status: "CANCELLED",
    });
    const cancelledRes = await markDispatch(dispatchCookie, cancelled.id);
    expect(cancelledRes.status).toBe(409);
    expect(cancelledRes.body.error.code).toBe("CONFLICT");
  });

  it("returns 404 for unknown PIs and out-of-scope PIs", async () => {
    const missing = await markDispatch(dispatchCookie, "01J00000000000000000000000");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");

    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
    });
    // exec2 lacks proformas.view_all and is not the creator.
    const other = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/dispatch`),
      exec2Cookie,
    ).send(dispatchBody());
    expect(other.status).toBe(403);
  });

  it("validates the dispatch body strictly", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
    });

    const badDate = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ dispatchedAt: "not-a-date" }),
    );
    expect(badDate.status).toBe(400);
    expect(badDate.body.error.code).toBe("VALIDATION_ERROR");
    expect(badDate.body.error.details.dispatchedAt).toBeTruthy();

    const dateOnly = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ dispatchedAt: "2026-12-10" }),
    );
    expect(dateOnly.status).toBe(400);
    expect(dateOnly.body.error.details.dispatchedAt).toBeTruthy();

    const missingRef = await markDispatch(dispatchCookie, pi.id, {
      dispatchedAt: "2026-12-10T09:30:00.000Z",
    });
    expect(missingRef.status).toBe(400);
    expect(missingRef.body.error.details.dispatchRef).toBeTruthy();

    const emptyRef = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ dispatchRef: "   " }),
    );
    expect(emptyRef.status).toBe(400);
    expect(emptyRef.body.error.details.dispatchRef).toBeTruthy();

    const unknown = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ extra: "nope" }),
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.extra).toBe("Unknown field");

    expect(await prisma.dispatchEntry.count({ where: { proformaId: pi.id } })).toBe(0);
  });
});
