import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import {
  buildServiceAccountAssertion,
  resetPushTokenCache,
  sendPushToTokens,
  sendPushToUsers,
  type PushPayload,
} from "../src/services/push.js";
import { resetDb } from "./db.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_KEY_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const ESCAPED_PRIVATE_KEY = PRIVATE_KEY_PEM.replace(/\n/g, "\\n");

const PAYLOAD: PushPayload = {
  type: "payment.approved",
  title: "Payment approved",
  body: "Rs. 100.00 approved on EA/PI/2026-27/0001",
  entityType: "payment",
  entityId: "01JTESTOPAYMENT000000000001",
};

let userId: string;

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function createFakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): {
  calls: Array<{ url: string; init?: RequestInit }>;
  fetchFn: typeof globalThis.fetch;
  spy: ReturnType<typeof vi.fn>;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const spy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  });
  return { calls, fetchFn: spy as unknown as typeof globalThis.fetch, spy };
}

function headerValue(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  return headers?.[name];
}

function verifyAssertion(assertion: string): {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  signatureValid: boolean;
} {
  const parts = assertion.split(".");
  expect(parts).toHaveLength(3);
  const [headerPart, claimsPart, signaturePart] = parts as [string, string, string];
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${headerPart}.${claimsPart}`);
  verifier.end();
  const signatureValid = verifier.verify(
    PUBLIC_KEY_PEM,
    Buffer.from(signaturePart, "base64url"),
  );
  return {
    header: JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")),
    claims: JSON.parse(Buffer.from(claimsPart, "base64url").toString("utf8")),
    signatureValid,
  };
}

function configuredEnv(clientEmail: string) {
  return {
    FIREBASE_PROJECT_ID: "excel-test",
    FIREBASE_CLIENT_EMAIL: clientEmail,
    FIREBASE_PRIVATE_KEY: ESCAPED_PRIVATE_KEY,
  };
}

const PLACEHOLDER_KEY =
  "-----BEGIN PRIVATE KEY-----\\nplaceholder\\n-----END PRIVATE KEY-----";

beforeAll(async () => {
  await resetDb();
  userId = newId();
  await prisma.user.create({
    data: {
      id: userId,
      name: "Push User",
      email: "push-user@test.local",
      phone: null,
      passwordHash: "unused",
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  for (const [index, token] of ["device-token-1", "device-token-2"].entries()) {
    await prisma.device.create({
      data: {
        id: newId(),
        userId,
        platform: "ANDROID",
        deviceId: `device-${index + 1}`,
        fcmToken: token,
        lastSeenAt: new Date(),
      },
    });
  }
});

beforeEach(() => {
  resetPushTokenCache();
});

afterAll(async () => {
  resetPushTokenCache();
  await resetDb();
});

describe("Push service — unconfigured", () => {
  it("skips without calling fetch when Firebase env vars are missing or blank", async () => {
    const { calls, fetchFn } = createFakeFetch(async () => jsonResponse({}));

    const missing = await sendPushToTokens(["tok-1"], PAYLOAD, {
      env: {},
      fetch: fetchFn,
    });
    expect(missing).toEqual({ sent: 0, skipped: true });
    expect(calls).toHaveLength(0);

    const blank = await sendPushToTokens(["tok-1"], PAYLOAD, {
      env: {
        FIREBASE_PROJECT_ID: "  ",
        FIREBASE_CLIENT_EMAIL: "svc@test.local",
        FIREBASE_PRIVATE_KEY: PLACEHOLDER_KEY,
      },
      fetch: fetchFn,
    });
    expect(blank).toEqual({ sent: 0, skipped: true });
    expect(calls).toHaveLength(0);
  });

  it("sendPushToUsers skips when unconfigured, even with device tokens present", async () => {
    const { calls, fetchFn } = createFakeFetch(async () => jsonResponse({}));
    const result = await sendPushToUsers([userId], PAYLOAD, {
      env: {},
      fetch: fetchFn,
    });
    expect(result).toEqual({ sent: 0, skipped: true });
    expect(calls).toHaveLength(0);
  });

  it("does not request an OAuth token when there are no device tokens", async () => {
    const { calls, fetchFn } = createFakeFetch(async () => jsonResponse({}));
    const result = await sendPushToTokens([], PAYLOAD, {
      env: configuredEnv("push-empty@test.local"),
      fetch: fetchFn,
    });
    expect(result).toEqual({ sent: 0, skipped: false });
    expect(calls).toHaveLength(0);
  });
});

describe("Push service — service-account JWT", () => {
  it("signs an RS256 JWT with the expected header and claims", () => {
    const nowMs = 1_700_000_000_000;
    const assertion = buildServiceAccountAssertion(
      "svc@test.iam.gserviceaccount.com",
      ESCAPED_PRIVATE_KEY,
      nowMs,
    );
    const { header, claims, signatureValid } = verifyAssertion(assertion);
    expect(signatureValid).toBe(true);
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims).toEqual({
      iss: "svc@test.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
  });
});

describe("Push service — configured (injected fetch)", () => {
  it("obtains an OAuth token, sends FCM notification+data to each device token and caches the token", async () => {
    const clientEmail = "push-ok@test.iam.gserviceaccount.com";
    const env = configuredEnv(clientEmail);
    const { calls, fetchFn } = createFakeFetch(async (url) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "ya29.test-token", expires_in: 3600 });
      }
      if (url.includes("messages:send")) {
        return jsonResponse({ name: "projects/excel-test/messages/1" });
      }
      return jsonResponse({ error: "unexpected" }, 404);
    });

    const result = await sendPushToUsers([userId], PAYLOAD, { env, fetch: fetchFn });
    expect(result).toEqual({ sent: 2, skipped: false });
    expect(calls).toHaveLength(3);

    // 1) OAuth token exchange with a valid RS256 assertion.
    const oauth = calls[0]!;
    expect(oauth.url).toBe("https://oauth2.googleapis.com/token");
    expect(oauth.init?.method).toBe("POST");
    expect(headerValue(oauth.init, "Content-Type")).toBe("application/x-www-form-urlencoded");
    const form = new URLSearchParams(String(oauth.init?.body));
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const assertion = form.get("assertion");
    expect(typeof assertion).toBe("string");
    const verified = verifyAssertion(assertion!);
    expect(verified.signatureValid).toBe(true);
    expect(verified.header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(verified.claims.iss).toBe(clientEmail);
    expect(verified.claims.scope).toBe("https://www.googleapis.com/auth/firebase.messaging");
    expect(verified.claims.aud).toBe("https://oauth2.googleapis.com/token");
    expect((verified.claims.exp as number) - (verified.claims.iat as number)).toBe(3600);

    // 2) Two FCM sends with the exact payload/data shape.
    const fcmCalls = calls.slice(1);
    const seenTokens: string[] = [];
    for (const call of fcmCalls) {
      expect(call.url).toBe("https://fcm.googleapis.com/v1/projects/excel-test/messages:send");
      expect(call.init?.method).toBe("POST");
      expect(headerValue(call.init, "Authorization")).toBe("Bearer ya29.test-token");
      expect(headerValue(call.init, "Content-Type")).toBe("application/json");
      const body = JSON.parse(String(call.init?.body)) as {
        message: {
          token: string;
          notification: { title: string; body: string };
          data: Record<string, string>;
        };
      };
      seenTokens.push(body.message.token);
      expect(body.message.notification).toEqual({
        title: PAYLOAD.title,
        body: PAYLOAD.body,
      });
      expect(body.message.data).toEqual({
        type: "payment.approved",
        entityType: "payment",
        entityId: PAYLOAD.entityId,
        title: PAYLOAD.title,
        body: PAYLOAD.body,
      });
    }
    expect(new Set(seenTokens)).toEqual(new Set(["device-token-1", "device-token-2"]));

    // 3) A second send reuses the cached access token (only one more FCM call).
    const again = await sendPushToTokens(["device-token-3"], PAYLOAD, {
      env,
      fetch: fetchFn,
    });
    expect(again).toEqual({ sent: 1, skipped: false });
    expect(calls).toHaveLength(4);
    const last = calls[3]!;
    expect(last.url).toBe("https://fcm.googleapis.com/v1/projects/excel-test/messages:send");
    expect(headerValue(last.init, "Authorization")).toBe("Bearer ya29.test-token");
  });

  it("swallows network failures and never throws", async () => {
    const env = configuredEnv("push-fail@test.iam.gserviceaccount.com");
    const { calls, fetchFn } = createFakeFetch(async () => {
      throw new Error("network down");
    });

    const result = await sendPushToTokens(["tok-1"], PAYLOAD, { env, fetch: fetchFn });
    expect(result).toEqual({ sent: 0, skipped: false });
    expect(calls).toHaveLength(1);
  });

  it("swallows OAuth non-2xx and FCM non-2xx responses per token", async () => {
    const oauthEnv = configuredEnv("push-oauth-fail@test.iam.gserviceaccount.com");
    const oauthFail = createFakeFetch(async () => jsonResponse({ error: "bad" }, 500));
    const oauthResult = await sendPushToTokens(["tok-1"], PAYLOAD, {
      env: oauthEnv,
      fetch: oauthFail.fetchFn,
    });
    expect(oauthResult).toEqual({ sent: 0, skipped: false });
    expect(oauthFail.calls).toHaveLength(1);

    const fcmEnv = configuredEnv("push-fcm-partial@test.iam.gserviceaccount.com");
    const fcmFail = createFakeFetch(async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "ya29.partial" });
      }
      const body = JSON.parse(String(init?.body)) as { message: { token: string } };
      if (body.message.token === "tok-bad") return jsonResponse({ error: "bad" }, 500);
      return jsonResponse({ name: "ok" });
    });
    const fcmResult = await sendPushToTokens(["tok-bad", "tok-good"], PAYLOAD, {
      env: fcmEnv,
      fetch: fcmFail.fetchFn,
    });
    expect(fcmResult).toEqual({ sent: 1, skipped: false });
    expect(fcmFail.calls).toHaveLength(3);
  });

  it("swallows an invalid private key without throwing", async () => {
    const { calls, fetchFn } = createFakeFetch(async () => jsonResponse({}));
    const result = await sendPushToTokens(["tok-1"], PAYLOAD, {
      env: {
        FIREBASE_PROJECT_ID: "excel-test",
        FIREBASE_CLIENT_EMAIL: "push-badkey@test.iam.gserviceaccount.com",
        FIREBASE_PRIVATE_KEY: "not-a-valid-key",
      },
      fetch: fetchFn,
    });
    expect(result).toEqual({ sent: 0, skipped: false });
    expect(calls).toHaveLength(0);
  });
});
