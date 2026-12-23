import type { Customer, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { formatMoneyNullable } from "../lib/money.js";
import { normalizeMobile } from "../lib/mobile.js";
import { validationError } from "../lib/errors.js";

export interface CustomerOwner {
  id: string;
  name: string;
}

export const customerInclude = {
  owner: { select: { id: true, name: true } },
} satisfies Prisma.CustomerInclude;

export type CustomerRow = Customer & { owner: CustomerOwner | null };

export interface CustomerResponse {
  id: string;
  name: string;
  contactPerson: string | null;
  mobile: string;
  email: string | null;
  billingAddress: string;
  gstin: string | null;
  pan: string | null;
  stateCode: string | null;
  dispatchRule: Customer["dispatchRule"];
  advancePctDefault: string | null;
  creditLimit: string | null;
  creditDays: number | null;
  notes: string | null;
  isActive: boolean;
  createdBy: string;
  owner: CustomerOwner | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerListItem {
  id: string;
  name: string;
  contactPerson: string | null;
  mobile: string;
  email: string | null;
  dispatchRule: Customer["dispatchRule"];
  advancePctDefault: string | null;
  isActive: boolean;
  createdAt: string;
  owner: CustomerOwner | null;
}

export interface CustomerDuplicate {
  id: string;
  name: string;
  mobile: string;
}

export function serializeCustomer(customer: CustomerRow): CustomerResponse {
  return {
    id: customer.id,
    name: customer.name,
    contactPerson: customer.contactPerson,
    mobile: customer.mobile,
    email: customer.email,
    billingAddress: customer.billingAddress,
    gstin: customer.gstin,
    pan: customer.pan,
    stateCode: customer.stateCode,
    dispatchRule: customer.dispatchRule,
    advancePctDefault: formatMoneyNullable(customer.advancePctDefault),
    creditLimit: formatMoneyNullable(customer.creditLimit),
    creditDays: customer.creditDays,
    notes: customer.notes,
    isActive: customer.isActive,
    createdBy: customer.createdBy,
    owner: customer.owner ? { id: customer.owner.id, name: customer.owner.name } : null,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

export function serializeCustomerListItem(customer: CustomerRow): CustomerListItem {
  return {
    id: customer.id,
    name: customer.name,
    contactPerson: customer.contactPerson,
    mobile: customer.mobile,
    email: customer.email,
    dispatchRule: customer.dispatchRule,
    advancePctDefault: formatMoneyNullable(customer.advancePctDefault),
    isActive: customer.isActive,
    createdAt: customer.createdAt.toISOString(),
    owner: customer.owner ? { id: customer.owner.id, name: customer.owner.name } : null,
  };
}

export async function assertAssignableExec(
  client: Pick<Prisma.TransactionClient, "user">,
  ownerId: string | null,
): Promise<void> {
  if (ownerId === null) return;
  const exec = await client.user.findFirst({
    where: { id: ownerId, role: "SALES_EXEC", isActive: true },
    select: { id: true },
  });
  if (!exec) {
    throw validationError("Validation failed", {
      ownerId: "Unknown or inactive sales executive",
    });
  }
}

/**
 * Soft duplicate lookup: existing customers with the same normalised mobile OR
 * exact name (DB collation is case-insensitive), excluding the given customer id.
 */
export async function findDuplicateCustomers(
  name: string,
  mobile: string,
  excludeId?: string,
  client: Pick<Prisma.TransactionClient, "customer"> = prisma,
): Promise<CustomerDuplicate[]> {
  const normalizedMobile = normalizeMobile(mobile);
  const rows = await client.customer.findMany({
    where: excludeId !== undefined ? { id: { not: excludeId } } : {},
    select: { id: true, name: true, mobile: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.filter(
    (row) =>
      row.name.toLowerCase() === name.toLowerCase() ||
      normalizeMobile(row.mobile) === normalizedMobile,
  );
}
