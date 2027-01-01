import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";

export const KNOWN_SETTING_KEYS = [
  "company",
  "contact",
  "socials",
  "analytics",
  "enquiryRecipients",
  "payment",
  "piNumbering",
  "taxDefaults",
] as const;

export type KnownSettingKey = (typeof KNOWN_SETTING_KEYS)[number];

export const DEFAULT_SETTINGS = {
  company: {
    name: "",
    legalName: "",
    tagline: "",
    description: "",
    address: "",
    phone: "",
    email: "",
    gstin: "",
    website: "",
    bankName: "",
    accountName: "",
    accountNumber: "",
    ifsc: "",
    branch: "",
  },
  contact: {
    phone: "",
    whatsapp: "",
    email: "",
    hours: "",
    addressLine1: "",
    addressLine2: "",
    region: "",
    mapQuery: "",
  },
  socials: {} as Record<string, string>,
  analytics: {} as Record<string, unknown>,
  enquiryRecipients: [] as string[],
  payment: {
    upiVpa: "",
    payeeName: "",
  },
  piNumbering: {
    format: "EA/PI/{FY}/{SEQ}",
    fyStartMonth: 4,
    seqPadding: 4,
  },
  taxDefaults: {
    defaultGstPct: 18,
    stateCode: "06",
  },
};

export interface SettingsObject {
  company: typeof DEFAULT_SETTINGS.company;
  contact: typeof DEFAULT_SETTINGS.contact;
  socials: Record<string, string>;
  analytics: Record<string, unknown>;
  enquiryRecipients: string[];
  payment: typeof DEFAULT_SETTINGS.payment & { upiNoteTemplate?: string };
  piNumbering: typeof DEFAULT_SETTINGS.piNumbering;
  taxDefaults: typeof DEFAULT_SETTINGS.taxDefaults;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeKey(key: KnownSettingKey, value: unknown): unknown {
  if (key === "company" || key === "contact" || key === "payment" || key === "piNumbering" || key === "taxDefaults") {
    const defaults = DEFAULT_SETTINGS[key];
    if (!isPlainObject(value)) return { ...defaults };
    return { ...defaults, ...value };
  }
  if (key === "socials") {
    if (!isPlainObject(value)) return {};
    const out: Record<string, string> = {};
    for (const field of ["instagram", "linkedin", "youtube", "facebook"]) {
      if (typeof value[field] === "string") out[field] = value[field];
    }
    return out;
  }
  if (key === "analytics") {
    return isPlainObject(value) ? value : {};
  }
  if (key === "enquiryRecipients") {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (v): v is string =>
        typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()),
    ).map((v) => v.trim());
  }
  return DEFAULT_SETTINGS[key];
}

export function mergeSettings(rows: Array<{ key: string; value: unknown }>): SettingsObject {
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const merged = {} as Record<KnownSettingKey, unknown>;
  for (const key of KNOWN_SETTING_KEYS) {
    merged[key] = mergeKey(key, byKey.get(key));
  }
  return merged as unknown as SettingsObject;
}

export async function getSettings(
  client: Pick<typeof prisma, "setting"> | Prisma.TransactionClient = prisma,
): Promise<SettingsObject> {
  const rows = await client.setting.findMany({
    where: { key: { in: [...KNOWN_SETTING_KEYS] } },
  });
  return mergeSettings(rows);
}
