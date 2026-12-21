import { Prisma } from "@prisma/client";
import { validationError } from "./errors.js";

export type DecimalInput = Prisma.Decimal | string | number;

export interface DecimalInputOptions {
  min?: DecimalInput;
  max?: DecimalInput;
  scale?: number;
  /** Field name used in the validationError details key (defaults to "value"). */
  field?: string;
}

export type DecimalCheckResult =
  | { ok: true; value: Prisma.Decimal }
  | { ok: false; message: string };

const PLAIN_DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

function toDecimal(value: DecimalInput): Prisma.Decimal {
  if (Prisma.Decimal.isDecimal(value)) return value;
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("Invalid decimal value");
  }
  return new Prisma.Decimal(value);
}

/**
 * Validate a decimal input (string or number) without using JS float arithmetic.
 * Rejects non-numeric values, NaN/Infinity, more fractional digits than `scale`,
 * and values outside the inclusive `min`/`max` bounds.
 */
export function validateDecimalInput(
  raw: unknown,
  options: DecimalInputOptions = {},
): DecimalCheckResult {
  let str: string;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { ok: false, message: "Must be a finite number" };
    str = String(raw);
    if (/[eE]/.test(str)) {
      try {
        str = new Prisma.Decimal(raw).toFixed();
      } catch {
        return { ok: false, message: "Must be a valid decimal number" };
      }
    }
    if (!PLAIN_DECIMAL_RE.test(str)) {
      return { ok: false, message: "Must be a valid decimal number" };
    }
  } else if (typeof raw === "string") {
    str = raw.trim();
    if (str === "" || !PLAIN_DECIMAL_RE.test(str)) {
      return { ok: false, message: "Must be a valid decimal number" };
    }
  } else if (Prisma.Decimal.isDecimal(raw)) {
    str = raw.toFixed();
  } else {
    return { ok: false, message: "Must be a decimal string or number" };
  }

  if (options.scale !== undefined) {
    const dot = str.indexOf(".");
    const fractionDigits = dot === -1 ? 0 : str.length - dot - 1;
    if (fractionDigits > options.scale) {
      return {
        ok: false,
        message: `Must have at most ${options.scale} decimal places`,
      };
    }
  }

  let value: Prisma.Decimal;
  try {
    value = new Prisma.Decimal(str);
  } catch {
    return { ok: false, message: "Must be a valid decimal number" };
  }
  if (!value.isFinite()) {
    return { ok: false, message: "Must be a finite number" };
  }

  if (options.min !== undefined) {
    const min = toDecimal(options.min);
    if (value.lt(min)) return { ok: false, message: `Must be at least ${min.toFixed()}` };
  }
  if (options.max !== undefined) {
    const max = toDecimal(options.max);
    if (value.gt(max)) return { ok: false, message: `Must be at most ${max.toFixed()}` };
  }

  return { ok: true, value };
}

/**
 * Parse a decimal input into a Prisma.Decimal or throw 400 VALIDATION_ERROR.
 * Details are keyed by `options.field` (or "value").
 */
export function parseDecimalInput(raw: unknown, options: DecimalInputOptions = {}): Prisma.Decimal {
  const result = validateDecimalInput(raw, options);
  if (!result.ok) {
    throw validationError("Validation failed", { [options.field ?? "value"]: result.message });
  }
  return result.value;
}

/** Round a number/string/Decimal half-up (away from zero) to `places` decimals. */
export function roundHalfUp(value: DecimalInput, places = 2): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(places, Prisma.Decimal.ROUND_HALF_UP);
}

/** Serialise a money/percentage Decimal as a fixed 2-decimal string. Never a JS float. */
export function formatMoney(value: DecimalInput): string {
  return roundHalfUp(value, 2).toFixed(2);
}

/** Nullable variant of formatMoney for optional/clearable decimal columns. */
export function formatMoneyNullable(value: DecimalInput | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return formatMoney(value);
}
