import { z } from "zod";
import { validateDecimalInput, type DecimalInputOptions } from "./money.js";

export function emptyToNull(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") return null;
  return value;
}

export function optionalNullableText(max?: number) {
  const base = max !== undefined ? z.string().trim().max(max) : z.string().trim();
  return z.preprocess(emptyToNull, base.nullable().optional());
}

export function decimalField(options: DecimalInputOptions) {
  return z.union([z.string(), z.number()]).transform((value, ctx) => {
    const result = validateDecimalInput(value, options);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.message });
      return z.NEVER;
    }
    return result.value;
  });
}

export function optionalNullableDecimal(options: DecimalInputOptions) {
  return z.preprocess(emptyToNull, decimalField(options).nullable().optional());
}

export const isoDatetime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
