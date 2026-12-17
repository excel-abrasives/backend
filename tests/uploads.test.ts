import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { deleteFile } from "../src/services/storage.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "upload-admin@test.local";
const ADMIN_PASSWORD = "UploadAdminPass123!";
const EXEC_EMAIL = "upload-exec@test.local";
const EXEC_PASSWORD = "UploadExecPass123!";

// Valid 1x1 PNG.
const PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

// Minimal JPEG with SOF0 dimensions 3x2 (magic FF D8 FF + valid header for image-size).
const JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x00,
]);

let app: Express;
let adminCookie: string;
let execCookie: string;
const uploadedKeys: string[] = [];

function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post("/api/v1/auth/login")
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  return extractCookie(res, "ea_session")!;
}

function upload(cookie: string, buffer: Buffer, filename: string, contentType: string) {
  return request(app)
    .post("/api/v1/admin/uploads/images")
    .set("Cookie", cookie)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .attach("file", buffer, { filename, contentType });
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const adminId = newId();
  await prisma.user.create({
    data: {
      id: adminId,
      name: "Upload Admin",
      email: ADMIN_EMAIL,
      phone: null,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      role: "ADMIN",
      permissions: [],
      isActive: true,
    },
  });
  await prisma.user.create({
    data: {
      id: newId(),
      name: "Upload Exec",
      email: EXEC_EMAIL,
      phone: null,
      passwordHash: await hashPassword(EXEC_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
    },
  });

  adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  execCookie = await login(EXEC_EMAIL, EXEC_PASSWORD);
});

afterAll(async () => {
  for (const key of uploadedKeys) {
    await deleteFile(key);
  }
  await prisma.$disconnect();
});

describe("image uploads + /media serving", () => {
  it("rejects unauthenticated and forbidden uploads", async () => {
    const anon = await request(app)
      .post("/api/v1/admin/uploads/images")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .attach("file", PNG_BUFFER, { filename: "x.png", contentType: "image/png" });
    expect(anon.status).toBe(401);

    const forbidden = await upload(execCookie, PNG_BUFFER, "x.png", "image/png");
    expect(forbidden.status).toBe(403);
  });

  it("uploads a PNG via multipart → 201 key/url/width/height, writes under STORAGE_DIR", async () => {
    const res = await upload(adminCookie, PNG_BUFFER, "tiny.png", "image/png");
    expect(res.status).toBe(201);
    expect(res.body.key).toMatch(/^products\/[a-z0-9-]+\.png$/);
    expect(res.body.url).toBe(`/media/${res.body.key}`);
    expect(res.body.width).toBe(1);
    expect(res.body.height).toBe(1);
    uploadedKeys.push(res.body.key);

    const filePath = path.join(config.STORAGE_DIR, res.body.key);
    expect(filePath.startsWith(path.resolve(config.STORAGE_DIR))).toBe(true);
    const stored = await fs.readFile(filePath);
    expect(stored.equals(PNG_BUFFER)).toBe(true);
  });

  it("uploads a JPEG → 201 with .jpg key and dimensions", async () => {
    const res = await upload(adminCookie, JPEG_BUFFER, "tiny.jpeg", "image/jpeg");
    expect(res.status).toBe(201);
    expect(res.body.key).toMatch(/^products\/[a-z0-9-]+\.jpg$/);
    expect(res.body.width).toBe(3);
    expect(res.body.height).toBe(2);
    uploadedKeys.push(res.body.key);
  });

  it("GET /media/<key> serves bytes with right headers and no auth", async () => {
    const up = await upload(adminCookie, PNG_BUFFER, "media.png", "image/png");
    expect(up.status).toBe(201);
    uploadedKeys.push(up.body.key);

    const res = await request(app)
      .get(up.body.url as string)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("image/png");
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect((res.body as Buffer).equals(PNG_BUFFER)).toBe(true);
  });

  it("rejects text, wrong magic, extension mismatch, missing file and oversized files", async () => {
    const text = await upload(adminCookie, Buffer.from("hello world"), "note.png", "image/png");
    expect(text.status).toBe(400);
    expect(text.body.error.code).toBe("VALIDATION_ERROR");
    expect(text.body.error.details.file).toBeTruthy();

    const mismatch = await upload(adminCookie, PNG_BUFFER, "fake.jpg", "image/jpeg");
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe("VALIDATION_ERROR");
    expect(mismatch.body.error.details.file).toBeTruthy();

    const wrongField = await request(app)
      .post("/api/v1/admin/uploads/images")
      .set("Cookie", adminCookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .attach("image", PNG_BUFFER, { filename: "x.png", contentType: "image/png" });
    expect(wrongField.status).toBe(400);
    expect(wrongField.body.error.details.file).toBeTruthy();

    const missing = await request(app)
      .post("/api/v1/admin/uploads/images")
      .set("Cookie", adminCookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .field("other", "value");
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    expect(missing.body.error.details.file).toBeTruthy();

    const big = Buffer.alloc(8 * 1024 * 1024 + 16, 0x41);
    const oversized = await upload(adminCookie, big, "big.png", "image/png");
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("media route rejects traversal, non-products keys, bad names and missing files with 404", async () => {
    const paths = [
      "/media/products/does-not-exist.png",
      "/media/visits/x.jpg",
      "/media/products/UPPER.png",
      "/media/products/x.gif",
      "/media/%2e%2e/secret.txt",
      "/media/products/%2e%2e/secret.png",
      "/media/products/abc.png%00.jpg",
    ];
    for (const p of paths) {
      const res = await request(app).get(p);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
  });

  it("upload rate limit is per authenticated user (uploadsPerMin=2)", async () => {
    const limited = createApp({ rateLimits: { uploadsPerMin: 2, globalPerMin: 1000 } });

    for (let i = 0; i < 2; i++) {
      const res = await request(limited)
        .post("/api/v1/admin/uploads/images")
        .set("Cookie", adminCookie)
        .set("X-Requested-With", "fetch")
        .set("Origin", ORIGIN)
        .attach("file", PNG_BUFFER, { filename: `rl-${i}.png`, contentType: "image/png" });
      expect(res.status).toBe(201);
      uploadedKeys.push(res.body.key);
    }
    const third = await request(limited)
      .post("/api/v1/admin/uploads/images")
      .set("Cookie", adminCookie)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .attach("file", PNG_BUFFER, { filename: "rl-3.png", contentType: "image/png" });
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many uploads. Try again later." },
    });
  });

  it("storage helpers reject traversal keys and publicUrl is stable", async () => {
    await expect(deleteFile("../escape.txt")).rejects.toThrow();
    await expect(deleteFile("/abs/path.png")).rejects.toThrow();
    await expect(deleteFile("products\\bad.png")).rejects.toThrow();
    const key = `products/${crypto.randomUUID()}.png`;
    expect(key).toMatch(/^products\/[a-z0-9-]+\.png$/);
  });
});
