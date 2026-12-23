import type { Prisma } from "@prisma/client";

export type SlugModel = "product" | "category" | "industry" | "page";

export type SlugDb = Pick<Prisma.TransactionClient, SlugModel>;

interface SlugDelegate {
  findUnique(args: {
    where: { slug: string };
    select: { id: true };
  }): Promise<{ id: string } | null>;
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function clip(value: string, maxLen: number): string {
  return value.slice(0, maxLen).replace(/-+$/g, "");
}

/** Derive a URL slug from source text; empty results use `fallback` (D-51). */
export function deriveSlug(source: string, maxLen: number, fallback: string): string {
  let slug = normalize(source);
  if (slug.length > maxLen) slug = clip(slug, maxLen);
  if (slug.length === 0) slug = clip(normalize(fallback), maxLen);
  return slug || fallback.slice(0, maxLen);
}

function withSuffix(base: string, n: number, maxLen: number): string {
  const suffix = `-${n}`;
  const head = base.slice(0, Math.max(0, maxLen - suffix.length)).replace(/-+$/g, "");
  return `${head}${suffix}`;
}

async function slugExists(db: SlugDb, model: SlugModel, slug: string): Promise<boolean> {
  const delegate = db[model] as unknown as SlugDelegate;
  const row = await delegate.findUnique({ where: { slug }, select: { id: true } });
  return row !== null;
}

/** Derive a slug and append `-2`, `-3`… until it is unused for the model. */
export async function deriveUniqueSlug(
  db: SlugDb,
  model: SlugModel,
  source: string,
  maxLen: number,
  fallback: string,
): Promise<string> {
  const base = deriveSlug(source, maxLen, fallback);
  let candidate = base;
  let n = 2;
  while (await slugExists(db, model, candidate)) {
    candidate = withSuffix(base, n, maxLen);
    n += 1;
  }
  return candidate;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "P2002"
  );
}

/** Retry a derived-slug create on P2002 (bounded), re-deriving the next suffix each attempt. */
export async function withDerivedSlugRetry<T>(
  derived: boolean,
  run: () => Promise<T>,
  maxAttempts = 16,
): Promise<T> {
  if (!derived) return run();
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      if (!isUniqueConstraintError(err)) throw err;
      lastError = err;
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(10 * (attempt + 1), 80)),
        );
      }
    }
  }
  throw lastError;
}
