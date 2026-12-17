import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const EMAIL = "ringlog@test.local";
const PASSWORD = "RingLogPass123!";

beforeAll(async () => {
  await resetDb();
  await prisma.user.create({
    data: {
      id: newId(),
      name: "Ring Log",
      email: EMAIL,
      phone: null,
      passwordHash: await hashPassword(PASSWORD),
      role: "ADMIN",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("logging redaction", () => {
  it("redacts cookie, authorization, proxy-authorization, x-cron-secret and set-cookie from request logs", async () => {
    const chunks: string[] = [];
    const stream = {
      write(chunk: string) {
        chunks.push(chunk);
      },
    };
    const loggedApp = createApp({ logStream: stream });

    // Login → response carries Set-Cookie; the log line must not record it.
    const login = await request(loggedApp)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    expect(cookie).toContain("ea_session=");
    const cookieValue = cookie.split("=")[1]!;

    // Authenticated call with Cookie + Authorization + Proxy-Authorization + X-Cron-Secret.
    const me = await request(loggedApp)
      .get("/api/v1/auth/me")
      .set("Cookie", cookie)
      .set("Authorization", "Bearer sentinel-bearer-token-123")
      .set("Proxy-Authorization", "Basic sentinel-proxy-secret")
      .set("X-Cron-Secret", "sentinel-cron-secret");
    expect(me.status).toBe(200);

    const logText = chunks.join("\n");
    expect(logText.length).toBeGreaterThan(0);

    // Raw secrets never appear.
    expect(logText).not.toContain(cookieValue);
    expect(logText).not.toContain("sentinel-bearer-token-123");
    expect(logText).not.toContain("sentinel-proxy-secret");
    expect(logText).not.toContain("sentinel-cron-secret");
    expect(logText).not.toContain("ea_session=");

    // Redaction markers are present.
    expect(logText).toContain("[redacted]");
    expect(logText).toMatch(/"authorization":"\[redacted\]"/);
    expect(logText).toMatch(/"x-cron-secret":"\[redacted\]"/);
    expect(logText).toMatch(/"proxy-authorization":"\[redacted\]"/);
    expect(logText).toMatch(/"set-cookie":"\[redacted\]"/);
  });
});
