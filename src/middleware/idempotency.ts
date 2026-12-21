import { createHash } from "node:crypto";
import type { Request } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { conflict, unauthenticated, validationError } from "../lib/errors.js";

export const IDEMPOTENCY_KEY_MAX_LENGTH = 80;

/**
 * Read and validate the optional `Idempotency-Key` header.
 * Returns null when absent; throws 400 VALIDATION_ERROR details.idempotencyKey when invalid.
 */
export function readIdempotencyKey(req: Request): string | null {
  const raw = req.headers["idempotency-key"];
  if (raw === undefined) return null;
  if (typeof raw !== "string") {
    throw validationError("Validation failed", {
      idempotencyKey: "Idempotency-Key must be a single header value",
    });
  }
  const key = raw.trim();
  if (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw validationError("Validation failed", {
      idempotencyKey: `Idempotency-Key must be 1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters`,
    });
  }
  return key;
}

/**
 * Entity-level idempotency key value for models whose `idempotency_key` column is
 * globally unique (customers, payments, visits). Scoped by user so two users can
 * use the same client key without colliding; fits the VARCHAR(80) column.
 */
export function entityIdempotencyKey(userId: string, key: string): string {
  const composite = `${userId}:${key}`;
  if (composite.length <= IDEMPOTENCY_KEY_MAX_LENGTH) return composite;
  return `sha256:${createHash("sha256").update(composite).digest("hex")}`;
}

export interface IdempotentCreateContext {
  /** Raw validated header value, or null when the header was absent. */
  idempotencyKey: string | null;
  /** User-scoped value safe to store in a globally unique entity idempotency_key column. */
  entityIdempotencyKey: string | null;
}

export interface IdempotentCreateOptions<TBody> {
  req: Request;
  /** Stored in idempotency_keys.endpoint, e.g. "POST /api/v1/customers". */
  endpoint: string;
  /** Stored in idempotency_keys.entity_type, e.g. "customer". */
  entityType: string;
  /** Status code stored and replayed; defaults to 201. */
  statusCode?: number;
  /**
   * Runs inside one transaction and must write the entity (+ audit row). The helper
   * writes the idempotency_keys row in the same transaction.
   */
  create: (
    tx: Prisma.TransactionClient,
    context: IdempotentCreateContext,
  ) => Promise<{ entityId: string; body: TBody }>;
  /** Load and serialise the original entity for replay; return null when missing. */
  replay: (
    entityId: string,
    record: { endpoint: string; entityType: string; statusCode: number },
  ) => Promise<TBody | null>;
}

export interface IdempotentResult<TBody> {
  status: number;
  body: TBody;
  replayed: boolean;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "P2002"
  );
}

/**
 * Execute a create with optional Idempotency-Key support.
 *
 * - No header → normal transactional create.
 * - Header found in idempotency_keys for (user, key) → replay original status + body.
 * - Concurrent duplicate insert (P2002) → re-read and replay instead of 500.
 */
export async function withIdempotency<TBody>(
  options: IdempotentCreateOptions<TBody>,
): Promise<IdempotentResult<TBody>> {
  const auth = options.req.auth;
  if (!auth) throw unauthenticated();

  const userId = auth.user.id;
  const key = readIdempotencyKey(options.req);
  const statusCode = options.statusCode ?? 201;

  if (key === null) {
    const created = await prisma.$transaction((tx) =>
      options.create(tx, { idempotencyKey: null, entityIdempotencyKey: null }),
    );
    return { status: statusCode, body: created.body, replayed: false };
  }

  const replayRecord = async (record: {
    entityId: string;
    endpoint: string;
    entityType: string;
    statusCode: number;
  }): Promise<IdempotentResult<TBody>> => {
    const body = await options.replay(record.entityId, {
      endpoint: record.endpoint,
      entityType: record.entityType,
      statusCode: record.statusCode,
    });
    if (body === null) {
      throw conflict("Idempotency key points to a record that no longer exists");
    }
    return { status: record.statusCode, body, replayed: true };
  };

  const existing = await prisma.idempotencyKey.findUnique({
    where: { userId_key: { userId, key } },
  });
  if (existing) {
    if (existing.endpoint !== options.endpoint) {
      throw conflict("Idempotency-Key was already used for a different request");
    }
    return replayRecord(existing);
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const result = await options.create(tx, {
        idempotencyKey: key,
        entityIdempotencyKey: entityIdempotencyKey(userId, key),
      });
      await tx.idempotencyKey.create({
        data: {
          key,
          userId,
          endpoint: options.endpoint,
          entityType: options.entityType,
          entityId: result.entityId,
          statusCode,
        },
      });
      return result;
    });
    return { status: statusCode, body: created.body, replayed: false };
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
    // A concurrent request may have committed the same (userId, key) first.
    const raced = await prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId, key } },
    });
    if (raced) {
      if (raced.endpoint !== options.endpoint) {
        throw conflict("Idempotency-Key was already used for a different request");
      }
      return replayRecord(raced);
    }
    throw err;
  }
}
