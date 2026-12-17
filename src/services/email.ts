import pino from "pino";
import { config } from "../config.js";
import { prisma } from "../db.js";

export const DEFAULT_ENQUIRY_RECIPIENTS = ["sales@excelabrasive.com"];

export interface EmailLogger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface EnquiryEmailInput {
  id: string;
  name: string;
  company: string | null;
  phone: string;
  email: string | null;
  product: { name: string; slug: string } | null;
  message: string;
  sourcePage: string | null;
  createdAt: Date;
}

export interface EnquiryEmailDeps {
  fetch?: typeof globalThis.fetch;
  apiKey?: string;
  mailFrom?: string;
  recipients?: string[];
  log?: EmailLogger;
}

const defaultLog: EmailLogger = pino({
  level: config.isTest ? "silent" : config.LOG_LEVEL,
});

const RESEND_API_URL = "https://api.resend.com/emails";

/** Parse settings.enquiryRecipients; any missing/invalid/empty value falls back to the default. */
export function parseEnquiryRecipients(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      raw = null;
    }
  }
  if (Array.isArray(raw)) {
    const list = raw
      .filter((v): v is string => typeof v === "string" && v.trim() !== "")
      .map((v) => v.trim());
    if (list.length > 0) return list;
  }
  return [...DEFAULT_ENQUIRY_RECIPIENTS];
}

async function resolveRecipients(deps: EnquiryEmailDeps): Promise<string[]> {
  if (deps.recipients !== undefined) return parseEnquiryRecipients(deps.recipients);
  try {
    const row = await prisma.setting.findUnique({ where: { key: "enquiryRecipients" } });
    return parseEnquiryRecipients(row?.value);
  } catch {
    return [...DEFAULT_ENQUIRY_RECIPIENTS];
  }
}

function buildEmailText(input: EnquiryEmailInput): string {
  const lines = [
    "New enquiry from the Excel Abrasives website",
    "",
    `Enquiry ID: ${input.id}`,
    `Name: ${input.name}`,
    `Company: ${input.company ?? "-"}`,
    `Phone: ${input.phone}`,
    `Email: ${input.email ?? "-"}`,
    `Product: ${input.product ? `${input.product.name} (${input.product.slug})` : "-"}`,
    `Source page: ${input.sourcePage ?? "-"}`,
    `Created at (UTC): ${input.createdAt.toISOString()}`,
    "",
    "Message:",
    input.message,
  ];
  return lines.join("\n");
}

/**
 * Best-effort enquiry alert email via Resend.
 * Never throws: missing config logs a skip line, network/API failures are logged and swallowed.
 */
export async function sendEnquiryEmail(
  input: EnquiryEmailInput,
  deps: EnquiryEmailDeps = {},
): Promise<void> {
  const log = deps.log ?? defaultLog;
  const apiKey = (deps.apiKey ?? config.RESEND_API_KEY ?? "").trim();
  const mailFrom = (deps.mailFrom ?? config.MAIL_FROM ?? "").trim();

  if (!apiKey || !mailFrom) {
    log.info({ enquiryId: input.id }, "enquiry email skipped: Resend not configured");
    return;
  }

  const recipients = await resolveRecipients(deps);
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const subject = `New enquiry: ${input.name}${input.company ? ` (${input.company})` : ""}`.slice(0, 200);
  const text = buildEmailText(input);

  try {
    const res = await fetchFn(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFrom,
        to: recipients,
        subject,
        text,
        ...(input.email ? { reply_to: input.email } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const ok = (res as { ok?: boolean }).ok;
    const status = (res as { status?: number }).status;
    if (ok === false || (typeof status === "number" && (status < 200 || status >= 300))) {
      log.error({ enquiryId: input.id, status }, "enquiry email failed");
      return;
    }
    log.info({ enquiryId: input.id, recipients }, "enquiry email sent");
  } catch (err) {
    log.error({ err, enquiryId: input.id }, "enquiry email failed");
  }
}
