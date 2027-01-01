import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { fiscalYearFor, piCounterKeyFor, piPrefixFor } from "../src/services/numbering.js";
import { listFiles } from "../src/services/storage.js";
import { resetDb } from "./db.js";
import { withCookie, login, createUserDirect } from "./helpers.ts";

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "proformas-admin@test.local";
const ADMIN_PASSWORD = "ProformasAdminPass123!";
const EXEC1_EMAIL = "proformas-exec1@test.local";
const EXEC1_PASSWORD = "ProformasExec1Pass123!";
const EXEC2_EMAIL = "proformas-exec2@test.local";
const EXEC2_PASSWORD = "ProformasExec2Pass123!";
const MANAGER_EMAIL = "proformas-manager@test.local";
const MANAGER_PASSWORD = "ProformasManagerPass123!";

let app: Express;
let adminId: string;
let adminName: string;
let exec1Id: string;
let exec1Name: string;
let exec2Id: string;
let exec1Cookie: string;
let exec2Cookie: string;
let managerCookie: string;

let categoryId: string;
let product1Id: string;
let product2Id: string;
let variant1Id: string;
let variant2Id: string;

let advCustomerId: string;
let creditCustomerId: string;
let fullCustomerId: string;
let advNullCustomerId: string;
let exec2CustomerId: string;
async function createCustomerDirect(input: {
  createdBy: string;
  ownerId?: string | null;
  name?: string;
  dispatchRule?: "FULL" | "ADVANCE" | "CREDIT";
  advancePctDefault?: string | null;
}): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: input.name ?? `Customer ${id}`,
      contacts: {
        create: [
          {
            id: newId(),
            name: "Ravi Kumar",
            mobile: "9876500001",
            email: "buyer@example.test",
            sortIndex: 0,
          },
        ],
      },
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
      dispatchRule: input.dispatchRule ?? "ADVANCE",
      advancePctDefault:
        input.advancePctDefault === undefined
          ? new Prisma.Decimal("50")
          : input.advancePctDefault === null
            ? null
            : new Prisma.Decimal(input.advancePctDefault),
      ownerId: input.ownerId === undefined ? input.createdBy : input.ownerId,
      createdBy: input.createdBy,
    },
  });
  return id;
}

function itemBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    productId: product1Id,
    variantId: variant1Id,
    itemName: "Single Pass Honing Tool — Diamond-plated",
    spec: { size: "200x25x31.75", grade: "A24RBF" },
    qty: 2,
    unit: "PCS",
    rate: "6250.00",
    taxPct: "18.00",
    ...overrides,
  };
}

function draftBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    customerId: advCustomerId,
    dispatchRule: "ADVANCE",
    requiredAdvancePct: 50,
    notes: null,
    terms: null,
    items: [itemBody()],
    ...overrides,
  };
}

async function createDraft(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<request.Response> {
  return withCookie(request(app).post("/api/v1/proformas"), cookie, ORIGIN).send(
    draftBody(overrides),
  );
}

async function issueProforma(cookie: string, id: string): Promise<request.Response> {
  return withCookie(request(app).post(`/api/v1/proformas/${id}/issue`), cookie, ORIGIN).send();
}

async function createIssued(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<request.Response> {
  const draft = await createDraft(cookie, overrides);
  expect(draft.status).toBe(201);
  const issued = await issueProforma(cookie, draft.body.id as string);
  expect(issued.status).toBe(200);
  return issued;
}

async function currentCounter(): Promise<number> {
  const key = piCounterKeyFor(exec1Name, new Date());
  const row = await prisma.piCounter.findUnique({ where: { fiscalYear: key } });
  return row?.lastNo ?? 0;
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const admin = await createUserDirect({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "ADMIN",
    name: "Admin User",
  });
  adminId = admin.id;
  adminName = admin.name;
  const exec1 = await createUserDirect({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec One",
  });
  exec1Id = exec1.id;
  exec1Name = exec1.name;
  const exec2 = await createUserDirect({
    email: EXEC2_EMAIL,
    password: EXEC2_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec Two",
  });
  exec2Id = exec2.id;
  await createUserDirect({
    email: MANAGER_EMAIL,
    password: MANAGER_PASSWORD,
    role: "MANAGER",
    permissions: ["proformas.view_all"],
    name: "Manager User",
  });

  exec1Cookie = await login(app, EXEC1_EMAIL, EXEC1_PASSWORD, ORIGIN);
  exec2Cookie = await login(app, EXEC2_EMAIL, EXEC2_PASSWORD, ORIGIN);
  managerCookie = await login(app, MANAGER_EMAIL, MANAGER_PASSWORD, ORIGIN);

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

  product1Id = newId();
  product2Id = newId();
  const productBase = {
    categoryId,
    tagline: "Tagline",
    summary: "Summary",
    intro: [],
    highlights: [],
    facts: [],
    applications: [],
    image: "/images/product.jpg",
    sortIndex: 0,
  };
  await prisma.product.create({
    data: {
      ...productBase,
      id: product1Id,
      slug: "honing-tools",
      name: "Honing Tools",
      onSite: true,
    },
  });
  await prisma.product.create({
    data: {
      ...productBase,
      id: product2Id,
      slug: "hidden-product",
      name: "Hidden Product",
      onSite: false,
    },
  });

  variant1Id = newId();
  variant2Id = newId();
  await prisma.productVariant.create({
    data: {
      id: variant1Id,
      productId: product1Id,
      variantKey: "diamond",
      name: "Diamond-plated",
      description: "Diamond plated variant",
      features: [],
      sortIndex: 0,
    },
  });
  await prisma.productVariant.create({
    data: {
      id: variant2Id,
      productId: product2Id,
      variantKey: "hidden",
      name: "Hidden variant",
      description: "Hidden variant",
      features: [],
      sortIndex: 0,
    },
  });

  advCustomerId = await createCustomerDirect({
    createdBy: exec1Id,
    name: "Advance Co",
    dispatchRule: "ADVANCE",
    advancePctDefault: "50",
  });
  creditCustomerId = await createCustomerDirect({
    createdBy: exec1Id,
    name: "Credit Co",
    dispatchRule: "CREDIT",
    advancePctDefault: null,
  });
  fullCustomerId = await createCustomerDirect({
    createdBy: exec1Id,
    name: "Full Co",
    dispatchRule: "FULL",
    advancePctDefault: null,
  });
  advNullCustomerId = await createCustomerDirect({
    createdBy: exec1Id,
    name: "Advance Null Pct Co",
    dispatchRule: "ADVANCE",
    advancePctDefault: null,
  });
  exec2CustomerId = await createCustomerDirect({
    createdBy: exec2Id,
    name: "Exec2 Customer",
    dispatchRule: "CREDIT",
    advancePctDefault: null,
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/v1/proformas — create DRAFT", () => {
  it("creates a draft with full ProformaDetail shape, computed totals and pi.created audit", async () => {
    const res = await createDraft(exec1Cookie, {
      notes: "First note",
      terms: "Net 30",
    });
    expect(res.status).toBe(201);
    const body = res.body;
    expect(Object.keys(body).sort()).toEqual(
      [
        "id",
        "piNo",
        "fiscalYear",
        "status",
        "revisionNo",
        "customer",
        "dispatchRule",
        "requiredAdvancePct",
        "subtotal",
        "discountTotal",
        "taxTotal",
        "total",
        "notes",
        "terms",
        "shareToken",
        "shareUrl",
        "createdBy",
        "issuedAt",
        "cancelledAt",
        "cancelReason",
        "createdAt",
        "updatedAt",
        "items",
        "paid",
        "dispatchState",
        "dispatches",
        "dispatch",
        "payments",
        "shares",
      ].sort(),
    );
    expect(body).toMatchObject({
      piNo: null,
      fiscalYear: null,
      status: "DRAFT",
      revisionNo: 0,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50.00",
      subtotal: "12500.00",
      discountTotal: "0.00",
      taxTotal: "2250.00",
      total: "14750.00",
      notes: "First note",
      terms: "Net 30",
      shareToken: null,
      shareUrl: null,
      createdBy: { id: exec1Id, name: exec1Name },
      issuedAt: null,
      cancelledAt: null,
      cancelReason: null,
      dispatchState: "NONE",
      dispatches: [],
      dispatch: null,
      payments: [],
      shares: [],
    });
    expect(body.customer).toEqual({
      id: advCustomerId,
      name: "Advance Co",
      contactPerson: "Ravi Kumar",
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
    });
    expect(Object.keys(body.customer).sort()).toEqual(
      [
        "id",
        "name",
        "contactPerson",
        "mobile",
        "email",
        "billingAddress",
        "gstin",
        "stateCode",
      ].sort(),
    );
    expect(body.items).toHaveLength(1);
    expect(Object.keys(body.items[0]).sort()).toEqual(
      [
        "id",
        "productId",
        "variantId",
        "itemName",
        "spec",
        "qty",
        "unit",
        "rate",
        "taxPct",
        "lineTotal",
        "sortIndex",
        "dispatchedQty",
        "remainingQty",
      ].sort(),
    );
    expect(body.items[0]).toMatchObject({
      productId: product1Id,
      variantId: variant1Id,
      itemName: "Single Pass Honing Tool — Diamond-plated",
      spec: { size: "200x25x31.75", grade: "A24RBF" },
      qty: 2,
      unit: "PCS",
      rate: "6250.00",
      taxPct: "18.00",
      lineTotal: "12500.00",
      sortIndex: 0,
    });
    expect(body.paid).toEqual({
      approvedTotal: "0.00",
      claimedTotal: "0.00",
      paidStatus: "UNPAID",
      requiredAmount: "7375.00",
      gateMet: false,
      gateReason: "Advance 50% = 7375.00 → approved 0.00",
    });
    expect(new Date(body.createdAt).toISOString()).toBe(body.createdAt);
    expect(new Date(body.updatedAt).toISOString()).toBe(body.updatedAt);

    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.created", entityId: body.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(exec1Id);
    expect(audits[0]!.entityType).toBe("proforma");
    expect(audits[0]!.actorRole).toBe("SALES_EXEC");
    expect(audits[0]!.ip).toBeTruthy();
  });

  it("rounds per-line totals and tax half-up to 2 decimals", async () => {
    const res = await createDraft(exec1Cookie, {
      items: [
        itemBody({ qty: 1, rate: "10.01", taxPct: "50.00", spec: {} }),
        itemBody({
          productId: product2Id,
          variantId: null,
          qty: 2,
          rate: "6250.00",
          taxPct: "18.00",
          itemName: "Second item",
        }),
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.items[0].qty).toBe(1);
    expect(res.body.items[1].qty).toBe(2);
    expect(res.body.items.map((i: { lineTotal: string }) => i.lineTotal)).toEqual([
      "10.01",
      "12500.00",
    ]);
    expect(res.body.items[1].variantId).toBeNull();
    // 10.01 × 50% = 5.005 → half-up 5.01
    expect(res.body.subtotal).toBe("12510.01");
    expect(res.body.taxTotal).toBe("2255.01");
    expect(res.body.total).toBe("14765.02");
    expect(res.body.items.map((i: { sortIndex: number }) => i.sortIndex)).toEqual([0, 1]);
  });

  it("returns item qty as a JSON integer (qty 3) and rejects fractional qty", async () => {
    const res = await createDraft(exec1Cookie, { items: [itemBody({ qty: 3 })] });
    expect(res.status).toBe(201);
    expect(typeof res.body.items[0].qty).toBe("number");
    expect(res.body.items[0].qty).toBe(3);
    expect(res.body.items[0].dispatchedQty).toBe(0);
    expect(res.body.items[0].remainingQty).toBe(3);
    expect(res.body.items[0].lineTotal).toBe("18750.00");

    const detail = await withCookie(
      request(app).get(`/api/v1/proformas/${res.body.id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.items[0].qty).toBe(3);

    const fractional = await createDraft(exec1Cookie, { items: [itemBody({ qty: 1.5 })] });
    expect(fractional.status).toBe(400);
    expect(fractional.body.error.code).toBe("VALIDATION_ERROR");
    expect(fractional.body.error.details["items.0.qty"]).toBeTruthy();
  });

  it("resolves defaults from the customer and validates rule/pct combinations", async () => {
    const advance = await createDraft(exec1Cookie, {
      customerId: advCustomerId,
      dispatchRule: undefined,
      requiredAdvancePct: undefined,
    });
    expect(advance.status).toBe(201);
    expect(advance.body.dispatchRule).toBe("ADVANCE");
    expect(advance.body.requiredAdvancePct).toBe("50.00");

    const credit = await createDraft(exec1Cookie, {
      customerId: creditCustomerId,
      dispatchRule: undefined,
      requiredAdvancePct: undefined,
    });
    expect(credit.status).toBe(201);
    expect(credit.body.dispatchRule).toBe("CREDIT");
    expect(credit.body.requiredAdvancePct).toBeNull();
    expect(credit.body.paid).toMatchObject({
      requiredAmount: "0.00",
      gateMet: true,
      gateReason: "Credit — dispatch allowed",
    });

    const full = await createDraft(exec1Cookie, {
      customerId: fullCustomerId,
      dispatchRule: undefined,
      requiredAdvancePct: undefined,
      items: [itemBody({ qty: 1, rate: "1000.00", taxPct: "0.00" })],
    });
    expect(full.status).toBe(201);
    expect(full.body.dispatchRule).toBe("FULL");
    expect(full.body.requiredAdvancePct).toBeNull();
    expect(full.body.paid).toEqual({
      approvedTotal: "0.00",
      claimedTotal: "0.00",
      paidStatus: "UNPAID",
      requiredAmount: "1000.00",
      gateMet: false,
      gateReason: "Full payment = 1000.00 → approved 0.00",
    });

    const override = await createDraft(exec1Cookie, {
      customerId: creditCustomerId,
      dispatchRule: "ADVANCE",
      requiredAdvancePct: 33.5,
      items: [itemBody({ qty: 1, rate: "1000.00", taxPct: "0.00" })],
    });
    expect(override.status).toBe(201);
    expect(override.body.dispatchRule).toBe("ADVANCE");
    expect(override.body.requiredAdvancePct).toBe("33.50");
    expect(override.body.paid.requiredAmount).toBe("335.00");
    expect(override.body.paid.gateReason).toBe(
      "Advance 33.5% = 335.00 → approved 0.00",
    );

    const pctOverride = await createDraft(exec1Cookie, {
      customerId: advNullCustomerId,
      dispatchRule: undefined,
      requiredAdvancePct: 25,
    });
    expect(pctOverride.status).toBe(201);
    expect(pctOverride.body.requiredAdvancePct).toBe("25.00");
  });

  it("returns 400 VALIDATION_ERROR with exact field details for bad payloads", async () => {
    const unknown = await createDraft(exec1Cookie, { bogus: 1 });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.bogus).toBe("Unknown field");

    const unknownItemField = await createDraft(exec1Cookie, {
      items: [{ ...itemBody(), sortIndex: 0 }],
    });
    expect(unknownItemField.status).toBe(400);
    expect(unknownItemField.body.error.details["items.0.sortIndex"]).toBe("Unknown field");

    const unknownProduct = await createDraft(exec1Cookie, {
      items: [itemBody({ productId: newId() })],
    });
    expect(unknownProduct.status).toBe(400);
    expect(unknownProduct.body.error.details["items.0.productId"]).toBe("Unknown product");

    const wrongVariant = await createDraft(exec1Cookie, {
      items: [itemBody({ productId: product1Id, variantId: variant2Id })],
    });
    expect(wrongVariant.status).toBe(400);
    expect(wrongVariant.body.error.details["items.0.variantId"]).toBe("Unknown variant");

    const unknownVariant = await createDraft(exec1Cookie, {
      items: [itemBody({ variantId: newId() })],
    });
    expect(unknownVariant.status).toBe(400);
    expect(unknownVariant.body.error.details["items.0.variantId"]).toBe("Unknown variant");

    const advanceNoPct = await createDraft(exec1Cookie, {
      customerId: advNullCustomerId,
      dispatchRule: undefined,
      requiredAdvancePct: undefined,
    });
    expect(advanceNoPct.status).toBe(400);
    expect(advanceNoPct.body.error.details.requiredAdvancePct).toBe(
      "Required for ADVANCE rule",
    );

    const pctOnFull = await createDraft(exec1Cookie, {
      dispatchRule: "FULL",
      requiredAdvancePct: 50,
    });
    expect(pctOnFull.status).toBe(400);
    expect(pctOnFull.body.error.details.requiredAdvancePct).toBe(
      "Only allowed when dispatchRule is ADVANCE",
    );

    const pctTooHigh = await createDraft(exec1Cookie, { requiredAdvancePct: "100.01" });
    expect(pctTooHigh.status).toBe(400);
    expect(pctTooHigh.body.error.details.requiredAdvancePct).toBeTruthy();

    const pctZero = await createDraft(exec1Cookie, { requiredAdvancePct: "0" });
    expect(pctZero.status).toBe(400);
    expect(pctZero.body.error.details.requiredAdvancePct).toBeTruthy();

    const emptyItems = await createDraft(exec1Cookie, { items: [] });
    expect(emptyItems.status).toBe(400);
    expect(emptyItems.body.error.details.items).toBeTruthy();

    const arraySpec = await createDraft(exec1Cookie, {
      items: [itemBody({ spec: ["not", "object"] })],
    });
    expect(arraySpec.status).toBe(400);
    expect(arraySpec.body.error.details["items.0.spec"]).toBeTruthy();

    // Computed line/total overflow above DECIMAL(12,2) returns field details, not Invalid request.
    const lineOverflow = await createDraft(exec1Cookie, {
      items: [itemBody({ qty: 999999999, rate: "9999999999.99", taxPct: "18.00" })],
    });
    expect(lineOverflow.status).toBe(400);
    expect(lineOverflow.body.error.code).toBe("VALIDATION_ERROR");
    expect(lineOverflow.body.error.details.items).toBe(
      "Total exceeds the maximum allowed amount",
    );

    const totalOverflow = await createDraft(exec1Cookie, {
      items: [
        itemBody({ qty: 1, rate: "6000000000.00", taxPct: "0.00" }),
        itemBody({ qty: 1, rate: "6000000000.00", taxPct: "0.00" }),
      ],
    });
    expect(totalOverflow.status).toBe(400);
    expect(totalOverflow.body.error.code).toBe("VALIDATION_ERROR");
    expect(totalOverflow.body.error.details.items).toBe(
      "Total exceeds the maximum allowed amount",
    );

    const nullSpec = await createDraft(exec1Cookie, {
      items: [itemBody({ spec: null })],
    });
    expect(nullSpec.status).toBe(400);
    expect(nullSpec.body.error.details["items.0.spec"]).toBeTruthy();

    const zeroQty = await createDraft(exec1Cookie, {
      items: [itemBody({ qty: 0 })],
    });
    expect(zeroQty.status).toBe(400);
    expect(zeroQty.body.error.details["items.0.qty"]).toBeTruthy();

    const negativeQty = await createDraft(exec1Cookie, {
      items: [itemBody({ qty: -1 })],
    });
    expect(negativeQty.status).toBe(400);
    expect(negativeQty.body.error.details["items.0.qty"]).toBeTruthy();

    const fractionalQty = await createDraft(exec1Cookie, {
      items: [itemBody({ qty: 1.5 })],
    });
    expect(fractionalQty.status).toBe(400);
    expect(fractionalQty.body.error.code).toBe("VALIDATION_ERROR");
    expect(fractionalQty.body.error.details["items.0.qty"]).toBeTruthy();

    const stringQty = await createDraft(exec1Cookie, {
      items: [itemBody({ qty: "2" })],
    });
    expect(stringQty.status).toBe(400);
    expect(stringQty.body.error.code).toBe("VALIDATION_ERROR");
    expect(stringQty.body.error.details["items.0.qty"]).toBeTruthy();

    const negativeRate = await createDraft(exec1Cookie, {
      items: [itemBody({ rate: "-1" })],
    });
    expect(negativeRate.status).toBe(400);
    expect(negativeRate.body.error.details["items.0.rate"]).toBeTruthy();

    const badTax = await createDraft(exec1Cookie, {
      items: [itemBody({ taxPct: "101" })],
    });
    expect(badTax.status).toBe(400);
    expect(badTax.body.error.details["items.0.taxPct"]).toBeTruthy();

    const unknownCustomer = await createDraft(exec1Cookie, { customerId: newId() });
    expect(unknownCustomer.status).toBe(400);
    expect(unknownCustomer.body.error.details.customerId).toBe("Unknown customer");

    const outOfScopeCustomer = await createDraft(exec1Cookie, {
      customerId: exec2CustomerId,
    });
    expect(outOfScopeCustomer.status).toBe(400);
    expect(outOfScopeCustomer.body.error.details.customerId).toBe("Unknown customer");

    const outOfScopeAsExec2 = await createDraft(exec2Cookie, {
      customerId: advCustomerId,
      dispatchRule: "CREDIT",
      requiredAdvancePct: undefined,
    });
    expect(outOfScopeAsExec2.status).toBe(400);
    expect(outOfScopeAsExec2.body.error.details.customerId).toBe("Unknown customer");

    const anon = await request(app)
      .post("/api/v1/proformas")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send(draftBody());
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("replays Idempotency-Key per user: same id, one row, one audit; other user gets own row", async () => {
    const key = "idem-proforma-1";
    const body = draftBody({ notes: "idempotent" });

    const first = await withCookie(
      request(app).post("/api/v1/proformas").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(body);
    expect(first.status).toBe(201);

    const second = await withCookie(
      request(app).post("/api/v1/proformas").set("Idempotency-Key", key),
      exec1Cookie,
      ORIGIN,
    ).send(body);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body).toEqual(first.body);

    expect(await prisma.proforma.count({ where: { id: first.body.id } })).toBe(1);
    expect(await prisma.proformaItem.count({ where: { proformaId: first.body.id } })).toBe(1);
    const keyRow = await prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId: exec1Id, key } },
    });
    expect(keyRow).toBeTruthy();
    expect(keyRow!.entityId).toBe(first.body.id);
    expect(keyRow!.statusCode).toBe(201);
    expect(keyRow!.entityType).toBe("proforma");
    expect(
      await prisma.auditLog.count({
        where: { action: "pi.created", entityId: first.body.id },
      }),
    ).toBe(1);

    const otherUser = await withCookie(
      request(app).post("/api/v1/proformas").set("Idempotency-Key", key),
      exec2Cookie,
      ORIGIN,
    ).send(
      draftBody({
        customerId: exec2CustomerId,
        dispatchRule: undefined,
        requiredAdvancePct: undefined,
      }),
    );
    expect(otherUser.status).toBe(201);
    expect(otherUser.body.id).not.toBe(first.body.id);
    expect(await prisma.idempotencyKey.count({ where: { key } })).toBe(2);
  });
});

describe("GET /api/v1/proformas — list, filters, scope, pagination", () => {
  it("filters by status/customerId/execId/date, paginates, and enforces scope", async () => {
    const c1 = await createCustomerDirect({ createdBy: exec1Id, name: "List C1" });
    const c2 = await createCustomerDirect({ createdBy: exec1Id, name: "List C2" });
    const c3 = await createCustomerDirect({ createdBy: exec2Id, name: "List C3" });
    const c4 = await createCustomerDirect({ createdBy: exec1Id, name: "List C4" });

    const pi1 = await createDraft(exec1Cookie, { customerId: c1 });
    const pi2 = await createDraft(exec1Cookie, { customerId: c2 });
    const pi3 = await createDraft(exec2Cookie, {
      customerId: c3,
      dispatchRule: "CREDIT",
      requiredAdvancePct: undefined,
    });
    expect([pi1.status, pi2.status, pi3.status]).toEqual([201, 201, 201]);

    const issuedPi2 = await issueProforma(exec1Cookie, pi2.body.id as string);
    expect(issuedPi2.status).toBe(200);

    await prisma.proforma.update({
      where: { id: pi1.body.id as string },
      data: { createdAt: new Date("2026-01-10T10:00:00.000Z") },
    });
    await prisma.proforma.update({
      where: { id: pi2.body.id as string },
      data: { createdAt: new Date("2026-01-15T10:00:00.000Z") },
    });
    await prisma.proforma.update({
      where: { id: pi3.body.id as string },
      data: { createdAt: new Date("2026-01-20T10:00:00.000Z") },
    });

    const exec1C3 = await withCookie(
      request(app).get("/api/v1/proformas").query({ customerId: c3 }),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1C3.status).toBe(200);
    expect(exec1C3.body.items).toEqual([]);

    const exec2C3 = await withCookie(
      request(app).get("/api/v1/proformas").query({ customerId: c3 }),
      exec2Cookie,
      ORIGIN,
    );
    expect(exec2C3.status).toBe(200);
    expect(exec2C3.body.items.map((i: { id: string }) => i.id)).toEqual([pi3.body.id]);

    const managerC3 = await withCookie(
      request(app).get("/api/v1/proformas").query({ customerId: c3 }),
      managerCookie,
      ORIGIN,
    );
    expect(managerC3.status).toBe(200);
    expect(managerC3.body.items.map((i: { id: string }) => i.id)).toEqual([pi3.body.id]);
    expect(Object.keys(managerC3.body.items[0]).sort()).toEqual(
      [
        "id",
        "piNo",
        "fiscalYear",
        "status",
        "revisionNo",
        "customer",
        "dispatchRule",
        "requiredAdvancePct",
        "subtotal",
        "discountTotal",
        "taxTotal",
        "total",
        "issuedAt",
        "createdAt",
        "updatedAt",
        "paid",
      ].sort(),
    );
    expect(managerC3.body.items[0].customer).toEqual({
      id: c3,
      name: "List C3",
      mobile: "9876500001",
    });
    expect(managerC3.body.items[0].paid).toMatchObject({
      approvedTotal: "0.00",
      claimedTotal: "0.00",
      paidStatus: "UNPAID",
      requiredAmount: "0.00",
      gateMet: true,
      gateReason: "Credit — dispatch allowed",
    });

    const exec1ForExec2 = await withCookie(
      request(app).get("/api/v1/proformas").query({ execId: exec2Id }),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1ForExec2.status).toBe(403);
    expect(exec1ForExec2.body.error.code).toBe("FORBIDDEN");

    const exec1OwnExecId = await withCookie(
      request(app).get("/api/v1/proformas").query({ execId: exec1Id, customerId: c1 }),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1OwnExecId.status).toBe(200);
    expect(exec1OwnExecId.body.items.map((i: { id: string }) => i.id)).toEqual([pi1.body.id]);

    const managerExec1 = await withCookie(
      request(app)
        .get("/api/v1/proformas")
        .query({ execId: exec1Id, customerId: c1 }),
      managerCookie,
      ORIGIN,
    );
    expect(managerExec1.status).toBe(200);
    expect(managerExec1.body.items.map((i: { id: string }) => i.id)).toEqual([pi1.body.id]);

    const statusIssued = await withCookie(
      request(app).get("/api/v1/proformas").query({ customerId: c2, status: "ISSUED" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(statusIssued.status).toBe(200);
    expect(statusIssued.body.items.map((i: { id: string }) => i.id)).toEqual([pi2.body.id]);
    expect(statusIssued.body.items[0].piNo).toBe(issuedPi2.body.piNo);

    const statusDraft = await withCookie(
      request(app).get("/api/v1/proformas").query({ customerId: c2, status: "DRAFT" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(statusDraft.body.items).toEqual([]);

    const dateIncluded = await withCookie(
      request(app)
        .get("/api/v1/proformas")
        .query({ customerId: c2, from: "2026-01-15", to: "2026-01-15" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(dateIncluded.status).toBe(200);
    expect(dateIncluded.body.items.map((i: { id: string }) => i.id)).toEqual([pi2.body.id]);

    const dateExcluded = await withCookie(
      request(app)
        .get("/api/v1/proformas")
        .query({ customerId: c2, from: "2026-01-16" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(dateExcluded.body.items).toEqual([]);

    const badFrom = await withCookie(
      request(app).get("/api/v1/proformas").query({ from: "2026-02-30" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badFrom.status).toBe(400);
    expect(badFrom.body.error.details.from).toBeTruthy();

    const badTo = await withCookie(
      request(app).get("/api/v1/proformas").query({ to: "15-01-2026" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badTo.status).toBe(400);
    expect(badTo.body.error.details.to).toBeTruthy();

    // Pagination over 3 proformas for a fresh customer.
    const p1 = await createDraft(exec1Cookie, { customerId: c4 });
    const p2 = await createDraft(exec1Cookie, { customerId: c4 });
    const p3 = await createDraft(exec1Cookie, { customerId: c4 });
    expect([p1.status, p2.status, p3.status]).toEqual([201, 201, 201]);
    await prisma.proforma.update({
      where: { id: p1.body.id as string },
      data: { createdAt: new Date("2026-02-01T10:00:00.000Z") },
    });
    await prisma.proforma.update({
      where: { id: p2.body.id as string },
      data: { createdAt: new Date("2026-02-02T10:00:00.000Z") },
    });
    await prisma.proforma.update({
      where: { id: p3.body.id as string },
      data: { createdAt: new Date("2026-02-03T10:00:00.000Z") },
    });

    const page1 = await withCookie(
      request(app)
        .get("/api/v1/proformas")
        .query({ customerId: c4, limit: "2" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((i: { id: string }) => i.id)).toEqual([
      p3.body.id,
      p2.body.id,
    ]);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await withCookie(
      request(app)
        .get("/api/v1/proformas")
        .query({ customerId: c4, limit: "2", cursor: page1.body.nextCursor }),
      exec1Cookie,
      ORIGIN,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((i: { id: string }) => i.id)).toEqual([p1.body.id]);
    expect(page2.body.nextCursor).toBeNull();

    const badCursor = await withCookie(
      request(app).get("/api/v1/proformas").query({ cursor: "not-a-cursor" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBeTruthy();

    const badStatus = await withCookie(
      request(app).get("/api/v1/proformas").query({ status: "WHATEVER" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badStatus.status).toBe(400);

    const unknownQuery = await withCookie(
      request(app).get("/api/v1/proformas").query({ bogus: "1" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(unknownQuery.status).toBe(400);

    const badLimit = await withCookie(
      request(app).get("/api/v1/proformas").query({ limit: "0" }),
      exec1Cookie,
      ORIGIN,
    );
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.details.limit).toBeTruthy();

    const anon = await request(app).get("/api/v1/proformas");
    expect(anon.status).toBe(401);
  });
});

describe("GET /api/v1/proformas/:id — detail, payments, shares, dispatch, scope", () => {
  it("enforces scope (exec2 404, manager 200) and serialises nested relations", async () => {
    const draft = await createDraft(exec1Cookie);
    expect(draft.status).toBe(201);
    const id = draft.body.id as string;

    const other = await withCookie(
      request(app).get(`/api/v1/proformas/${id}`),
      exec2Cookie,
      ORIGIN,
    );
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("NOT_FOUND");

    const manager = await withCookie(
      request(app).get(`/api/v1/proformas/${id}`),
      managerCookie,
      ORIGIN,
    );
    expect(manager.status).toBe(200);
    expect(manager.body.id).toBe(id);

    const missing = await withCookie(
      request(app).get("/api/v1/proformas/01JUNKNOWNPROFORMA000000000"),
      exec1Cookie,
      ORIGIN,
    );
    expect(missing.status).toBe(404);

    // Issue a PI with total 1000.00 (ADVANCE 50% → required 500.00).
    const issued = await createIssued(exec1Cookie, {
      items: [itemBody({ qty: 1, rate: "1000.00", taxPct: "0.00" })],
    });
    const issuedId = issued.body.id as string;

    const paymentApprovedId = newId();
    const paymentClaimedId = newId();
    const paymentRejectedId = newId();
    await prisma.payment.createMany({
      data: [
        {
          id: paymentApprovedId,
          proformaId: issuedId,
          customerId: advCustomerId,
          amount: new Prisma.Decimal("500.00"),
          mode: "UPI",
          reference: "UTR-1",
          paidOn: new Date("2026-12-01T00:00:00.000Z"),
          source: "EXEC",
          status: "APPROVED",
          createdBy: exec1Id,
          approvedBy: adminId,
          decidedAt: new Date("2026-12-02T10:00:00.000Z"),
        },
        {
          id: paymentClaimedId,
          proformaId: issuedId,
          customerId: advCustomerId,
          amount: new Prisma.Decimal("200.00"),
          mode: "UPI",
          reference: null,
          paidOn: new Date("2026-12-03T00:00:00.000Z"),
          source: "CUSTOMER_LINK",
          status: "CLAIMED",
          createdBy: null,
          approvedBy: null,
          decidedAt: null,
        },
        {
          id: paymentRejectedId,
          proformaId: issuedId,
          customerId: advCustomerId,
          amount: new Prisma.Decimal("50.00"),
          mode: "CASH",
          reference: null,
          paidOn: new Date("2026-12-04T00:00:00.000Z"),
          source: "EXEC",
          status: "REJECTED",
          createdBy: exec1Id,
          approvedBy: adminId,
          decidedAt: new Date("2026-12-05T10:00:00.000Z"),
          rejectionReason: "Not received",
        },
      ],
    });

    const shares = [
      { id: newId(), channel: "WHATSAPP" as const, recipient: "9876500001", createdAt: new Date("2026-12-06T10:00:00.000Z") },
      { id: newId(), channel: "EMAIL" as const, recipient: "buyer@example.test", createdAt: new Date("2026-12-07T10:00:00.000Z") },
    ];
    await prisma.share.createMany({
      data: shares.map((s) => ({
        id: s.id,
        proformaId: issuedId,
        channel: s.channel,
        recipient: s.recipient,
        sentBy: exec1Id,
        sentAt: s.createdAt,
        meta: { shareSheet: s.channel === "WHATSAPP" },
        createdAt: s.createdAt,
      })),
    });

    const detail = await withCookie(
      request(app).get(`/api/v1/proformas/${issuedId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.paid).toEqual({
      approvedTotal: "500.00",
      claimedTotal: "200.00",
      paidStatus: "PARTLY_PAID",
      requiredAmount: "500.00",
      gateMet: true,
      gateReason: "Advance 50% = 500.00 → approved 500.00",
    });
    expect(detail.body.payments).toHaveLength(3);
    const byId = new Map(
      (detail.body.payments as Array<{ id: string }>).map((p) => [p.id, p]),
    );
    const approved = byId.get(paymentApprovedId) as Record<string, unknown>;
    expect(approved).toMatchObject({
      amount: "500.00",
      mode: "UPI",
      reference: "UTR-1",
      paidOn: "2026-12-01",
      source: "EXEC",
      status: "APPROVED",
      createdBy: { id: exec1Id, name: exec1Name },
      approvedBy: { id: adminId, name: adminName },
      rejectionReason: null,
    });
    expect(Object.keys(approved).sort()).toEqual(
      [
        "id",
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
      ].sort(),
    );
    const claimed = byId.get(paymentClaimedId) as Record<string, unknown>;
    expect(claimed.createdBy).toBeNull();
    expect(claimed.approvedBy).toBeNull();
    const rejected = byId.get(paymentRejectedId) as Record<string, unknown>;
    expect(rejected.rejectionReason).toBe("Not received");

    expect(detail.body.shares).toHaveLength(2);
    expect(detail.body.shares[0]).toMatchObject({
      id: shares[0]!.id,
      channel: "WHATSAPP",
      recipient: "9876500001",
      sentBy: { id: exec1Id, name: exec1Name },
      meta: { shareSheet: true },
    });
    expect(Object.keys(detail.body.shares[0]).sort()).toEqual(
      ["id", "channel", "recipient", "sentBy", "sentAt", "meta"].sort(),
    );
    expect(detail.body.shares[1].id).toBe(shares[1]!.id);
    expect(detail.body.shares[1].channel).toBe("EMAIL");

    // FULLY_PAID once approved ≥ total.
    await prisma.payment.create({
      data: {
        id: newId(),
        proformaId: issuedId,
        customerId: advCustomerId,
        amount: new Prisma.Decimal("500.00"),
        mode: "NEFT",
        paidOn: new Date("2026-12-08T00:00:00.000Z"),
        source: "EXEC",
        status: "APPROVED",
        createdBy: exec1Id,
        approvedBy: adminId,
        decidedAt: new Date("2026-12-09T10:00:00.000Z"),
      },
    });
    const fully = await withCookie(
      request(app).get(`/api/v1/proformas/${issuedId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(fully.body.paid.paidStatus).toBe("FULLY_PAID");
    expect(fully.body.paid.approvedTotal).toBe("1000.00");

    // Dispatch serialisation.
    const dispatchDraft = await createIssued(exec1Cookie);
    const dispatchId = dispatchDraft.body.id as string;
    await prisma.dispatchEntry.create({
      data: {
        id: newId(),
        proformaId: dispatchId,
        dispatchedAt: new Date("2026-12-10T10:00:00.000Z"),
        dispatchRef: "LR-123",
        transport: "Road",
        notes: "Sent via courier",
        markedBy: adminId,
      },
    });
    const withDispatch = await withCookie(
      request(app).get(`/api/v1/proformas/${dispatchId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(withDispatch.status).toBe(200);
    expect(withDispatch.body.dispatch).toMatchObject({
      dispatchedAt: "2026-12-10T10:00:00.000Z",
      dispatchRef: "LR-123",
      transport: "Road",
      transporterId: null,
      notes: "Sent via courier",
      markedBy: { id: adminId, name: adminName },
    });
    expect(Object.keys(withDispatch.body.dispatch).sort()).toEqual(
      [
        "dispatchedAt",
        "dispatchRef",
        "transport",
        "transporterId",
        "notes",
        "markedBy",
        "createdAt",
      ].sort(),
    );
    expect(withDispatch.body.dispatchState).toBe("PARTIAL");
    expect(withDispatch.body.dispatches).toHaveLength(1);
  });
});

describe("PATCH /api/v1/proformas/:id — draft updates", () => {
  it("updates draft fields, replaces items, recomputes totals, audits only real changes", async () => {
    const c2 = await createCustomerDirect({ createdBy: exec1Id, name: "Patch C2" });
    const created = await createDraft(exec1Cookie);
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const originalItemId = created.body.items[0].id as string;

    const noop = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({});
    expect(noop.status).toBe(200);
    expect(noop.body.updatedAt).toBe(created.body.updatedAt);
    expect(
      await prisma.auditLog.count({ where: { action: "pi.updated", entityId: id } }),
    ).toBe(0);

    const sameValues = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: null, dispatchRule: "ADVANCE", requiredAdvancePct: 50 });
    expect(sameValues.status).toBe(200);
    expect(sameValues.body.updatedAt).toBe(created.body.updatedAt);
    expect(
      await prisma.auditLog.count({ where: { action: "pi.updated", entityId: id } }),
    ).toBe(0);

    const updated = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({
      notes: "hello",
      terms: "NET 30",
      requiredAdvancePct: 33.5,
      items: [itemBody({ qty: 1, rate: "100.00", taxPct: "18.00" })],
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      id,
      notes: "hello",
      terms: "NET 30",
      requiredAdvancePct: "33.50",
      subtotal: "100.00",
      taxTotal: "18.00",
      total: "118.00",
      paid: {
        requiredAmount: "39.53",
        gateReason: "Advance 33.5% = 39.53 → approved 0.00",
      },
    });
    expect(updated.body.items).toHaveLength(1);
    expect(updated.body.items[0].id).not.toBe(originalItemId);
    expect(updated.body.items[0].lineTotal).toBe("100.00");
    expect(await prisma.proformaItem.count({ where: { proformaId: id } })).toBe(1);

    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.updated", entityId: id },
    });
    expect(audits).toHaveLength(1);
    expect((audits[0]!.meta as { fields: string[] }).fields.sort()).toEqual(
      ["items", "notes", "requiredAdvancePct", "terms"].sort(),
    );

    const toCredit = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ dispatchRule: "CREDIT" });
    expect(toCredit.status).toBe(200);
    expect(toCredit.body.dispatchRule).toBe("CREDIT");
    expect(toCredit.body.requiredAdvancePct).toBeNull();
    expect(toCredit.body.paid.gateReason).toBe("Credit — dispatch allowed");

    const toAdvance = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ dispatchRule: "ADVANCE", requiredAdvancePct: 25 });
    expect(toAdvance.status).toBe(200);
    expect(toAdvance.body.requiredAdvancePct).toBe("25.00");

    const pctOnFull = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ dispatchRule: "FULL", requiredAdvancePct: 10 });
    expect(pctOnFull.status).toBe(400);
    expect(pctOnFull.body.error.details.requiredAdvancePct).toBe(
      "Only allowed when dispatchRule is ADVANCE",
    );

    const changeCustomer = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ customerId: c2 });
    expect(changeCustomer.status).toBe(200);
    expect(changeCustomer.body.customer.id).toBe(c2);

    const outOfScopeCustomer = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ customerId: exec2CustomerId });
    expect(outOfScopeCustomer.status).toBe(400);
    expect(outOfScopeCustomer.body.error.details.customerId).toBe("Unknown customer");

    const unknownField = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ status: "ISSUED" });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.details.status).toBe("Unknown field");

    const otherUser = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec2Cookie,
      ORIGIN,
    ).send({ notes: "should not apply" });
    expect(otherUser.status).toBe(404);

    const issued = await issueProforma(exec1Cookie, id);
    expect(issued.status).toBe(200);

    const patchIssued = await withCookie(
      request(app).patch(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: "too late" });
    expect(patchIssued.status).toBe(409);
    expect(patchIssued.body.error.code).toBe("CONFLICT");
  });
});

describe("DELETE /api/v1/proformas/:id — discard draft only", () => {
  it("deletes a DRAFT (204) with items cascade + pi.deleted audit; issued is 409", async () => {
    const created = await createDraft(exec1Cookie);
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const otherDelete = await withCookie(
      request(app).delete(`/api/v1/proformas/${id}`),
      exec2Cookie,
      ORIGIN,
    );
    expect(otherDelete.status).toBe(404);

    const deleted = await withCookie(
      request(app).delete(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(deleted.status).toBe(204);
    expect(deleted.body).toEqual({});
    expect(await prisma.proforma.count({ where: { id } })).toBe(0);
    expect(await prisma.proformaItem.count({ where: { proformaId: id } })).toBe(0);
    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.deleted", entityId: id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBe(exec1Id);

    const issued = await createIssued(exec1Cookie);
    const issuedDelete = await withCookie(
      request(app).delete(`/api/v1/proformas/${issued.body.id as string}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(issuedDelete.status).toBe(409);
    expect(issuedDelete.body.error.code).toBe("CONFLICT");
    expect(issuedDelete.body.error.message).toBe("Only draft proformas can be deleted");
    expect(
      await prisma.proforma.count({ where: { id: issued.body.id as string } }),
    ).toBe(1);
  });
});

describe("POST /api/v1/proformas/:id/issue", () => {
  it("issues a draft: numbering, share token/url, no server PDF, audit, re-issue 409", async () => {
    const created = await createDraft(exec1Cookie);
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const counterBefore = await currentCounter();
    const issued = await issueProforma(exec1Cookie, id);
    expect(issued.status).toBe(200);
    const fy = fiscalYearFor(new Date(), 4);
    const expectedPiNo = `${piPrefixFor(exec1Name, new Date())}-${String(counterBefore + 1).padStart(4, "0")}`;
    expect(issued.body).toMatchObject({
      id,
      piNo: expectedPiNo,
      fiscalYear: fy,
      status: "ISSUED",
      revisionNo: 0,
      total: "14750.00",
    });
    expect(issued.body.issuedAt).toBeTruthy();
    expect(new Date(issued.body.issuedAt).toISOString()).toBe(issued.body.issuedAt);
    expect(typeof issued.body.shareToken).toBe("string");
    expect(issued.body.shareToken).toHaveLength(43);
    expect(issued.body.shareUrl).toBe(
      `${config.APP_ORIGIN}/pay/${issued.body.shareToken}`,
    );

    expect(await listFiles("pi")).toEqual([]);

    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.issued", entityId: id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.meta).toEqual({
      piNo: expectedPiNo,
      fiscalYear: fy,
      total: "14750.00",
    });

    const reissue = await issueProforma(exec1Cookie, id);
    expect(reissue.status).toBe(409);
    expect(reissue.body.error.code).toBe("CONFLICT");

    const pdfRoute = await withCookie(
      request(app).get(`/api/v1/proformas/${id}/pdf`),
      exec1Cookie,
      ORIGIN,
    );
    expect(pdfRoute.status).toBe(404);
  });

  it("assigns distinct sequential piNos for 5 parallel issues", async () => {
    const drafts: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const draft = await createDraft(exec1Cookie);
      expect(draft.status).toBe(201);
      drafts.push(draft.body.id as string);
    }
    const counterBefore = await currentCounter();
    const fy = fiscalYearFor(new Date(), 4);

    const results = await Promise.all(
      drafts.map((id) => issueProforma(exec1Cookie, id)),
    );
    const piNos: string[] = [];
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.body.fiscalYear).toBe(fy);
      piNos.push(res.body.piNo as string);
    }
    expect(new Set(piNos).size).toBe(5);
    const seqs = piNos
      .map((piNo) => Number(piNo.split("-").pop()))
      .sort((a, b) => a - b);
    expect(seqs).toEqual([
      counterBefore + 1,
      counterBefore + 2,
      counterBefore + 3,
      counterBefore + 4,
      counterBefore + 5,
    ]);
    expect(piNos.every((piNo) => piNo.startsWith(piPrefixFor(exec1Name, new Date())))).toBe(true);
    expect(await currentCounter()).toBe(counterBefore + 5);
    expect(await listFiles("pi")).toEqual([]);
  });

  it("ignores legacy piNumbering settings; numbers encode issuer initials and IST date", async () => {
    const fy = fiscalYearFor(new Date(), 4);
    await prisma.setting.upsert({
      where: { key: "piNumbering" },
      create: {
        key: "piNumbering",
        value: { format: "EX-{FY}-{SEQ}", fyStartMonth: 4, seqPadding: 5 },
      },
      update: {
        value: { format: "EX-{FY}-{SEQ}", fyStartMonth: 4, seqPadding: 5 },
      },
    });
    try {
      const counterBefore = await currentCounter();
      const created = await createDraft(exec1Cookie);
      expect(created.status).toBe(201);
      const issued = await issueProforma(exec1Cookie, created.body.id as string);
      expect(issued.status).toBe(200);
      expect(issued.body.piNo).toBe(
        `${piPrefixFor(exec1Name, new Date())}-${String(counterBefore + 1).padStart(4, "0")}`,
      );
      expect(issued.body.fiscalYear).toBe(fy);
      expect(issued.body.shareToken).toHaveLength(43);
    } finally {
      await prisma.setting.delete({ where: { key: "piNumbering" } }).catch(() => undefined);
    }

    const afterRestore = await createDraft(exec1Cookie);
    expect(afterRestore.status).toBe(201);
    const counterAfter = await currentCounter();
    const issuedAfter = await issueProforma(exec1Cookie, afterRestore.body.id as string);
    expect(issuedAfter.status).toBe(200);
    expect(issuedAfter.body.piNo).toBe(
      `${piPrefixFor(exec1Name, new Date())}-${String(counterAfter + 1).padStart(4, "0")}`,
    );
  });
});

describe("POST /api/v1/proformas/:id/revise + revisions list", () => {
  it("snapshots old state, increments revision and keeps piNo", async () => {
    const issued = await createIssued(exec1Cookie, { notes: "original notes" });
    expect(issued.status).toBe(200);
    const id = issued.body.id as string;
    const piNo = issued.body.piNo as string;

    const revised = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({
      reason: "Price correction",
      items: [itemBody({ qty: 1, rate: "100.00", taxPct: "18.00" })],
      notes: "revised notes",
    });
    expect(revised.status).toBe(200);
    expect(revised.body).toMatchObject({
      id,
      piNo,
      status: "ISSUED",
      revisionNo: 1,
      subtotal: "100.00",
      taxTotal: "18.00",
      total: "118.00",
      notes: "revised notes",
      terms: null,
    });
    expect(revised.body.items).toHaveLength(1);
    expect(revised.body.items[0].lineTotal).toBe("100.00");
    expect(await listFiles("pi")).toEqual([]);

    const revisions = await withCookie(
      request(app).get(`/api/v1/proformas/${id}/revisions`),
      exec1Cookie,
      ORIGIN,
    );
    expect(revisions.status).toBe(200);
    expect(revisions.body.items).toHaveLength(1);
    const rev = revisions.body.items[0];
    expect(rev).toMatchObject({
      revisionNo: 0,
      reason: "Price correction",
      createdBy: { id: exec1Id, name: exec1Name },
    });
    expect(Object.keys(rev).sort()).toEqual(
      ["revisionNo", "snapshot", "reason", "createdBy", "createdAt"].sort(),
    );
    expect(rev.snapshot).toMatchObject({
      piNo,
      fiscalYear: issued.body.fiscalYear,
      revisionNo: 0,
      subtotal: "12500.00",
      discountTotal: "0.00",
      taxTotal: "2250.00",
      total: "14750.00",
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50.00",
      notes: "original notes",
      terms: null,
    });
    expect(rev.snapshot.customer).toMatchObject({
      id: advCustomerId,
      name: "Advance Co",
      contactPerson: "Ravi Kumar",
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
    });
    expect(rev.snapshot.items).toHaveLength(1);
    expect(rev.snapshot.items[0]).toMatchObject({
      productId: product1Id,
      variantId: variant1Id,
      itemName: "Single Pass Honing Tool — Diamond-plated",
      spec: { size: "200x25x31.75", grade: "A24RBF" },
      qty: 2,
      unit: "PCS",
      rate: "6250.00",
      taxPct: "18.00",
      lineTotal: "12500.00",
      sortIndex: 0,
    });

    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.revised", entityId: id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.meta).toEqual({ revisionNo: 1, reason: "Price correction" });

    // Second revise: rule change + revisions listed newest first.
    const revised2 = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "Credit terms", dispatchRule: "CREDIT" });
    expect(revised2.status).toBe(200);
    expect(revised2.body).toMatchObject({
      revisionNo: 2,
      dispatchRule: "CREDIT",
      requiredAdvancePct: null,
      total: "118.00",
      piNo,
    });
    expect(await listFiles("pi")).toEqual([]);

    const revisions2 = await withCookie(
      request(app).get(`/api/v1/proformas/${id}/revisions`),
      exec1Cookie,
      ORIGIN,
    );
    expect(revisions2.body.items.map((r: { revisionNo: number }) => r.revisionNo)).toEqual([
      1, 0,
    ]);
    expect(revisions2.body.items[0].reason).toBe("Credit terms");
    expect(revisions2.body.items[0].snapshot).toMatchObject({
      revisionNo: 1,
      total: "118.00",
      notes: "revised notes",
      dispatchRule: "ADVANCE",
      requiredAdvancePct: "50.00",
    });

    const otherRevisions = await withCookie(
      request(app).get(`/api/v1/proformas/${id}/revisions`),
      exec2Cookie,
      ORIGIN,
    );
    expect(otherRevisions.status).toBe(404);
  });

  it("rejects revise for draft, dispatched, cancelled, bad items and bad fields", async () => {
    const draft = await createDraft(exec1Cookie);
    const reviseDraft = await withCookie(
      request(app).post(`/api/v1/proformas/${draft.body.id as string}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({});
    expect(reviseDraft.status).toBe(409);

    const issued = await createIssued(exec1Cookie);
    const id = issued.body.id as string;

    const badField = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ bogus: true });
    expect(badField.status).toBe(400);
    expect(badField.body.error.details.bogus).toBe("Unknown field");

    const emptyItems = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ items: [] });
    expect(emptyItems.status).toBe(400);

    const pctOnCredit = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ dispatchRule: "CREDIT", requiredAdvancePct: 10 });
    expect(pctOnCredit.status).toBe(400);
    expect(pctOnCredit.body.error.details.requiredAdvancePct).toBe(
      "Only allowed when dispatchRule is ADVANCE",
    );

    const unknownProduct = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ items: [itemBody({ productId: newId() })] });
    expect(unknownProduct.status).toBe(400);
    expect(unknownProduct.body.error.details["items.0.productId"]).toBe("Unknown product");

    // Still revision 0 after all validation failures.
    const check = await withCookie(
      request(app).get(`/api/v1/proformas/${id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(check.body.revisionNo).toBe(0);

    await prisma.dispatchEntry.create({
      data: {
        id: newId(),
        proformaId: id,
        dispatchedAt: new Date(),
        dispatchRef: "REF-1",
        markedBy: adminId,
      },
    });
    const reviseDispatched = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "too late" });
    expect(reviseDispatched.status).toBe(409);
    expect(reviseDispatched.body.error.code).toBe("CONFLICT");
    expect(reviseDispatched.body.error.message).toBe(
      "Dispatched proformas cannot be revised",
    );

    const cancelled = await createIssued(exec1Cookie);
    const cancelledId = cancelled.body.id as string;
    const cancelRes = await withCookie(
      request(app).post(`/api/v1/proformas/${cancelledId}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "gone" });
    expect(cancelRes.status).toBe(200);
    const reviseCancelled = await withCookie(
      request(app).post(`/api/v1/proformas/${cancelledId}/revise`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "cannot" });
    expect(reviseCancelled.status).toBe(409);
  });
});

describe("POST /api/v1/proformas/:id/cancel", () => {
  it("cancels an issued PI, keeps number/token, allows empty body, audits, rejects repeat/draft/dispatched", async () => {
    const issued = await createIssued(exec1Cookie);
    const id = issued.body.id as string;
    const piNo = issued.body.piNo as string;
    const shareToken = issued.body.shareToken as string;

    const cancelled = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "Customer cancelled order" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      id,
      status: "CANCELLED",
      piNo,
      shareToken,
      cancelReason: "Customer cancelled order",
    });
    expect(cancelled.body.cancelledAt).toBeTruthy();
    expect(new Date(cancelled.body.cancelledAt).toISOString()).toBe(
      cancelled.body.cancelledAt,
    );
    expect(cancelled.body.paid.paidStatus).toBe("UNPAID");

    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.cancelled", entityId: id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.meta).toEqual({ reason: "Customer cancelled order" });

    const repeat = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "again" });
    expect(repeat.status).toBe(409);

    // Empty / absent body allowed.
    const issued2 = await createIssued(exec1Cookie);
    const cancelledNoBody = await withCookie(
      request(app).post(`/api/v1/proformas/${issued2.body.id as string}/cancel`),
      exec1Cookie,
      ORIGIN,
    );
    expect(cancelledNoBody.status).toBe(200);
    expect(cancelledNoBody.body.status).toBe("CANCELLED");
    expect(cancelledNoBody.body.cancelReason).toBeNull();

    const draft = await createDraft(exec1Cookie);
    const cancelDraft = await withCookie(
      request(app).post(`/api/v1/proformas/${draft.body.id as string}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({});
    expect(cancelDraft.status).toBe(409);

    const issued3 = await createIssued(exec1Cookie);
    const unknownField = await withCookie(
      request(app).post(`/api/v1/proformas/${issued3.body.id as string}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ bogus: true });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.details.bogus).toBe("Unknown field");

    const nonObject = await withCookie(
      request(app).post(`/api/v1/proformas/${issued3.body.id as string}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send(["reason"]);
    expect(nonObject.status).toBe(400);

    const dispatched = await createIssued(exec1Cookie);
    const dispatchedId = dispatched.body.id as string;
    await prisma.dispatchEntry.create({
      data: {
        id: newId(),
        proformaId: dispatchedId,
        dispatchedAt: new Date(),
        dispatchRef: "REF-C",
        markedBy: adminId,
      },
    });
    const cancelDispatched = await withCookie(
      request(app).post(`/api/v1/proformas/${dispatchedId}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({});
    expect(cancelDispatched.status).toBe(409);
    expect(cancelDispatched.body.error.message).toBe(
      "Dispatched proformas cannot be cancelled",
    );
  });

  it("rejects cancel when an APPROVED payment exists (CLAIMED does not block)", async () => {
    const issued = await createIssued(exec1Cookie);
    const id = issued.body.id as string;

    await prisma.payment.create({
      data: {
        id: newId(),
        proformaId: id,
        customerId: advCustomerId,
        amount: new Prisma.Decimal("100.00"),
        mode: "UPI",
        paidOn: new Date("2026-12-01T00:00:00.000Z"),
        source: "EXEC",
        status: "CLAIMED",
        createdBy: exec1Id,
      },
    });
    const blockedByApproved = await withCookie(
      request(app).post(`/api/v1/proformas/${id}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "has approved" });
    // Only CLAIMED so far → should succeed.
    expect(blockedByApproved.status).toBe(200);

    const issued2 = await createIssued(exec1Cookie);
    const id2 = issued2.body.id as string;
    await prisma.payment.create({
      data: {
        id: newId(),
        proformaId: id2,
        customerId: advCustomerId,
        amount: new Prisma.Decimal("100.00"),
        mode: "UPI",
        paidOn: new Date("2026-12-01T00:00:00.000Z"),
        source: "EXEC",
        status: "APPROVED",
        createdBy: exec1Id,
        approvedBy: adminId,
        decidedAt: new Date(),
      },
    });
    const blocked = await withCookie(
      request(app).post(`/api/v1/proformas/${id2}/cancel`),
      exec1Cookie,
      ORIGIN,
    ).send({ reason: "has approved" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("CONFLICT");
  });
});

describe("Ledger integration", () => {
  it("issued PI appears as a debit in the customer ledger and in billed summary", async () => {
    const customerId = await createCustomerDirect({
      createdBy: exec1Id,
      name: "Ledger PI Co",
      dispatchRule: "FULL",
      advancePctDefault: null,
    });
    const issued = await createIssued(exec1Cookie, {
      customerId,
      dispatchRule: undefined,
      requiredAdvancePct: undefined,
      items: [itemBody({ qty: 1, rate: "1000.00", taxPct: "0.00" })],
    });
    expect(issued.status).toBe(200);

    const ledger = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}/ledger`),
      exec1Cookie,
      ORIGIN,
    );
    expect(ledger.status).toBe(200);
    expect(ledger.body.balance).toBe("1000.00");
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.entries[0]).toMatchObject({
      type: "PI",
      ref: issued.body.piNo,
      proformaId: issued.body.id,
      debit: "1000.00",
      credit: "0.00",
      balance: "1000.00",
    });

    const customer = await withCookie(
      request(app).get(`/api/v1/customers/${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(customer.status).toBe(200);
    expect(customer.body.ledgerSummary).toMatchObject({
      billed: "1000.00",
      received: "0.00",
      adjustments: "0.00",
      balance: "1000.00",
    });

    const scopeCheck = await withCookie(
      request(app).get(`/api/v1/proformas/${issued.body.id as string}`),
      exec2Cookie,
      ORIGIN,
    );
    expect(scopeCheck.status).toBe(404);
  });
});

describe("P1 hardening: proforma row locks", () => {
  it("two concurrent issues on the same DRAFT yield [200, 409] with one PI number, audit and share token", async () => {
    const draft = await createDraft(exec1Cookie);
    expect(draft.status).toBe(201);
    const id = draft.body.id as string;
    const fy = fiscalYearFor(new Date(), 4);
    const before = await currentCounter();

    const [a, b] = await Promise.all([
      issueProforma(exec1Cookie, id),
      issueProforma(exec1Cookie, id),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect(winner.body.status).toBe("ISSUED");
    expect(loser.body.error.code).toBe("CONFLICT");
    expect(loser.body.error.message).toBe("Only draft proformas can be issued");
    expect(winner.body.piNo).toMatch(/^EA-PI-/);
    expect(winner.body.shareToken).toHaveLength(43);

    expect(await currentCounter()).toBe(before + 1);
    const audits = await prisma.auditLog.findMany({
      where: { action: "pi.issued", entityId: id },
    });
    expect(audits).toHaveLength(1);
    const stored = await prisma.proforma.findUniqueOrThrow({ where: { id } });
    expect(stored.piNo).toBe(winner.body.piNo);
    expect(stored.shareToken).toBe(winner.body.shareToken);
    expect(stored.fiscalYear).toBe(fy);
  });

  it("revise vs dispatch race yields one 200 and one 409, with dispatch and revision consistent", async () => {
    const adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
    const issued = await createIssued(exec1Cookie, {
      dispatchRule: "CREDIT",
      requiredAdvancePct: null,
    });
    expect(issued.status).toBe(200);
    const id = issued.body.id as string;

    let releaseLock!: () => void;
    const lockReleased = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let markLocked!: () => void;
    const lockReady = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const lockTx = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM proformas WHERE id = ${id} FOR UPDATE`;
      markLocked();
      await lockReleased;
    });
    await lockReady;

    const dispatchPromise = withCookie(
      request(app).post(`/api/v1/proformas/${id}/dispatch`),
      adminCookie,
      ORIGIN,
    )
      .send({
        dispatchedAt: "2026-12-20T10:00:00.000Z",
        dispatchRef: "RACE-DISP-1",
        items: [
          { proformaItemId: issued.body.items[0].id, qty: issued.body.items[0].qty },
        ],
      })
      .then((res) => res);
    await new Promise((r) => setTimeout(r, 100));
    const revisePromise = withCookie(
      request(app).post(`/api/v1/proformas/${id}/revise`),
      exec1Cookie,
      ORIGIN,
    )
      .send({ reason: "concurrent revise" })
      .then((res) => res);
    await new Promise((r) => setTimeout(r, 100));
    releaseLock();
    await lockTx;

    const [dispatchRes, reviseRes] = await Promise.all([dispatchPromise, revisePromise]);
    const statuses = [dispatchRes.status, reviseRes.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 409]);
    expect(dispatchRes.status).toBe(200);
    expect(reviseRes.status).toBe(409);
    expect(reviseRes.body.error.code).toBe("CONFLICT");

    const stored = await prisma.proforma.findUniqueOrThrow({
      where: { id },
      include: { dispatches: true, revisions: true },
    });
    expect(stored.revisionNo).toBe(0);
    expect(stored.revisions).toHaveLength(0);
    expect(stored.dispatches).toHaveLength(1);
    expect(stored.dispatches[0]?.dispatchRef).toBe("RACE-DISP-1");
  });
});

describe("P11 hardening: text field caps", () => {
  it("rejects proforma notes longer than 4000 characters with 400 VALIDATION_ERROR", async () => {
    const res = await createDraft(exec1Cookie, { notes: "x".repeat(70_000) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.notes).toBeDefined();
  });
});
