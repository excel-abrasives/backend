import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db.js";
import { resetDb } from "./db.js";
import {
  DEFAULT_ENQUIRY_RECIPIENTS,
  parseEnquiryRecipients,
  sanitizeSubjectText,
  sendEnquiryEmail,
  sendProformaEmail,
  type EmailLogger,
  type EnquiryEmailInput,
} from "../src/services/email.js";

function sampleInput(overrides: Partial<EnquiryEmailInput> = {}): EnquiryEmailInput {
  return {
    id: "01JTESTENQUIRY0000000000001",
    name: "Test Buyer",
    company: "Acme Ltd",
    phone: "9999900000",
    email: "buyer@example.com",
    product: { name: "Precision Honing Tools", slug: "honing-tools" },
    message: "Need a quote for 50 pcs",
    sourcePage: "/products/honing-tools",
    createdAt: new Date("2026-12-17T09:30:00.000Z"),
    ...overrides,
  };
}

function captureLogger(): { log: EmailLogger; infos: Array<[object, string | undefined]>; errors: Array<[object, string | undefined]> } {
  const infos: Array<[object, string | undefined]> = [];
  const errors: Array<[object, string | undefined]> = [];
  return {
    log: {
      info: (obj, msg) => infos.push([obj, msg]),
      error: (obj, msg) => errors.push([obj, msg]),
    },
    infos,
    errors,
  };
}

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("parseEnquiryRecipients", () => {
  it("uses default recipients for missing/invalid/empty values", () => {
    expect(parseEnquiryRecipients(undefined)).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
    expect(parseEnquiryRecipients(null)).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
    expect(parseEnquiryRecipients("not-json")).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
    expect(parseEnquiryRecipients([])).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
    expect(parseEnquiryRecipients(["  ", ""])).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
    expect(parseEnquiryRecipients({ a: 1 })).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);
  });

  it("returns trimmed non-empty recipients", () => {
    expect(parseEnquiryRecipients([" ops@example.com ", "sales@example.com"])).toEqual([
      "ops@example.com",
      "sales@example.com",
    ]);
    expect(parseEnquiryRecipients('["json@example.com"]')).toEqual(["json@example.com"]);
  });
});

describe("sendEnquiryEmail", () => {
  it("POSTs to Resend with auth, recipients and full enquiry text", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));
    const { log, infos, errors } = captureLogger();
    await sendEnquiryEmail(sampleInput(), {
      fetch: fetchMock as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      recipients: ["ops@example.com", "sales@example.com"],
      log,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.from).toBe("Excel Abrasives <sales@excelabrasive.com>");
    expect(body.to).toEqual(["ops@example.com", "sales@example.com"]);
    expect(body.reply_to).toBe("buyer@example.com");
    expect(typeof body.subject).toBe("string");
    const text = String(body.text);
    expect(text).toContain("01JTESTENQUIRY0000000000001");
    expect(text).toContain("Test Buyer");
    expect(text).toContain("Acme Ltd");
    expect(text).toContain("9999900000");
    expect(text).toContain("buyer@example.com");
    expect(text).toContain("Precision Honing Tools");
    expect(text).toContain("honing-tools");
    expect(text).toContain("Need a quote for 50 pcs");
    expect(text).toContain("/products/honing-tools");
    expect(text).toContain("2026-12-17T09:30:00.000Z");
    expect(errors).toHaveLength(0);
    expect(infos.length).toBeGreaterThan(0);
  });

  it("omits reply_to when the customer email is absent", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "email_2" }), { status: 200 }));
    const { log } = captureLogger();
    await sendEnquiryEmail(sampleInput({ email: null, product: null }), {
      fetch: fetchMock as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      recipients: ["sales@example.com"],
      log,
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.reply_to).toBeUndefined();
    expect(String(body.text)).toContain("Product: -");
  });

  it("swallows Resend API failures and logs an error", async () => {
    const fetchMock = vi.fn(async () => new Response("bad request", { status: 422 }));
    const { log, errors } = captureLogger();
    await expect(
      sendEnquiryEmail(sampleInput(), {
        fetch: fetchMock as unknown as typeof fetch,
        apiKey: "re_test_key",
        mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
        recipients: ["sales@example.com"],
        log,
      }),
    ).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  it("swallows network errors and logs an error", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    const { log, errors } = captureLogger();
    await expect(
      sendEnquiryEmail(sampleInput(), {
        fetch: fetchMock as unknown as typeof fetch,
        apiKey: "re_test_key",
        mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
        recipients: ["sales@example.com"],
        log,
      }),
    ).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  it("skips with an info log when Resend is not configured", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const { log, infos } = captureLogger();
    await sendEnquiryEmail(sampleInput(), {
      fetch: fetchMock as unknown as typeof fetch,
      apiKey: "",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      recipients: ["sales@example.com"],
      log,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(infos).toHaveLength(1);
    expect(infos[0]![1]).toBe("enquiry email skipped: Resend not configured");
    expect(infos[0]![0]).toMatchObject({ enquiryId: "01JTESTENQUIRY0000000000001" });
  });

  it("uses default recipients when settings.enquiryRecipients is missing or invalid", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "email_3" }), { status: 200 }));
    const { log } = captureLogger();
    await sendEnquiryEmail(sampleInput(), {
      fetch: fetchMock as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      log,
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as { to: string[] }).to).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);

    await prisma.setting.create({ data: { key: "enquiryRecipients", value: [] } });
    const fetchMock2 = vi.fn(async () => new Response(JSON.stringify({ id: "email_4" }), { status: 200 }));
    await sendEnquiryEmail(sampleInput(), {
      fetch: fetchMock2 as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      log,
    });
    const [, init2] = fetchMock2.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init2.body)) as { to: string[] }).to).toEqual(DEFAULT_ENQUIRY_RECIPIENTS);

    await prisma.setting.update({
      where: { key: "enquiryRecipients" },
      data: { value: ["ops@example.com"] },
    });
    const fetchMock3 = vi.fn(async () => new Response(JSON.stringify({ id: "email_5" }), { status: 200 }));
    await sendEnquiryEmail(sampleInput(), {
      fetch: fetchMock3 as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel Abrasives <sales@excelabrasive.com>",
      log,
    });
    const [, init3] = fetchMock3.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init3.body)) as { to: string[] }).to).toEqual(["ops@example.com"]);
  });
});

describe("email subject sanitisation", () => {
  it("strips CR/LF and collapses whitespace in interpolated subject parts", () => {
    expect(sanitizeSubjectText("Acme\r\nBcc: evil@example.com")).toBe("Acme Bcc: evil@example.com");
    expect(sanitizeSubjectText("  Line1\nLine2\t  ")).toBe("Line1 Line2");
  });

  it("never puts CR/LF in enquiry or proforma email subjects", async () => {
    const capture: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      capture.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });
    });
    const { log } = captureLogger();

    await sendEnquiryEmail(sampleInput({ name: "Buyer\r\nBcc: x", company: "Acme\nalso" }), {
      fetch: fetchMock as unknown as typeof fetch,
      apiKey: "re_test_key",
      mailFrom: "Excel <sales@excelabrasive.com>",
      recipients: ["sales@example.com"],
      log,
    });
    await sendProformaEmail(
      {
        piNo: "EA/PI/2026-27/0001\r\nX",
        companyName: "Excel\nAbrasives",
        customerName: "Buyer",
        customerEmail: "buyer@example.com",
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

    expect(capture).toHaveLength(2);
    for (const body of capture) {
      const subject = String(body.subject);
      expect(subject).not.toMatch(/[\r\n]/);
    }
    expect(String(capture[0]!.subject)).toContain("Buyer Bcc: x (Acme also)");
    expect(String(capture[1]!.subject)).toBe(
      "Proforma Invoice EA/PI/2026-27/0001 X from Excel Abrasives",
    );
  });
});
