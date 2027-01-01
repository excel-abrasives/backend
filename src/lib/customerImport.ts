import { z } from "zod";
import { isValidMobile, normalizeMobile } from "./mobile.js";

export { isValidMobile, normalizeMobile };

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;

export const TEMPLATE_HEADERS = [
  "Name",
  "Address",
  "GSTIN",
  "PAN",
  "Email",
  "Contact",
  "Sales Executive",
  "Sales Executive Contact",
] as const;

export const IMPORT_FIELDS = [
  "name",
  "billingAddress",
  "gstin",
  "pan",
  "email",
  "mobile",
  "salesExecutiveName",
  "salesExecutiveContact",
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];

const HEADER_ALIASES: Record<ImportField, readonly string[]> = {
  name: ["name", "customer name"],
  billingAddress: ["address", "billing address"],
  gstin: ["gstin", "gst", "gst no", "gstin no"],
  pan: ["pan", "pan no", "pan number"],
  email: ["email", "e-mail", "mail"],
  mobile: ["contact", "mobile", "phone", "contact no", "mobile no", "contact number"],
  salesExecutiveName: [
    "sales executive",
    "sales exec",
    "sales person",
    "sales personnel",
    "assigned to",
  ],
  salesExecutiveContact: [
    "sales executive contact",
    "sales exec contact",
    "sales executive mobile",
    "sales executive phone",
    "sales executive contact no",
    "sales executive contact number",
    "sales exec mobile",
    "sales exec phone",
    "sales person contact",
    "sales person mobile",
    "sales person phone",
    "sales personnel contact",
  ],
};

const ALIAS_TO_FIELD = new Map<string, ImportField>();
for (const field of IMPORT_FIELDS) {
  for (const alias of HEADER_ALIASES[field]) {
    ALIAS_TO_FIELD.set(alias, field);
  }
}

export function normalizeHeaderLabel(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export interface ResolvedHeaderColumns {
  columns: Partial<Record<ImportField, number>>;
  missing: string[];
}

const REQUIRED_COLUMNS: Array<{ label: string; field: ImportField }> = [
  { label: "Name", field: "name" },
  { label: "Address", field: "billingAddress" },
  { label: "Contact", field: "mobile" },
];

/** Resolve template/alias headers to canonical column indexes (0-based). */
export function resolveHeaderColumns(headers: string[]): ResolvedHeaderColumns {
  const columns: Partial<Record<ImportField, number>> = {};
  headers.forEach((raw, index) => {
    const field = ALIAS_TO_FIELD.get(normalizeHeaderLabel(raw));
    if (field !== undefined && columns[field] === undefined) {
      columns[field] = index;
    }
  });
  const missing = REQUIRED_COLUMNS.filter(({ field }) => columns[field] === undefined).map(
    ({ label }) => label,
  );
  return { columns, missing };
}

function numberToText(value: number): string {
  if (!Number.isFinite(value)) return "";
  return String(value);
}

/** Coerce any ExcelJS cell value (string, number, rich text, formula result, hyperlink) to trimmed text. */
export function cellValueToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return numberToText(value).trim();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((part) => cellValueToText(part)).join("").trim();
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      const text = obj.richText
        .map((part) => {
          if (part !== null && typeof part === "object") {
            const textPart = (part as { text?: unknown }).text;
            return typeof textPart === "string" ? textPart : "";
          }
          return "";
        })
        .join("");
      return text.trim();
    }
    if ("result" in obj) return cellValueToText(obj.result).trim();
    if ("text" in obj) return cellValueToText(obj.text).trim();
    if ("error" in obj) return cellValueToText(obj.error).trim();
  }
  return "";
}

/** Parse CSV text (BOM, CRLF, quoted commas/newlines, escaped quotes) into rows of raw fields. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 2;
      else i += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      continue;
    }
    field += ch;
    i += 1;
  }

  if (inQuotes) throw new Error("Unclosed quoted field in CSV");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export interface RawSheetRow {
  row: number;
  cells: string[];
}

export interface SheetImportRow {
  row: number;
  cells: Record<ImportField, string>;
}

export function mapRawRows(
  columns: Partial<Record<ImportField, number>>,
  rawRows: RawSheetRow[],
): SheetImportRow[] {
  const out: SheetImportRow[] = [];
  for (const raw of rawRows) {
    const cells = {} as Record<ImportField, string>;
    let blank = true;
    for (const field of IMPORT_FIELDS) {
      const index = columns[field];
      const value =
        index === undefined ? "" : cellValueToText(raw.cells[index] ?? "").trim();
      cells[field] = value;
      if (value !== "") blank = false;
    }
    if (!blank) out.push({ row: raw.row, cells });
  }
  return out;
}

export interface ImportRowValues {
  name: string;
  billingAddress: string;
  mobile: string;
  email: string;
  gstin: string;
  pan: string;
  salesExecutiveName: string;
  salesExecutiveContact: string;
}

export interface ValidatedImportRow {
  row: number;
  values: ImportRowValues;
  errors: Record<string, string>;
}

const emailSchema = z.string().email();

export function validateImportRow(
  rowNumber: number,
  cells: Record<ImportField, string>,
): ValidatedImportRow {
  const name = cells.name.trim();
  const billingAddress = cells.billingAddress.trim();
  const mobileRaw = cells.mobile.trim();
  const mobile = normalizeMobile(mobileRaw);
  const email = cells.email.trim();
  const gstin = cells.gstin.trim();
  const pan = cells.pan.trim();
  const salesExecutiveName = cells.salesExecutiveName.trim();
  const salesExecutiveContact = cells.salesExecutiveContact.trim();

  const errors: Record<string, string> = {};
  if (name === "") errors.name = "Name is required";
  else if (name.length > 160) errors.name = "Name must be at most 160 characters";

  if (billingAddress === "") errors.billingAddress = "Address is required";
  else if (billingAddress.length > 4000) {
    errors.billingAddress = "Address must be at most 4000 characters";
  }

  if (mobileRaw === "") errors.mobile = "Contact is required";
  else if (!isValidMobile(mobile)) errors.mobile = "Contact must be 3-20 digits";

  if (email !== "") {
    if (email.length > 190) errors.email = "Email must be at most 190 characters";
    else if (!emailSchema.safeParse(email).success) errors.email = "Invalid email";
  }

  if (gstin.length > 20) errors.gstin = "GSTIN must be at most 20 characters";
  if (pan.length > 20) errors.pan = "PAN must be at most 20 characters";

  return {
    row: rowNumber,
    values: {
      name,
      billingAddress,
      mobile,
      email,
      gstin,
      pan,
      salesExecutiveName,
      salesExecutiveContact,
    },
    errors,
  };
}

/** Validate rows in file order, flagging duplicate valid mobiles after their first occurrence. */
export function validateImportRows(rows: SheetImportRow[]): ValidatedImportRow[] {
  const firstRowByMobile = new Map<string, number>();
  return rows.map((item) => {
    const validated = validateImportRow(item.row, item.cells);
    if (isValidMobile(validated.values.mobile)) {
      const firstRow = firstRowByMobile.get(validated.values.mobile);
      if (firstRow !== undefined) {
        validated.errors.mobile = `Duplicate mobile in file (row ${firstRow})`;
      } else {
        firstRowByMobile.set(validated.values.mobile, item.row);
      }
    }
    return validated;
  });
}
