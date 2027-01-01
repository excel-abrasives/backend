import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// Local dev: load .env.local / .env into process.env without overriding existing vars.
// Node >= 20.12 built-in parser — no dotenv dependency.
// Vitest loads the same env files in tests/setup.ts before any test module is imported.
if (!process.env.VITEST) {
  for (const file of [".env.local", ".env"]) {
    const p = path.resolve(process.cwd(), file);
    if (fs.existsSync(p)) {
      try {
        process.loadEnvFile(p);
      } catch {
        // ignore malformed/missing file; schema validation below will fail fast on real gaps
      }
    }
  }
}

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const PLACEHOLDER_PATTERN = /replace[-_]with/i;

export type TrustProxySetting = boolean | number | string;

/**
 * TRUST_PROXY parsing:
 *   "false" / "0" / "" → false
 *   integer string     → number (hop count)
 *   "true"             → true
 *   anything else      → passed through as an Express subnet/address string
 */
export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
  if (raw === undefined) return 1;
  const value = raw.trim();
  if (value === "" || value.toLowerCase() === "false" || value === "0") return false;
  if (value.toLowerCase() === "true") return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

/**
 * APP_ORIGIN must be a bare origin (scheme://host[:port]) with no path, query or hash.
 * A single trailing slash is normalised away. Production must use https://.
 */
export function parseAppOrigin(raw: string, nodeEnv: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("APP_ORIGIN must be a valid URL origin");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("APP_ORIGIN must use http:// or https://");
  }
  if (url.username || url.password) {
    throw new Error("APP_ORIGIN must not contain credentials");
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("APP_ORIGIN must be an origin only (no path, query or hash)");
  }
  if (nodeEnv === "production" && url.protocol !== "https:") {
    throw new Error("APP_ORIGIN must use https:// in production");
  }
  return url.origin;
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  APP_ORIGIN: z.string().min(1),
  PUBLIC_SITE_URL: z.string().url().optional(),
  REVALIDATE_SECRET: z.string().optional(),
  STORAGE_DIR: z.string().default("./storage"),
  ANDROID_APK_PATH: z.string().optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  CRON_SECRET: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().optional(),
  SMTP_SECURE: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  UPI_VPA: z.string().optional(),
  UPI_PAYEE_NAME: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  RATE_LIMIT_DISABLED: z.string().optional(),
  GLOBAL_RATE_LIMIT_PER_MIN: z.string().optional(),
});

export type RawEnv = Record<string, string | undefined>;

export interface ParsedConfig {
  NODE_ENV: "development" | "test" | "production";
  PORT: number;
  DATABASE_URL: string;
  SESSION_SECRET: string;
  JWT_SECRET: string;
  APP_ORIGIN: string;
  PUBLIC_SITE_URL?: string;
  REVALIDATE_SECRET?: string;
  STORAGE_DIR: string;
  ANDROID_APK_PATH?: string;
  LOG_LEVEL: LogLevel;
  CRON_SECRET?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  SMTP_HOST?: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  UPI_VPA?: string;
  UPI_PAYEE_NAME?: string;
  TRUST_PROXY: TrustProxySetting;
  RATE_LIMIT_DISABLED: boolean;
  GLOBAL_RATE_LIMIT_PER_MIN: number;
  cookieSecure: boolean;
  isTest: boolean;
  isProduction: boolean;
}

/** Pure config parser: validate a raw env map and return the effective config. */
export function parseConfig(raw: RawEnv): ParsedConfig {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === "production";

  if (isProduction) {
    if (PLACEHOLDER_PATTERN.test(env.SESSION_SECRET)) {
      throw new Error("Invalid environment configuration: SESSION_SECRET is still a placeholder value");
    }
    if (PLACEHOLDER_PATTERN.test(env.JWT_SECRET)) {
      throw new Error("Invalid environment configuration: JWT_SECRET is still a placeholder value");
    }
  }

  const cronSecret = env.CRON_SECRET?.trim() ? env.CRON_SECRET.trim() : undefined;
  if (cronSecret !== undefined && cronSecret.length < 32) {
    throw new Error("Invalid environment configuration: CRON_SECRET must be at least 32 characters when set");
  }
  if (isProduction && cronSecret === undefined) {
    throw new Error("Invalid environment configuration: CRON_SECRET is required in production");
  }
  if (isProduction && cronSecret !== undefined && PLACEHOLDER_PATTERN.test(cronSecret)) {
    throw new Error("Invalid environment configuration: CRON_SECRET is still a placeholder value");
  }

  const revalidateSecret = env.REVALIDATE_SECRET?.trim()
    ? env.REVALIDATE_SECRET.trim()
    : undefined;
  if (revalidateSecret !== undefined && revalidateSecret.length < 32) {
    throw new Error(
      "Invalid environment configuration: REVALIDATE_SECRET must be at least 32 characters when set",
    );
  }
  if (
    isProduction &&
    revalidateSecret !== undefined &&
    PLACEHOLDER_PATTERN.test(revalidateSecret)
  ) {
    throw new Error("Invalid environment configuration: REVALIDATE_SECRET is still a placeholder value");
  }

  const turnstileKey = env.TURNSTILE_SECRET_KEY?.trim()
    ? env.TURNSTILE_SECRET_KEY.trim()
    : undefined;
  if (isProduction && turnstileKey === undefined) {
    throw new Error("Invalid environment configuration: TURNSTILE_SECRET_KEY is required in production");
  }
  if (isProduction && turnstileKey !== undefined && PLACEHOLDER_PATTERN.test(turnstileKey)) {
    throw new Error("Invalid environment configuration: TURNSTILE_SECRET_KEY is still a placeholder value");
  }

  let APP_ORIGIN: string;
  try {
    APP_ORIGIN = parseAppOrigin(env.APP_ORIGIN, env.NODE_ENV);
  } catch (err) {
    throw new Error(`Invalid environment configuration: ${(err as Error).message}`);
  }

  // Rate limiting can never be disabled in production, whatever the env says.
  const RATE_LIMIT_DISABLED =
    env.RATE_LIMIT_DISABLED === "1" || env.RATE_LIMIT_DISABLED === "true" ? !isProduction : false;

  let GLOBAL_RATE_LIMIT_PER_MIN = 300;
  if (env.GLOBAL_RATE_LIMIT_PER_MIN !== undefined && env.GLOBAL_RATE_LIMIT_PER_MIN.trim() !== "") {
    const n = Number(env.GLOBAL_RATE_LIMIT_PER_MIN.trim());
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(
        "Invalid environment configuration: GLOBAL_RATE_LIMIT_PER_MIN must be a positive integer",
      );
    }
    GLOBAL_RATE_LIMIT_PER_MIN = n;
  }

  const androidApkPath = env.ANDROID_APK_PATH?.trim()
    ? env.ANDROID_APK_PATH.trim()
    : undefined;

  const smtpHost = env.SMTP_HOST?.trim() ? env.SMTP_HOST.trim() : undefined;
  const smtpUser = env.SMTP_USER?.trim() ? env.SMTP_USER.trim() : undefined;
  const smtpPass = env.SMTP_PASS?.trim() ? env.SMTP_PASS.trim() : undefined;
  let SMTP_PORT = 587;
  if (env.SMTP_PORT !== undefined && env.SMTP_PORT.trim() !== "") {
    const n = Number(env.SMTP_PORT.trim());
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      throw new Error("Invalid environment configuration: SMTP_PORT must be a port number (1-65535)");
    }
    SMTP_PORT = n;
  }
  const smtpSecureRaw = env.SMTP_SECURE?.trim().toLowerCase();
  const SMTP_SECURE =
    smtpSecureRaw === "true" || smtpSecureRaw === "1"
      ? true
      : smtpSecureRaw === "false" || smtpSecureRaw === "0"
        ? false
        : SMTP_PORT === 465;

  const trustProxy = parseTrustProxy(env.TRUST_PROXY);
  if (isProduction && trustProxy === true) {
    throw new Error(
      "Invalid environment configuration: TRUST_PROXY=true is unsafe in production; use a hop count or subnet/address string",
    );
  }

  return {
    ...env,
    ANDROID_APK_PATH: androidApkPath,
    SMTP_HOST: smtpHost,
    SMTP_PORT,
    SMTP_SECURE,
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPass,
    REVALIDATE_SECRET: revalidateSecret,
    TURNSTILE_SECRET_KEY: turnstileKey,
    APP_ORIGIN,
    TRUST_PROXY: trustProxy,
    RATE_LIMIT_DISABLED,
    GLOBAL_RATE_LIMIT_PER_MIN,
    // Cookie Secure is driven by APP_ORIGIN, never by the shell's NODE_ENV.
    cookieSecure: APP_ORIGIN.startsWith("https://"),
    isTest: env.NODE_ENV === "test",
    isProduction,
  };
}

export const config = parseConfig(process.env);
