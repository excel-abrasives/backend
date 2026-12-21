import type { Prisma } from "@prisma/client";
import { effectivePermissions, type Permission } from "../lib/permissions.js";
import { newId } from "../lib/ulid.js";

export interface NotificationPayload {
  type: string;
  title: string;
  body: string;
  entityType?: string | null;
  entityId?: string | null;
}

type NotificationWriter = Pick<Prisma.TransactionClient, "notification">;
type UserReader = Pick<Prisma.TransactionClient, "user">;
type NotificationClient = NotificationWriter & UserReader;

/**
 * Insert one notification row per deduped user id. Returns the user ids that received a row.
 * Empty user ids are skipped; titles are capped at 160 chars (schema limit).
 */
export async function createNotifications(
  client: NotificationWriter,
  userIds: Array<string | null | undefined>,
  payload: NotificationPayload,
): Promise<string[]> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const userId of userIds) {
    if (typeof userId !== "string" || userId.length === 0) continue;
    if (seen.has(userId)) continue;
    seen.add(userId);
    unique.push(userId);
  }
  if (unique.length === 0) return [];

  await client.notification.createMany({
    data: unique.map((userId) => ({
      id: newId(),
      userId,
      type: payload.type,
      title: payload.title.slice(0, 160),
      body: payload.body,
      entityType: payload.entityType ?? null,
      entityId: payload.entityId ?? null,
    })),
  });
  return unique;
}

/** Active users whose effective permissions include `permission` (ADMIN always passes). */
export async function recipientsWithPermission(
  client: UserReader,
  permission: Permission,
): Promise<string[]> {
  const users = await client.user.findMany({
    where: { isActive: true },
    select: { id: true, role: true, permissions: true },
  });
  return users
    .filter((user) => effectivePermissions(user).includes(permission))
    .map((user) => user.id);
}

/** All active DISPATCH users. */
export async function dispatchRecipients(client: Pick<Prisma.TransactionClient, "user">): Promise<string[]> {
  const users = await client.user.findMany({
    where: { isActive: true, role: "DISPATCH" },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

export function paymentClaimRaisedPayload(
  paymentId: string,
  piNo: string | null,
  amount: string,
): NotificationPayload {
  return {
    type: "payment.claim_raised",
    title: "New payment claim",
    body: `Rs. ${amount} claimed on ${piNo ?? ""}`,
    entityType: "payment",
    entityId: paymentId,
  };
}

export function paymentApprovedPayload(
  paymentId: string,
  piNo: string | null,
  amount: string,
): NotificationPayload {
  return {
    type: "payment.approved",
    title: "Payment approved",
    body: `Rs. ${amount} approved on ${piNo ?? ""}`,
    entityType: "payment",
    entityId: paymentId,
  };
}

export function paymentRejectedPayload(
  paymentId: string,
  piNo: string | null,
  amount: string,
  reason: string,
): NotificationPayload {
  return {
    type: "payment.rejected",
    title: "Payment rejected",
    body: `Payment of Rs. ${amount} on ${piNo ?? ""} was rejected: ${reason}`,
    entityType: "payment",
    entityId: paymentId,
  };
}

export function gateMetPayload(proformaId: string, piNo: string | null): NotificationPayload {
  return {
    type: "pi.gate_met",
    title: "Ready to dispatch",
    body: `${piNo ?? ""} has met its payment terms and is ready for dispatch`,
    entityType: "proforma",
    entityId: proformaId,
  };
}

export interface PaymentClaimRaisedNotificationInput {
  proformaId: string;
  proformaCreatedBy: string;
  paymentId: string;
  piNo: string | null;
  amount: string;
}

/**
 * Insert `payment.claim_raised` rows for approvers ∪ PI creator (deduped) inside the
 * caller's transaction. Returns the notified user ids and payload for best-effort push.
 */
export async function notifyPaymentClaimRaised(
  client: NotificationClient,
  input: PaymentClaimRaisedNotificationInput,
): Promise<{ userIds: string[]; payload: NotificationPayload }> {
  const approvers = await recipientsWithPermission(client, "payments.approve");
  const payload = paymentClaimRaisedPayload(input.paymentId, input.piNo, input.amount);
  const userIds = await createNotifications(
    client,
    [...approvers, input.proformaCreatedBy],
    payload,
  );
  return { userIds, payload };
}
