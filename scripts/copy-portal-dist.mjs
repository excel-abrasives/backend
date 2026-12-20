// Copies the built web portal (web-portal/dist) into backend/dist/public
// so the Express server serves it as static assets in production.
//
// Resolution order:
//   1. Sibling checkout `../web-portal/dist` (local dev) — copied as-is.
//   2. Otherwise (Hostinger Web App builds only the backend repo) — download
//      the staff-portal repo tarball from GitHub, install with devDependencies,
//      build it, then copy its `dist`.
//
// In case 2 any failure throws so the build fails instead of silently
// shipping an API-only app whose `/` returns a JSON 404.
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
const PORTAL_REF = process.env.PORTAL_REF || "main";
const TARBALL_URL = `https://github.com/${PORTAL_REPO}/archive/refs/heads/${PORTAL_REF}.tar.gz`;

function copyPortal(distDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(distDir, outDir, { recursive: true, force: true });
  console.log(`[portal] copied ${distDir} -> ${outDir}`);
}

async function fetchAndBuildPortal() {
  const workDir = mkdtempSync(join(tmpdir(), "ea-portal-"));
  console.log(`[portal] sibling build not found; fetching ${TARBALL_URL}`);
  try {
    const res = await fetch(TARBALL_URL, { redirect: "follow" });
    if (!res.ok) throw new Error(`portal download failed: HTTP ${res.status} (${TARBALL_URL})`);
    const tarPath = join(workDir, "portal.tar.gz");
    writeFileSync(tarPath, Buffer.from(await res.arrayBuffer()));

    const srcDir = join(workDir, "src");
    mkdirSync(srcDir);
    execFileSync("tar", ["-xzf", tarPath, "-C", srcDir], { stdio: "inherit" });
    const entries = readdirSync(srcDir);
    const repoDir = join(srcDir, entries[0]);
    if (!entries[0] || entries.length !== 1) {
      throw new Error(`unexpected portal archive layout: ${entries.join(", ")}`);
    }

    execFileSync("npm", ["ci", "--include=dev"], { cwd: repoDir, stdio: "inherit" });
    // Run the portal toolchain through `node <bin>.js` rather than the
    // node_modules/.bin shims: the extracted archive on some build sandboxes
    // loses the executable bit on those symlinks (`sh: .../.bin/vite:
    // Permission denied`, exit 126) even though `npm ci` created them.
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-b"], {
      cwd: repoDir,
      stdio: "inherit",
    });
    execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
      cwd: repoDir,
      stdio: "inherit",
    });

    const distDir = join(repoDir, "dist");
    if (!existsSync(join(distDir, "index.html"))) {
      throw new Error(`portal build produced no dist/index.html in ${repoDir}`);
    }
    copyPortal(distDir);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (existsSync(join(siblingDist, "index.html"))) {
  copyPortal(siblingDist);
} else {
  await fetchAndBuildPortal();
}
