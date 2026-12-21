import type { PaymentMode, PaymentSource, PaymentStatus, Prisma } from "@prisma/client";
import { formatMoney } from "../lib/money.js";
import type { AuthContext } from "../types.js";

export const paymentInclude = {
  proforma: { select: { piNo: true } },
  customer: { select: { name: true } },
  creator: { select: { id: true, name: true } },
  approver: { select: { id: true, name: true } },
} satisfies Prisma.PaymentInclude;

export type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export interface PaymentResponse {
  id: string;
  proformaId: string;
  piNo: string | null;
  customerId: string;
  customerName: string;
  amount: string;
  mode: PaymentMode;
  reference: string | null;
  paidOn: string;
  source: PaymentSource;
  status: PaymentStatus;
  createdBy: { id: string; name: string } | null;
  approvedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export function serializePayment(row: PaymentRow): PaymentResponse {
  return {
    id: row.id,
    proformaId: row.proformaId,
    piNo: row.proforma.piNo,
    customerId: row.customerId,
    customerName: row.customer.name,
    amount: formatMoney(row.amount),
    mode: row.mode,
    reference: row.reference,
    paidOn: row.paidOn.toISOString().slice(0, 10),
    source: row.source,
    status: row.status,
    createdBy: row.creator ? { id: row.creator.id, name: row.creator.name } : null,
    approvedBy: row.approver ? { id: row.approver.id, name: row.approver.name } : null,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Approvers (payments.approve) and users with proformas.view_all see every payment. */
export function canSeeAllPayments(auth: AuthContext): boolean {
  return (
    auth.permissions.includes("payments.approve") ||
    auth.permissions.includes("proformas.view_all")
  );
}

/**
 * List scope for payments: approvers/view-all see all; others see payments they
 * created or that belong to a proforma they created.
 */
export function paymentScopeWhere(auth: AuthContext): Prisma.PaymentWhereInput {
  if (canSeeAllPayments(auth)) return {};
  return {
    OR: [{ createdBy: auth.user.id }, { proforma: { createdBy: auth.user.id } }],
  };
}
