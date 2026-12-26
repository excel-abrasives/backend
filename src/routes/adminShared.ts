import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { newId } from "../lib/ulid.js";

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugField(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(SLUG_RE, "Invalid slug");
}

export function nullableString(max: number) {
  return z.string().max(max).nullable().optional();
}

export async function upsertRedirect(
  tx: Prisma.TransactionClient,
  fromPath: string,
  toPath: string,
  statusCode = 301,
) {
  await tx.redirect.upsert({
    where: { fromPath },
    create: { id: newId(), fromPath, toPath, statusCode },
    update: { toPath, statusCode },
  });
}
