import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { ROLE_DEFAULT_PERMISSIONS } from "../src/lib/permissions.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const PASS = "SalesWorkPass123!";

let app: Express;
let adminId: string;
let editorId: string;
let dispatchId: string;
let managerId: string;
let execId: string;
let adminCookie: string;
let editorCookie: string;
let dispatchCookie: string;
let managerCookie: string;
let execCookie: string;

let categoryId: string;
let productId: string;
let targetCustomerId: string;

function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

async function login(email: string): Promise<string> {
  const res = await request(app)
    .post(`${API}/auth/login`)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email, password: PASS });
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
  role: "ADMIN" | "EDITOR" | "DISPATCH" | "MANAGER" | "SALES_EXEC";
  permissions: string[];
}): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: `User ${input.role}`,
      email: input.email,
      phone: null,
      passwordHash: await hashPassword(PASS),
      role: input.role,
      permissions: input.permissions,
      isActive: true,
      mustChangePassword: false,
    },
  });
  return id;
}

function customerBody(overrides: Record<string, unknown> = {}) {
  return {
    name: "Forbidden Customer",
    mobile: "9000000101",
    contacts: [{ name: "Sales Work Contact", mobile: "9000000101" }],
    billingAddress: "12 Industrial Area, Faridabad",
    dispatchRule: "ADVANCE",
    ...overrides,
  };
}

function proformaBody(customerId: string) {
  return {
    customerId,
    dispatchRule: "CREDIT",
    items: [
      {
        productId,
        itemName: "Sales Work Item",
        spec: {},
        qty: "1.000",
        unit: "PCS",
        rate: "100.00",
        taxPct: "0.00",
      },
    ],
  };
}

function paymentBody(proformaId: string) {
  const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return {
    proformaId,
    amount: "100.00",
    mode: "UPI",
    reference: "SW-1",
    paidOn: todayIst,
  };
}

function visitBody(overrides: Record<string, unknown> = {}) {
  return {
    placeName: "Sales Work Site",
    lat: "28.4089123",
    lng: "77.3177894",
    accuracyM: "5.5",
    checkedInAt: "2026-12-23T10:00:00.000Z",
    ...overrides,
  };
}

function expectSalesWorkForbidden(res: request.Response): void {
  expect(res.status).toBe(403);
  expect(res.body.error).toEqual({
    code: "FORBIDDEN",
    message: "Missing permission: sales.work",
  });
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUser({
    email: "sw-admin@test.local",
    role: "ADMIN",
    permissions: [],
  });
  editorId = await createUser({
    email: "sw-editor@test.local",
    role: "EDITOR",
    permissions: [...(ROLE_DEFAULT_PERMISSIONS.EDITOR ?? [])],
  });
  dispatchId = await createUser({
    email: "sw-dispatch@test.local",
    role: "DISPATCH",
    permissions: [...(ROLE_DEFAULT_PERMISSIONS.DISPATCH ?? [])],
  });
  managerId = await createUser({
    email: "sw-manager@test.local",
    role: "MANAGER",
    permissions: [...(ROLE_DEFAULT_PERMISSIONS.MANAGER ?? [])],
  });
  execId = await createUser({
    email: "sw-exec@test.local",
    role: "SALES_EXEC",
    permissions: [...(ROLE_DEFAULT_PERMISSIONS.SALES_EXEC ?? [])],
  });

  adminCookie = await login("sw-admin@test.local");
  editorCookie = await login("sw-editor@test.local");
  dispatchCookie = await login("sw-dispatch@test.local");
  managerCookie = await login("sw-manager@test.local");
  execCookie = await login("sw-exec@test.local");

  categoryId = newId();
  await prisma.category.create({
    data: {
      id: categoryId,
      slug: "precision",
      name: "Precision",
      short: "Precision",
      blurb: "Precision abrasives",
      sortIndex: 0,
    },
  });
  productId = newId();
  await prisma.product.create({
    data: {
      id: productId,
      slug: "sales-work-product",
      categoryId,
      name: "Sales Work Product",
      tagline: "Tagline",
      summary: "Summary",
      intro: [] as Prisma.InputJsonValue,
      highlights: [] as Prisma.InputJsonValue,
      facts: [] as Prisma.InputJsonValue,
      applications: [] as Prisma.InputJsonValue,
      image: "/images/product.jpg",
      sortIndex: 0,
      onSite: true,
    },
  });

  targetCustomerId = newId();
  await prisma.customer.create({
    data: {
      id: targetCustomerId,
      name: "Sales Work Target",
      mobile: "9000000100",
      billingAddress: "Target Address",
      createdBy: adminId,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("D-53 sales.work", () => {
  it("includes sales.work in SALES_EXEC role defaults and admin-created SALES_EXEC users", async () => {
    expect(ROLE_DEFAULT_PERMISSIONS.SALES_EXEC).toEqual(["sales.work"]);
    expect(ROLE_DEFAULT_PERMISSIONS.ADMIN).toContain("sales.work");
    expect(ROLE_DEFAULT_PERMISSIONS.EDITOR).not.toContain("sales.work");
    expect(ROLE_DEFAULT_PERMISSIONS.DISPATCH).not.toContain("sales.work");
    expect(ROLE_DEFAULT_PERMISSIONS.MANAGER).not.toContain("sales.work");

    const created = await withCookie(
      request(app).post(`${API}/users`),
      adminCookie,
    ).send({
      name: "Default Sales Exec",
      email: "sw-default-exec@test.local",
      role: "SALES_EXEC",
    });
    expect(created.status).toBe(201);
    expect(created.body.permissions).toEqual(["sales.work"]);
  });

  it("gives EDITOR, DISPATCH and MANAGER 403 on every sales-desk write", async () => {
    const draftProformaId = "01JUNKNOWNPROFORMA000000000";
    for (const [cookie, id] of [
      [editorCookie, editorId],
      [dispatchCookie, dispatchId],
      [managerCookie, managerId],
    ] as const) {
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/customers`), cookie).send(
          customerBody({ mobile: `900001${id.slice(-5).replace(/\D/g, "1")}` }),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/proformas`), cookie).send(
          proformaBody(targetCustomerId),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/payments`), cookie).send(
          paymentBody(draftProformaId),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/visits`), cookie).send(visitBody()),
      );
    }

    for (const cookie of [editorCookie, dispatchCookie]) {
      expectSalesWorkForbidden(
        await withCookie(
          request(app).patch(`${API}/customers/${targetCustomerId}`),
          cookie,
        ).send({ notes: "should not apply" }),
      );
    }

    // Every proforma mutation requires sales.work too.
    const id = "01JUNKNOWNPROFORMA000000000";
    expectSalesWorkForbidden(
      await withCookie(request(app).patch(`${API}/proformas/${id}`), managerCookie).send({
        notes: "x",
      }),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).delete(`${API}/proformas/${id}`), managerCookie),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/issue`), managerCookie).send(),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/revise`), managerCookie).send({}),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/cancel`), managerCookie).send({}),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/shares`), managerCookie).send({
        channel: "WHATSAPP",
        recipient: "9000000000",
      }),
    );

    // No forbidden write created a customer.
    expect(await prisma.customer.count({ where: { mobile: { contains: "900001" } } })).toBe(0);
    expect(
      await prisma.customer.count({ where: { name: "Forbidden Customer" } }),
    ).toBe(0);
  });

  it("lets MANAGER (customers.assign) PATCH only ownerId, not other customer fields or create customers/PIs", async () => {
    expectSalesWorkForbidden(
      await withCookie(
        request(app).patch(`${API}/customers/${targetCustomerId}`),
        managerCookie,
      ).send({ notes: "Manager note", gstin: "06ABCDE1234F1Z5" }),
    );

    const assignOnly = await withCookie(
      request(app).patch(`${API}/customers/${targetCustomerId}`),
      managerCookie,
    ).send({ ownerId: execId });
    expect(assignOnly.status).toBe(200);
    expect(assignOnly.body).toMatchObject({
      id: targetCustomerId,
      owner: { id: execId },
    });
    expect(assignOnly.body.notes).toBeNull();

    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/customers`), managerCookie).send(
        customerBody({ name: "Manager Create Customer", mobile: "9000000102" }),
      ),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas`), managerCookie).send(
        proformaBody(targetCustomerId),
      ),
    );
    expect(await prisma.customer.count({ where: { name: "Manager Create Customer" } })).toBe(0);
  });

  it("lets a SALES_EXEC create own customer, draft/issue PI, record claim and check in a visit", async () => {
    const created = await withCookie(
      request(app).post(`${API}/customers`),
      execCookie,
    ).send(
      customerBody({
        name: "Exec Own Customer",
        mobile: "9000000200",
        billingAddress: "Exec Address",
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.owner).toEqual({ id: execId, name: "User SALES_EXEC" });
    expect(created.body.createdBy).toBe(execId);
    const customerId = created.body.id as string;

    const patched = await withCookie(
      request(app).patch(`${API}/customers/${customerId}`),
      execCookie,
    ).send({ notes: "Exec own note" });
    expect(patched.status).toBe(200);
    expect(patched.body.notes).toBe("Exec own note");

    const draft = await withCookie(
      request(app).post(`${API}/proformas`),
      execCookie,
    ).send(proformaBody(customerId));
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe("DRAFT");
    const proformaId = draft.body.id as string;

    const issued = await withCookie(
      request(app).post(`${API}/proformas/${proformaId}/issue`),
      execCookie,
    ).send();
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe("ISSUED");
    expect(issued.body.piNo).toBeTruthy();

    const claim = await withCookie(
      request(app).post(`${API}/payments`),
      execCookie,
    ).send(paymentBody(proformaId));
    expect(claim.status).toBe(201);
    expect(claim.body).toMatchObject({
      proformaId,
      customerId,
      status: "CLAIMED",
      source: "EXEC",
      createdBy: { id: execId },
    });

    const visit = await withCookie(
      request(app).post(`${API}/visits`),
      execCookie,
    ).send(visitBody({ customerId }));
    expect(visit.status).toBe(201);
    expect(visit.body).toMatchObject({
      customerId,
      placeName: "Sales Work Site",
      exec: { id: execId },
    });
  });

  it("does not gate MANAGER customer import on sales.work", async () => {
    const csv = Buffer.from(
      "Name,Address,Contact\nImport By Manager,Import Address,9000000300\n",
      "utf8",
    );
    let req = withCookie(
      request(app).post(`${API}/admin/import/customers`),
      managerCookie,
    );
    req = req.field("mode", "commit").field("ownerId", execId);
    const res = await req.attach("file", csv, {
      filename: "sw-manager-import.csv",
      contentType: "text/csv",
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      totalRows: 1,
      created: 1,
      updated: 0,
      failed: 0,
      errors: [],
    });
    const imported = await prisma.customer.findFirstOrThrow({
      where: { mobile: "9000000300" },
    });
    expect(imported).toMatchObject({
      name: "Import By Manager",
      billingAddress: "Import Address",
      ownerId: execId,
      createdBy: managerId,
    });
  });

  it("leaves ADMIN able to create customers", async () => {
    const res = await withCookie(
      request(app).post(`${API}/customers`),
      adminCookie,
    ).send(customerBody({ name: "Admin Created Customer", mobile: "9000000400" }));
    expect(res.status).toBe(201);
    expect(res.body.owner).toBeNull();
    expect(res.body.name).toBe("Admin Created Customer");
    expect(targetCustomerId).toBeTruthy();
  });
});
