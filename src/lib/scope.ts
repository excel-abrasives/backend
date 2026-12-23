import type { Prisma } from "@prisma/client";
import type { AuthContext } from "../types.js";

/** Permission / scope predicates shared by every route (docs/api-contract.md#permission-flags). */

export const canViewAllProformas = (auth: AuthContext): boolean =>
  auth.permissions.includes("proformas.view_all");

export const canViewAllVisits = (auth: AuthContext): boolean =>
  auth.permissions.includes("visits.view_all");

export const canAssignCustomers = (auth: AuthContext): boolean =>
  auth.permissions.includes("customers.assign");

/** Approvers (payments.approve) and users with proformas.view_all see every payment. */
export const canSeeAllPayments = (auth: AuthContext): boolean =>
  auth.permissions.includes("payments.approve") || canViewAllProformas(auth);

/** Customers visible to the caller: all for proformas.view_all, else only owned customers. */
export function customerScopeWhere(auth: AuthContext): Prisma.CustomerWhereInput {
  return canViewAllProformas(auth) ? {} : { ownerId: auth.user.id };
}

export function scopedCustomerWhere(
  auth: AuthContext,
  id: string,
): Prisma.CustomerWhereInput {
  return { id, ...customerScopeWhere(auth) };
}

/** Proformas follow their customer's owner (created_by is not a fallback). */
export function proformaScopeWhere(auth: AuthContext): Prisma.ProformaWhereInput {
  return canViewAllProformas(auth)
    ? {}
    : { customer: { ownerId: auth.user.id } };
}

export function scopedProformaWhere(
  auth: AuthContext,
  id: string,
): Prisma.ProformaWhereInput {
  return { id, ...proformaScopeWhere(auth) };
}

/** Dispatch rows follow their proforma's customer owner. */
export function dispatchScopeWhere(auth: AuthContext): Prisma.DispatchEntryWhereInput {
  return canViewAllProformas(auth)
    ? {}
    : { proforma: { customer: { ownerId: auth.user.id } } };
}

/** Payments follow the proforma's customer owner unless the caller can see all payments. */
export function paymentScopeWhere(auth: AuthContext): Prisma.PaymentWhereInput {
  if (canSeeAllPayments(auth)) return {};
  return { proforma: { customer: { ownerId: auth.user.id } } };
}

/**
 * Visits visible to the caller: their own visits (including customer-less) or
 * visits on customers they own.
 */
export function visitScopeWhere(auth: AuthContext): Prisma.VisitWhereInput {
  if (canViewAllVisits(auth)) return {};
  return {
    OR: [
      { execId: auth.user.id },
      { customer: { ownerId: auth.user.id } },
    ],
  };
}

export function scopedVisitWhere(
  auth: AuthContext,
  id: string,
): Prisma.VisitWhereInput {
  return { id, ...visitScopeWhere(auth) };
}
