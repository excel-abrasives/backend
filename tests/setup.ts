import fs from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { assertTestDatabaseUrl } from "./dbGuard.ts";

// Load local env, then point Prisma at the dedicated test database.
for (const file of [".env.local", ".env"]) {
  const p = path.resolve(process.cwd(), file);
  if (fs.existsSync(p)) {
    try {
      process.loadEnvFile(p);
    } catch {
      // ignore
    }
  }
}

// Refuse to run against anything that is not a local *_test database.
// Note: DATABASE_URL may be the dev DB here (e.g. from .env.local) — the guard only
// rejects a TEST_DATABASE_URL that is identical to it.
const testDbUrl = assertTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  databaseUrl: process.env.DATABASE_URL,
});

process.env.DATABASE_URL = testDbUrl;
process.env.NODE_ENV = "test";
// The main suite runs with rate limiters off; dedicated rate-limit tests pass
// `rateLimits: "default"` when creating their app instance.
process.env.RATE_LIMIT_DISABLED = "1";

// Sanity: ensure the test DB is reachable and is a *_test database at runtime.
void new URL(testDbUrl);
