import type { NextFunction, Request, Response } from "express";
import { z, ZodError, type ZodType } from "zod";
import { AppError, validationError } from "../lib/errors.js";

function zodDetails(error: ZodError): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        const prefix = issue.path.length ? `${issue.path.join(".")}.` : "";
        details[`${prefix}${key}`] = "Unknown field";
      }
      continue;
    }
    const key = issue.path.length ? issue.path.join(".") : "_root";
    details[key] = issue.message;
  }
  return details;
}

export function zodToAppError(error: ZodError): AppError {
  return validationError("Validation failed", zodDetails(error));
}

/** Parse `value` with a strict Zod schema; on failure throw 400 VALIDATION_ERROR with field details. */
export function parseOrThrow<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    if (result.error instanceof ZodError) throw zodToAppError(result.error);
    throw validationError();
  }
  return result.data;
}

/** Express middleware wrapper for body validation. */
export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const raw = req.body;
      // Reject non-object JSON bodies (arrays, strings, null) for strict object schemas.
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        throw validationError("Validation failed", { _root: "Expected a JSON object" });
      }
      req.body = parseOrThrow(schema, raw);
      next();
    } catch (err) {
      next(err);
    }
  };
}
const emptyObjectSchema = z.object({}).strict();

/**
 * Strict empty-body parser for no-body POST actions:
 * absent/null body or `{}` is allowed; non-object bodies or any keys are rejected.
 */
export function parseEmptyBody(req: Request): void {
  const raw = req.body as unknown;
  if (raw === undefined || raw === null) return;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw validationError("Validation failed", { _root: "Expected a JSON object" });
  }
  if (Object.keys(raw as Record<string, unknown>).length === 0) return;
  parseOrThrow(emptyObjectSchema, raw);
}
