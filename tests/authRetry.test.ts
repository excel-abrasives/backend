import { describe, expect, it, vi } from "vitest";
import { withWriteConflictRetry } from "../src/services/auth.js";

/**
 * Two app logins racing on the same `users.lastLoginAt` row make Prisma throw
 * P2034 (write conflict / deadlock); the login must retry instead of surfacing 500.
 */
describe("withWriteConflictRetry", () => {
  it("retries a P2034 write conflict and returns the eventual result", async () => {
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        const err = new Error("Transaction failed due to a write conflict") as Error & {
          code: string;
        };
        err.code = "P2034";
        throw err;
      }
      return "ok";
    });

    await expect(withWriteConflictRetry(run, 3, 1)).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("rethrows a non-P2034 error immediately without retrying", async () => {
    const run = vi.fn(async () => {
      const err = new Error("unique constraint") as Error & { code: string };
      err.code = "P2002";
      throw err;
    });

    await expect(withWriteConflictRetry(run, 3, 1)).rejects.toThrow("unique constraint");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("gives up after the attempt budget and rethrows the last P2034", async () => {
    const run = vi.fn(async () => {
      const err = new Error("deadlock") as Error & { code: string };
      err.code = "P2034";
      throw err;
    });

    await expect(withWriteConflictRetry(run, 2, 1)).rejects.toThrow("deadlock");
    expect(run).toHaveBeenCalledTimes(2);
  });
});