import type { Customer, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { formatMoneyNullable } from "../lib/money.js";

export interface CustomerResponse {
  id: string;
  name: string;
  contactPerson: string | null;
  mobile: string;
  email: string | null;
  billingAddress: string;
  gstin: string | null;
  stateCode: string | null;
  dispatchRule: Customer["dispatchRule"];
  advancePctDefault: string | null;
  creditLimit: string | null;
  creditDays: number | null;
  notes: string | null;
  isActive: boolean;
  createdBy: string;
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
}

export interface CustomerDuplicate {
  id: string;
  name: string;
  mobile: string;
}

export function serializeCustomer(customer: Customer): CustomerResponse {
  return {
    id: customer.id,
    name: customer.name,
    contactPerson: customer.contactPerson,
    mobile: customer.mobile,
    email: customer.email,
    billingAddress: customer.billingAddress,
    gstin: customer.gstin,
    stateCode: customer.stateCode,
    dispatchRule: customer.dispatchRule,
    advancePctDefault: formatMoneyNullable(customer.advancePctDefault),
    creditLimit: formatMoneyNullable(customer.creditLimit),
    creditDays: customer.creditDays,
    notes: customer.notes,
    isActive: customer.isActive,
    createdBy: customer.createdBy,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

export function serializeCustomerListItem(customer: Customer): CustomerListItem {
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
  };
}

/**
 * Soft duplicate lookup: existing customers with the same exact mobile OR exact
 * name (DB collation is case-insensitive), excluding the given customer id.
 */
export async function findDuplicateCustomers(
  name: string,
  mobile: string,
  excludeId?: string,
  client: Pick<Prisma.TransactionClient, "customer"> = prisma,
): Promise<CustomerDuplicate[]> {
  const rows = await client.customer.findMany({
    where: {
      ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      OR: [{ mobile }, { name }],
    },
    select: { id: true, name: true, mobile: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows;
}
