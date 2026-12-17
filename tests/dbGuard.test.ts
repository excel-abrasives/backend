import { describe, expect, it } from "vitest";
import { assertTestDatabaseUrl } from "./dbGuard.ts";

const TEST_URL = "mysql://excel:excel_local_dev@127.0.0.1:3307/excel_abrasives_test";
const DEV_URL = "mysql://excel:excel_local_dev@127.0.0.1:3307/excel_abrasives";

describe("test database guard", () => {
  it("accepts a local *_test database URL", () => {
    expect(assertTestDatabaseUrl({ testDatabaseUrl: TEST_URL, databaseUrl: DEV_URL })).toBe(TEST_URL);
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const url = `mysql://u:p@${host}:3307/foo_test`;
      expect(assertTestDatabaseUrl({ testDatabaseUrl: url, databaseUrl: DEV_URL })).toBe(url);
    }
  });

  it("rejects a DB name that does not end with _test", () => {
    expect(() =>
      assertTestDatabaseUrl({ testDatabaseUrl: DEV_URL, databaseUrl: undefined }),
    ).toThrow(/must end with "_test"/);
    expect(() =>
      assertTestDatabaseUrl({
        testDatabaseUrl: "mysql://u:p@127.0.0.1:3307/excel_test_prod",
        databaseUrl: undefined,
      }),
    ).toThrow(/must end with "_test"/);
  });

  it("rejects a TEST_DATABASE_URL identical to DATABASE_URL", () => {
    expect(() =>
      assertTestDatabaseUrl({ testDatabaseUrl: TEST_URL, databaseUrl: TEST_URL }),
    ).toThrow(/must not be the same as DATABASE_URL/);
  });

  it("rejects a non-local host unless ALLOW_REMOTE_TEST_DB=1", () => {
    const remote = "mysql://u:p@db.example.com:3307/foo_test";
    const prev = process.env.ALLOW_REMOTE_TEST_DB;
    delete process.env.ALLOW_REMOTE_TEST_DB;
    try {
      expect(() =>
        assertTestDatabaseUrl({ testDatabaseUrl: remote, databaseUrl: DEV_URL }),
      ).toThrow(/non-local host/);
      expect(
        assertTestDatabaseUrl({ testDatabaseUrl: remote, databaseUrl: DEV_URL, allowRemote: true }),
      ).toBe(remote);
      process.env.ALLOW_REMOTE_TEST_DB = "1";
      expect(assertTestDatabaseUrl({ testDatabaseUrl: remote, databaseUrl: DEV_URL })).toBe(remote);
    } finally {
      if (prev === undefined) delete process.env.ALLOW_REMOTE_TEST_DB;
      else process.env.ALLOW_REMOTE_TEST_DB = prev;
    }
  });

  it("rejects a missing or unparseable URL", () => {
    expect(() =>
      assertTestDatabaseUrl({ testDatabaseUrl: undefined, databaseUrl: DEV_URL }),
    ).toThrow(/must be set/);
    expect(() =>
      assertTestDatabaseUrl({ testDatabaseUrl: "not a url", databaseUrl: DEV_URL }),
    ).toThrow(/valid URL/);
  });
});
