/** Escape LIKE wildcards (`%`, `_`, `\`) so Prisma `contains` matches literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
