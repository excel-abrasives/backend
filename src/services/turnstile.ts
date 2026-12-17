import { config } from "../config.js";

/** Overridable verification hook (tests inject a deterministic verifier). */
export type TurnstileVerifyFn = (token: string, ip: string | null) => Promise<boolean>;

export interface TurnstileDeps {
  fetch?: typeof globalThis.fetch;
  secretKey?: string;
}

export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verify a Cloudflare Turnstile token server-side.
 * Fails closed: any network error, timeout, non-200 or malformed body → false.
 */
export async function verifyTurnstileToken(
  token: string,
  ip: string | null,
  deps: TurnstileDeps = {},
): Promise<boolean> {
  if (!token) return false;
  const secret = (deps.secretKey ?? config.TURNSTILE_SECRET_KEY ?? "").trim();
  if (!secret) return false;

  const fetchFn = deps.fetch ?? globalThis.fetch;
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (ip) form.set("remoteip", ip);

  try {
    const res = await fetchFn(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5_000),
    });
    const ok = (res as { ok?: boolean }).ok;
    const status = (res as { status?: number }).status;
    if (ok === false || (typeof status === "number" && status !== 200)) return false;
    const body = (await res.json()) as { success?: unknown } | null;
    return body?.success === true;
  } catch {
    return false;
  }
}
