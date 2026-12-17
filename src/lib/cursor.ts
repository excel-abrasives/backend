import { validationError } from "./errors.js";

/**
 * Opaque keyset cursor helper: base64url-encoded JSON object.
 * Invalid encoding, JSON or shape → 400 VALIDATION_ERROR with details.cursor.
 */
export function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor<T>(
  raw: string,
  parse: (record: Record<string, unknown>) => T | null,
): T {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("bad base64url");
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("bad shape");
    }
    const result = parse(parsed as Record<string, unknown>);
    if (result === null) throw new Error("bad fields");
    return result;
  } catch {
    throw validationError("Validation failed", { cursor: "Invalid cursor" });
  }
}

/**
 * Shared helper for list limit query params: integer 1..100, default 20.
 * Returns the validated limit; throws 400 VALIDATION_ERROR details.limit otherwise.
 */
export function parseLimit(raw: string | undefined, max = 100, defaultLimit = 20): number {
  if (raw === undefined) return defaultLimit;
  if (!/^\d+$/.test(raw)) {
    throw validationError("Validation failed", {
      limit: `limit must be an integer between 1 and ${max}`,
    });
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw validationError("Validation failed", {
      limit: `limit must be an integer between 1 and ${max}`,
    });
  }
  return n;
}
