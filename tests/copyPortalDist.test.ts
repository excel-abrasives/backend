import { describe, expect, it } from "vitest";
import {
  archiveUrlForRef,
  validateTarListing,
  validateTarPaths,
  validateTarTypeLines,
} from "../scripts/copy-portal-dist.mjs";

describe("copy-portal-dist tar listing validation", () => {
  it("rejects parent traversal entries", () => {
    expect(() => validateTarPaths(["portal-dist/index.html", "../evil"])).toThrow(
      /path traversal/,
    );
    expect(() => validateTarListing(["a/../../evil"])).toThrow(/path traversal/);
  });

  it("rejects absolute paths", () => {
    expect(() => validateTarPaths(["/abs"])).toThrow(/absolute path/);
    expect(() => validateTarListing(["/etc/passwd"])).toThrow(/absolute path/);
  });

  it("rejects symlinks/hardlinks/device/fifo entries", () => {
    expect(() =>
      validateTarListing(
        ["portal-dist/index.html", "portal-dist/link"],
        [
          "-rw-r--r-- 0 user group 1 2026-12-21 12:00 portal-dist/index.html",
          "lrwxrwxrwx 0 user group 0 2026-12-21 12:00 portal-dist/link -> /etc/passwd",
        ],
      ),
    ).toThrow(/unsafe portal dist archive entry type "l"/);
    for (const type of ["h", "b", "c", "p"]) {
      expect(() =>
        validateTarTypeLines([`${type}rw-r--r-- 0 user group 0 2026-12-21 12:00 x`]),
      ).toThrow(/unsafe portal dist archive entry type/);
    }
    expect(() =>
      validateTarListing([
        "lrwxrwxrwx 0 user group 0 2026-12-21 12:00 portal-dist/link -> /etc/passwd",
      ]),
    ).toThrow(/unsafe portal dist archive entry type "l"/);
  });

  it("accepts a normal assets/index.js + index.html listing", () => {
    expect(() =>
      validateTarListing(
        ["assets/index.js", "index.html"],
        [
          "-rw-r--r-- 0 user group 100 2026-12-21 12:00 assets/index.js",
          "-rw-r--r-- 0 user group 200 2026-12-21 12:00 index.html",
        ],
      ),
    ).not.toThrow();
    expect(() =>
      validateTarListing("portal-dist/\nportal-dist/assets/index.js\nportal-dist/index.html\n"),
    ).not.toThrow();
  });

  it("builds archive URLs for branch refs and commit SHAs", () => {
    expect(archiveUrlForRef("portal-dist")).toContain("/archive/refs/heads/portal-dist.tar.gz");
    expect(archiveUrlForRef("0123456789abcdef0123456789abcdef01234567")).toContain(
      "/archive/0123456789abcdef0123456789abcdef01234567.tar.gz",
    );
  });
});
