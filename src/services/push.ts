import { createSign } from "node:crypto";
import pino from "pino";
import { config } from "../config.js";
import { prisma } from "../db.js";

export interface PushPayload {
  type: string;
  title: string;
  body: string;
  entityType?: string | null;
  entityId?: string | null;
}

export interface PushLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export interface PushEnv {
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
}

export interface PushDeps {
  fetch?: typeof globalThis.fetch;
  env?: PushEnv;
  log?: PushLogger;
}

export interface PushResult {
  sent: number;
  skipped: boolean;
}

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWT_BEARER_GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const TOKEN_LIFETIME_SECONDS = 3600;
const TOKEN_EXPIRY_SKEW_MS = 60_000;
const HTTP_TIMEOUT_MS = 10_000;

const defaultLog: PushLogger = pino({
  level: config.isTest ? "silent" : config.LOG_LEVEL,
});

interface CachedAccessToken {
  clientEmail: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

/** Test helper: drop the in-memory OAuth token cache. */
export function resetPushTokenCache(): void {
  cachedToken = null;
}

function base64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/** Build and sign the Google service-account JWT assertion (RS256, Node crypto only). */
export function buildServiceAccountAssertion(
  clientEmail: string,
  privateKeyRaw: string,
  nowMs: number = Date.now(),
): string {
  const privateKey = privateKeyRaw.replace(/\\n/g, "\n");
  const iat = Math.floor(nowMs / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: clientEmail,
    scope: FCM_SCOPE,
    aud: OAUTH_TOKEN_URL,
    iat,
    exp: iat + TOKEN_LIFETIME_SECONDS,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

function responseOk(res: { ok?: boolean }): boolean {
  return res.ok === true;
}

async function getAccessToken(
  fetchFn: typeof globalThis.fetch,
  clientEmail: string,
  privateKey: string,
): Promise<string> {
  const nowMs = Date.now();
  if (
    cachedToken !== null &&
    cachedToken.clientEmail === clientEmail &&
    nowMs < cachedToken.expiresAtMs - TOKEN_EXPIRY_SKEW_MS
  ) {
    return cachedToken.accessToken;
  }

  const assertion = buildServiceAccountAssertion(clientEmail, privateKey, nowMs);
  const res = await fetchFn(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent(JWT_BEARER_GRANT)}&assertion=${encodeURIComponent(assertion)}`,
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!responseOk(res)) {
    throw new Error(`OAuth token request failed: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { access_token?: unknown };
  if (typeof body.access_token !== "string" || body.access_token.length === 0) {
    throw new Error("OAuth token response missing access_token");
  }

  const expiresAtMs = (Math.floor(nowMs / 1000) + TOKEN_LIFETIME_SECONDS) * 1000;
  cachedToken = { clientEmail, accessToken: body.access_token, expiresAtMs };
  return body.access_token;
}

/**
 * Send an FCM notification+data message to each distinct token.
 * Best-effort: never throws; missing config logs info and returns { sent: 0, skipped: true }.
 */
export async function sendPushToTokens(
  tokens: string[],
  payload: PushPayload,
  deps: PushDeps = {},
): Promise<PushResult> {
  const log = deps.log ?? defaultLog;
  const env: PushEnv = deps.env ?? {
    FIREBASE_PROJECT_ID: config.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: config.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: config.FIREBASE_PRIVATE_KEY,
  };
  const projectId = (env.FIREBASE_PROJECT_ID ?? "").trim();
  const clientEmail = (env.FIREBASE_CLIENT_EMAIL ?? "").trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY ?? "").trim();

  const uniqueTokens: string[] = [];
  const seen = new Set<string>();
  for (const raw of tokens) {
    const token = raw.trim();
    if (token.length === 0 || seen.has(token)) continue;
    seen.add(token);
    uniqueTokens.push(token);
  }

  if (!projectId || !clientEmail || !privateKey) {
    log.info({ tokenCount: uniqueTokens.length }, "push skipped: FCM not configured");
    return { sent: 0, skipped: true };
  }
  if (uniqueTokens.length === 0) {
    return { sent: 0, skipped: false };
  }

  const fetchFn = deps.fetch ?? globalThis.fetch;
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  let sent = 0;

  try {
    const accessToken = await getAccessToken(fetchFn, clientEmail, privateKey);
    for (const token of uniqueTokens) {
      try {
        const res = await fetchFn(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title: payload.title, body: payload.body },
              data: {
                type: payload.type,
                entityType: payload.entityType ?? "",
                entityId: payload.entityId ?? "",
                title: payload.title,
                body: payload.body,
              },
            },
          }),
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
        if (responseOk(res)) {
          sent += 1;
        } else {
          log.warn(
            { status: res.status, type: payload.type },
            "push send failed: FCM returned non-2xx",
          );
        }
      } catch (err) {
        log.warn({ err, type: payload.type }, "push send failed");
      }
    }
  } catch (err) {
    log.warn({ err, type: payload.type }, "push send failed: could not obtain access token");
  }

  return { sent, skipped: false };
}

/** Look up device tokens for the given users and push to each. Never throws. */
export async function sendPushToUsers(
  userIds: string[],
  payload: PushPayload,
  deps: PushDeps = {},
): Promise<PushResult> {
  const log = deps.log ?? defaultLog;
  try {
    const uniqueUserIds = [...new Set(userIds.filter((id) => typeof id === "string" && id.length > 0))];
    const devices =
      uniqueUserIds.length > 0
        ? await prisma.device.findMany({
            where: { userId: { in: uniqueUserIds } },
            select: { fcmToken: true },
          })
        : [];
    return await sendPushToTokens(
      devices.map((device) => device.fcmToken),
      payload,
      deps,
    );
  } catch (err) {
    log.warn({ err, type: payload.type }, "push failed: device lookup error");
    return { sent: 0, skipped: true };
  }
}

/**
 * Convenience fire-and-forget helper: fetch device tokens for the user ids, then send.
 * Never throws or rejects.
 */
export async function pushToUsers(
  userIds: string[],
  payload: PushPayload,
  deps: PushDeps = {},
): Promise<PushResult> {
  try {
    return await sendPushToUsers(userIds, payload, deps);
  } catch (err) {
    const log = deps.log ?? defaultLog;
    log.warn({ err, type: payload.type }, "push failed");
    return { sent: 0, skipped: true };
  }
}
