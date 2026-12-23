import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { csrf } from "../src/middleware/csrf.js";

const app = createApp();

function runCsrf(input: {
  method?: string;
  path?: string;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
}): { err: unknown; nextCalled: boolean } {
  const req = {
    method: input.method ?? "POST",
    path: input.path ?? "/visits",
    cookies: input.cookies ?? {},
    headers: input.headers ?? {},
  } as unknown as Request;
  let err: unknown;
  let nextCalled = false;
  csrf(req, {} as Response, ((e?: unknown) => {
    if (e) err = e;
    else nextCalled = true;
  }) as NextFunction);
  return { err, nextCalled };
}

describe("csrf middleware (cookie-less Bearer exemption narrowed)", () => {
  it("POST with garbage Bearer and no cookie → next() with no error", () => {
    const result = runCsrf({ headers: { authorization: "Bearer garbage" } });
    expect(result.err).toBeUndefined();
    expect(result.nextCalled).toBe(true);
  });

  it("POST with no cookie and no Authorization → 403 FORBIDDEN", () => {
    const result = runCsrf({});
    expect(result.nextCalled).toBe(false);
    expect((result.err as { code?: string }).code).toBe("FORBIDDEN");
  });

  it("POST with no cookie and non-Bearer Authorization → 403 FORBIDDEN", () => {
    const result = runCsrf({ headers: { authorization: "Basic abc" } });
    expect(result.nextCalled).toBe(false);
    expect((result.err as { code?: string }).code).toBe("FORBIDDEN");
  });

  it("POST /auth/logout with no cookie → next()", () => {
    const result = runCsrf({ path: "/auth/logout" });
    expect(result.err).toBeUndefined();
    expect(result.nextCalled).toBe(true);
  });

  it("POST with ea_session cookie but missing CSRF headers → 403", () => {
    const result = runCsrf({ cookies: { ea_session: "some-session" } });
    expect(result.nextCalled).toBe(false);
    expect((result.err as { code?: string }).code).toBe("FORBIDDEN");
  });

  it("POST with ea_session cookie + valid CSRF headers → next()", () => {
    const result = runCsrf({
      cookies: { ea_session: "some-session" },
      headers: { "x-requested-with": "fetch", origin: config.APP_ORIGIN },
    });
    expect(result.err).toBeUndefined();
    expect(result.nextCalled).toBe(true);
  });

  it("POST with ea_session cookie + valid Bearer but missing CSRF headers → still 403", () => {
    const token = jwt.sign({ role: "ADMIN", perms: [] }, config.JWT_SECRET, {
      algorithm: "HS256",
      subject: "user-1",
      expiresIn: 900,
    });
    const result = runCsrf({
      cookies: { ea_session: "some-session" },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(result.nextCalled).toBe(false);
    expect((result.err as { code?: string }).code).toBe("FORBIDDEN");
  });
});

describe("csrf + real app", () => {
  it("POST /api/v1/visits with garbage Bearer and no cookie → 401 UNAUTHENTICATED", async () => {
    const res = await request(app)
      .post("/api/v1/visits")
      .set("Authorization", "Bearer not-a-valid-token")
      .send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("POST /api/v1/visits with no cookie and no Authorization → 403 FORBIDDEN from csrf", async () => {
    const res = await request(app).post("/api/v1/visits").send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("POST /api/v1/auth/login without X-Requested-With / Origin → 403 FORBIDDEN", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@test.local", password: "WrongPass123!" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("unknown non-GET route with no cookie and Bearer → 404 (no longer CSRF 403)", async () => {
    const res = await request(app)
      .post("/api/v1/does-not-exist")
      .set("Authorization", "Bearer not-a-valid-token")
      .send({});
    expect(res.status).toBe(404);
  });

  it("unknown non-GET route with no cookie and no Authorization → 403 FORBIDDEN (BE-14 unchanged)", async () => {
    const res = await request(app).post("/api/v1/does-not-exist").send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});
