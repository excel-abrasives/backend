import type { Prisma } from "@prisma/client";
import { IST_OFFSET_MS } from "../lib/dates.js";

export interface AllocatedPiNumber {
  fiscalYear: string;
  seq: number;
  piNo: string;
}

/**
 * Indian fiscal year label for a moment in time (IST): April–March.
 * e.g. Dec 2026 → "2026-27"; Feb 2026 → "2025-26".
 * Still stored on the proforma row for reporting; it is no longer part of the
 * printed PI number.
 */
export function fiscalYearFor(now: Date, fyStartMonth = 4): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const startYear = month >= fyStartMonth ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

/**
 * Short name code for the PI issuer: first letter of each word (max 3),
 * e.g. "Test User" → "TU", "Test Sales Exec" → "TSE", "Atherban Das" → "AD".
 * A one-word name contributes its first two letters ("Raj" → "RA"); names with
 * fewer than two usable letters fall back to "ZZ".
 */
export function piInitialsFor(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  let initials = words
    .slice(0, 3)
    .map((word) => word[0]!)
    .join("");
  if (initials.length === 1) initials += words[0]![1] ?? "X";
  if (initials.length < 2) initials = "ZZ";
  return initials.slice(0, 3);
}

function istDateParts(now: Date): { year: number; month: number; day: number } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return { year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate() };
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

/** `EA-PI-{initials}-{YYYYMMDD}` for the issuer at a moment in time (IST). */
export function piPrefixFor(creatorName: string, now: Date = new Date()): string {
  const { year, month, day } = istDateParts(now);
  return `EA-PI-${piInitialsFor(creatorName)}-${year}${pad2(month)}${pad2(day)}`;
}

/**
 * Counter key for one issuer-day: initials + YYMMDD (at most 9 chars, fitting
 * the existing pi_counters PK column). Different issuers sharing initials on
 * the same day share one counter, so numbers stay unique.
 */
export function piCounterKeyFor(creatorName: string, now: Date = new Date()): string {
  const { year, month, day } = istDateParts(now);
  return `${piInitialsFor(creatorName)}${String(year).slice(2)}${pad2(month)}${pad2(day)}`;
}

/** Format a PI number: `EA-PI-{initials}-{YYYYMMDD}-{seq}`. */
export function formatPiNo(initials: string, datePart: string, seq: number): string {
  return `EA-PI-${initials}-${datePart}-${String(seq).padStart(4, "0")}`;
}

/**
 * Allocate the next PI number for the issuer at `now` inside the caller's
 * transaction, e.g. `EA-PI-TU-20261229-0007`. Unique per issuer-day via
 * pi_counters (one row per piCounterKeyFor, atomic upsert + LAST_INSERT_ID),
 * so concurrent issues still get distinct numbers. Legacy fiscal-year rows in
 * pi_counters are inert and never read again.
 */
export async function allocatePiNo(
  tx: Prisma.TransactionClient,
  creatorName: string,
  now: Date = new Date(),
): Promise<AllocatedPiNumber> {
  const { year, month, day } = istDateParts(now);
  const initials = piInitialsFor(creatorName);
  const datePart = `${year}${pad2(month)}${pad2(day)}`;
  const counterKey = piCounterKeyFor(creatorName, now);
  await tx.$executeRaw`
    INSERT INTO pi_counters (fiscal_year, last_no)
    VALUES (${counterKey}, LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)
  `;
  const rows = await tx.$queryRaw<Array<{ seq: bigint | number | string }>>`
    SELECT LAST_INSERT_ID() AS seq
  `;
  const seq = Number(rows[0]?.seq ?? 0);
  if (!Number.isInteger(seq) || seq < 1) {
    throw new Error("Failed to allocate PI sequence number");
  }
  return { fiscalYear: fiscalYearFor(now), seq, piNo: formatPiNo(initials, datePart, seq) };
}
