import type { Prisma } from "@prisma/client";
import { IST_OFFSET_MS } from "../lib/dates.js";

export interface PiNumberingSettings {
  format: string;
  fyStartMonth: number;
  seqPadding: number;
}

export interface AllocatedPiNumber {
  fiscalYear: string;
  seq: number;
  piNo: string;
}

/**
 * Indian fiscal year label for a moment in time (IST): April–March.
 * e.g. Dec 2026 → "2026-27"; Feb 2026 → "2025-26".
 */
export function fiscalYearFor(now: Date, fyStartMonth = 4): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const startYear = month >= fyStartMonth ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

/** Format a PI number from the configured template. */
export function formatPiNo(
  format: string,
  fiscalYear: string,
  seq: number,
  seqPadding = 4,
): string {
  const seqStr = String(seq).padStart(seqPadding, "0");
  return format.replaceAll("{FY}", fiscalYear).replaceAll("{SEQ}", seqStr);
}

/**
 * Allocate the next sequential PI number for the current fiscal year inside the
 * caller's transaction. Uses MySQL's atomic upsert + LAST_INSERT_ID(expr) so
 * concurrent issues on the same fiscal year get distinct sequential numbers.
 */
export async function allocatePiNo(
  tx: Prisma.TransactionClient,
  numbering: PiNumberingSettings,
  now: Date = new Date(),
): Promise<AllocatedPiNumber> {
  const fiscalYear = fiscalYearFor(now, numbering.fyStartMonth ?? 4);
  // Single atomic statement: inserts last_no=1 for a new FY, or increments the
  // existing row while holding its row lock, and records the allocated value in
  // the connection's LAST_INSERT_ID() slot.
  await tx.$executeRaw`
    INSERT INTO pi_counters (fiscal_year, last_no)
    VALUES (${fiscalYear}, LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)
  `;
  const rows = await tx.$queryRaw<Array<{ seq: bigint | number | string }>>`
    SELECT LAST_INSERT_ID() AS seq
  `;
  const seq = Number(rows[0]?.seq ?? 0);
  if (!Number.isInteger(seq) || seq < 1) {
    throw new Error("Failed to allocate PI sequence number");
  }
  const piNo = formatPiNo(
    numbering.format ?? "EA/PI/{FY}/{SEQ}",
    fiscalYear,
    seq,
    numbering.seqPadding ?? 4,
  );
  return { fiscalYear, seq, piNo };
}
