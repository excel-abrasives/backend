import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError, payloadTooLarge } from "../lib/errors.js";
import { zodToAppError } from "./validate.js";

interface BodyParserError extends SyntaxError {
  status?: number;
  type?: string;
}

interface PrismaLikeError {
  code?: unknown;
  name?: unknown;
  message?: unknown;
}

function isPrismaKnownError(err: unknown): err is { code: string; name: string; message: string } {
  if (typeof err !== "object" || err === null) return false;
  const e = err as PrismaLikeError;
  return typeof e.code === "string" && typeof e.name === "string" && e.name.startsWith("Prisma");
}

/** Map a known Prisma request error code to a contract-shaped AppError (never leak raw DB text). */
function prismaError(code: string): AppError | null {
  switch (code) {
    case "P2002":
      return new AppError("CONFLICT", 409, "Duplicate value");
    case "P2025":
      return new AppError("NOT_FOUND", 404, "Not found");
    case "P2003":
      return new AppError("CONFLICT", 409, "Related record constraint");
    case "P2023":
    case "P2000":
    case "P2020":
      return new AppError("VALIDATION_ERROR", 400, "Invalid request");
    default:
      return null;
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  // If the response has already started, let Express close the connection.
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const appErr = zodToAppError(err);
    res.status(appErr.status).json({
      error: { code: appErr.code, message: appErr.message, details: appErr.details },
    });
    return;
  }

  const bodyErr = err as BodyParserError | undefined;

  // body-parser: request body over the configured limit (entity.too.large), or another
  // payload-size rejection (e.g. request.size.invalid) carrying status 413.
  if (bodyErr && (bodyErr.type === "entity.too.large" || bodyErr.status === 413)) {
    const tooLarge = payloadTooLarge();
    res.status(413).json({ error: { code: tooLarge.code, message: tooLarge.message } });
    return;
  }

  // body-parser malformed JSON.
  if (bodyErr instanceof SyntaxError && bodyErr.status === 400 && "body" in bodyErr) {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
    });
    return;
  }

  // Other body-parser 400 errors (bad charset, bad content-encoding, aborted, ...).
  if (bodyErr && bodyErr.status === 400 && typeof bodyErr.type === "string") {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "Invalid request body" },
    });
    return;
  }

  // Known Prisma request errors: map to contract codes; log the original server-side.
  if (isPrismaKnownError(err)) {
    const mapped = prismaError(err.code);
    if (mapped) {
      if (req.log) req.log.error({ err, prismaCode: err.code }, "Prisma request error");
      else console.error(err);
      res.status(mapped.status).json({ error: { code: mapped.code, message: mapped.message } });
      return;
    }
  }

  // Never leak stack traces or internals.
  if (req.log) req.log.error({ err }, "Unhandled error");
  else console.error(err);
  res.status(500).json({
    error: { code: "INTERNAL", message: "Internal server error" },
  });
}
