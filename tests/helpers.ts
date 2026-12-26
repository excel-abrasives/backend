import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";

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

export type TestUserRole = "ADMIN" | "MANAGER" | "SALES_EXEC" | "DISPATCH" | "EDITOR";

export interface CreateUserDirectInput {
  email: string;
  password: string;
  role: TestUserRole;
  permissions?: string[];
  name?: string;
  phone?: string | null;
  isActive?: boolean;
}

export async function createUserDirect(
  input: CreateUserDirectInput,
): Promise<{ id: string; name: string }> {
  const id = newId();
  const name = input.name ?? `User ${input.email}`;
  await prisma.user.create({
    data: {
      id,
      name,
      email: input.email,
      phone: input.phone ?? null,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      permissions: input.permissions ?? [],
      isActive: input.isActive ?? true,
      mustChangePassword: false,
    },
  });
  return { id, name };
}
