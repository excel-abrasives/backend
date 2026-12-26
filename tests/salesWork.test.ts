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
import { withCookie, login } from "./helpers.ts";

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

  adminCookie = await login(app, "sw-admin@test.local", PASS, ORIGIN);
  editorCookie = await login(app, "sw-editor@test.local", PASS, ORIGIN);
  dispatchCookie = await login(app, "sw-dispatch@test.local", PASS, ORIGIN);
  managerCookie = await login(app, "sw-manager@test.local", PASS, ORIGIN);
  execCookie = await login(app, "sw-exec@test.local", PASS, ORIGIN);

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
      ORIGIN,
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
        await withCookie(request(app).post(`${API}/customers`), cookie, ORIGIN).send(
          customerBody({ mobile: `900001${id.slice(-5).replace(/\D/g, "1")}` }),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/proformas`), cookie, ORIGIN).send(
          proformaBody(targetCustomerId),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/payments`), cookie, ORIGIN).send(
          paymentBody(draftProformaId),
        ),
      );
      expectSalesWorkForbidden(
        await withCookie(request(app).post(`${API}/visits`), cookie, ORIGIN).send(visitBody()),
      );
    }

    for (const cookie of [editorCookie, dispatchCookie]) {
      expectSalesWorkForbidden(
        await withCookie(
          request(app).patch(`${API}/customers/${targetCustomerId}`),
          cookie,
          ORIGIN,
        ).send({ notes: "should not apply" }),
      );
    }

    // Every proforma mutation requires sales.work too.
    const id = "01JUNKNOWNPROFORMA000000000";
    expectSalesWorkForbidden(
      await withCookie(request(app).patch(`${API}/proformas/${id}`), managerCookie, ORIGIN).send({
        notes: "x",
      }),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).delete(`${API}/proformas/${id}`), managerCookie, ORIGIN),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/issue`), managerCookie, ORIGIN).send(),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/revise`), managerCookie, ORIGIN).send({}),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/cancel`), managerCookie, ORIGIN).send({}),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas/${id}/shares`), managerCookie, ORIGIN).send({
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
        ORIGIN,
      ).send({ notes: "Manager note", gstin: "06ABCDE1234F1Z5" }),
    );

    const assignOnly = await withCookie(
      request(app).patch(`${API}/customers/${targetCustomerId}`),
      managerCookie,
      ORIGIN,
    ).send({ ownerId: execId });
    expect(assignOnly.status).toBe(200);
    expect(assignOnly.body).toMatchObject({
      id: targetCustomerId,
      owner: { id: execId },
    });
    expect(assignOnly.body.notes).toBeNull();

    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/customers`), managerCookie, ORIGIN).send(
        customerBody({ name: "Manager Create Customer", mobile: "9000000102" }),
      ),
    );
    expectSalesWorkForbidden(
      await withCookie(request(app).post(`${API}/proformas`), managerCookie, ORIGIN).send(
        proformaBody(targetCustomerId),
      ),
    );
    expect(await prisma.customer.count({ where: { name: "Manager Create Customer" } })).toBe(0);
  });

  it("lets a SALES_EXEC create own customer, draft/issue PI, record claim and check in a visit", async () => {
    const created = await withCookie(
      request(app).post(`${API}/customers`),
      execCookie,
      ORIGIN,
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
      ORIGIN,
    ).send({ notes: "Exec own note" });
    expect(patched.status).toBe(200);
    expect(patched.body.notes).toBe("Exec own note");

    const draft = await withCookie(
      request(app).post(`${API}/proformas`),
      execCookie,
      ORIGIN,
    ).send(proformaBody(customerId));
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe("DRAFT");
    const proformaId = draft.body.id as string;

    const issued = await withCookie(
      request(app).post(`${API}/proformas/${proformaId}/issue`),
      execCookie,
      ORIGIN,
    ).send();
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe("ISSUED");
    expect(issued.body.piNo).toBeTruthy();

    const claim = await withCookie(
      request(app).post(`${API}/payments`),
      execCookie,
      ORIGIN,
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
      ORIGIN,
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
      ORIGIN,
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
      ORIGIN,
    ).send(customerBody({ name: "Admin Created Customer", mobile: "9000000400" }));
    expect(res.status).toBe(201);
    expect(res.body.owner).toBeNull();
    expect(res.body.name).toBe("Admin Created Customer");
    expect(targetCustomerId).toBeTruthy();
  });
});
