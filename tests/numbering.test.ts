import { describe, expect, it } from "vitest";
import {
  fiscalYearFor,
  formatPiNo,
  piCounterKeyFor,
  piInitialsFor,
  piPrefixFor,
} from "../src/services/numbering.js";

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

  it("derives issuer initials from the creator name", () => {
    expect(piInitialsFor("Test User")).toBe("TU");
    expect(piInitialsFor("Test Sales Exec")).toBe("TSE");
    expect(piInitialsFor("Atherban Das")).toBe("AD");
    expect(piInitialsFor("Raj")).toBe("RA");
    expect(piInitialsFor("A")).toBe("AX");
    expect(piInitialsFor("")).toBe("ZZ");
    expect(piInitialsFor("  mary-jane   watson  ")).toBe("MJW");
    expect(piInitialsFor("One Two Three Four")).toBe("OTT");
  });

  it("formats EA-PI-{initials}-{YYYYMMDD}-{seq} numbers and counter keys", () => {
    expect(formatPiNo("TU", "20261229", 1)).toBe("EA-PI-TU-20261229-0001");
    expect(formatPiNo("TSE", "20261229", 12345)).toBe("EA-PI-TSE-20261229-12345");
    const now = new Date("2026-12-29T09:30:00.000Z"); // 15:00 IST same day
    expect(piPrefixFor("Test User", now)).toBe("EA-PI-TU-20261229");
    expect(piCounterKeyFor("Test User", now)).toBe("TU261229");
    expect(piCounterKeyFor("Test Sales Exec", now)).toHaveLength(9);
  });
});
