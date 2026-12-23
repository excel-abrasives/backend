import { describe, expect, it } from "vitest";
import {
  deriveSlug,
  deriveUniqueSlug,
  withDerivedSlugRetry,
  type SlugDb,
} from "../src/lib/slug.js";

function fakeSlugDb(existing: string[]): SlugDb {
  const delegate = {
    findUnique: async ({ where }: { where: { slug: string } }) =>
      existing.includes(where.slug) ? { id: "01EXISTINGSLUG000000000000" } : null,
  };
  return {
    product: delegate,
    category: delegate,
    industry: delegate,
    page: delegate,
  } as unknown as SlugDb;
}

describe("deriveSlug", () => {
  it("lowercases and replaces punctuation/spaces with single hyphens", () => {
    expect(deriveSlug("Single Pass Honing Tool!", 160, "product")).toBe(
      "single-pass-honing-tool",
    );
    expect(deriveSlug("Tools & Equipment (2026)", 160, "product")).toBe(
      "tools-equipment-2026",
    );
  });

  it("collapses runs of whitespace and trims hyphens", () => {
    expect(deriveSlug("  A   B  ", 120, "category")).toBe("a-b");
  });

  it("strips diacritics (NFKD + combining marks)", () => {
    expect(deriveSlug("CBN — Precisión Tools", 120, "product")).toBe(
      "cbn-precision-tools",
    );
  });

  it("uses the fallback for emoji/punctuation-only input", () => {
    expect(deriveSlug("🚀✨!!!", 120, "product")).toBe("product");
    expect(deriveSlug("___", 120, "page")).toBe("page");
  });

  it("caps at maxLen without leaving a trailing hyphen", () => {
    const capped = deriveSlug("abcde fghij", 6, "product");
    expect(capped).toBe("abcde");
    expect(capped.endsWith("-")).toBe(false);

    const long = deriveSlug("word ".repeat(50), 10, "product");
    expect(long.length).toBeLessThanOrEqual(10);
    expect(long.endsWith("-")).toBe(false);
    expect(long.startsWith("word-word")).toBe(true);
  });
});

describe("deriveUniqueSlug", () => {
  it("returns the base slug when free", async () => {
    await expect(
      deriveUniqueSlug(fakeSlugDb([]), "product", "Acme Tools", 160, "product"),
    ).resolves.toBe("acme-tools");
  });

  it("appends -2, -3… on collisions", async () => {
    await expect(
      deriveUniqueSlug(fakeSlugDb(["acme"]), "product", "Acme", 160, "product"),
    ).resolves.toBe("acme-2");
    await expect(
      deriveUniqueSlug(fakeSlugDb(["acme", "acme-2"]), "product", "Acme", 160, "product"),
    ).resolves.toBe("acme-3");
  });

  it("de-duplicates fallback slugs too", async () => {
    await expect(
      deriveUniqueSlug(fakeSlugDb(["product"]), "product", "🚀", 160, "product"),
    ).resolves.toBe("product-2");
  });

  it("keeps the suffixed slug within maxLen", async () => {
    const base = "a".repeat(10);
    const result = await deriveUniqueSlug(
      fakeSlugDb([base]),
      "product",
      "a".repeat(12),
      10,
      "product",
    );
    expect(result).toBe("aaaaaaaa-2");
    expect(result.length).toBeLessThanOrEqual(10);
    expect(result.endsWith("-")).toBe(false);
  });
});

describe("withDerivedSlugRetry", () => {
  it("retries a derived-slug create after P2002", async () => {
    let calls = 0;
    const result = await withDerivedSlugRetry(true, async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("duplicate"), { code: "P2002" });
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(2);
  });

  it("retries many concurrent collisions (up to the bounded cap) and can exhaust", async () => {
    let calls = 0;
    const result = await withDerivedSlugRetry(true, async () => {
      calls += 1;
      if (calls <= 8) throw Object.assign(new Error("duplicate"), { code: "P2002" });
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(9);

    let exhaustCalls = 0;
    const err = Object.assign(new Error("duplicate"), { code: "P2002" });
    await expect(
      withDerivedSlugRetry(
        true,
        async () => {
          exhaustCalls += 1;
          throw err;
        },
        4,
      ),
    ).rejects.toBe(err);
    expect(exhaustCalls).toBe(4);
  });

  it("does not retry explicit slugs", async () => {
    let calls = 0;
    const err = Object.assign(new Error("duplicate"), { code: "P2002" });
    await expect(
      withDerivedSlugRetry(false, async () => {
        calls += 1;
        throw err;
      }),
    ).rejects.toBe(err);
    expect(calls).toBe(1);
  });
});
