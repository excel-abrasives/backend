import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { resetDb } from "./db.js";
import { login, createUserDirect } from "./helpers.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";
const ADMIN_EMAIL = "apk-admin@test.local";
const ADMIN_PASSWORD = "ApkAdminPass123!";
const EXEC_EMAIL = "apk-exec@test.local";
const EXEC_PASSWORD = "ApkExecPass123!";
const APK_BYTES = Buffer.from("dummy-apk-bytes-for-test");

let app: Express;
let adminCookie: string;
let execCookie: string;
let tmpDir: string;
let originalApkPath: string | undefined;

function binaryGet(req: request.Test): request.Test {
  return req.buffer(true).parse((response, callback) => {
    const chunks: Buffer[] = [];
    response.on("data", (chunk: Buffer) => chunks.push(chunk));
    response.on("end", () => callback(null, Buffer.concat(chunks)));
  });
}

beforeAll(async () => {
  await resetDb();
  await createUserDirect({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "ADMIN",
  });
  await createUserDirect({
    email: EXEC_EMAIL,
    password: EXEC_PASSWORD,
    role: "SALES_EXEC",
  });

  originalApkPath = config.ANDROID_APK_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ea-apk-test-"));
  const apkFile = path.join(tmpDir, "excel-sales.apk");
  fs.writeFileSync(apkFile, APK_BYTES);
  config.ANDROID_APK_PATH = apkFile;

  app = createApp({ rateLimits: "off" });
  adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
  execCookie = await login(app, EXEC_EMAIL, EXEC_PASSWORD, ORIGIN);
});

afterAll(async () => {
  if (originalApkPath === undefined) delete config.ANDROID_APK_PATH;
  else config.ANDROID_APK_PATH = originalApkPath;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("GET /app/android", () => {
  it("returns 401 for unauthenticated callers", async () => {
    const res = await request(app).get(`${API}/app/android`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 403 for authenticated non-SALES_EXEC users", async () => {
    const res = await request(app)
      .get(`${API}/app/android`)
      .set("Cookie", adminCookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(res.body.error.message).toBe("Android app download is for sales executives");
  });

  it("serves the APK to SALES_EXEC with attachment headers and exact bytes", async () => {
    const res = await binaryGet(
      request(app).get(`${API}/app/android`).set("Cookie", execCookie),
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/vnd.android.package-archive");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="excel-sales.apk"',
    );
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(Buffer.compare(res.body as Buffer, APK_BYTES)).toBe(0);
  });

  it("returns 404 NOT_FOUND with the contract message when the APK is missing", async () => {
    const previous = config.ANDROID_APK_PATH;
    config.ANDROID_APK_PATH = path.join(tmpDir, "missing.apk");
    try {
      const missingApp = createApp({ rateLimits: "off" });
      const res = await request(missingApp)
        .get(`${API}/app/android`)
        .set("Cookie", execCookie);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
      expect(res.body.error.message).toBe("Android app package is not available yet");
    } finally {
      config.ANDROID_APK_PATH = previous;
    }
  });
});
