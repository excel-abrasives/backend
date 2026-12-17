import { describe, expect, it, vi } from "vitest";
import { TURNSTILE_SITEVERIFY_URL, verifyTurnstileToken } from "../src/services/turnstile.js";

describe("verifyTurnstileToken", () => {
  it("POSTs form-urlencoded secret/response/remoteip and returns true on success", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    const ok = await verifyTurnstileToken("token-123", "203.0.113.5", {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(TURNSTILE_SITEVERIFY_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    const params = new URLSearchParams(String(init.body));
    expect(params.get("secret")).toBe("secret-abc");
    expect(params.get("response")).toBe("token-123");
    expect(params.get("remoteip")).toBe("203.0.113.5");
  });

  it("returns false when body.success is not true", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
        status: 200,
      }),
    );
    const ok = await verifyTurnstileToken("token", "203.0.113.5", {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(ok).toBe(false);
  });

  it("returns false on non-200 response", async () => {
    const fetchMock = vi.fn(async () => new Response("upstream error", { status: 500 }));
    const ok = await verifyTurnstileToken("token", null, {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(ok).toBe(false);
  });

  it("returns false on network error", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    const ok = await verifyTurnstileToken("token", null, {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(ok).toBe(false);
  });

  it("returns false on timeout/abort", async () => {
    const fetchMock = vi.fn(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const ok = await verifyTurnstileToken("token", null, {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(ok).toBe(false);
  });

  it("returns false for an empty token or missing secret without calling fetch", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true })));
    const noToken = await verifyTurnstileToken("", "203.0.113.5", {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "secret-abc",
    });
    expect(noToken).toBe(false);

    const noSecret = await verifyTurnstileToken("token", "203.0.113.5", {
      fetch: fetchMock as unknown as typeof fetch,
      secretKey: "",
    });
    expect(noSecret).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
