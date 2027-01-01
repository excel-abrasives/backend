import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import {
  sendEnquiryEmail,
  type EnquiryEmailInput,
  type SmtpTransportOptions,
  type SmtpTransporter,
} from "../src/services/email.js";
import { resetDb } from "./db.js";

const API = "/api/v1/public";

const input: EnquiryEmailInput = {
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  name: "Test Buyer",
  company: "Acme Ltd",
  phone: "9999900000",
  email: "buyer@example.com",
  product: { name: "Honing Tools", slug: "honing-tools" },
  message: "Need a quote for 50 pcs",
  sourcePage: "/products/honing-tools",
  createdAt: new Date("2027-01-01T00:00:00.000Z"),
};

const smtpDeps = {
  smtpHost: "smtp.example.com",
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: "123@excelabrasive.com",
  smtpPass: "test-password",
  from: "Excel Abrasives <123@excelabrasive.com>",
};

interface CapturedMail {
  from: string;
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
}

function fakeTransporter(captured: { mail?: CapturedMail; options?: SmtpTransportOptions }) {
  return (options: SmtpTransportOptions): SmtpTransporter => {
    captured.options = options;
    return {
      sendMail: async (mail) => {
        captured.mail = mail;
        return { messageId: "fake-1" };
      },
    };
  };
}

describe("sendEnquiryEmail (SMTP)", () => {
  it("skips without calling the transporter when there are no recipients", async () => {
    const captured: { mail?: CapturedMail } = {};
    const result = await sendEnquiryEmail(input, {
      ...smtpDeps,
      recipients: [],
      createTransporter: fakeTransporter(captured),
    });
    expect(result).toEqual({ sent: false, skipped: true });
    expect(captured.mail).toBeUndefined();
  });

  it("skips when SMTP is not configured", async () => {
    const captured: { mail?: CapturedMail } = {};
    const result = await sendEnquiryEmail(input, {
      recipients: ["info@example.com"],
      smtpHost: "",
      smtpUser: "",
      smtpPass: "",
      from: "",
      createTransporter: fakeTransporter(captured),
    });
    expect(result).toEqual({ sent: false, skipped: true });
    expect(captured.mail).toBeUndefined();
  });

  it("sends to recipients with reply-to, subject and body content", async () => {
    const captured: { mail?: CapturedMail; options?: SmtpTransportOptions } = {};
    const result = await sendEnquiryEmail(input, {
      ...smtpDeps,
      recipients: ["info@example.com", "sales@example.com"],
      createTransporter: fakeTransporter(captured),
    });
    expect(result).toEqual({ sent: true, skipped: false });
    expect(captured.options).toMatchObject({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: "123@excelabrasive.com", pass: "test-password" },
    });
    expect(captured.mail?.from).toBe("Excel Abrasives <123@excelabrasive.com>");
    expect(captured.mail?.to).toEqual(["info@example.com", "sales@example.com"]);
    expect(captured.mail?.replyTo).toBe("buyer@example.com");
    expect(captured.mail?.subject).toContain("Test Buyer");
    expect(captured.mail?.text).toContain("9999900000");
    expect(captured.mail?.text).toContain("Need a quote for 50 pcs");
    expect(captured.mail?.text).toContain("Honing Tools");
  });

  it("never throws when the transporter fails", async () => {
    const result = await sendEnquiryEmail(input, {
      ...smtpDeps,
      recipients: ["info@example.com"],
      createTransporter: () => ({
        sendMail: async () => {
          throw new Error("SMTP connection refused");
        },
      }),
    });
    expect(result).toEqual({ sent: false, skipped: false });
  });
});

describe("POST /public/enquiries alert wiring", () => {
  beforeAll(async () => {
    await resetDb();
    await prisma.setting.upsert({
      where: { key: "enquiryRecipients" },
      create: { key: "enquiryRecipients", value: ["alerts@example.com"] },
      update: { value: ["alerts@example.com"] },
    });
  });

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: "enquiryRecipients" } });
  });

  it("calls the alert sender with settings recipients and still returns 201", async () => {
    const calls: Array<{ input: EnquiryEmailInput; recipients?: string[] }> = [];
    const app = createApp({
      rateLimits: "off",
      sendEnquiryEmail: async (inp, deps) => {
        calls.push({ input: inp, recipients: deps?.recipients });
        return { sent: true, skipped: false };
      },
    });
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Alert Buyer",
      phone: "9999900001",
      email: "alertbuyer@example.com",
      message: "Please call me",
    });
    expect(res.status).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.recipients).toEqual(["alerts@example.com"]);
    expect(calls[0]?.input.name).toBe("Alert Buyer");
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.status).toBe("NEW");
  });

  it("still returns 201 when the alert sender throws", async () => {
    const app = createApp({
      rateLimits: "off",
      sendEnquiryEmail: async () => {
        throw new Error("boom");
      },
    });
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Fault Buyer",
      phone: "9999900002",
      message: "Still stored",
    });
    expect(res.status).toBe(201);
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.name).toBe("Fault Buyer");
  });
});
