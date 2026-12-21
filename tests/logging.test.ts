import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { Prisma } from "@prisma/client";
import {
  sendDigestEmail,
  sendEnquiryEmail,
  sendProformaEmail,
  type EmailLogger,
} from "../src/services/email.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const EMAIL = "ringlog@test.local";
const PASSWORD = "RingLogPass123!";
let adminId: string;

beforeAll(async () => {
  await resetDb();
  adminId = newId();
  await prisma.user.create({
    data: {
      id: adminId,
      name: "Ring Log",
      email: EMAIL,
      phone: null,
      passwordHash: await hashPassword(PASSWORD),
      role: "ADMIN",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("logging redaction", () => {
  it("redacts cookie, authorization, proxy-authorization, x-cron-secret and set-cookie from request logs", async () => {
    const chunks: string[] = [];
    const stream = {
      write(chunk: string) {
        chunks.push(chunk);
      },
    };
    const loggedApp = createApp({ logStream: stream });

    // Login → response carries Set-Cookie; the log line must not record it.
    const login = await request(loggedApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    expect(cookie).toContain("ea_session=");
    const cookieValue = cookie.split("=")[1]!;

    // Authenticated call with Cookie + Authorization + Proxy-Authorization + X-Cron-Secret.
    const me = await request(loggedApp)
      .get("/api/v1/auth/me")
      .set("Cookie", cookie)
      .set("Authorization", "Bearer sentinel-bearer-token-123")
      .set("Proxy-Authorization", "Basic sentinel-proxy-secret")
      .set("X-Cron-Secret", "sentinel-cron-secret");
    expect(me.status).toBe(200);

    const logText = chunks.join("\n");
    expect(logText.length).toBeGreaterThan(0);

    // Raw secrets never appear.
    expect(logText).not.toContain(cookieValue);
    expect(logText).not.toContain("sentinel-bearer-token-123");
    expect(logText).not.toContain("sentinel-proxy-secret");
    expect(logText).not.toContain("sentinel-cron-secret");
    expect(logText).not.toContain("ea_session=");

    // Redaction markers are present.
    expect(logText).toContain("[redacted]");
    expect(logText).toMatch(/"authorization":"\[redacted\]"/);
    expect(logText).toMatch(/"x-cron-secret":"\[redacted\]"/);
    expect(logText).toMatch(/"proxy-authorization":"\[redacted\]"/);
    expect(logText).toMatch(/"set-cookie":"\[redacted\]"/);
  });
});

describe("P7 hardening: share tokens and email addresses never logged", () => {
  it("masks share tokens in request URL logs", async () => {
    const chunks: string[] = [];
    const stream = {
      write(chunk: string) {
        chunks.push(chunk);
      },
    };
    const loggedApp = createApp({ logStream: stream });
    const token = "secret-share-token-0123456789abcdefghijklmnopqrstuvwxyz";
    const customerId = newId();
    await prisma.customer.create({
      data: {
        id: customerId,
        name: "Logging Customer",
        mobile: "9876500099",
        billingAddress: "Faridabad",
        createdBy: adminId,
      },
    });
    await prisma.proforma.create({
      data: {
        id: newId(),
        piNo: "EA/PI/2026-27/7777",
        fiscalYear: "2026-27",
        customerId,
        status: "ISSUED",
        dispatchRule: "CREDIT",
        subtotal: new Prisma.Decimal("100.00"),
        taxTotal: new Prisma.Decimal(0),
        total: new Prisma.Decimal("100.00"),
        shareToken: token,
        createdBy: adminId,
        issuedAt: new Date(),
      },
    });

    const pay = await request(loggedApp).get(`/api/v1/public/pay/${token}`);
    expect(pay.status).toBe(200);
    const payPage = await request(loggedApp).get(`/pay/${token}`);
    expect(payPage.status).toBe(404);

    const logText = chunks.join("\n");
    expect(logText).not.toContain(token);
    expect(logText).toContain("/api/v1/public/pay/[redacted]");
    expect(logText).toContain("/pay/[redacted]");
  });

  it("email logs contain counts/ids and never recipient addresses", async () => {
    const entries: Array<{ level: "info" | "error"; obj: object; msg?: string }> = [];
    const log: EmailLogger = {
      info: (obj, msg) => entries.push({ level: "info", obj, msg }),
      error: (obj, msg) => entries.push({ level: "error", obj, msg }),
    };
    const fetchMock = async () =>
      new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });

    await sendEnquiryEmail(
      {
        id: "01JLOGTESTENQUIRY0000000001",
        name: "Buyer",
        company: "Acme",
        phone: "9999900000",
        email: "buyer@example.com",
        product: null,
        message: "Hello",
        sourcePage: null,
        createdAt: new Date("2026-12-17T09:30:00.000Z"),
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        apiKey: "re_test_key",
        mailFrom: "Excel <sales@excelabrasive.com>",
        recipients: ["ops@example.com", "sales@example.com"],
        log,
      },
    );
    await sendProformaEmail(
      {
        piNo: "EA/PI/2026-27/0001",
        companyName: "Excel Abrasives",
        customerName: "Buyer",
        customerEmail: "customer@example.com",
        total: "100.00",
        amountDue: "100.00",
        shareUrl: "https://sales.excelabrasive.com/pay/token",
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        apiKey: "re_test_key",
        mailFrom: "Excel <sales@excelabrasive.com>",
        log,
      },
    );
    await sendDigestEmail(
      {
        recipients: ["manager@example.com", "admin@example.com"],
        counts: {
          todayPis: 0,
          awaitingApproval: 0,
          dispatchQueue: 0,
          visitsToday: 0,
          newEnquiries: 0,
          overdue: 0,
        },
        generatedAt: new Date("2026-12-17T09:30:00.000Z"),
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        apiKey: "re_test_key",
        mailFrom: "Excel <sales@excelabrasive.com>",
        log,
      },
    );

    const serialized = JSON.stringify(entries);
    for (const email of [
      "ops@example.com",
      "sales@example.com",
      "customer@example.com",
      "manager@example.com",
      "admin@example.com",
    ]) {
      expect(serialized).not.toContain(email);
    }
    const sentLogs = entries.filter((e) => e.msg?.endsWith("email sent"));
    expect(sentLogs.length).toBe(3);
    expect(sentLogs[0]!.obj).toMatchObject({
      enquiryId: "01JLOGTESTENQUIRY0000000001",
      recipientCount: 2,
    });
    expect(sentLogs[1]!.obj).toMatchObject({ piNo: "EA/PI/2026-27/0001", recipientCount: 1 });
    expect(sentLogs[2]!.obj).toMatchObject({ recipientCount: 2 });
  });
});
