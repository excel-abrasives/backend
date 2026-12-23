import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { istDayRange } from "../src/routes/dashboard.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

let app: Express;
let adminId: string;
let dispatchId: string;
let exec1Id: string;
let exec2Id: string;
let editorId: string;

let adminCookie: string;
let managerCookie: string;
let dispatchCookie: string;
let exec1Cookie: string;
let exec2Cookie: string;
let editorCookie: string;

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
  password: string;
  role: "ADMIN" | "MANAGER" | "DISPATCH" | "SALES_EXEC" | "EDITOR";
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

async function createCustomer(createdBy: string): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: `Customer ${id}`,
      contactPerson: "Ravi Kumar",
      mobile: "9876500001",
      billingAddress: "12 Industrial Area, Faridabad",
      ownerId: createdBy,
      createdBy,
    },
  });
  return id;
}

async function createProforma(input: {
  customerId: string;
  createdBy: string;
  status?: "DRAFT" | "ISSUED" | "CANCELLED";
  dispatchRule?: "FULL" | "ADVANCE" | "CREDIT";
  requiredAdvancePct?: string | null;
  total?: string;
  createdAt?: Date;
  issuedAt?: Date | null;
}): Promise<string> {
  const id = newId();
  const status = input.status ?? "DRAFT";
  const dispatchRule = input.dispatchRule ?? "ADVANCE";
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
      piNo: status === "DRAFT" ? null : `EA/PI/2026-27/${id.slice(-10)}`,
      fiscalYear: status === "DRAFT" ? null : "2026-27",
      customerId: input.customerId,
      status,
      revisionNo: status === "DRAFT" ? 0 : 1,
      dispatchRule,
      requiredAdvancePct:
        requiredAdvancePct === null ? null : new Prisma.Decimal(requiredAdvancePct),
      subtotal: new Prisma.Decimal(total),
      discountTotal: new Prisma.Decimal(0),
      taxTotal: new Prisma.Decimal(0),
      total: new Prisma.Decimal(total),
      createdBy: input.createdBy,
      issuedAt: input.issuedAt ?? (status === "ISSUED" ? new Date("2025-01-01T00:00:00Z") : null),
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    },
  });
  return id;
}

async function createPayment(input: {
  proformaId: string;
  customerId: string;
  amount: string;
  status: "CLAIMED" | "APPROVED" | "REJECTED";
  createdBy: string;
  approvedBy?: string | null;
}): Promise<void> {
  await prisma.payment.create({
    data: {
      id: newId(),
      proformaId: input.proformaId,
      customerId: input.customerId,
      amount: new Prisma.Decimal(input.amount),
      mode: "UPI",
      reference: null,
      paidOn: new Date("2026-01-15T00:00:00Z"),
      source: "EXEC",
      status: input.status,
      createdBy: input.createdBy,
      approvedBy: input.approvedBy ?? null,
      decidedAt: input.status === "CLAIMED" ? null : new Date("2026-01-16T00:00:00Z"),
    },
  });
}

async function createVisit(input: {
  execId: string;
  checkedInAt: Date;
  customerId?: string | null;
}): Promise<void> {
  await prisma.visit.create({
    data: {
      id: newId(),
      execId: input.execId,
      customerId: input.customerId ?? null,
      placeName: "Site A",
      lat: new Prisma.Decimal("28.4089123"),
      lng: new Prisma.Decimal("77.3177894"),
      checkedInAt: input.checkedInAt,
      receivedAt: input.checkedInAt,
    },
  });
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUser({
    email: "dash-admin@test.local",
    password: "DashAdminPass123!",
    role: "ADMIN",
    permissions: [],
    name: "Admin",
  });
  await createUser({
    email: "dash-manager@test.local",
    password: "DashManagerPass123!",
    role: "MANAGER",
    permissions: ["proformas.view_all", "visits.view_all", "reports.export"],
    name: "Manager",
  });
  dispatchId = await createUser({
    email: "dash-dispatch@test.local",
    password: "DashDispatchPass123!",
    role: "DISPATCH",
    permissions: ["dispatch.mark", "proformas.view_all"],
    name: "Dispatch",
  });
  exec1Id = await createUser({
    email: "dash-exec1@test.local",
    password: "DashExec1Pass123!",
    role: "SALES_EXEC",
    permissions: [],
    name: "Exec 1",
  });
  exec2Id = await createUser({
    email: "dash-exec2@test.local",
    password: "DashExec2Pass123!",
    role: "SALES_EXEC",
    permissions: [],
    name: "Exec 2",
  });
  editorId = await createUser({
    email: "dash-editor@test.local",
    password: "DashEditorPass123!",
    role: "EDITOR",
    permissions: ["enquiries.manage"],
    name: "Editor",
  });

  adminCookie = await login("dash-admin@test.local", "DashAdminPass123!");
  managerCookie = await login("dash-manager@test.local", "DashManagerPass123!");
  dispatchCookie = await login("dash-dispatch@test.local", "DashDispatchPass123!");
  exec1Cookie = await login("dash-exec1@test.local", "DashExec1Pass123!");
  exec2Cookie = await login("dash-exec2@test.local", "DashExec2Pass123!");
  editorCookie = await login("dash-editor@test.local", "DashEditorPass123!");

  const cust1 = await createCustomer(exec1Id);
  const cust2 = await createCustomer(exec2Id);

  // IST day boundaries: [start, end) inclusive start, exclusive end.
  const { start, end } = istDayRange(new Date());
  // todayPis boundary rows (CANCELLED so they never affect other counts).
  await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "CANCELLED",
    createdAt: start,
  });
  await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "CANCELLED",
    createdAt: new Date(end.getTime() - 1),
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "CANCELLED",
    createdAt: new Date(start.getTime() - 1),
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "CANCELLED",
    createdAt: end,
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "CANCELLED",
    createdAt: new Date(start.getTime() + 12 * 60 * 60 * 1000),
  });

  const oldDate = new Date("2020-01-01T00:00:00Z");

  // Awaiting approval: payments on non-gate-met FULL PIs (total 100000, amounts small).
  const payHost1 = await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "ISSUED",
    dispatchRule: "FULL",
    total: "100000.00",
    createdAt: oldDate,
  });
  const payHost2 = await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "ISSUED",
    dispatchRule: "FULL",
    total: "100000.00",
    createdAt: oldDate,
  });
  await createPayment({
    proformaId: payHost1,
    customerId: cust1,
    amount: "100.00",
    status: "CLAIMED",
    createdBy: exec1Id,
  });
  await createPayment({
    proformaId: payHost2,
    customerId: cust2,
    amount: "200.00",
    status: "CLAIMED",
    createdBy: exec2Id,
  });
  await createPayment({
    proformaId: payHost1,
    customerId: cust1,
    amount: "50.00",
    status: "APPROVED",
    createdBy: exec1Id,
    approvedBy: adminId,
  });

  // Dispatch queue: ISSUED, no dispatch, gate met.
  const dispatch1 = await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "ISSUED",
    dispatchRule: "ADVANCE",
    requiredAdvancePct: "50",
    total: "10000.00",
    createdAt: oldDate,
  });
  await createPayment({
    proformaId: dispatch1,
    customerId: cust1,
    amount: "5000.00",
    status: "APPROVED",
    createdBy: exec1Id,
    approvedBy: adminId,
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "ISSUED",
    dispatchRule: "FULL",
    total: "10000.00",
    createdAt: oldDate,
  });
  await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "ISSUED",
    dispatchRule: "CREDIT",
    total: "10000.00",
    createdAt: oldDate,
  });
  const dispatchedPi = await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "ISSUED",
    dispatchRule: "CREDIT",
    total: "10000.00",
    createdAt: oldDate,
  });
  await prisma.dispatchEntry.create({
    data: {
      id: newId(),
      proformaId: dispatchedPi,
      dispatchedAt: new Date("2026-01-10T00:00:00Z"),
      dispatchRef: "DISP-1",
      markedBy: dispatchId,
    },
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "ISSUED",
    dispatchRule: "CREDIT",
    total: "10000.00",
    createdAt: oldDate,
  });

  // Older drafts for myDrafts (outside today).
  await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "DRAFT",
    createdAt: oldDate,
  });
  await createProforma({
    customerId: cust1,
    createdBy: exec1Id,
    status: "DRAFT",
    createdAt: oldDate,
  });
  await createProforma({
    customerId: cust2,
    createdBy: exec2Id,
    status: "DRAFT",
    createdAt: oldDate,
  });

  // Visits today + boundary.
  await createVisit({ execId: exec1Id, checkedInAt: new Date(start.getTime() + 3600_000) });
  await createVisit({ execId: exec2Id, checkedInAt: new Date(start.getTime() + 7200_000) });
  await createVisit({ execId: exec1Id, checkedInAt: new Date(start.getTime() - 1) });
  await createVisit({ execId: exec2Id, checkedInAt: end });

  // Enquiries.
  for (const status of ["NEW", "NEW", "READ"] as const) {
    await prisma.enquiry.create({
      data: {
        id: newId(),
        name: "Buyer",
        phone: "9999900000",
        message: "Need a quote",
        status,
      },
    });
  }
});

describe("GET /api/v1/dashboard", () => {
  it("returns 401 without authentication", async () => {
    const res = await request(app).get(`${API}/dashboard`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns club-wide counts for ADMIN", async () => {
    const res = await withCookie(request(app).get(`${API}/dashboard`), adminCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      todayPis: 3,
      awaitingApproval: 2,
      dispatchQueue: 3,
      visitsToday: 2,
      newEnquiries: 2,
      myDrafts: 0,
    });
  });

  it("returns view-all counts for MANAGER with proformas.view_all", async () => {
    const res = await withCookie(request(app).get(`${API}/dashboard`), managerCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      todayPis: 3,
      awaitingApproval: 2,
      dispatchQueue: 3,
      visitsToday: 2,
      newEnquiries: 0,
      myDrafts: 0,
    });
  });

  it("returns dispatch-scoped counts for DISPATCH user", async () => {
    const res = await withCookie(request(app).get(`${API}/dashboard`), dispatchCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      todayPis: 3,
      awaitingApproval: 2,
      dispatchQueue: 3,
      visitsToday: 0,
      newEnquiries: 0,
      myDrafts: 0,
    });
  });

  it("scopes everything to the caller for SALES_EXEC without view_all", async () => {
    const res1 = await withCookie(request(app).get(`${API}/dashboard`), exec1Cookie);
    expect(res1.status).toBe(200);
    expect(res1.body).toEqual({
      todayPis: 2,
      awaitingApproval: 1,
      dispatchQueue: 2,
      visitsToday: 1,
      newEnquiries: 0,
      myDrafts: 2,
    });

    const res2 = await withCookie(request(app).get(`${API}/dashboard`), exec2Cookie);
    expect(res2.status).toBe(200);
    expect(res2.body).toEqual({
      todayPis: 1,
      awaitingApproval: 1,
      dispatchQueue: 1,
      visitsToday: 1,
      newEnquiries: 0,
      myDrafts: 1,
    });
  });

  it("counts new enquiries for a caller with enquiries.manage", async () => {
    const res = await withCookie(request(app).get(`${API}/dashboard`), editorCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      todayPis: 0,
      awaitingApproval: 0,
      dispatchQueue: 0,
      visitsToday: 0,
      newEnquiries: 2,
      myDrafts: 0,
    });
    expect(editorId).toBeTruthy();
  });

  it("scopes PI, payment and visit counts by customer ownership rather than creator", async () => {
    const before1 = await withCookie(request(app).get(`${API}/dashboard`), exec1Cookie);
    const before2 = await withCookie(request(app).get(`${API}/dashboard`), exec2Cookie);
    expect([before1.status, before2.status]).toEqual([200, 200]);

    const customerId = await createCustomer(exec1Id);
    const proformaId = await createProforma({
      customerId,
      createdBy: exec2Id,
      status: "ISSUED",
      dispatchRule: "FULL",
      total: "100000.00",
    });
    await createPayment({
      proformaId,
      customerId,
      amount: "100.00",
      status: "CLAIMED",
      createdBy: exec2Id,
    });
    await createVisit({
      execId: exec2Id,
      checkedInAt: new Date(),
      customerId,
    });

    const after1 = await withCookie(request(app).get(`${API}/dashboard`), exec1Cookie);
    const after2 = await withCookie(request(app).get(`${API}/dashboard`), exec2Cookie);

    expect(after1.body.todayPis - before1.body.todayPis).toBe(1);
    expect(after1.body.awaitingApproval - before1.body.awaitingApproval).toBe(1);
    expect(after1.body.visitsToday - before1.body.visitsToday).toBe(1);

    // Created by exec2, but the customer is owned by exec1: exec2's scoped counts
    // do not include the PI or payment claim.
    expect(after2.body.todayPis - before2.body.todayPis).toBe(0);
    expect(after2.body.awaitingApproval - before2.body.awaitingApproval).toBe(0);
    // exec2 still sees their own visit today.
    expect(after2.body.visitsToday - before2.body.visitsToday).toBe(1);
  });
});
