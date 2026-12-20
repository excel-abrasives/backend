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
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

// This script lives in backend/scripts/. backendDir is the repo root.
const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(backendDir, "dist", "public");
const siblingDist = resolve(backendDir, "..", "web-portal", "dist");

const PORTAL_REPO = "excel-abrasives/staff-portal";
const PORTAL_DIST_REF = process.env.PORTAL_DIST_REF || "portal-dist";
const ARCHIVE_URL = `https://github.com/${PORTAL_REPO}/archive/refs/heads/${PORTAL_DIST_REF}.tar.gz`;

function copyPortal(distDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(distDir, outDir, { recursive: true, force: true });
  console.log(`[portal] copied ${distDir} -> ${outDir}`);
}

async function fetchPublishedDist() {
  const workDir = mkdtempSync(join(tmpdir(), "ea-portal-"));
  console.log(`[portal] sibling build not found; downloading ${ARCHIVE_URL}`);
  try {
    const res = await fetch(ARCHIVE_URL, { redirect: "follow" });
    if (!res.ok) {
      throw new Error(
        `portal dist download failed: HTTP ${res.status} (${ARCHIVE_URL}). ` +
          `Check the staff-portal CI publish-dist job ran for the ${PORTAL_DIST_REF} branch.`,
      );
    }
    const tarPath = join(workDir, "portal-dist.tar.gz");
    writeFileSync(tarPath, Buffer.from(await res.arrayBuffer()));

    const srcDir = join(workDir, "src");
    mkdirSync(srcDir);
    execFileSync("tar", ["-xzf", tarPath, "-C", srcDir], { stdio: "inherit" });
    const entries = readdirSync(srcDir);
    if (entries.length !== 1) {
      throw new Error(`unexpected portal dist archive layout: ${entries.join(", ")}`);
    }
    const distDir = join(srcDir, entries[0]);
    if (!existsSync(join(distDir, "index.html"))) {
      throw new Error(`portal dist archive (${PORTAL_DIST_REF}) has no index.html at its root`);
    }
    copyPortal(distDir);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (existsSync(join(siblingDist, "index.html"))) {
  copyPortal(siblingDist);
} else {
  await fetchPublishedDist();
}
