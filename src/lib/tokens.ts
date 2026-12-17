import { randomBytes, createHmac } from "node:crypto";
import { config } from "../config.js";

/** 32 random bytes, base64url encoded. Used for session + refresh tokens. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * HMAC-SHA256 hex (64 chars) keyed with SESSION_SECRET, stored in
 * sessions.token_hash / refresh_tokens.token_hash.
 * Rotating SESSION_SECRET invalidates all sessions and refresh tokens.
 */
export function hashToken(token: string): string {
  return createHmac("sha256", config.SESSION_SECRET).update(token).digest("hex");
}
