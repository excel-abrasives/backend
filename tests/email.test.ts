import { describe, expect, it, vi } from "vitest";
import {
  sanitizeSubjectText,
  sendProformaEmail,
  type EmailLogger,
} from "../src/services/email.js";

function captureLogger(): { log: EmailLogger } {
  return {
    log: {
      info: () => undefined,
      error: () => undefined,
    },
  };
}

describe("email subject sanitisation", () => {
  it("strips CR/LF and collapses whitespace in interpolated subject parts", () => {
    expect(sanitizeSubjectText("Acme\r\nBcc: evil@example.com")).toBe("Acme Bcc: evil@example.com");
    expect(sanitizeSubjectText("  Line1\nLine2\t  ")).toBe("Line1 Line2");
  });

  it("never puts CR/LF in proforma email subjects", async () => {
    const capture: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      capture.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });
    });
    const { log } = captureLogger();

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

    expect(capture).toHaveLength(1);
    const subject = String(capture[0]!.subject);
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe("Proforma Invoice EA/PI/2026-27/0001 X from Excel Abrasives");
  });
});
