import { prisma } from "../db.js";
import { newId } from "../lib/ulid.js";

export interface AuditInput {
  actorId?: string | null;
  actorName: string;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  meta?: Record<string, unknown> | null;
  ip?: string | null;
}

/**
 * Append-only audit helper. There is deliberately no update or delete path for audit_log.
 * `client` may be a transaction client so the audit row commits atomically with the action.
 */
export async function audit(
  input: AuditInput,
  client: Pick<typeof prisma, "auditLog"> = prisma,
): Promise<void> {
  await client.auditLog.create({
    data: {
      id: newId(),
      actorId: input.actorId ?? null,
      actorName: input.actorName.slice(0, 120),
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      meta: input.meta === undefined || input.meta === null ? undefined : (input.meta as object),
      ip: input.ip ?? null,
    },
  });
}
