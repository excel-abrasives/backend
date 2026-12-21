/** RFC-4180-style CSV helpers: CRLF rows, quote fields containing comma/quote/CR/LF. */

export const EXPORT_RESOURCES = [
  "customers",
  "proformas",
  "payments",
  "dispatch",
  "visits",
] as const;

export type ExportResource = (typeof EXPORT_RESOURCES)[number];

export function isExportResource(value: string): value is ExportResource {
  return (EXPORT_RESOURCES as readonly string[]).includes(value);
}

export function escapeCsvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : String(value);
  // Neutralise spreadsheet formula injection before RFC-4180 quoting.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const lines: string[] = [headers.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvField).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
