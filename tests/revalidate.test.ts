import { EventEmitter } from "node:events";
import type { Request, RequestHandler, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import {
  notifyPublicSite,
  revalidateAfterMutation,
  tagsForMutationPath,
  type RevalidateLogger,
} from "../src/services/revalidate.js";

function captureLogger(): { log: RevalidateLogger; warns: Array<[object, string | undefined]> } {
  const warns: Array<[object, string | undefined]> = [];
  return {
    log: { warn: (obj, msg) => warns.push([obj, msg]) },
    warns,
  };
}

function makeRes(statusCode: number): EventEmitter {
  const res = new EventEmitter();
  Object.assign(res, { statusCode });
  return res;
}

describe("tagsForMutationPath", () => {
  it("maps catalogue product paths", () => {
    for (const p of [
      "/products",
      "/products/01ABC",
      "/variants/01ABC",
      "/spec-groups/01ABC",
      "/spec-rows/01ABC",
      "/spec-tables/01ABC",
      "/categories",
      "/categories/01ABC",
      "/api/v1/admin/products/01ABC?x=1",
    ]) {
      expect(tagsForMutationPath(p), p).toEqual(["catalogue", "products"]);
    }
  });

  it("maps industries, pages, redirects and settings", () => {
    expect(tagsForMutationPath("/industries/01ABC")).toEqual(["catalogue", "industries", "products"]);
    expect(tagsForMutationPath("/pages")).toEqual(["pages"]);
    expect(tagsForMutationPath("/pages/abc")).toEqual(["pages"]);
    expect(tagsForMutationPath("/redirects/abc")).toEqual(["catalogue"]);
    expect(tagsForMutationPath("/api/v1/settings")).toEqual(["site"]);
    expect(tagsForMutationPath("/api/v1/settings/")).toEqual(["site"]);
    expect(tagsForMutationPath("/settings")).toEqual(["site"]);
  });

  it("does not revalidate uploads, enquiries or unknown paths", () => {
    expect(tagsForMutationPath("/uploads")).toEqual([]);
    expect(tagsForMutationPath("/uploads/abc")).toEqual([]);
    expect(tagsForMutationPath("/enquiries/01ABC")).toEqual([]);
    expect(tagsForMutationPath("/api/v1/admin/enquiries/1")).toEqual([]);
    expect(tagsForMutationPath("/api/v1/admin/uploads")).toEqual([]);
    expect(tagsForMutationPath("/")).toEqual([]);
    expect(tagsForMutationPath("/api/v1/admin")).toEqual([]);
    expect(tagsForMutationPath("/something-else")).toEqual([]);
  });
});

describe("notifyPublicSite", () => {
  it("POSTs the exact URL, headers and body, stripping trailing slashes", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ revalidated: true }), { status: 200 }));
    const { log, warns } = captureLogger();
    await notifyPublicSite(["catalogue", "products"], {
      fetch: fetchMock as unknown as typeof fetch,
      publicSiteUrl: "https://www.example.com///",
      secret: "s3cret",
      log,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://www.example.com/api/revalidate");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
      "x-revalidate-secret": "s3cret",
    });
    expect(JSON.parse(String(init.body))).toEqual({ tags: ["catalogue", "products"] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(warns).toHaveLength(0);
  });

  it("warns and skips when url, secret or tags are missing", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const { log, warns } = captureLogger();
    const base = { fetch: fetchMock as unknown as typeof fetch, log };

    await notifyPublicSite(["catalogue"], { ...base, publicSiteUrl: "https://www.example.com", secret: "" });
    await notifyPublicSite(["catalogue"], { ...base, publicSiteUrl: "", secret: "s3cret" });
    await notifyPublicSite(["catalogue"], { ...base, publicSiteUrl: "https://www.example.com", secret: "   " });
    await notifyPublicSite([], { ...base, publicSiteUrl: "https://www.example.com", secret: "s3cret" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(warns).toHaveLength(4);
    expect(warns[3]![1]).toBe("public site revalidation disabled: PUBLIC_SITE_URL or REVALIDATE_SECRET not set");
  });

  it("logs a warn and resolves on non-2xx responses after retries", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 503 }));
    const { log, warns } = captureLogger();
    await expect(
      notifyPublicSite(["site"], {
        fetch: fetchMock as unknown as typeof fetch,
        publicSiteUrl: "https://www.example.com",
        secret: "s3cret",
        log,
      }),
    ).resolves.toBeUndefined();
    expect(warns).toHaveLength(1);
    expect(warns[0]![0]).toMatchObject({ status: 503, attempts: 3 });
    expect(warns[0]![1]).toBe("public site revalidate failed after retries");
  });

  it("logs a warn and resolves when fetch rejects after retries", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    const { log, warns } = captureLogger();
    await expect(
      notifyPublicSite(["site"], {
        fetch: fetchMock as unknown as typeof fetch,
        publicSiteUrl: "https://www.example.com",
        secret: "s3cret",
        log,
      }),
    ).resolves.toBeUndefined();
    expect(warns).toHaveLength(1);
    expect(warns[0]![0]).toMatchObject({ err: expect.any(Error), attempts: 3 });
    expect(warns[0]![1]).toBe("public site revalidate failed after retries");
  });
});

describe("revalidateAfterMutation middleware", () => {
  const originalUrl = config.PUBLIC_SITE_URL;
  const originalSecret = config.REVALIDATE_SECRET;

  afterEach(() => {
    config.PUBLIC_SITE_URL = originalUrl;
    config.REVALIDATE_SECRET = originalSecret;
    vi.unstubAllGlobals();
  });

  function run(req: { method: string; path: string }, res: EventEmitter, handler: RequestHandler): void {
    const next = vi.fn();
    handler(req as unknown as Request, res as unknown as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
  }

  it("fires on successful mutations and respects the status/method guards", async () => {
    config.PUBLIC_SITE_URL = "https://www.example.com";
    config.REVALIDATE_SECRET = "s3cret";
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const handler = revalidateAfterMutation((req) => tagsForMutationPath(req.path));

    const resOk = makeRes(200);
    run({ method: "PATCH", path: "/products/01ABC" }, resOk, handler);
    expect(fetchMock).not.toHaveBeenCalled();
    resOk.emit("finish");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://www.example.com/api/revalidate",
    );

    for (const [method, path, status] of [
      ["GET", "/products/01ABC", 200],
      ["PATCH", "/products/01ABC", 400],
      ["POST", "/uploads", 200],
      ["POST", "/enquiries/1", 200],
    ] as const) {
      const res = makeRes(status);
      run({ method, path }, res, handler);
      res.emit("finish");
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still calls next and never throws for bad tags", () => {
    const handler = revalidateAfterMutation(() => ["x"]);
    const res = makeRes(500);
    run({ method: "PATCH", path: "/x" }, res, handler);
    expect(() => res.emit("finish")).not.toThrow();
  });
});
