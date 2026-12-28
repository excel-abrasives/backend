import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";
import { withCookie, login, createUserDirect } from "./helpers.ts";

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
let productId: string;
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
async function createCustomerDirect(createdBy: string, name?: string): Promise<string> {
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
  items?: Array<{ qty: string; itemName?: string; unit?: string }>;
}): Promise<{
  id: string;
  piNo: string | null;
  items: Array<{ id: string; qty: string; itemName: string; unit: string }>;
}> {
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
  const itemInputs = input.items ?? [{ qty: "1.000" }];
  const items = itemInputs.map((item, index) => ({
    id: newId(),
    proformaId: id,
    productId,
    variantId: null,
    itemName: item.itemName ?? `Dispatch Item ${index + 1}`,
    spec: {},
    qty: new Prisma.Decimal(item.qty),
    unit: item.unit ?? "PCS",
    rate: new Prisma.Decimal("100.00"),
    taxPct: new Prisma.Decimal("0.00"),
    lineTotal: new Prisma.Decimal("0.00"),
    sortIndex: index,
  }));
  await prisma.proformaItem.createMany({ data: items });
  return {
    id,
    piNo,
    items: items.map((item) => ({
      id: item.id,
      qty: item.qty.toFixed(3),
      itemName: item.itemName,
      unit: item.unit,
    })),
  };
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

async function fullItemsFor(proformaId: string): Promise<Array<{ proformaItemId: string; qty: string }>> {
  const items = await prisma.proformaItem.findMany({
    where: { proformaId },
    orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
  });
  return items.map((item) => ({
    proformaItemId: item.id,
    qty: item.qty.toFixed(3),
  }));
}

async function markDispatch(
  cookie: string,
  proformaId: string,
  body: Record<string, unknown> = dispatchBody(),
): Promise<request.Response> {
  const payload =
    body.items === undefined
      ? { ...body, items: await fullItemsFor(proformaId) }
      : body;
  return withCookie(
    request(app).post(`${API}/proformas/${proformaId}/dispatch`),
    cookie,
    ORIGIN,
  ).send(payload);
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const categoryId = newId();
  await prisma.category.create({
    data: {
      id: categoryId,
      slug: "dispatch-category",
      name: "Dispatch Category",
      short: "DG",
      blurb: "Category for dispatch tests",
      sortIndex: 0,
    },
  });
  productId = newId();
  await prisma.product.create({
    data: {
      id: productId,
      slug: "dispatch-product",
      categoryId,
      name: "Dispatch Product",
      tagline: "Tagline",
      summary: "Summary",
      intro: [],
      highlights: [],
      facts: [],
      applications: [],
      image: "/images/dispatch-product.jpg",
      sortIndex: 0,
    },
  });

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

  managerCookie = await login(app, MANAGER_EMAIL, MANAGER_PASSWORD, ORIGIN);
  dispatchCookie = await login(app, DISPATCH_EMAIL, DISPATCH_PASSWORD, ORIGIN);
  dispatchOnlyCookie = await login(app, DISPATCH_ONLY_EMAIL, DISPATCH_ONLY_PASSWORD, ORIGIN);
  exec1Cookie = await login(app, EXEC1_EMAIL, EXEC1_PASSWORD, ORIGIN);
  exec2Cookie = await login(app, EXEC2_EMAIL, EXEC2_PASSWORD, ORIGIN);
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
    const queue = await withCookie(request(app).get(`${API}/dispatch/queue`), exec1Cookie, ORIGIN);
    expect(queue.status).toBe(403);
    expect(queue.body.error.code).toBe("FORBIDDEN");

    const waiting = await withCookie(request(app).get(`${API}/dispatch/waiting`), exec1Cookie, ORIGIN);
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
      ORIGIN,
    );
    expect(dispatchOnlyQueue.status).toBe(200);

    const managerQueue = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      managerCookie,
      ORIGIN,
    );
    expect(managerQueue.status).toBe(200);
    const managerWaiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      managerCookie,
      ORIGIN,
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

  it("scopes dispatch queue and waiting to owned customers for dispatch.mark-only users", async () => {
    const foreignCustomerId = await createCustomerDirect(exec2Id);
    const foreignQueuePi = await createProformaDirect({
      customerId: foreignCustomerId,
      createdBy: exec2Id,
      dispatchRule: "CREDIT",
      total: "10000.00",
    });
    const foreignWaitingPi = await createProformaDirect({
      customerId: foreignCustomerId,
      createdBy: exec2Id,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50",
      total: "10000.00",
    });

    const entryIds = (res: request.Response) =>
      res.body.items.map(
        (entry: { proforma: { id: string } }) => entry.proforma.id,
      ) as string[];

    const scopedQueue = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchOnlyCookie,
      ORIGIN,
    );
    expect(scopedQueue.status).toBe(200);
    expect(entryIds(scopedQueue).filter((id) => id === foreignQueuePi.id)).toHaveLength(0);
    expect(entryIds(scopedQueue).filter((id) => id === foreignWaitingPi.id)).toHaveLength(0);

    const scopedWaiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      dispatchOnlyCookie,
      ORIGIN,
    );
    expect(scopedWaiting.status).toBe(200);
    expect(entryIds(scopedWaiting).filter((id) => id === foreignWaitingPi.id)).toHaveLength(0);
    expect(entryIds(scopedWaiting).filter((id) => id === foreignQueuePi.id)).toHaveLength(0);

    // proformas.view_all users still see every customer's PIs.
    const allQueue = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      managerCookie,
      ORIGIN,
    );
    expect(allQueue.status).toBe(200);
    expect(entryIds(allQueue)).toContain(foreignQueuePi.id);
    expect(entryIds(allQueue)).not.toContain(foreignWaitingPi.id);

    const allWaiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      managerCookie,
      ORIGIN,
    );
    expect(allWaiting.status).toBe(200);
    expect(entryIds(allWaiting)).toContain(foreignWaitingPi.id);
    expect(entryIds(allWaiting)).not.toContain(foreignQueuePi.id);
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
        items: {
          create: dispatched.items.map((item) => ({
            id: newId(),
            proformaItemId: item.id,
            qty: new Prisma.Decimal(item.qty),
          })),
        },
      },
    });

    const queueRes = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchCookie,
      ORIGIN,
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
      ORIGIN,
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
      transporterId: null,
      notes: null,
      markedBy: { id: dispatchId, name: "Deepa Dispatch" },
      createdAt: expect.any(String),
    });
    expect(new Date(res.body.dispatch.createdAt).toISOString()).toBe(
      res.body.dispatch.createdAt,
    );
    expect(res.body.paid.gateMet).toBe(true);
    expect(res.body.dispatchState).toBe("FULL");
    expect(res.body.dispatches).toHaveLength(1);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "dispatch.marked", entityId: pi.id },
    });
    expect(auditRow.actorId).toBe(dispatchId);
    expect(auditRow.entityType).toBe("proforma");
    expect(auditRow.meta).toEqual({
      piNo: pi.piNo,
      dispatchId: res.body.dispatches[0].id,
      dispatchRef: "REF-77",
      dispatchedAt: "2026-12-10T09:30:00.000Z",
      transport: null,
      items: [
        { proformaItemId: pi.items[0]!.id, qty: "1.000" },
      ],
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
    const queue = await withCookie(request(app).get(`${API}/dispatch/queue`), dispatchCookie, ORIGIN);
    expect(
      queue.body.items.map((item: { proforma: { id: string } }) => item.proforma.id),
    ).not.toContain(pi.id);
    const waiting = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      dispatchCookie,
      ORIGIN,
    );
    expect(
      waiting.body.items.map((item: { proforma: { id: string } }) => item.proforma.id),
    ).not.toContain(pi.id);

    // Post-dispatch revise / cancel are blocked (DISPATCH lacks sales.work, D-53).
    const revise = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/revise`),
      dispatchCookie,
      ORIGIN,
    ).send({});
    expect(revise.status).toBe(403);
    expect(revise.body.error).toEqual({
      code: "FORBIDDEN",
      message: "Missing permission: sales.work",
    });
    const cancel = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/cancel`),
      dispatchCookie,
      ORIGIN,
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
    const missing = await markDispatch(
      dispatchCookie,
      "01J00000000000000000000000",
      dispatchBody({
        items: [{ proformaItemId: "01J00000000000000000000001", qty: "1.000" }],
      }),
    );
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
      ORIGIN,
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

describe("Partial dispatch, transporter snapshot and per-line quantities", () => {
  it("supports partial then full dispatch with remaining quantities, notifications, audit, queue and dashboard", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      items: [
        { qty: "5.000", itemName: "Item A", unit: "PCS" },
        { qty: "2.500", itemName: "Item B", unit: "KG" },
        { qty: "1.000", itemName: "Item C", unit: "PCS" },
        { qty: "4.000", itemName: "Item D", unit: "SET" },
      ],
    });
    const [a, b, c, d] = pi.items;

    const queueBefore = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchCookie,
      ORIGIN,
    );
    expect(
      queueBefore.body.items.map((entry: { proforma: { id: string } }) => entry.proforma.id),
    ).toContain(pi.id);
    const dashBefore = await withCookie(
      request(app).get(`${API}/dashboard`),
      dispatchCookie,
      ORIGIN,
    );

    const partial = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "PART-1",
        items: [
          { proformaItemId: a!.id, qty: "2" },
          { proformaItemId: b!.id, qty: 2.5 },
        ],
      }),
    );
    expect(partial.status).toBe(200);
    expect(partial.body.status).toBe("ISSUED");
    expect(partial.body.dispatchState).toBe("PARTIAL");
    expect(partial.body.dispatches).toHaveLength(1);
    expect(partial.body.dispatches[0]).toMatchObject({
      dispatchedAt: "2026-12-10T09:30:00.000Z",
      dispatchRef: "PART-1",
      transporterId: null,
      transport: "Roadways",
      notes: "Handle with care",
      markedBy: { id: dispatchId, name: "Deepa Dispatch" },
    });
    expect(partial.body.dispatches[0].items).toEqual([
      { proformaItemId: a!.id, itemName: "Item A", unit: "PCS", qty: "2.000" },
      { proformaItemId: b!.id, itemName: "Item B", unit: "KG", qty: "2.500" },
    ]);
    const itemsById = new Map(
      partial.body.items.map(
        (item: { id: string; dispatchedQty: string; remainingQty: string }) => [item.id, item],
      ),
    );
    expect(itemsById.get(a!.id)).toMatchObject({ dispatchedQty: "2.000", remainingQty: "3.000" });
    expect(itemsById.get(b!.id)).toMatchObject({ dispatchedQty: "2.500", remainingQty: "0.000" });
    expect(itemsById.get(c!.id)).toMatchObject({ dispatchedQty: "0.000", remainingQty: "1.000" });
    expect(itemsById.get(d!.id)).toMatchObject({ dispatchedQty: "0.000", remainingQty: "4.000" });
    expect(partial.body.dispatch.dispatchRef).toBe("PART-1");

    const auditRows = await prisma.auditLog.findMany({
      where: { action: "dispatch.marked", entityId: pi.id },
    });
    const partialAudit = auditRows.find(
      (row) => (row.meta as { dispatchRef?: string } | null)?.dispatchRef === "PART-1",
    );
    expect(partialAudit?.meta).toEqual({
      piNo: pi.piNo,
      dispatchId: partial.body.dispatches[0].id,
      dispatchRef: "PART-1",
      dispatchedAt: "2026-12-10T09:30:00.000Z",
      transport: "Roadways",
      items: [
        { proformaItemId: a!.id, qty: "2.000" },
        { proformaItemId: b!.id, qty: "2.500" },
      ],
    });

    const partialNotifications = await prisma.notification.findMany({
      where: { type: "pi.dispatched", entityId: pi.id },
      orderBy: { createdAt: "asc" },
    });
    expect(partialNotifications.length).toBeGreaterThan(0);
    for (const notification of partialNotifications) {
      expect(notification.body).toBe(`${pi.piNo} partially dispatched — Ref: PART-1`);
    }

    // Partially dispatched PI stays in the queue and dashboard count.
    const queueAfterPartial = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchCookie,
      ORIGIN,
    );
    expect(
      queueAfterPartial.body.items.map(
        (entry: { proforma: { id: string } }) => entry.proforma.id,
      ),
    ).toContain(pi.id);
    const waitingAfterPartial = await withCookie(
      request(app).get(`${API}/dispatch/waiting`),
      dispatchCookie,
      ORIGIN,
    );
    expect(
      waitingAfterPartial.body.items.map(
        (entry: { proforma: { id: string } }) => entry.proforma.id,
      ),
    ).not.toContain(pi.id);
    const dashAfterPartial = await withCookie(
      request(app).get(`${API}/dashboard`),
      dispatchCookie,
      ORIGIN,
    );
    expect(dashAfterPartial.body.dispatchQueue).toBe(dashBefore.body.dispatchQueue);

    // Revise / cancel blocked once any dispatch exists (partial included).
    const revise = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/revise`),
      adminCookie,
      ORIGIN,
    ).send({ reason: "too late" });
    expect(revise.status).toBe(409);
    expect(revise.body.error.message).toBe("Dispatched proformas cannot be revised");
    const cancel = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/cancel`),
      adminCookie,
      ORIGIN,
    ).send({});
    expect(cancel.status).toBe(409);
    expect(cancel.body.error.message).toBe("Dispatched proformas cannot be cancelled");

    const full = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "FULL-2",
        transport: null,
        items: [
          { proformaItemId: a!.id, qty: "3.000" },
          { proformaItemId: c!.id, qty: "1" },
          { proformaItemId: d!.id, qty: 4 },
        ],
      }),
    );
    expect(full.status).toBe(200);
    expect(full.body.dispatchState).toBe("FULL");
    expect(full.body.dispatches).toHaveLength(2);
    expect(full.body.dispatches.map((entry: { dispatchRef: string }) => entry.dispatchRef)).toEqual([
      "PART-1",
      "FULL-2",
    ]);
    expect(full.body.dispatch.dispatchRef).toBe("FULL-2");
    for (const item of full.body.items) {
      expect(item.remainingQty).toBe("0.000");
    }

    const fullNotifications = await prisma.notification.findMany({
      where: { type: "pi.dispatched", entityId: pi.id },
      orderBy: { createdAt: "asc" },
    });
    expect(
      fullNotifications.some(
        (notification) => notification.body === `${pi.piNo} dispatched — Ref: FULL-2`,
      ),
    ).toBe(true);

    const queueAfterFull = await withCookie(
      request(app).get(`${API}/dispatch/queue`),
      dispatchCookie,
      ORIGIN,
    );
    expect(
      queueAfterFull.body.items.map(
        (entry: { proforma: { id: string } }) => entry.proforma.id,
      ),
    ).not.toContain(pi.id);
    const dashAfterFull = await withCookie(
      request(app).get(`${API}/dashboard`),
      dispatchCookie,
      ORIGIN,
    );
    expect(dashAfterFull.body.dispatchQueue).toBe(dashBefore.body.dispatchQueue - 1);
  });

  it("validates items, quantities, duplicates and line ownership", async () => {
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      items: [
        { qty: "1.000", itemName: "Line One" },
        { qty: "2.000", itemName: "Line Two" },
      ],
    });
    const [line1, line2] = pi.items;
    const otherPi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      items: [{ qty: "1.000", itemName: "Other Line" }],
    });
    const otherLine = otherPi.items[0]!;

    const exceeds = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [{ proformaItemId: line1!.id, qty: "1.001" }] }),
    );
    expect(exceeds.status).toBe(400);
    expect(exceeds.body.error.details.items).toBe("Quantity exceeds remaining for Line One");

    const zero = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [{ proformaItemId: line1!.id, qty: "0" }] }),
    );
    expect(zero.status).toBe(400);
    expect(zero.body.error.details.items).toBe("Quantity must be greater than 0");

    const negative = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [{ proformaItemId: line1!.id, qty: "-1" }] }),
    );
    expect(negative.status).toBe(400);
    expect(negative.body.error.details.items).toBe("Quantity must be greater than 0");

    const tooPrecise = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [{ proformaItemId: line1!.id, qty: "0.5001" }] }),
    );
    expect(tooPrecise.status).toBe(400);
    expect(tooPrecise.body.error.details.items).toBe("Must have at most 3 decimal places");

    const foreign = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [{ proformaItemId: otherLine.id, qty: "1.000" }] }),
    );
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.details.items).toBe("Item does not belong to this proforma");

    const empty = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({ items: [] }),
    );
    expect(empty.status).toBe(400);
    expect(empty.body.error.details.items).toBe("Select at least one item");

    const missing = await withCookie(
      request(app).post(`${API}/proformas/${pi.id}/dispatch`),
      dispatchCookie,
      ORIGIN,
    ).send({
      dispatchedAt: "2026-12-10T09:30:00.000Z",
      dispatchRef: "NO-ITEMS",
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.items).toBe("Select at least one item");

    const duplicate = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        items: [
          { proformaItemId: line1!.id, qty: "0.500" },
          { proformaItemId: line1!.id, qty: "0.500" },
        ],
      }),
    );
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.details.items).toBe("Duplicate item in dispatch");

    expect(await prisma.dispatchEntry.count({ where: { proformaId: pi.id } })).toBe(0);

    const firstPart = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "PART-ONCE",
        items: [{ proformaItemId: line1!.id, qty: "0.500" }],
      }),
    );
    expect(firstPart.status).toBe(200);
    const exceedsRemaining = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "PART-TOO-MUCH",
        items: [{ proformaItemId: line1!.id, qty: "0.501" }],
      }),
    );
    expect(exceedsRemaining.status).toBe(400);
    expect(exceedsRemaining.body.error.details.items).toBe(
      "Quantity exceeds remaining for Line One",
    );
    const partialAgain = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "PART-TWO",
        items: [{ proformaItemId: line2!.id, qty: "1.000" }],
      }),
    );
    expect(partialAgain.status).toBe(200);
    expect(partialAgain.body.dispatchState).toBe("PARTIAL");
    const remainingLine2 = partialAgain.body.items.find(
      (item: { id: string }) => item.id === line2!.id,
    );
    expect(remainingLine2.remainingQty).toBe("1.000");
  });

  it("snapshots the transporter name, rejects both transporterId + transport, and rejects inactive ones", async () => {
    const active = await prisma.transporter.create({
      data: { id: newId(), name: "Snapshot Transport", isActive: true },
    });
    const inactive = await prisma.transporter.create({
      data: { id: newId(), name: "Sleeping Transport", isActive: false },
    });
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      items: [{ qty: "3.000", itemName: "Transporter Line" }],
    });
    const line = pi.items[0]!;

    const both = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        transporterId: active.id,
        transport: "Legacy Text",
        items: [{ proformaItemId: line.id, qty: "1.000" }],
      }),
    );
    expect(both.status).toBe(400);
    expect(both.body.error.details.transporterId).toBe(
      "Send transporterId or transport, not both",
    );

    for (const transporterId of [inactive.id, "01J00000000000000000000000"]) {
      const bad = await markDispatch(
        dispatchCookie,
        pi.id,
        dispatchBody({
          transporterId,
          transport: undefined,
          items: [{ proformaItemId: line.id, qty: "1.000" }],
        }),
      );
      expect(bad.status).toBe(400);
      expect(bad.body.error.details.transporterId).toBe("Unknown or inactive transporter");
    }

    const ok = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "TRANS-1",
        transporterId: active.id,
        transport: undefined,
        items: [{ proformaItemId: line.id, qty: "1.000" }],
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.body.dispatches[0].transporterId).toBe(active.id);
    expect(ok.body.dispatches[0].transport).toBe("Snapshot Transport");
    expect(ok.body.dispatch.transport).toBe("Snapshot Transport");
    expect(ok.body.dispatch.transporterId).toBe(active.id);

    const stored = await prisma.dispatchEntry.findFirstOrThrow({
      where: { proformaId: pi.id },
    });
    expect(stored.transporterId).toBe(active.id);
    expect(stored.transport).toBe("Snapshot Transport");

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "dispatch.marked", entityId: pi.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit.meta).toMatchObject({
      dispatchRef: "TRANS-1",
      transport: "Snapshot Transport",
    });
    expect(await prisma.dispatchEntry.count({ where: { proformaId: pi.id } })).toBe(1);
  });

  it("exports dispatch.csv with one row per dispatched line item", async () => {
    const adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
    const transporter = await prisma.transporter.create({
      data: { id: newId(), name: "CSV Transport", isActive: true },
    });
    const customerId = await createCustomerDirect(exec1Id);
    const pi = await createProformaDirect({
      customerId,
      createdBy: exec1Id,
      dispatchRule: "CREDIT",
      items: [
        { qty: "1.000", itemName: "CSV Line One", unit: "PCS" },
        { qty: "2.000", itemName: "CSV Line Two", unit: "KG" },
      ],
    });
    const res = await markDispatch(
      dispatchCookie,
      pi.id,
      dispatchBody({
        dispatchRef: "CSV-REF",
        transporterId: transporter.id,
        transport: undefined,
        items: [
          { proformaItemId: pi.items[0]!.id, qty: "1.000" },
          { proformaItemId: pi.items[1]!.id, qty: "2.000" },
        ],
      }),
    );
    expect(res.status).toBe(200);

    const csv = await withCookie(
      request(app).get(`${API}/exports/dispatch.csv`),
      adminCookie,
      ORIGIN,
    );
    expect(csv.status).toBe(200);
    expect(csv.text.split(/\r?\n/)[0]).toBe(
      "id,proformaId,piNo,customerId,customerName,dispatchedAt,dispatchRef,transport,notes,markedById,markedByName,createdAt,item,qty,unit",
    );
    const rows = csv.text.split(/\r?\n/).filter((line) => line.includes(pi.id));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("CSV Line One");
    expect(rows[0]).toContain("1.000");
    expect(rows[0]).toContain("PCS");
    expect(rows[0]).toContain("CSV Transport");
    expect(rows[1]).toContain("CSV Line Two");
    expect(rows[1]).toContain("2.000");
    expect(rows[1]).toContain("KG");
  });
});
