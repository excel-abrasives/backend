import { describe, expect, it } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { errorHandler } from "../src/middleware/error.js";
import { AppError } from "../src/lib/errors.js";

function runErrorHandler(err: unknown) {
  let status = 0;
  let body: unknown;
  const headers: Record<string, string> = {};
  const req = {} as Request;
  const res = {
    headersSent: false,
    status(code: number) {
      status = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      res.headersSent = true;
      return this;
    },
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
  } as unknown as Response;
  let nextCalled = false;
  errorHandler(err, req, res as unknown as Response, ((e: unknown) => {
    void e;
    nextCalled = true;
  }) as NextFunction);
  return { status, body, nextCalled };
}

function prismaError(name: string, code: string, message: string) {
  const err = new Error(message);
  err.name = name;
  (err as Error & { code: string }).code = code;
  return err;
}

describe("errorHandler Prisma mapping", () => {
  it("maps P2002 → 409 CONFLICT without leaking DB details", () => {
    const r = runErrorHandler(
      prismaError(
        "PrismaClientKnownRequestError",
        "P2002",
        "Unique constraint failed on the fields: (`email`) — raw detail",
      ),
    );
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: { code: "CONFLICT", message: "Duplicate value" } });
    expect(JSON.stringify(r.body)).not.toContain("Unique constraint");
  });

  it("maps P2025 → 404 NOT_FOUND", () => {
    const r = runErrorHandler(
      prismaError("PrismaClientKnownRequestError", "P2025", "Record to update not found."),
    );
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  it("maps P2003 → 409 CONFLICT with related-record message", () => {
    const r = runErrorHandler(
      prismaError("PrismaClientKnownRequestError", "P2003", "Foreign key constraint failed"),
    );
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: { code: "CONFLICT", message: "Related record constraint" } });
  });

  it("maps P2023 → 400 VALIDATION_ERROR", () => {
    const r = runErrorHandler(
      prismaError("PrismaClientKnownRequestError", "P2023", "Inconsistent column data"),
    );
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: { code: "VALIDATION_ERROR", message: "Invalid request" } });
  });

  it("maps P2000 and P2020 → 400 VALIDATION_ERROR without leaking DB text", () => {
    for (const code of ["P2000", "P2020"]) {
      const r = runErrorHandler(
        prismaError("PrismaClientKnownRequestError", code, "Value too long for column secret_col"),
      );
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: { code: "VALIDATION_ERROR", message: "Invalid request" } });
      expect(JSON.stringify(r.body)).not.toContain("secret_col");
    }
  });

  it("maps body-parser entity.too.large → 413 PAYLOAD_TOO_LARGE", () => {
    const err = new SyntaxError("request entity too large") as SyntaxError & {
      status?: number;
      type?: string;
    };
    err.status = 413;
    err.type = "entity.too.large";
    const r = runErrorHandler(err);
    expect(r.status).toBe(413);
    expect(r.body).toEqual({ error: { code: "PAYLOAD_TOO_LARGE", message: "Payload too large" } });
  });

  it("maps other body-parser 400 errors → 400 VALIDATION_ERROR Invalid request body", () => {
    const err = new SyntaxError("bad charset") as SyntaxError & { status?: number; type?: string };
    err.status = 400;
    err.type = "charset.unsupported";
    const r = runErrorHandler(err);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "Invalid request body" },
    });
  });

  it("still maps malformed JSON → 400 Invalid JSON body", () => {
    const err = new SyntaxError("Unexpected token } in JSON at position 1") as SyntaxError & {
      status?: number;
      body?: unknown;
    };
    err.status = 400;
    err.body = "{bad}";
    const r = runErrorHandler(err);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
    });
  });

  it("falls back to 500 INTERNAL without leaking a stack", () => {
    const r = runErrorHandler(new Error("secret internal detail"));
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: { code: "INTERNAL", message: "Internal server error" } });
    expect(JSON.stringify(r.body)).not.toContain("secret internal detail");
  });

  it("delegates to next(err) when headers were already sent", () => {
    const err = new AppError("NOT_FOUND", 404, "late");
    let status = 0;
    let nextCalled = false;
    const res = {
      headersSent: true,
      status() {
        status = 404;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;
    errorHandler(err, {} as Request, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    expect(nextCalled).toBe(true);
    expect(status).toBe(0);
  });
});
