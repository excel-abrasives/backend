import type { Request, RequestHandler } from "express";
import pino from "pino";
import { config } from "../config.js";

export interface RevalidateLogger {
  warn(obj: object, msg?: string): void;
}

export interface RevalidateDeps {
  fetch?: typeof globalThis.fetch;
  publicSiteUrl?: string;
  secret?: string;
  log?: RevalidateLogger;
  maxRetries?: number;
}

const defaultLog: RevalidateLogger = pino({
  level: config.isTest ? "silent" : config.LOG_LEVEL,
});

const MUTATION_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

const DEFAULT_MAX_RETRIES = 2;

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * Map a request path to public-site cache tags.
 * Accepts paths relative to the admin router (e.g. "/products/01..."), to the
 * settings router, or full API paths ("/api/v1/admin/...", "/api/v1/settings").
 */
export function tagsForMutationPath(rawPath: string): string[] {
  let p = rawPath.split("?")[0] ?? "";
  if (p === "/api/v1/admin" || p.startsWith("/api/v1/admin/")) {
    p = p.slice("/api/v1/admin".length);
  } else if (matchesPrefix(p, "/api/v1/settings")) {
    return ["site"];
  } else if (matchesPrefix(p, "/settings")) {
    return ["site"];
  }
  if (p === "") return [];

  if (matchesPrefix(p, "/settings")) return ["site"];
  if (
    matchesPrefix(p, "/products") ||
    matchesPrefix(p, "/variants") ||
    matchesPrefix(p, "/spec-groups") ||
    matchesPrefix(p, "/spec-rows") ||
    matchesPrefix(p, "/spec-tables") ||
    matchesPrefix(p, "/categories")
  ) {
    return ["catalogue", "products"];
  }
  if (matchesPrefix(p, "/industries")) return ["catalogue", "industries", "products"];
  if (matchesPrefix(p, "/pages")) return ["pages"];
  if (matchesPrefix(p, "/redirects")) return ["catalogue"];
  return [];
}

/**
 * Best-effort POST to the public site's revalidation endpoint.
 * Never throws: disabled when url/secret missing or tags empty; failures log at warn.
 * Retries on non-2xx / network errors up to maxRetries times with short backoff.
 */
export async function notifyPublicSite(tags: string[], deps: RevalidateDeps = {}): Promise<void> {
  const log = deps.log ?? defaultLog;
  const baseUrl = (deps.publicSiteUrl ?? config.PUBLIC_SITE_URL ?? "").trim();
  const secret = (deps.secret ?? config.REVALIDATE_SECRET ?? "").trim();
  const maxRetries = deps.maxRetries ?? DEFAULT_MAX_RETRIES;

  if (!baseUrl || !secret || tags.length === 0) {
    log.warn(
      { missingUrl: !baseUrl, missingSecret: !secret, tagCount: tags.length },
      "public site revalidation disabled: PUBLIC_SITE_URL or REVALIDATE_SECRET not set",
    );
    return;
  }

  const url = `${baseUrl.replace(/\/+$/, "")}/api/revalidate`;
  const fetchFn = deps.fetch ?? globalThis.fetch;

  let lastError: unknown = null;
  let lastStatus: number | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-revalidate-secret": secret,
        },
        body: JSON.stringify({ tags }),
        signal: AbortSignal.timeout(2500),
      });
      const ok = (res as { ok?: boolean }).ok;
      const status = (res as { status?: number }).status;
      lastStatus = status;
      if (ok === true && typeof status === "number" && status >= 200 && status < 300) {
        return;
      }
      lastError = new Error(`HTTP ${status}`);
    } catch (err) {
      lastError = err;
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }

  log.warn(
    { status: lastStatus, err: lastError, attempts: maxRetries + 1, tags },
    "public site revalidate failed after retries",
  );
}

/** Fire-and-forget trigger for a set of tags. */
export function scheduleRevalidate(tags: string[]): void {
  if (tags.length === 0) return;
  void notifyPublicSite(tags);
}

/**
 * Express middleware that fires scheduleRevalidate after a successful mutation response.
 * Never blocks the response.
 */
export function revalidateAfterMutation(tagsFor: (req: Request) => string[]): RequestHandler {
  return (req, res, next) => {
    res.on("finish", () => {
      if (res.statusCode < 400 && MUTATION_METHODS.has(req.method.toUpperCase())) {
        try {
          scheduleRevalidate(tagsFor(req));
        } catch {
          // never let revalidation break the request lifecycle
        }
      }
    });
    next();
  };
}
