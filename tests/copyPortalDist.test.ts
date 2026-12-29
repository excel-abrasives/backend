import { describe, expect, it } from "vitest";
import {
  archiveUrlForRef,
  fetchWithRetry,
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

describe("fetchWithRetry", () => {
  const fakeResponse = (status: number) =>
    ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(0),
    }) as unknown as Response;

  it("retries transient 503s and returns the first ok response", async () => {
    const statuses = [503, 503, 200];
    let calls = 0;
    const delays: number[] = [];
    const res = await fetchWithRetry("https://example.test/portal.tar.gz", {
      attempts: 5,
      baseDelayMs: 10,
      sleep: async (ms: number) => {
        delays.push(ms);
      },
      fetchImpl: async () => fakeResponse(statuses[calls++] ?? 200),
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it("retries network errors too", async () => {
    let calls = 0;
    const res = await fetchWithRetry("https://example.test/portal.tar.gz", {
      attempts: 3,
      baseDelayMs: 1,
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("fetch failed");
        return fakeResponse(200);
      },
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it("throws the HTTP status error after exhausting attempts", async () => {
    let calls = 0;
    await expect(
      fetchWithRetry("https://example.test/portal.tar.gz", {
        attempts: 3,
        baseDelayMs: 1,
        sleep: async () => {},
        fetchImpl: async () => {
          calls += 1;
          return fakeResponse(503);
        },
      }),
    ).rejects.toThrow(/HTTP 503/);
    expect(calls).toBe(3);
  });
});
