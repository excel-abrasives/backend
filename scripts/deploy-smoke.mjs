#!/usr/bin/env node
// Zero-dependency read-only smoke check for a deployed Excel Abrasives backend.
// Usage: node scripts/deploy-smoke.mjs <baseUrl> [--check-auth]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const baseArg = args.find((arg) => !arg.startsWith("--"));
const checkAuth = args.includes("--check-auth");

if (!baseArg) {
  console.error("Usage: node scripts/deploy-smoke.mjs <baseUrl> [--check-auth]");
  process.exit(1);
}
const baseUrl = baseArg.replace(/\/+$/, "");

let origin = new URL(baseUrl).origin;
if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(baseUrl)) {
  for (const file of [".env.local", ".env"]) {
    const p = path.resolve(process.cwd(), file);
    if (fs.existsSync(p)) {
      try {
        process.loadEnvFile(p);
      } catch {
        // ignore
      }
    }
  }
  if (process.env.APP_ORIGIN) origin = process.env.APP_ORIGIN;
}

let passed = 0;
let failed = 0;

async function request(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    ...options,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON response is fine for some checks
  }
  return { res, status: res.status, headers: res.headers, text, json };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function step(name, fn) {
  try {
    const detail = await fn();
    passed += 1;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
    return true;
  } catch (err) {
    failed += 1;
    const message = err instanceof Error ? err.message : String(err);
    console.log(`FAIL ${name} — ${message}`);
    return false;
  }
}

function contentType(r) {
  return (r.headers.get("content-type") ?? "").toLowerCase();
}

function parseCspDirectives(header) {
  const out = new Map();
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...tokens] = trimmed.split(/\s+/);
    out.set(name.toLowerCase(), tokens);
  }
  return out;
}

let healthResponse;

await step("GET /api/v1/health returns 200 JSON", async () => {
  healthResponse = await request("/api/v1/health");
  assert(healthResponse.status === 200, `expected 200, got ${healthResponse.status}`);
  assert(contentType(healthResponse).includes("application/json"), "expected application/json");
  assert(healthResponse.json && typeof healthResponse.json === "object", "expected JSON body");
  return `HTTP ${healthResponse.status}`;
});

await step("GET /api/v1/public/site returns 200 with company", async () => {
  const r = await request("/api/v1/public/site");
  assert(r.status === 200, `expected 200, got ${r.status}`);
  assert(r.json && typeof r.json.company === "object" && r.json.company !== null, "missing company");
  return `HTTP ${r.status}`;
});

await step("GET /api/v1/public/categories returns 200", async () => {
  const r = await request("/api/v1/public/categories");
  assert(r.status === 200, `expected 200, got ${r.status}`);
  return `HTTP ${r.status}`;
});

await step("GET /api/v1/public/products?limit=1 returns 200", async () => {
  const r = await request("/api/v1/public/products?limit=1");
  assert(r.status === 200, `expected 200, got ${r.status}`);
  return `HTTP ${r.status}`;
});

await step("security headers on /api/v1/health", async () => {
  const r = healthResponse ?? (await request("/api/v1/health"));
  const xcto = r.headers.get("x-content-type-options");
  assert(xcto === "nosniff", `x-content-type-options expected nosniff, got ${xcto}`);
  const referrer = r.headers.get("referrer-policy");
  assert(referrer && referrer.trim() !== "", "referrer-policy missing");
  const csp = r.headers.get("content-security-policy");
  assert(csp && csp.trim() !== "", "content-security-policy missing");
  const directives = parseCspDirectives(csp);
  const scriptSrc = directives.get("script-src");
  assert(scriptSrc && scriptSrc.length > 0, "script-src directive missing");
  assert(
    scriptSrc.includes("https://challenges.cloudflare.com"),
    "script-src missing https://challenges.cloudflare.com",
  );
  assert(
    !scriptSrc.some((token) => token === "'unsafe-inline'" || token === "unsafe-inline"),
    "script-src must not contain 'unsafe-inline'",
  );
  if (baseUrl.toLowerCase().startsWith("https://")) {
    const hsts = r.headers.get("strict-transport-security");
    assert(hsts && hsts.trim() !== "", "strict-transport-security missing on https");
  }
  return "nosniff + referrer-policy + CSP ok";
});

await step("unknown API route returns 404 JSON NOT_FOUND", async () => {
  const r = await request("/api/v1/definitely-not-a-route");
  assert(r.status === 404, `expected 404, got ${r.status}`);
  assert(contentType(r).includes("application/json"), "expected JSON 404");
  assert(r.json?.error?.code === "NOT_FOUND", "expected error.code NOT_FOUND");
  return `HTTP ${r.status}`;
});

await step("GET /pay/definitely-not-a-token returns SPA fallback HTML with no-cache", async () => {
  const r = await request("/pay/definitely-not-a-token");
  assert(r.status === 200, `expected 200, got ${r.status}`);
  assert(contentType(r).includes("text/html"), `expected text/html, got ${contentType(r)}`);
  const cacheControl = (r.headers.get("cache-control") ?? "").toLowerCase();
  assert(cacheControl.includes("no-cache"), "cache-control missing no-cache");
  return `HTTP ${r.status}`;
});

await step("GET /api/v1/public/pay/not-a-real-token returns 404 JSON", async () => {
  const r = await request("/api/v1/public/pay/not-a-real-token");
  assert(r.status === 404, `expected 404, got ${r.status}`);
  assert(contentType(r).includes("application/json"), "expected JSON 404");
  assert(r.json?.error?.code === "NOT_FOUND", "expected error.code NOT_FOUND");
  return `HTTP ${r.status}`;
});

if (checkAuth) {
  await step("POST /api/v1/auth/login fake credentials returns 401 + no-store", async () => {
    const r = await request("/api/v1/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "fetch",
        Origin: origin,
      },
      body: JSON.stringify({
        email: "deploy-smoke-not-a-user@example.invalid",
        password: "definitely-not-a-real-password",
      }),
    });
    assert(r.status === 401, `expected 401, got ${r.status}`);
    const cacheControl = (r.headers.get("cache-control") ?? "").toLowerCase();
    assert(cacheControl.includes("no-store"), "cache-control missing no-store");
    return `HTTP ${r.status}`;
  });
}

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
