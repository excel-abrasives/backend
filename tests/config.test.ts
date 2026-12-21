import { describe, expect, it } from "vitest";
import { parseAppOrigin, parseConfig, parseTrustProxy, type RawEnv } from "../src/config.js";

const SECRET_40 = "a".repeat(40);

function baseEnv(overrides: RawEnv = {}): RawEnv {
  return {
    NODE_ENV: "development",
    DATABASE_URL: "mysql://u:p@127.0.0.1:3307/db",
    SESSION_SECRET: SECRET_40,
    JWT_SECRET: SECRET_40,
    APP_ORIGIN: "http://localhost:5173",
    ...overrides,
  };
}

describe("config secrets", () => {
  it("rejects SESSION_SECRET / JWT_SECRET shorter than 32 chars", () => {
    expect(() => parseConfig(baseEnv({ SESSION_SECRET: "a".repeat(31) }))).toThrow(/SESSION_SECRET/);
    expect(() => parseConfig(baseEnv({ JWT_SECRET: "b".repeat(31) }))).toThrow(/JWT_SECRET/);
    expect(() => parseConfig(baseEnv({ SESSION_SECRET: SECRET_40, JWT_SECRET: SECRET_40 }))).not.toThrow();
  });

  it("rejects placeholder secrets in production only", () => {
    const prodEnv = {
      NODE_ENV: "production",
      APP_ORIGIN: "https://portal.example.com",
      CRON_SECRET: "c".repeat(40),
      TURNSTILE_SECRET_KEY: "turnstile-prod-key",
    };
    expect(() =>
      parseConfig(
        baseEnv({
          ...prodEnv,
          SESSION_SECRET: "replace-with-32-plus-random-bytes",
          JWT_SECRET: SECRET_40,
        }),
      ),
    ).toThrow(/SESSION_SECRET is still a placeholder/);
    expect(() =>
      parseConfig(
        baseEnv({
          ...prodEnv,
          SESSION_SECRET: SECRET_40,
          JWT_SECRET: "replace-with-32-plus-random-bytes",
        }),
      ),
    ).toThrow(/JWT_SECRET is still a placeholder/);
    // Placeholders are tolerated outside production (local dev fixtures).
    expect(() =>
      parseConfig(baseEnv({ SESSION_SECRET: "replace-with-32-plus-random-bytes" })),
    ).not.toThrow();
  });

  it("CRON_SECRET: optional outside production, >=32 when set, required in production", () => {
    expect(parseConfig(baseEnv()).CRON_SECRET).toBeUndefined();
    expect(() => parseConfig(baseEnv({ CRON_SECRET: "short" }))).toThrow(/CRON_SECRET/);
    expect(parseConfig(baseEnv({ CRON_SECRET: "c".repeat(32) })).CRON_SECRET).toBe("c".repeat(32));
    expect(() =>
      parseConfig(
        baseEnv({
          NODE_ENV: "production",
          APP_ORIGIN: "https://portal.example.com",
          TURNSTILE_SECRET_KEY: "turnstile-prod-key",
        }),
      ),
    ).toThrow(/CRON_SECRET is required in production/);
  });

  it("TURNSTILE_SECRET_KEY: optional in dev, required non-placeholder in production", () => {
    expect(parseConfig(baseEnv()).TURNSTILE_SECRET_KEY).toBeUndefined();
    expect(parseConfig(baseEnv({ TURNSTILE_SECRET_KEY: "   " })).TURNSTILE_SECRET_KEY).toBeUndefined();
    expect(parseConfig(baseEnv({ TURNSTILE_SECRET_KEY: "dev-key" })).TURNSTILE_SECRET_KEY).toBe("dev-key");
    const baseProd = {
      NODE_ENV: "production",
      APP_ORIGIN: "https://portal.example.com",
      CRON_SECRET: "c".repeat(40),
    };
    expect(() =>
      parseConfig(baseEnv({ ...baseProd, TURNSTILE_SECRET_KEY: "" })),
    ).toThrow(/TURNSTILE_SECRET_KEY is required in production/);
    expect(() =>
      parseConfig(baseEnv({ ...baseProd, TURNSTILE_SECRET_KEY: "replace-with-turnstile-secret" })),
    ).toThrow(/TURNSTILE_SECRET_KEY is still a placeholder/);
    expect(
      parseConfig(baseEnv({ ...baseProd, TURNSTILE_SECRET_KEY: "turnstile-prod-key" }))
        .TURNSTILE_SECRET_KEY,
    ).toBe("turnstile-prod-key");
  });
});

describe("config LOG_LEVEL", () => {
  it("defaults to info and rejects unknown levels", () => {
    expect(parseConfig(baseEnv()).LOG_LEVEL).toBe("info");
    expect(parseConfig(baseEnv({ LOG_LEVEL: "trace" })).LOG_LEVEL).toBe("trace");
    expect(() => parseConfig(baseEnv({ LOG_LEVEL: "verbose" }))).toThrow(/LOG_LEVEL/);
  });
});

describe("config APP_ORIGIN", () => {
  it("normalises trailing slash, rejects paths/query/hash, requires https in production", () => {
    expect(parseAppOrigin("http://localhost:5173/", "development")).toBe("http://localhost:5173");
    expect(() => parseAppOrigin("http://localhost:5173/app", "development")).toThrow(/origin only/);
    expect(() => parseAppOrigin("http://localhost:5173?x=1", "development")).toThrow(/origin only/);
    expect(() => parseAppOrigin("http://localhost:5173#frag", "development")).toThrow(/origin only/);
    expect(() => parseAppOrigin("http://localhost:5173", "production")).toThrow(/https/);
    expect(parseAppOrigin("https://portal.example.com/", "production")).toBe(
      "https://portal.example.com",
    );
    expect(() => parseConfig(baseEnv({ APP_ORIGIN: "https://x.example.com//" }))).toThrow();
    expect(parseConfig(baseEnv({ APP_ORIGIN: "https://x.example.com/" })).cookieSecure).toBe(true);
  });
});

describe("config TRUST_PROXY", () => {
  it("parses false/0/empty, integers, true and subnet strings", () => {
    expect(parseTrustProxy(undefined)).toBe(1);
    expect(parseTrustProxy("false")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("2")).toBe(2);
    expect(parseTrustProxy("true")).toBe(true);
    expect(parseTrustProxy("loopback")).toBe("loopback");
    expect(parseTrustProxy("10.0.0.0/8, 127.0.0.1")).toBe("10.0.0.0/8, 127.0.0.1");
    expect(parseConfig(baseEnv({ TRUST_PROXY: "0" })).TRUST_PROXY).toBe(false);
  });
});

describe("config rate limits", () => {
  it("RATE_LIMIT_DISABLED is honoured outside production and ignored in production", () => {
    expect(parseConfig(baseEnv({ RATE_LIMIT_DISABLED: "1" })).RATE_LIMIT_DISABLED).toBe(true);
    expect(parseConfig(baseEnv()).RATE_LIMIT_DISABLED).toBe(false);
    const prod = parseConfig(
      baseEnv({
        NODE_ENV: "production",
        APP_ORIGIN: "https://portal.example.com",
        CRON_SECRET: "c".repeat(40),
        TURNSTILE_SECRET_KEY: "turnstile-prod-key",
        RATE_LIMIT_DISABLED: "1",
      }),
    );
    expect(prod.RATE_LIMIT_DISABLED).toBe(false);
  });

  it("GLOBAL_RATE_LIMIT_PER_MIN defaults to 300 and validates positive integers", () => {
    expect(parseConfig(baseEnv()).GLOBAL_RATE_LIMIT_PER_MIN).toBe(300);
    expect(
      parseConfig(baseEnv({ GLOBAL_RATE_LIMIT_PER_MIN: "500" })).GLOBAL_RATE_LIMIT_PER_MIN,
    ).toBe(500);
    expect(() => parseConfig(baseEnv({ GLOBAL_RATE_LIMIT_PER_MIN: "0" }))).toThrow(
      /GLOBAL_RATE_LIMIT_PER_MIN/,
    );
    expect(() => parseConfig(baseEnv({ GLOBAL_RATE_LIMIT_PER_MIN: "-5" }))).toThrow(
      /GLOBAL_RATE_LIMIT_PER_MIN/,
    );
    expect(() => parseConfig(baseEnv({ GLOBAL_RATE_LIMIT_PER_MIN: "abc" }))).toThrow(
      /GLOBAL_RATE_LIMIT_PER_MIN/,
    );
  });
});

describe("config TRUST_PROXY production safety", () => {
  it("rejects TRUST_PROXY=true in production but allows false/integer/subnet", () => {
    const prod = {
      NODE_ENV: "production",
      APP_ORIGIN: "https://portal.example.com",
      CRON_SECRET: "c".repeat(40),
      TURNSTILE_SECRET_KEY: "turnstile-prod-key",
    };
    expect(() => parseConfig(baseEnv({ ...prod, TRUST_PROXY: "true" }))).toThrow(
      /TRUST_PROXY=true is unsafe in production; use a hop count or subnet\/address string/,
    );
    expect(parseConfig(baseEnv({ ...prod, TRUST_PROXY: "false" })).TRUST_PROXY).toBe(false);
    expect(parseConfig(baseEnv({ ...prod, TRUST_PROXY: "2" })).TRUST_PROXY).toBe(2);
    expect(
      parseConfig(baseEnv({ ...prod, TRUST_PROXY: "10.0.0.0/8" })).TRUST_PROXY,
    ).toBe("10.0.0.0/8");
  });
});

describe("config REVALIDATE_SECRET", () => {
  it("is optional, trimmed, >=32 chars when set, and rejects placeholders in production", () => {
    expect(parseConfig(baseEnv()).REVALIDATE_SECRET).toBeUndefined();
    expect(parseConfig(baseEnv({ REVALIDATE_SECRET: "   " })).REVALIDATE_SECRET).toBeUndefined();
    expect(() => parseConfig(baseEnv({ REVALIDATE_SECRET: "short" }))).toThrow(
      /REVALIDATE_SECRET must be at least 32 characters/,
    );
    const secret = "r".repeat(32);
    expect(parseConfig(baseEnv({ REVALIDATE_SECRET: `  ${secret}  ` })).REVALIDATE_SECRET).toBe(
      secret,
    );
    // Placeholders are tolerated outside production.
    expect(
      parseConfig(baseEnv({ REVALIDATE_SECRET: "replace-with-32-plus-random-bytes" }))
        .REVALIDATE_SECRET,
    ).toBe("replace-with-32-plus-random-bytes");

    const prod = {
      NODE_ENV: "production",
      APP_ORIGIN: "https://portal.example.com",
      CRON_SECRET: "c".repeat(40),
      TURNSTILE_SECRET_KEY: "turnstile-prod-key",
    };
    expect(() =>
      parseConfig(
        baseEnv({ ...prod, REVALIDATE_SECRET: "replace-with-32-plus-random-bytes" }),
      ),
    ).toThrow(/REVALIDATE_SECRET is still a placeholder/);
    expect(parseConfig(baseEnv({ ...prod, REVALIDATE_SECRET: secret })).REVALIDATE_SECRET).toBe(
      secret,
    );
  });
});
