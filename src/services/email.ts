import nodemailer from "nodemailer";
import pino from "pino";
import { config } from "../config.js";

export interface EmailLogger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

const defaultLog: EmailLogger = pino({
  level: config.isTest ? "silent" : config.LOG_LEVEL,
});

const RESEND_API_URL = "https://api.resend.com/emails";

interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  text: string;
  reply_to?: string;
  attachments?: Array<{ filename: string; content: string }>;
}

type ResendSendResult =
  | { ok: true; status?: number }
  | { ok: false; status?: number; err?: unknown };

async function sendResendEmail(
  fetchFn: typeof globalThis.fetch,
  apiKey: string,
  payload: ResendEmailPayload,
): Promise<ResendSendResult> {
  try {
    const res = await fetchFn(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const ok = (res as { ok?: boolean }).ok;
    const status = (res as { status?: number }).status;
    if (ok === false || (typeof status === "number" && (status < 200 || status >= 300))) {
      return { ok: false, status };
    }
    return { ok: true, status };
  } catch (err) {
    return { ok: false, err };
  }
}

/** Strip CR/LF and collapse whitespace from values interpolated into email subjects. */
export function sanitizeSubjectText(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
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

  const result = await sendResendEmail(fetchFn, apiKey, {
    from: mailFrom,
    to: [input.customerEmail],
    subject,
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  if (!result.ok) {
    if (result.err !== undefined) {
      log.error({ err: result.err, piNo: input.piNo }, "proforma email failed");
    } else {
      log.error({ piNo: input.piNo, status: result.status }, "proforma email failed");
    }
    return { sent: false };
  }
  log.info({ piNo: input.piNo, recipientCount: 1 }, "proforma email sent");
  return { sent: true };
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
  const result = await sendResendEmail(fetchFn, apiKey, {
    from: mailFrom,
    to: input.recipients,
    subject: "Excel Abrasives daily summary",
    text,
  });
  if (!result.ok) {
    if (result.err !== undefined) {
      log.error({ err: result.err }, "digest email failed");
    } else {
      log.error({ status: result.status }, "digest email failed");
    }
    return { sent: false, skipped: false };
  }
  log.info({ recipientCount: input.recipients.length }, "digest email sent");
  return { sent: true, skipped: false };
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

export interface SmtpTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  connectionTimeout: number;
}

export interface SmtpTransporter {
  sendMail(mail: {
    from: string;
    to: string[];
    replyTo?: string;
    subject: string;
    text: string;
  }): Promise<unknown>;
}

export interface EnquiryEmailDeps {
  log?: EmailLogger;
  /** Alert recipients (settings.enquiryRecipients). Empty/missing skips the alert. */
  recipients?: string[];
  from?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPass?: string;
  createTransporter?: (options: SmtpTransportOptions) => SmtpTransporter;
}

export interface EnquiryEmailResult {
  sent: boolean;
  skipped: boolean;
}

function buildEnquiryEmailText(input: EnquiryEmailInput): string {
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
 * Best-effort new-enquiry alert via SMTP (Nodemailer; any mailbox SMTP server).
 * Never throws: missing recipients/config logs a skip, send failures are logged and swallowed —
 * the enquiry itself is already stored and must never fail because of this alert.
 */
export async function sendEnquiryEmail(
  input: EnquiryEmailInput,
  deps: EnquiryEmailDeps = {},
): Promise<EnquiryEmailResult> {
  const log = deps.log ?? defaultLog;
  const recipients = (deps.recipients ?? []).filter((v) => v.trim() !== "");
  if (recipients.length === 0) {
    log.info({ enquiryId: input.id }, "enquiry email skipped: no recipients");
    return { sent: false, skipped: true };
  }

  const host = (deps.smtpHost ?? config.SMTP_HOST ?? "").trim();
  const user = (deps.smtpUser ?? config.SMTP_USER ?? "").trim();
  const pass = deps.smtpPass ?? config.SMTP_PASS ?? "";
  const mailFrom = (config.MAIL_FROM ?? "").trim();
  // SMTP servers require From to match the authenticated mailbox; MAIL_FROM (the
  // Resend identity) is only used when it already names that mailbox (display name kept).
  const from =
    (deps.from ?? "").trim() ||
    (mailFrom && user && mailFrom.includes(user) ? mailFrom : "") ||
    user ||
    mailFrom;
  if (!host || !user || !pass || !from) {
    log.info({ enquiryId: input.id }, "enquiry email skipped: SMTP not configured");
    return { sent: false, skipped: true };
  }

  const port = deps.smtpPort ?? config.SMTP_PORT;
  const secure = deps.smtpSecure ?? config.SMTP_SECURE;
  const createTransporter =
    deps.createTransporter ??
    ((options: SmtpTransportOptions) =>
      nodemailer.createTransport(options) as unknown as SmtpTransporter);

  const subject = `New enquiry: ${sanitizeSubjectText(input.name)}${
    input.company ? ` (${sanitizeSubjectText(input.company)})` : ""
  }`.slice(0, 200);

  try {
    const transporter = createTransporter({
      host,
      port,
      secure,
      requireTLS: !secure,
      auth: { user, pass },
      connectionTimeout: 10_000,
    });
    await transporter.sendMail({
      from,
      to: recipients,
      ...(input.email ? { replyTo: input.email } : {}),
      subject,
      text: buildEnquiryEmailText(input),
    });
  } catch (err) {
    log.error({ err, enquiryId: input.id }, "enquiry email failed");
    return { sent: false, skipped: false };
  }
  log.info({ enquiryId: input.id, recipientCount: recipients.length }, "enquiry email sent");
  return { sent: true, skipped: false };
}
