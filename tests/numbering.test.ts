import { describe, expect, it } from "vitest";
import { fiscalYearFor, formatPiNo } from "../src/services/numbering.js";

describe("PI numbering helpers", () => {
  it("computes Indian fiscal years in IST (April–March)", () => {
    expect(fiscalYearFor(new Date("2026-12-21T10:00:00.000Z"), 4)).toBe("2026-27");
    expect(fiscalYearFor(new Date("2026-03-31T18:29:59.000Z"), 4)).toBe("2025-26");
    // 18:30 UTC on 31 Mar = 00:00 IST on 1 Apr → new FY.
    expect(fiscalYearFor(new Date("2026-03-31T18:30:00.000Z"), 4)).toBe("2026-27");
    expect(fiscalYearFor(new Date("2026-04-01T00:00:00.000Z"), 4)).toBe("2026-27");
    expect(fiscalYearFor(new Date("2026-04-01T00:00:00.000Z"), 1)).toBe("2026-27");
    expect(fiscalYearFor(new Date("2025-12-30T12:00:00.000Z"), 1)).toBe("2025-26");
    // 19:00 UTC on 31 Dec = 00:30 IST on 1 Jan → new FY.
    expect(fiscalYearFor(new Date("2025-12-31T19:00:00.000Z"), 1)).toBe("2026-27");
  });

  it("formats pi_no from template with padding and FY substitution", () => {
    expect(formatPiNo("EA/PI/{FY}/{SEQ}", "2026-27", 1, 4)).toBe("EA/PI/2026-27/0001");
    expect(formatPiNo("EA/PI/{FY}/{SEQ}", "2026-27", 12345, 4)).toBe(
      "EA/PI/2026-27/12345",
    );
    expect(formatPiNo("INV-{FY}-{SEQ}-{SEQ}", "2026-27", 7, 5)).toBe(
      "INV-2026-27-00007-00007",
    );
  });
});
