import { URL } from "node:url";

/**
 * Guard that the test database is a dedicated, local `*_test` database.
 * Throws with a clear message at startup when the env looks unsafe.
 */
export interface TestDbGuardOptions {
  testDatabaseUrl: string | undefined;
  databaseUrl: string | undefined;
  allowRemote?: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function assertTestDatabaseUrl(opts: TestDbGuardOptions): string {
  const raw = opts.testDatabaseUrl?.trim();
  if (!raw) {
    throw new Error("TEST_DATABASE_URL must be set to run tests");
  }

  let testUrl: URL;
  try {
    testUrl = new URL(raw);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid URL");
  }

  const dbName = decodeURIComponent(testUrl.pathname.replace(/^\//, ""));
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to run tests: TEST_DATABASE_URL database name "${dbName}" must end with "_test".`,
    );
  }

  if (opts.databaseUrl) {
    try {
      const appUrl = new URL(opts.databaseUrl);
      if (appUrl.href === testUrl.href) {
        throw new Error(
          "Refusing to run tests: TEST_DATABASE_URL must not be the same as DATABASE_URL.",
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Refusing to run tests")) throw err;
      // An unparseable DATABASE_URL is not our concern here; app config validates it separately.
    }
  }

  const host = testUrl.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host);
  const allowRemote = opts.allowRemote === true || process.env.ALLOW_REMOTE_TEST_DB === "1";
  if (!isLocal && !allowRemote) {
    throw new Error(
      `Refusing to run tests against non-local host "${host}". ` +
        "Use localhost/127.0.0.1/::1, or set ALLOW_REMOTE_TEST_DB=1 if you really mean it.",
    );
  }

  return raw;
}
