import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { newId } from "../lib/ulid.js";
import type { ValidatedImportRow } from "../lib/customerImport.js";
import { audit } from "./audit.js";

export type ImportRowStatus = "CREATE" | "UPDATE" | "ERROR";

export interface CustomerImportPreviewRow {
  row: number;
  status: ImportRowStatus;
  name: string | null;
  mobile: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  billingAddress: string | null;
  existingCustomerId?: string;
  errors: Record<string, string>;
}

export interface CustomerImportPreview {
  totalRows: number;
  createCount: number;
  updateCount: number;
  errorCount: number;
  rows: CustomerImportPreviewRow[];
}

export interface CustomerImportCommit {
  totalRows: number;
  created: number;
  updated: number;
  failed: number;
  errors: Array<{ row: number; messages: string[] }>;
}

export interface CustomerImportActor {
  actorId: string;
  actorName: string;
  actorRole: string;
  ip: string | null;
}

const ERROR_FIELD_ORDER = ["name", "billingAddress", "mobile", "email", "gstin", "pan"];

function messagesFor(errors: Record<string, string>): string[] {
  return ERROR_FIELD_ORDER.flatMap((field) => {
    const message = errors[field];
    return message === undefined ? [] : [message];
  });
}

async function existingCustomerIdsByMobile(
  client: Pick<Prisma.TransactionClient, "customer">,
  mobiles: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (mobiles.length === 0) return map;
  const rows = await client.customer.findMany({
    where: { mobile: { in: [...new Set(mobiles)] } },
    select: { id: true, mobile: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const row of rows) {
    if (!map.has(row.mobile)) map.set(row.mobile, row.id);
  }
  return map;
}

export async function previewCustomerImport(
  rows: ValidatedImportRow[],
): Promise<CustomerImportPreview> {
  const validMobiles = rows
    .filter((row) => Object.keys(row.errors).length === 0)
    .map((row) => row.values.mobile);
  const existing = await existingCustomerIdsByMobile(prisma, validMobiles);

  const previewRows: CustomerImportPreviewRow[] = rows.map((row) => {
    const hasErrors = Object.keys(row.errors).length > 0;
    const existingCustomerId = hasErrors ? undefined : existing.get(row.values.mobile);
    const status: ImportRowStatus = hasErrors
      ? "ERROR"
      : existingCustomerId !== undefined
        ? "UPDATE"
        : "CREATE";
    return {
      row: row.row,
      status,
      name: row.values.name || null,
      mobile: row.values.mobile || null,
      email: row.values.email || null,
      gstin: row.values.gstin || null,
      pan: row.values.pan || null,
      billingAddress: row.values.billingAddress || null,
      ...(status === "UPDATE" && existingCustomerId !== undefined
        ? { existingCustomerId }
        : {}),
      errors: row.errors,
    };
  });

  return {
    totalRows: rows.length,
    createCount: previewRows.filter((row) => row.status === "CREATE").length,
    updateCount: previewRows.filter((row) => row.status === "UPDATE").length,
    errorCount: previewRows.filter((row) => row.status === "ERROR").length,
    rows: previewRows,
  };
}

export async function commitCustomerImport(
  rows: ValidatedImportRow[],
  options: {
    ownerId: string | null;
    actor: CustomerImportActor;
    fileName: string;
  },
): Promise<CustomerImportCommit> {
  const errorRows = rows.filter((row) => Object.keys(row.errors).length > 0);
  const validRows = rows.filter((row) => Object.keys(row.errors).length === 0);
  const errors = errorRows.map((row) => ({
    row: row.row,
    messages: messagesFor(row.errors),
  }));

  const counts = await prisma.$transaction(async (tx) => {
    let created = 0;
    let updated = 0;

    for (const row of validRows) {
      const existing = await tx.customer.findFirst({
        where: { mobile: row.values.mobile },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });

      if (existing) {
        const data: Prisma.CustomerUncheckedUpdateInput = {};
        if (row.values.name !== "") data.name = row.values.name;
        if (row.values.billingAddress !== "") {
          data.billingAddress = row.values.billingAddress;
        }
        if (row.values.gstin !== "") data.gstin = row.values.gstin;
        if (row.values.pan !== "") data.pan = row.values.pan;
        if (row.values.email !== "") data.email = row.values.email;
        await tx.customer.update({ where: { id: existing.id }, data });
        updated += 1;
      } else {
        await tx.customer.create({
          data: {
            id: newId(),
            name: row.values.name,
            mobile: row.values.mobile,
            email: row.values.email || null,
            billingAddress: row.values.billingAddress,
            gstin: row.values.gstin || null,
            pan: row.values.pan || null,
            dispatchRule: "ADVANCE",
            ownerId: options.ownerId,
            createdBy: options.actor.actorId,
          },
        });
        created += 1;
      }
    }

    await audit(
      {
        ...options.actor,
        action: "customer.imported",
        entityType: "customer",
        entityId: null,
        meta: {
          created,
          updated,
          failed: errorRows.length,
          fileName: options.fileName,
        },
      },
      tx,
    );

    return { created, updated };
  });

  return {
    totalRows: rows.length,
    created: counts.created,
    updated: counts.updated,
    failed: errorRows.length,
    errors,
  };
}
