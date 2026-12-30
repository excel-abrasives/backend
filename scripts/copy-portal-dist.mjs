// Copies the built web portal into backend/dist/public so the Express server
// serves it as static assets in production.
//
// Resolution order:
//   1. Sibling checkout `../web-portal/dist` (local dev) — copied as-is.
//   2. Otherwise (Hostinger Web App builds only the backend repo) — download
//      the prebuilt portal dist published by staff-portal CI to the
//      `portal-dist` branch and copy it.
//
// The portal is never built here: the Hostinger build sandbox runs on a
// noexec filesystem, so node_modules/.bin shims exit 126 (Permission denied)
// and rolldown's native binding fails to map ("failed to map segment from
// shared object"). staff-portal CI builds on GitHub runners and force-pushes
// dist to the `portal-dist` branch; this script only downloads static files.
//
// Deploy note: leave PORTAL_DIST_REF unset in production (default: the
// `portal-dist` branch, republished by staff-portal CI on every push to
// main). Pinning a SHA freezes the portal at that build across redeploys —
// the root cause of the repeated stale-portal incidents (Dec 2026). Pin
// only for an emergency rollback, and unpin immediately afterwards.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

// This script lives in backend/scripts/. backendDir is the repo root.
const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(backendDir, "dist", "public");
const siblingDist = resolve(backendDir, "..", "web-portal", "dist");

export const PORTAL_REPO = "excel-abrasives/staff-portal";
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;

function toLines(value) {
  const lines = Array.isArray(value) ? value : String(value).split(/\r?\n/);
  return lines.map((line) => String(line).replace(/\r$/, "")).filter((line) => line.length > 0);
}

export function validateTarPaths(entries) {
  for (const entry of toLines(entries)) {
    if (entry.startsWith("/")) {
      throw new Error(`unsafe portal dist archive entry (absolute path): ${entry}`);
    }
    if (entry.split("/").includes("..")) {
      throw new Error(`unsafe portal dist archive entry (path traversal): ${entry}`);
    }
  }
}

export function validateTarTypeLines(lines) {
  for (const line of toLines(lines)) {
    const type = line[0];
    if (type !== "-" && type !== "d") {
      throw new Error(`unsafe portal dist archive entry type "${type}": ${line}`);
    }
  }
}

const VERBOSE_LINE_RE = /^[-dlhbcps?][rwxstST-]{9}\s/;

/** Validate tar listings (plain names + verbose type listing) before any extraction. */
export function validateTarListing(paths, typeLines) {
  if (typeLines === undefined) {
    const lines = toLines(paths);
    const verboseLines = lines.filter((line) => VERBOSE_LINE_RE.test(line));
    if (verboseLines.length > 0) {
      validateTarTypeLines(verboseLines);
      return;
    }
  }
  validateTarPaths(paths);
  if (typeLines !== undefined) validateTarTypeLines(typeLines);
}

export function archiveUrlForRef(ref) {
  // A commit SHA uses the direct /archive/<sha>.tar.gz form; branch refs use refs/heads.
  if (/^[0-9a-f]{7,40}$/i.test(ref)) {
    return `https://github.com/${PORTAL_REPO}/archive/${ref}.tar.gz`;
  }
  return `https://github.com/${PORTAL_REPO}/archive/refs/heads/${encodeURIComponent(ref)}.tar.gz`;
}

function copyPortal(distDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(distDir, outDir, { recursive: true, force: true });
  console.log(`[portal] copied ${distDir} -> ${outDir}`);
}

const defaultSleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/**
 * Fetch the portal archive with bounded retries. GitHub's archive endpoint
 * intermittently returns 503 while a freshly force-pushed branch archive is
 * being generated, so transient HTTP/network failures must not fail the deploy.
 */
export async function fetchWithRetry(
  url,
  { fetchImpl = fetch, attempts = 5, baseDelayMs = 3000, sleep = defaultSleep } = {},
) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(url, { redirect: "follow" });
      if (res.ok) return res;
      lastError = new Error(
        `portal dist download failed: HTTP ${res.status} (${url}). ` +
          `Check the staff-portal CI publish-dist job ran for this ref.`,
      );
    } catch (err) {
      lastError = err;
    }
    if (attempt < attempts) {
      const waitMs = baseDelayMs * 2 ** (attempt - 1);
      console.log(
        `[portal] download attempt ${attempt}/${attempts} failed (${lastError.message}); retrying in ${waitMs}ms`,
      );
      await sleep(waitMs);
    }
  }
  throw lastError;
}

async function fetchPublishedDist() {
  const ref = process.env.PORTAL_DIST_REF || "portal-dist";
  if (/^[0-9a-f]{7,40}$/i.test(ref)) {
    console.warn(
      `[portal] WARNING: PORTAL_DIST_REF is pinned to ${ref}. Redeploys will keep serving this exact portal build until the pin is removed from the environment.`,
    );
  }
  const archiveUrl = archiveUrlForRef(ref);
  const workDir = mkdtempSync(join(tmpdir(), "ea-portal-"));
  console.log(`[portal] sibling build not found; downloading ${archiveUrl} (ref: ${ref})`);
  try {
    const res = await fetchWithRetry(archiveUrl);
    const contentLength = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(contentLength) && contentLength > MAX_ARCHIVE_BYTES) {
      throw new Error(
        `portal dist archive exceeds the 50 MB size limit (${contentLength} bytes)`,
      );
    }
    const archive = Buffer.from(await res.arrayBuffer());
    if (archive.length > MAX_ARCHIVE_BYTES) {
      throw new Error(
        `portal dist archive exceeds the 50 MB size limit (${archive.length} bytes)`,
      );
    }
    const tarPath = join(workDir, "portal-dist.tar.gz");
    writeFileSync(tarPath, archive);

    // Validate every entry before extracting anything.
    const paths = execFileSync("tar", ["-tzf", tarPath], { encoding: "utf8" });
    const verbose = execFileSync("tar", ["-tvzf", tarPath], { encoding: "utf8" });
    validateTarListing(paths, verbose);

    const srcDir = join(workDir, "src");
    mkdirSync(srcDir);
    execFileSync(
      "tar",
      ["-xzf", tarPath, "-C", srcDir, "--no-same-owner", "--no-same-permissions"],
      { stdio: "inherit" },
    );
    const entries = readdirSync(srcDir);
    if (entries.length !== 1) {
      throw new Error(`unexpected portal dist archive layout: ${entries.join(", ")}`);
    }
    const distDir = join(srcDir, entries[0]);
    if (!existsSync(join(distDir, "index.html"))) {
      throw new Error(`portal dist archive (${ref}) has no index.html at its root`);
    }
    copyPortal(distDir);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export async function main() {
  if (existsSync(join(siblingDist, "index.html"))) {
    copyPortal(siblingDist);
  } else {
    await fetchPublishedDist();
  }
}

const isMain =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  await main();
}
