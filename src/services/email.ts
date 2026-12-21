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

/** Strip CR/LF and collapse whitespace from values interpolated into email subjects. */
export function sanitizeSubjectText(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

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
  const subjectPart = (value: string) => sanitizeSubjectText(value);
  const subject = `New enquiry: ${subjectPart(input.name)}${
    input.company ? ` (${subjectPart(input.company)})` : ""
  }`.slice(0, 200);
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
    log.info({ enquiryId: input.id, recipientCount: recipients.length }, "enquiry email sent");
  } catch (err) {
    log.error({ err, enquiryId: input.id }, "enquiry email failed");
  }
}

export interface ProformaEmailAttachment {
  filename: string;
  content: Buffer;
}

export interface ProformaEmailInput {
  piNo: string;
  companyName: string;
  customerName: string;
  /** To-address (the share recipient from the request body). */
  customerEmail: string;
  total: string;
  amountDue: string;
  shareUrl: string;
  notes?: string | null;
  attachments?: ProformaEmailAttachment[];
}

export interface ProformaEmailDeps {
  fetch?: typeof globalThis.fetch;
  apiKey?: string;
  mailFrom?: string;
  log?: EmailLogger;
}

export interface ProformaEmailResult {
  sent: boolean;
}

function buildProformaEmailText(input: ProformaEmailInput): string {
  const lines = [
    `Dear ${input.customerName},`,
    "",
    `Please find attached Proforma Invoice ${input.piNo} from ${input.companyName}.`,
    "",
    `PI No: ${input.piNo}`,
    `Total: INR ${input.total}`,
    `Amount due: INR ${input.amountDue}`,
    `Payment link: ${input.shareUrl}`,
  ];
  if (input.notes && input.notes.trim() !== "") {
    lines.push("", "Notes:", input.notes);
  }
  return lines.join("\n");
}

/**
 * Best-effort proforma share email via Resend, with optional QR image attachment.
 * Never throws: missing config logs a skip, network/API failures are logged and swallowed.
 */
export async function sendProformaEmail(
  input: ProformaEmailInput,
  deps: ProformaEmailDeps = {},
): Promise<ProformaEmailResult> {
  const log = deps.log ?? defaultLog;
  const apiKey = (deps.apiKey ?? config.RESEND_API_KEY ?? "").trim();
  const mailFrom = (deps.mailFrom ?? config.MAIL_FROM ?? "").trim();

  if (!apiKey || !mailFrom) {
    log.info({ piNo: input.piNo }, "proforma email skipped: Resend not configured");
    return { sent: false };
  }

  const fetchFn = deps.fetch ?? globalThis.fetch;
  const subject = `Proforma Invoice ${sanitizeSubjectText(input.piNo)} from ${sanitizeSubjectText(input.companyName)}`;
  const text = buildProformaEmailText(input);
  const attachments = (input.attachments ?? []).map((attachment) => ({
    filename: attachment.filename,
    content: attachment.content.toString("base64"),
  }));

  try {
    const res = await fetchFn(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFrom,
        to: [input.customerEmail],
        subject,
        text,
        ...(attachments.length > 0 ? { attachments } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const ok = (res as { ok?: boolean }).ok;
    const status = (res as { status?: number }).status;
    if (ok === false || (typeof status === "number" && (status < 200 || status >= 300))) {
      log.error({ piNo: input.piNo, status }, "proforma email failed");
      return { sent: false };
    }
    log.info({ piNo: input.piNo, recipientCount: 1 }, "proforma email sent");
    return { sent: true };
  } catch (err) {
    log.error({ err, piNo: input.piNo }, "proforma email failed");
    return { sent: false };
  }
}

export interface DigestCounts {
  todayPis: number;
  awaitingApproval: number;
  dispatchQueue: number;
  visitsToday: number;
  newEnquiries: number;
  overdue: number;
}

export interface DigestEmailInput {
  recipients: string[];
  counts: DigestCounts;
  generatedAt: Date;
}

export interface DigestEmailDeps {
  fetch?: typeof globalThis.fetch;
  apiKey?: string;
  mailFrom?: string;
  log?: EmailLogger;
}

export interface DigestEmailResult {
  sent: boolean;
  skipped: boolean;
}

function buildDigestEmailText(input: DigestEmailInput): string {
  const c = input.counts;
  return [
    "Excel Abrasives daily summary",
    "",
    `Generated at (UTC): ${input.generatedAt.toISOString()}`,
    `Today's PIs: ${c.todayPis}`,
    `Awaiting approval: ${c.awaitingApproval}`,
    `Dispatch queue: ${c.dispatchQueue}`,
    `Visits today: ${c.visitsToday}`,
    `New enquiries: ${c.newEnquiries}`,
    `Overdue PIs: ${c.overdue}`,
  ].join("\n");
}

/**
 * Best-effort daily summary email via Resend.
 * Never throws: missing recipients/config logs a skip, network/API failures are logged and swallowed.
 */
export async function sendDigestEmail(
  input: DigestEmailInput,
  deps: DigestEmailDeps = {},
): Promise<DigestEmailResult> {
  const log = deps.log ?? defaultLog;
  if (input.recipients.length === 0) {
    log.info({}, "digest email skipped: no recipients");
    return { sent: false, skipped: true };
  }

  const apiKey = (deps.apiKey ?? config.RESEND_API_KEY ?? "").trim();
  const mailFrom = (deps.mailFrom ?? config.MAIL_FROM ?? "").trim();
  if (!apiKey || !mailFrom) {
    log.info({}, "digest email skipped: Resend not configured");
    return { sent: false, skipped: true };
  }

  const fetchFn = deps.fetch ?? globalThis.fetch;
  const text = buildDigestEmailText(input);
  try {
    const res = await fetchFn(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFrom,
        to: input.recipients,
        subject: "Excel Abrasives daily summary",
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const ok = (res as { ok?: boolean }).ok;
    const status = (res as { status?: number }).status;
    if (ok === false || (typeof status === "number" && (status < 200 || status >= 300))) {
      log.error({ status }, "digest email failed");
      return { sent: false, skipped: false };
    }
    log.info({ recipientCount: input.recipients.length }, "digest email sent");
    return { sent: true, skipped: false };
  } catch (err) {
    log.error({ err }, "digest email failed");
    return { sent: false, skipped: false };
  }
}
