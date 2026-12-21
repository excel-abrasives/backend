const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's calendar date (YYYY-MM-DD) in IST. */
export function todayIstDateString(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

/** Today's IST calendar date stored as UTC midnight for a `@db.Date` column. */
export function todayIstDate(now: Date = new Date()): Date {
  return new Date(`${todayIstDateString(now)}T00:00:00.000Z`);
}
