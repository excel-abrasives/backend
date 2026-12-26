import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";

export function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

export async function login(
  app: Express,
  email: string,
  password: string,
  origin: string,
): Promise<string> {
  const res = await request(app)
    .post("/api/v1/auth/login")
    .set("X-Requested-With", "fetch")
    .set("Origin", origin)
    .send({ email, password });
  expect(res.status).toBe(200);
  const cookie = extractCookie(res, "ea_session");
  expect(cookie).toBeTruthy();
  return cookie!;
}

export function withCookie(req: request.Test, cookie: string, origin: string): request.Test {
  return req
    .set("Cookie", cookie)
    .set("X-Requested-With", "fetch")
    .set("Origin", origin);
}

export function anonMutation(req: request.Test, origin: string): request.Test {
  return req.set("X-Requested-With", "fetch").set("Origin", origin);
}
