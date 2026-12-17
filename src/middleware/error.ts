import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";
import { zodToAppError } from "./validate.js";

interface BodyParserError extends SyntaxError {
  status?: number;
  type?: string;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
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
  if (bodyErr instanceof SyntaxError && bodyErr.status === 400 && "body" in bodyErr) {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
    });
    return;
  }

  // Never leak stack traces or internals.
  if (req.log) req.log.error({ err }, "Unhandled error");
  else console.error(err);
  res.status(500).json({
    error: { code: "INTERNAL", message: "Internal server error" },
  });
}
