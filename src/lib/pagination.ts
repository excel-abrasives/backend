import { decodeCursor, encodeCursor, parseLimit } from "./cursor.js";

export { decodeCursor, encodeCursor, parseLimit };

export interface DateIdCursor {
  c: Date;
  i: string;
}

export interface SortIndexCursor {
  s: number;
  i: string;
}

/** Decode a `{ <key>: ISO date, i: id }` cursor (createdAt sorts use "c", enquiries "t"). */
export function decodeDateIdCursor(raw: string, key: "c" | "t" = "c"): DateIdCursor {
  return decodeCursor(raw, (record) => {
    const dateRaw = record[key];
    if (typeof dateRaw === "string" && typeof record.i === "string" && record.i.length > 0) {
      const date = new Date(dateRaw);
      if (!Number.isNaN(date.getTime())) return { c: date, i: record.i };
    }
    return null;
  });
}

export function encodeDateIdCursor(cursor: DateIdCursor, key: "c" | "t" = "c"): string {
  return encodeCursor({ [key]: cursor.c.toISOString(), i: cursor.i });
}

export function decodeSortIndexCursor(raw: string): SortIndexCursor {
  return decodeCursor(raw, (record) => {
    if (
      typeof record.s === "number" &&
      Number.isInteger(record.s) &&
      typeof record.i === "string" &&
      record.i.length > 0
    ) {
      return { s: record.s, i: record.i };
    }
    return null;
  });
}

export function encodeSortIndexCursor(cursor: SortIndexCursor): string {
  return encodeCursor({ s: cursor.s, i: cursor.i });
}

/** Keyset filter for newest-first lists: rows strictly before (date, id). */
export function dateIdKeysetBefore<T>(field: "createdAt" | "checkedInAt", cursor: DateIdCursor): T {
  const filter = {
    OR: [
      { [field]: { lt: cursor.c } },
      { [field]: cursor.c, id: { lt: cursor.i } },
    ],
  };
  return filter as T;
}

/** Keyset filter for sortIndex-ascending product lists: rows strictly after (sortIndex, id). */
export function sortIndexKeysetAfter<T>(cursor: SortIndexCursor): T {
  const filter = {
    OR: [{ sortIndex: { gt: cursor.s } }, { sortIndex: cursor.s, id: { gt: cursor.i } }],
  };
  return filter as T;
}

/** Slice a `take: limit + 1` result into a page plus its opaque next cursor. */
export function paginate<T>(
  rows: T[],
  limit: number,
  cursorFor: (last: T) => string,
): { pageRows: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return {
    pageRows,
    nextCursor: hasMore && last !== undefined ? cursorFor(last) : null,
  };
}
