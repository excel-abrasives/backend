import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { buildUpiUri } from "../src/services/upi.js";
import { sendProformaEmail, type ProformaEmailInput } from "../src/services/email.js";
import { resetDb } from "./db.js";

vi.mock("../src/services/email.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/email.js")>();
  return { ...actual, sendProformaEmail: vi.fn() };
});

const sendProformaEmailMock = vi.mocked(sendProformaEmail);

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";
const ADMIN_EMAIL = "shares-admin@test.local";
const ADMIN_PASSWORD = "SharesAdminPass123!";
const EXEC1_EMAIL = "shares-exec1@test.local";
const EXEC1_PASSWORD = "SharesExec1Pass123!";
const EXEC2_EMAIL = "shares-exec2@test.local";
const EXEC2_PASSWORD = "SharesExec2Pass123!";

let app: Express;
let adminId: string;
let exec1Id: string;
let exec1Name: string;
let exec1Cookie: string;
let exec2Cookie: string;

let categoryId: string;
let productId: string;
let variantId: string;
let customerId: string;
let customerName: string;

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
  role: "ADMIN" | "SALES_EXEC";
  name: string;
  permissions?: string[];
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
      isActive: true,
      mustChangePassword: false,
    },
  });
  return { id, name: input.name };
}

async function createIssuedProforma(cookie: string): Promise<request.Response> {
  const draft = await withCookie(request(app).post(`${API}/proformas`), cookie).send({
    customerId,
    dispatchRule: "ADVANCE",
    requiredAdvancePct: 50,
    notes: "Pay early",
    terms: "Net 15",
    items: [
      {
        productId,
        variantId,
        itemName: "Single Pass Honing Tool",
        spec: { size: "200x25x31.75" },
        qty: "1.000",
        unit: "PCS",
        rate: "10000.00",
        taxPct: "0.00",
      },
    ],
  });
  expect(draft.status).toBe(201);
  const issued = await withCookie(
    request(app).post(`${API}/proformas/${draft.body.id}/issue`),
    cookie,
  ).send();
  expect(issued.status).toBe(200);
  return issued;
}

async function createDraftProforma(cookie: string): Promise<request.Response> {
  return withCookie(request(app).post(`${API}/proformas`), cookie).send({
    customerId,
    dispatchRule: "FULL",
    items: [
      {
        productId,
        variantId,
        itemName: "Single Pass Honing Tool",
        spec: {},
        qty: "1.000",
        unit: "PCS",
        rate: "10000.00",
        taxPct: "0.00",
      },
    ],
  });
}

async function addPayment(input: {
  proformaId: string;
  amount: string;
  status: "APPROVED" | "CLAIMED" | "REJECTED";
}): Promise<string> {
  const id = newId();
  await prisma.payment.create({
    data: {
      id,
      proformaId: input.proformaId,
      customerId,
      amount: new Prisma.Decimal(input.amount),
      mode: "UPI",
      reference: "UTR-TEST",
      paidOn: new Date("2026-12-01T00:00:00.000Z"),
      source: "EXEC",
      status: input.status,
      createdBy: exec1Id,
      approvedBy: input.status === "APPROVED" ? adminId : null,
      decidedAt: input.status === "APPROVED" ? new Date() : null,
    },
  });
  return id;
}

function istToday(): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  return ist.toISOString().slice(0, 10);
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
  const exec1 = await createUserDirect({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec One",
  });
  exec1Id = exec1.id;
  exec1Name = exec1.name;
  await createUserDirect({
    email: EXEC2_EMAIL,
    password: EXEC2_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec Two",
  });

  exec1Cookie = await login(EXEC1_EMAIL, EXEC1_PASSWORD);
  exec2Cookie = await login(EXEC2_EMAIL, EXEC2_PASSWORD);

  await prisma.setting.create({
    data: {
      key: "company",
      value: {
        name: "Excel Abrasives Pvt. Ltd.",
        legalName: "Excel Abrasives Private Limited",
      } as Prisma.InputJsonValue,
    },
  });
  await prisma.setting.create({
    data: {
      key: "payment",
      value: {
        upiVpa: "excel@okaxis",
        payeeName: "Excel Abrasives",
      } as Prisma.InputJsonValue,
    },
  });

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
      slug: "honing-tools",
      name: "Honing Tools",
      categoryId,
      tagline: "Tagline",
      summary: "Summary",
      intro: [],
      highlights: [],
      facts: [],
      applications: [],
      image: "/images/product.jpg",
      sortIndex: 0,
      onSite: true,
    },
  });

  variantId = newId();
  await prisma.productVariant.create({
    data: {
      id: variantId,
      productId,
      variantKey: "diamond",
      name: "Diamond-plated",
      description: "Diamond plated variant",
      features: [],
      sortIndex: 0,
    },
  });

  customerName = "Advance Trading Co";
  customerId = newId();
  await prisma.customer.create({
    data: {
      id: customerId,
      name: customerName,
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
      dispatchRule: "ADVANCE",
      advancePctDefault: new Prisma.Decimal("50"),
      ownerId: exec1Id,
      createdBy: exec1Id,
    },
  });

  sendProformaEmailMock.mockResolvedValue({ sent: false });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("UPI URI + QR helpers", () => {
  it("builds the exact UPI intent URI and respects note template / empty VPA", () => {
    expect(
      buildUpiUri({
        upiVpa: " excel@okaxis ",
        payeeName: "Excel Abrasives",
        amountDue: "12500.00",
        piNo: "EA/PI/2026-27/0001",
      }),
    ).toBe(
      "upi://pay?pa=excel%40okaxis&pn=Excel%20Abrasives&am=12500.00&cu=INR&tn=EA%2FPI%2F2026-27%2F0001",
    );
    expect(
      buildUpiUri({
        upiVpa: "excel@okaxis",
        payeeName: "Excel Abrasives",
        amountDue: "10.00",
        piNo: "EA/PI/1",
        upiNoteTemplate: "Invoice {piNo} payment",
      }),
    ).toContain(`&tn=${encodeURIComponent("Invoice EA/PI/1 payment")}`);
    expect(
      buildUpiUri({
        upiVpa: "   ",
        payeeName: "Excel Abrasives",
        amountDue: "10.00",
        piNo: "EA/PI/1",
      }),
    ).toBeNull();
  });
});

describe("GET /api/v1/public/pay/:shareToken", () => {
  it("returns the exact contract payload with partial approved payment, UPI URI and QR", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await addPayment({ proformaId: issued.body.id, amount: "4000.00", status: "APPROVED" });

    const res = await request(app).get(
      `${API}/public/pay/${issued.body.shareToken}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(
      [
        "companyName",
        "piNo",
        "customerName",
        "total",
        "approvedPaid",
        "amountDue",
        "paidStatus",
        "status",
        "upiUri",
        "qrDataUrl",
        "canClaim",
        "claimPending",
        "updatedAt",
      ].sort(),
    );
    expect(res.body).toMatchObject({
      companyName: "Excel Abrasives Pvt. Ltd.",
      piNo: issued.body.piNo,
      customerName,
      total: "10000.00",
      approvedPaid: "4000.00",
      amountDue: "6000.00",
      paidStatus: "PARTLY_PAID",
      status: "ISSUED",
      upiUri: `upi://pay?pa=excel%40okaxis&pn=Excel%20Abrasives&am=6000.00&cu=INR&tn=${encodeURIComponent(issued.body.piNo)}`,
      canClaim: true,
      claimPending: false,
    });
    expect(String(res.body.qrDataUrl)).toMatch(/^data:image\/png;base64,/);
    expect(new Date(res.body.updatedAt).toISOString()).toBe(res.body.updatedAt);
  });

  it("returns 404 for an unknown token", async () => {
    const res = await request(app).get(`${API}/public/pay/not-a-real-token`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("CANCELLED PI returns status CANCELLED and canClaim false", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const cancelled = await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/cancel`),
      exec1Cookie,
    ).send({ reason: "Client cancelled" });
    expect(cancelled.status).toBe(200);

    const res = await request(app).get(`${API}/public/pay/${issued.body.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CANCELLED");
    expect(res.body.canClaim).toBe(false);
    expect(res.body.claimPending).toBe(false);
    expect(res.body.upiUri).toBeNull();
    expect(res.body.qrDataUrl).toBeNull();
  });

  it("fully paid PI has amountDue 0.00 and canClaim false", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await addPayment({ proformaId: issued.body.id, amount: "10000.00", status: "APPROVED" });

    const res = await request(app).get(`${API}/public/pay/${issued.body.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body.amountDue).toBe("0.00");
    expect(res.body.approvedPaid).toBe("10000.00");
    expect(res.body.paidStatus).toBe("FULLY_PAID");
    expect(res.body.canClaim).toBe(false);
    expect(res.body.upiUri).toBeNull();
    expect(res.body.qrDataUrl).toBeNull();
  });

  it("pending CLAIMED payment sets claimPending true and canClaim false", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await addPayment({ proformaId: issued.body.id, amount: "10000.00", status: "CLAIMED" });

    const res = await request(app).get(`${API}/public/pay/${issued.body.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body.claimPending).toBe(true);
    expect(res.body.canClaim).toBe(false);
    expect(res.body.approvedPaid).toBe("0.00");
    expect(res.body.paidStatus).toBe("UNPAID");
  });

  it("returns null upiUri and qrDataUrl when UPI VPA is not configured", async () => {
    const row = await prisma.setting.findUniqueOrThrow({ where: { key: "payment" } });
    await prisma.setting.update({
      where: { key: "payment" },
      data: { value: { upiVpa: "", payeeName: "" } as Prisma.InputJsonValue },
    });
    try {
      const issued = await createIssuedProforma(exec1Cookie);
      const res = await request(app).get(`${API}/public/pay/${issued.body.shareToken}`);
      expect(res.status).toBe(200);
      expect(res.body.upiUri).toBeNull();
      expect(res.body.qrDataUrl).toBeNull();
    } finally {
      await prisma.setting.update({
        where: { key: "payment" },
        data: { value: row.value as Prisma.InputJsonValue },
      });
    }
  });
});

describe("POST /api/v1/public/pay/:shareToken/claims", () => {
  it("creates a CLAIMED CUSTOMER_LINK payment for amountDue and audits payment.claimed", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const proformaId = issued.body.id as string;
    const token = issued.body.shareToken as string;

    const res = await request(app)
      .post(`${API}/public/pay/${token}/claims`)
      .send({ name: "  Asha Buyer ", reference: " UTR123456 " });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      message: "Payment reported — awaiting confirmation from Excel Abrasives",
    });

    const payment = await prisma.payment.findFirstOrThrow({ where: { proformaId } });
    expect(payment.amount.toFixed(2)).toBe("10000.00");
    expect(payment.mode).toBe("UPI");
    expect(payment.source).toBe("CUSTOMER_LINK");
    expect(payment.status).toBe("CLAIMED");
    expect(payment.reference).toBe("UTR123456");
    expect(payment.createdBy).toBeNull();
    expect(payment.paidOn.toISOString().slice(0, 10)).toBe(istToday());

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "payment.claimed", entityId: payment.id },
    });
    expect(auditRow.actorId).toBeNull();
    expect(auditRow.actorName).toBe("Asha Buyer");
    expect(auditRow.actorRole).toBeNull();
    expect(auditRow.entityType).toBe("payment");
    expect(auditRow.meta).toEqual({
      proformaId,
      amount: "10000.00",
      source: "CUSTOMER_LINK",
    });
  });

  it("defaults actorName to 'Customer link' and stores empty name/reference as null", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const res = await request(app)
      .post(`${API}/public/pay/${issued.body.shareToken}/claims`)
      .send({ name: "", reference: "" });
    expect(res.status).toBe(201);

    const payment = await prisma.payment.findFirstOrThrow({
      where: { proformaId: issued.body.id },
    });
    expect(payment.reference).toBeNull();
    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "payment.claimed", entityId: payment.id },
    });
    expect(auditRow.actorName).toBe("Customer link");
  });

  it("rejects a second claim with 409 CONFLICT while one is pending", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const token = issued.body.shareToken as string;
    const first = await request(app).post(`${API}/public/pay/${token}/claims`).send({});
    expect(first.status).toBe(201);

    const second = await request(app).post(`${API}/public/pay/${token}/claims`).send({});
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("CONFLICT");
    expect(await prisma.payment.count({ where: { proformaId: issued.body.id } })).toBe(1);
  });

  it("rejects claims on a fully paid PI (nothing due) with 409 CONFLICT", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await addPayment({ proformaId: issued.body.id, amount: "10000.00", status: "APPROVED" });

    const res = await request(app)
      .post(`${API}/public/pay/${issued.body.shareToken}/claims`)
      .send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("rejects claims on a cancelled PI with 409 CONFLICT", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/cancel`),
      exec1Cookie,
    ).send({});
    const res = await request(app)
      .post(`${API}/public/pay/${issued.body.shareToken}/claims`)
      .send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("rejects unknown fields with 400 VALIDATION_ERROR", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const res = await request(app)
      .post(`${API}/public/pay/${issued.body.shareToken}/claims`)
      .send({ name: "Buyer", website: "https://spam.example" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("Turnstile: missing or failed token is 400 VALIDATION_ERROR details.turnstileToken", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const token = issued.body.shareToken as string;
    const rejectApp = createApp({ rateLimits: "off", turnstileVerify: async () => false });

    const missing = await request(rejectApp)
      .post(`${API}/public/pay/${token}/claims`)
      .send({ name: "Buyer" });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    expect(missing.body.error.details.turnstileToken).toBe("Verification failed");

    const failed = await request(rejectApp)
      .post(`${API}/public/pay/${token}/claims`)
      .send({ name: "Buyer", turnstileToken: "bad-token" });
    expect(failed.status).toBe(400);
    expect(failed.body.error.details.turnstileToken).toBe("Verification failed");
    expect(await prisma.payment.count({ where: { proformaId: issued.body.id } })).toBe(0);

    const acceptApp = createApp({
      rateLimits: "off",
      turnstileVerify: async (tok) => tok === "good-token",
    });
    const ok = await request(acceptApp)
      .post(`${API}/public/pay/${token}/claims`)
      .send({ name: "Buyer", turnstileToken: "good-token" });
    expect(ok.status).toBe(201);
  });
});

describe("public pay rate limiters", () => {
  it("payPerMin=2: third public pay GET from same IP is 429 RATE_LIMITED", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const limitedApp = createApp({
      rateLimits: { payPerMin: 2, globalPerMin: 1000 },
    });
    const url = `${API}/public/pay/${issued.body.shareToken}`;
    expect((await request(limitedApp).get(url)).status).toBe(200);
    expect((await request(limitedApp).get(url)).status).toBe(200);
    const third = await request(limitedApp).get(url);
    expect(third.status).toBe(429);
    expect(third.headers["cache-control"]).toBe("no-store");
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
  });

  it("claimsPerHour=1: second claim from same IP is 429 RATE_LIMITED", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const limitedApp = createApp({
      rateLimits: { claimsPerHour: 1, globalPerMin: 1000 },
    });
    const url = `${API}/public/pay/${issued.body.shareToken}/claims`;
    const first = await request(limitedApp).post(url).send({});
    expect(first.status).toBe(201);
    const second = await request(limitedApp).post(url).send({});
    expect(second.status).toBe(429);
    expect(second.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many payment reports. Try again later." },
    });
  });

  it("payPerMin=2: third public PI data GET from same IP is 429 RATE_LIMITED", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const limitedApp = createApp({
      rateLimits: { payPerMin: 2, globalPerMin: 1000 },
    });
    const url = `${API}/public/pay/${issued.body.shareToken}/pi`;
    expect((await request(limitedApp).get(url)).status).toBe(200);
    expect((await request(limitedApp).get(url)).status).toBe(200);
    const third = await request(limitedApp).get(url);
    expect(third.status).toBe(429);
    expect(third.headers["cache-control"]).toBe("no-store");
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." },
    });
  });
});

describe("GET /api/v1/public/pay/:shareToken/pi", () => {
  it("returns the exact 13-key PI data shape with formatted values and no-store", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const token = issued.body.shareToken as string;

    const res = await request(app).get(`${API}/public/pay/${token}/pi`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(
      [
        "company",
        "piNo",
        "revisionNo",
        "issuedAt",
        "status",
        "customer",
        "items",
        "subtotal",
        "discountTotal",
        "taxTotal",
        "total",
        "notes",
        "terms",
      ].sort(),
    );
    expect(res.body).toEqual({
      company: {
        name: "Excel Abrasives Pvt. Ltd.",
        legalName: "Excel Abrasives Private Limited",
        address: "",
        phone: "",
        email: "",
        gstin: "",
      },
      piNo: issued.body.piNo,
      revisionNo: 0,
      issuedAt: issued.body.issuedAt,
      status: "ISSUED",
      customer: {
        name: customerName,
        contactPerson: "Ravi Kumar",
        mobile: "9876500001",
        email: "buyer@example.test",
        billingAddress: "12 Industrial Area, Faridabad",
        gstin: "06ABCDE1234F1Z5",
        stateCode: "06",
      },
      items: [
        {
          itemName: "Single Pass Honing Tool",
          spec: { size: "200x25x31.75" },
          qty: "1.000",
          unit: "PCS",
          rate: "10000.00",
          taxPct: "0.00",
          lineTotal: "10000.00",
        },
      ],
      subtotal: "10000.00",
      discountTotal: "0.00",
      taxTotal: "0.00",
      total: "10000.00",
      notes: "Pay early",
      terms: "Net 15",
    });
  });

  it("returns 404 for an unknown token", async () => {
    const res = await request(app).get(`${API}/public/pay/unknown-token/pi`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 404 for a cancelled PI", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/cancel`),
      exec1Cookie,
    ).send({ reason: "Client cancelled" });
    const res = await request(app).get(
      `${API}/public/pay/${issued.body.shareToken}/pi`,
    );
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("POST /api/v1/proformas/:id/shares", () => {
  it("WHATSAPP with shareSheet true: 201 Share, meta { shareSheet: true }, audit pi.shared", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const id = issued.body.id as string;

    const res = await withCookie(
      request(app).post(`${API}/proformas/${id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "+919990000001", shareSheet: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      channel: "WHATSAPP",
      recipient: "+919990000001",
      sentBy: { id: exec1Id, name: exec1Name },
      meta: { shareSheet: true },
    });
    expect(typeof res.body.id).toBe("string");
    expect(new Date(res.body.sentAt).toISOString()).toBe(res.body.sentAt);
    expect(sendProformaEmailMock).not.toHaveBeenCalled();

    const share = await prisma.share.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(share.proformaId).toBe(id);
    expect(share.meta).toEqual({ shareSheet: true });
    expect(share.sentBy).toBe(exec1Id);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "pi.shared", entityId: id },
    });
    expect(auditRow.actorId).toBe(exec1Id);
    expect(auditRow.entityType).toBe("proforma");
    expect(auditRow.meta).toEqual({
      channel: "WHATSAPP",
      recipient: "+919990000001",
    });

    // ProformaDetail includes the new share.
    const detail = await withCookie(
      request(app).get(`${API}/proformas/${id}`),
      exec1Cookie,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.shares).toEqual([
      {
        id: res.body.id,
        channel: "WHATSAPP",
        recipient: "+919990000001",
        sentBy: { id: exec1Id, name: exec1Name },
        sentAt: res.body.sentAt,
        meta: { shareSheet: true },
      },
    ]);
  });

  it("WHATSAPP without shareSheet records meta {}", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const res = await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "+919990000002" });
    expect(res.status).toBe(201);
    expect(res.body.meta).toEqual({});
    const share = await prisma.share.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(share.meta).toEqual({});
  });

  it("EMAIL mocked success: sends QR attachment only (no PDF) with pay link, meta { emailSent: true }", async () => {
    sendProformaEmailMock.mockReset();
    sendProformaEmailMock.mockResolvedValue({ sent: true });
    const issued = await createIssuedProforma(exec1Cookie);
    const id = issued.body.id as string;

    const res = await withCookie(
      request(app).post(`${API}/proformas/${id}/shares`),
      exec1Cookie,
    ).send({ channel: "EMAIL", recipient: "buyer@example.com" });
    expect(res.status).toBe(201);
    expect(res.body.meta).toEqual({ emailSent: true });
    expect(sendProformaEmailMock).toHaveBeenCalledTimes(1);

    const input = sendProformaEmailMock.mock.calls[0]![0] as ProformaEmailInput;
    expect(input.piNo).toBe(issued.body.piNo);
    expect(input.companyName).toBe("Excel Abrasives Pvt. Ltd.");
    expect(input.customerName).toBe(customerName);
    expect(input.customerEmail).toBe("buyer@example.com");
    expect(input.total).toBe("10000.00");
    expect(input.amountDue).toBe("10000.00");
    expect(input.shareUrl).toBe(
      `${config.APP_ORIGIN}/pay/${issued.body.shareToken}`,
    );
    expect(input.notes).toBe("Pay early");
    expect(input.attachments).toHaveLength(1);
    const [qrAttachment] = input.attachments!;
    const expectedQrName = `${String(issued.body.piNo).replaceAll("/", "-")}-upi-qr.png`;
    expect(qrAttachment!.filename).toBe(expectedQrName);
    expect(qrAttachment!.filename).not.toContain("/");
    expect(qrAttachment!.filename).not.toMatch(/\.pdf$/);
    expect(Array.from(qrAttachment!.content.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const share = await prisma.share.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(share.meta).toEqual({ emailSent: true });
  });

  it("EMAIL with empty UPI VPA sends no attachments, meta { emailSent: true }", async () => {
    sendProformaEmailMock.mockReset();
    sendProformaEmailMock.mockResolvedValue({ sent: true });
    const row = await prisma.setting.findUniqueOrThrow({ where: { key: "payment" } });
    await prisma.setting.update({
      where: { key: "payment" },
      data: { value: { upiVpa: "", payeeName: "" } as Prisma.InputJsonValue },
    });
    try {
      const issued = await createIssuedProforma(exec1Cookie);
      const res = await withCookie(
        request(app).post(`${API}/proformas/${issued.body.id}/shares`),
        exec1Cookie,
      ).send({ channel: "EMAIL", recipient: "buyer@example.com" });
      expect(res.status).toBe(201);
      expect(res.body.meta).toEqual({ emailSent: true });
      expect(sendProformaEmailMock).toHaveBeenCalledTimes(1);
      const input = sendProformaEmailMock.mock.calls[0]![0] as ProformaEmailInput;
      expect(input.attachments ?? []).toHaveLength(0);
    } finally {
      await prisma.setting.update({
        where: { key: "payment" },
        data: { value: row.value as Prisma.InputJsonValue },
      });
    }
  });

  it("EMAIL mocked skip/failure still records the share with meta { emailSent: false }", async () => {
    sendProformaEmailMock.mockReset();
    sendProformaEmailMock.mockResolvedValue({ sent: false });
    const issued = await createIssuedProforma(exec1Cookie);
    const res = await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/shares`),
      exec1Cookie,
    ).send({ channel: "EMAIL", recipient: "buyer@example.com" });
    expect(res.status).toBe(201);
    expect(res.body.meta).toEqual({ emailSent: false });
    const share = await prisma.share.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(share.meta).toEqual({ emailSent: false });
  });

  it("DRAFT share returns 409 CONFLICT", async () => {
    const draft = await createDraftProforma(exec1Cookie);
    expect(draft.status).toBe(201);
    const res = await withCookie(
      request(app).post(`${API}/proformas/${draft.body.id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "+919990000003" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("CANCELLED share returns 409 CONFLICT", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/cancel`),
      exec1Cookie,
    ).send({});
    const res = await withCookie(
      request(app).post(`${API}/proformas/${issued.body.id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "+919990000004" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("out-of-scope exec gets 404; unknown field and empty recipient get 400", async () => {
    const issued = await createIssuedProforma(exec1Cookie);
    const id = issued.body.id as string;

    const outOfScope = await withCookie(
      request(app).post(`${API}/proformas/${id}/shares`),
      exec2Cookie,
    ).send({ channel: "WHATSAPP", recipient: "+919990000005" });
    expect(outOfScope.status).toBe(404);
    expect(outOfScope.body.error.code).toBe("NOT_FOUND");

    const unknownField = await withCookie(
      request(app).post(`${API}/proformas/${id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "x", extra: true });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe("VALIDATION_ERROR");

    const emptyRecipient = await withCookie(
      request(app).post(`${API}/proformas/${id}/shares`),
      exec1Cookie,
    ).send({ channel: "WHATSAPP", recipient: "   " });
    expect(emptyRecipient.status).toBe(400);
    expect(emptyRecipient.body.error.code).toBe("VALIDATION_ERROR");
  });
});
