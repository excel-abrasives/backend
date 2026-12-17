import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// Local dev: load .env.local / .env into process.env without overriding existing vars.
// Node >= 20.12 built-in parser — no dotenv dependency.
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

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(16),
  JWT_SECRET: z.string().min(16),
  APP_ORIGIN: z.string().url(),
  PUBLIC_SITE_URL: z.string().url().optional(),
  STORAGE_DIR: z.string().default("./storage"),
  LOG_LEVEL: z.string().default("info"),
  CRON_SECRET: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  UPI_VPA: z.string().optional(),
  UPI_PAYEE_NAME: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  throw new Error(`Invalid environment configuration: ${issues}`);
}

const env = parsed.data;

export const config = {
  ...env,
  // Cookie Secure is driven by APP_ORIGIN, never by the shell's NODE_ENV.
  cookieSecure: env.APP_ORIGIN.startsWith("https://"),
  isTest: env.NODE_ENV === "test",
} as const;
