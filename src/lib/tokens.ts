import { randomBytes, createHash } from "node:crypto";

/** 32 random bytes, base64url encoded. Used for session + refresh tokens. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

/** sha256 hex (64 chars) stored in sessions.token_hash / refresh_tokens.token_hash. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
