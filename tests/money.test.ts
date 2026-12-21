import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import {
  formatMoney,
  formatMoneyNullable,
  parseDecimalInput,
  roundHalfUp,
  validateDecimalInput,
} from "../src/lib/money.js";
import { AppError } from "../src/lib/errors.js";

describe("money helpers", () => {
  it("formatMoney serialises 2-decimal strings without float arithmetic", () => {
    expect(formatMoney(new Prisma.Decimal("12500"))).toBe("12500.00");
    expect(formatMoney("12500.5")).toBe("12500.50");
    expect(formatMoney(0)).toBe("0.00");
    expect(formatMoney("0.1")).toBe("0.10");
    expect(formatMoney(0.1 + 0.2)).toBe("0.30");
    expect(formatMoney("-25")).toBe("-25.00");
  });

  it("formatMoneyNullable returns null for null/undefined", () => {
    expect(formatMoneyNullable(null)).toBeNull();
    expect(formatMoneyNullable(undefined)).toBeNull();
    expect(formatMoneyNullable("50")).toBe("50.00");
  });

  it("roundHalfUp rounds half away from zero", () => {
    expect(roundHalfUp("1.005", 2).toFixed(2)).toBe("1.01");
    expect(roundHalfUp("2.675", 2).toFixed(2)).toBe("2.68");
    expect(roundHalfUp("-1.005", 2).toFixed(2)).toBe("-1.01");
    expect(roundHalfUp("10.5", 0).toFixed(0)).toBe("11");
  });

  it("parseDecimalInput accepts decimal strings and numbers", () => {
    const fromString = parseDecimalInput(" 12.50 ");
    expect(fromString).toBeInstanceOf(Prisma.Decimal);
    expect(fromString.toFixed(2)).toBe("12.50");

    const fromNumber = parseDecimalInput(7.25, { field: "pct" });
    expect(fromNumber.toFixed(2)).toBe("7.25");
  });

  it("parseDecimalInput rejects non-numeric, NaN/Infinity and excess scale", () => {
    expect(validateDecimalInput("abc").ok).toBe(false);
    expect(validateDecimalInput("").ok).toBe(false);
    expect(validateDecimalInput(null).ok).toBe(false);
    expect(validateDecimalInput(Number.NaN).ok).toBe(false);
    expect(validateDecimalInput(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(validateDecimalInput("1.234", { scale: 2 }).ok).toBe(false);
    expect(validateDecimalInput("1.20", { scale: 2 }).ok).toBe(true);
  });

  it("parseDecimalInput enforces inclusive min/max and throws contract VALIDATION_ERROR", () => {
    expect(parseDecimalInput("0", { min: "0", scale: 2 }).toFixed(2)).toBe("0.00");
    expect(parseDecimalInput("100", { max: "100", scale: 2 }).toFixed(2)).toBe("100.00");

    try {
      parseDecimalInput("100.01", { max: "100", scale: 2, field: "advancePctDefault" });
      throw new Error("expected parseDecimalInput to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.status).toBe(400);
      expect(appErr.code).toBe("VALIDATION_ERROR");
      expect(appErr.details?.advancePctDefault).toBeTruthy();
    }

    expect(validateDecimalInput("-1", { min: "0" }).ok).toBe(false);
  });
});
