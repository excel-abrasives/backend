import { describe, expect, it } from "vitest";
import { AppError } from "../src/lib/errors.js";
import {
  dateIdKeysetBefore,
  decodeDateIdCursor,
  decodeSortIndexCursor,
  encodeDateIdCursor,
  encodeSortIndexCursor,
  paginate,
  sortIndexKeysetAfter,
} from "../src/lib/pagination.js";

describe("pagination helpers", () => {
  it("round-trips date+id cursors with the c and t keys", () => {
    const date = new Date("2026-12-26T08:08:13.385Z");
    const cEncoded = encodeDateIdCursor({ c: date, i: "id-1" });
    expect(JSON.parse(Buffer.from(cEncoded, "base64url").toString("utf8"))).toEqual({
      c: date.toISOString(),
      i: "id-1",
    });
    expect(decodeDateIdCursor(cEncoded)).toEqual({ c: date, i: "id-1" });

    const tEncoded = encodeDateIdCursor({ c: date, i: "id-2" }, "t");
    expect(JSON.parse(Buffer.from(tEncoded, "base64url").toString("utf8"))).toEqual({
      t: date.toISOString(),
      i: "id-2",
    });
    expect(decodeDateIdCursor(tEncoded, "t")).toEqual({ c: date, i: "id-2" });
  });

  it("rejects malformed cursors with the contract 400 error", () => {
    for (const bad of ["bad!", "e30", "eyJjIjoibm90LWEtZGF0ZSIsImkiOiJ4In0"]) {
      try {
        decodeDateIdCursor(bad);
        throw new Error("expected invalid cursor to throw");
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.status).toBe(400);
        expect(appErr.code).toBe("VALIDATION_ERROR");
        expect(appErr.details).toEqual({ cursor: "Invalid cursor" });
      }
    }
    expect(() => decodeSortIndexCursor("eyJzIjoxLjUsImkiOiJ4In0")).toThrow(AppError);
  });

  it("round-trips sortIndex cursors and builds keyset filters", () => {
    const encoded = encodeSortIndexCursor({ s: 4, i: "01ABC" });
    expect(decodeSortIndexCursor(encoded)).toEqual({ s: 4, i: "01ABC" });

    const date = new Date("2026-01-02T03:04:05.000Z");
    expect(dateIdKeysetBefore("createdAt", { c: date, i: "01ABC" })).toEqual({
      OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: "01ABC" } }],
    });
    expect(dateIdKeysetBefore("checkedInAt", { c: date, i: "01ABC" })).toEqual({
      OR: [{ checkedInAt: { lt: date } }, { checkedInAt: date, id: { lt: "01ABC" } }],
    });
    expect(sortIndexKeysetAfter({ s: 4, i: "01ABC" })).toEqual({
      OR: [{ sortIndex: { gt: 4 } }, { sortIndex: 4, id: { gt: "01ABC" } }],
    });
  });

  it("slices take:limit+1 rows into a page and next cursor", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(paginate(rows, 2, (last) => last.id)).toEqual({
      pageRows: [{ id: "a" }, { id: "b" }],
      nextCursor: "b",
    });
    expect(paginate(rows, 3, (last) => last.id)).toEqual({
      pageRows: rows,
      nextCursor: null,
    });
    expect(paginate<{ id: string }>([], 2, (last) => last.id)).toEqual({
      pageRows: [],
      nextCursor: null,
    });
  });
});
