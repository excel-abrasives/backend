import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { conflict } from "../lib/errors.js";
import { isValidMobile, normalizeMobile, normalizePhoneForMatch } from "../lib/mobile.js";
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
  salesExecutiveContact: string | null;
  salesExecutive: string | null;
  salesExecutiveWarning: string | null;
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

interface ExecCandidate {
  id: string;
  name: string;
  phone: string;
}

interface ResolvedSalesExec {
  contact: string | null;
  matched: { id: string; name: string } | null;
  warning: string | null;
}

async function loadExecCandidates(
  client: Pick<Prisma.TransactionClient, "user">,
): Promise<Map<string, ExecCandidate[]>> {
  const users = await client.user.findMany({
    where: { role: "SALES_EXEC", isActive: true, phone: { not: null } },
    select: { id: true, name: true, phone: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const map = new Map<string, ExecCandidate[]>();
  for (const user of users) {
    if (user.phone === null) continue;
    const normalized = normalizePhoneForMatch(user.phone);
    if (normalized === "") continue;
    const list = map.get(normalized) ?? [];
    list.push({ id: user.id, name: user.name, phone: user.phone });
    map.set(normalized, list);
  }
  return map;
}

function resolveSalesExec(
  rawContact: string,
  rawName: string,
  candidates: Map<string, ExecCandidate[]>,
): ResolvedSalesExec {
  const trimmedContact = rawContact.trim();
  const name = rawName.trim();
  if (trimmedContact === "") {
    return {
      contact: null,
      matched: null,
      warning:
        name !== ""
          ? "Sales executive contact is missing; sales executive was not assigned"
          : null,
    };
  }
  const normalized = normalizePhoneForMatch(trimmedContact);
  if (!isValidMobile(normalized)) {
    return {
      contact: normalized === "" ? null : normalized,
      matched: null,
      warning: "Sales executive contact is invalid; sales executive was not assigned",
    };
  }
  const matches = candidates.get(normalized) ?? [];
  if (matches.length === 0) {
    return {
      contact: normalized,
      matched: null,
      warning: "No active sales executive matches this contact; sales executive was not assigned",
    };
  }
  const exact = matches.filter((candidate) => candidate.phone.trim() === trimmedContact);
  const picked = (exact.length > 0 ? exact : matches)[0]!;
  return {
    contact: normalized,
    matched: { id: picked.id, name: picked.name },
    warning: null,
  };
}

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
  const wanted = new Set(mobiles.map(normalizeMobile));
  const rows = await client.customer.findMany({
    select: { id: true, mobile: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const row of rows) {
    const normalized = normalizeMobile(row.mobile);
    if (wanted.has(normalized) && !map.has(normalized)) map.set(normalized, row.id);
  }
  return map;
}

async function findExistingCustomerForUpdate(
  tx: Prisma.TransactionClient,
  mobile: string,
): Promise<{ id: string } | null> {
  const exact = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM customers
    WHERE mobile = ${mobile}
    ORDER BY created_at ASC, id ASC
    FOR UPDATE`;
  if (exact.length > 0) return exact[0]!;
  const legacy = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM customers
    WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(mobile, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '') = ${mobile}
    ORDER BY created_at ASC, id ASC
    LIMIT 1`;
  return legacy[0] ?? null;
}

export async function previewCustomerImport(
  rows: ValidatedImportRow[],
): Promise<CustomerImportPreview> {
  const validMobiles = rows
    .filter((row) => Object.keys(row.errors).length === 0)
    .map((row) => row.values.mobile);
  const existing = await existingCustomerIdsByMobile(prisma, validMobiles);
  const execCandidates = await loadExecCandidates(prisma);

  const previewRows: CustomerImportPreviewRow[] = rows.map((row) => {
    const hasErrors = Object.keys(row.errors).length > 0;
    const existingCustomerId = hasErrors
      ? undefined
      : existing.get(normalizeMobile(row.values.mobile));
    const status: ImportRowStatus = hasErrors
      ? "ERROR"
      : existingCustomerId !== undefined
        ? "UPDATE"
        : "CREATE";
    const resolved = resolveSalesExec(
      row.values.salesExecutiveContact,
      row.values.salesExecutiveName,
      execCandidates,
    );
    return {
      row: row.row,
      status,
      name: row.values.name || null,
      mobile: row.values.mobile || null,
      email: row.values.email || null,
      gstin: row.values.gstin || null,
      pan: row.values.pan || null,
      billingAddress: row.values.billingAddress || null,
      salesExecutiveContact: resolved.contact,
      salesExecutive: resolved.matched?.name ?? null,
      salesExecutiveWarning: resolved.warning,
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

  const execCandidates = await loadExecCandidates(prisma);

  const counts = await prisma.$transaction(
    async (tx) => {
      let created = 0;
      let updated = 0;
      let salesAssigned = 0;

      for (const row of validRows) {
        const mobile = normalizeMobile(row.values.mobile);
        const resolvedExec = resolveSalesExec(
          row.values.salesExecutiveContact,
          row.values.salesExecutiveName,
          execCandidates,
        );
        const lockName = `ea-import:${mobile}`;
        const lockRows = await tx.$queryRaw<Array<{ acquired: unknown }>>`
          SELECT GET_LOCK(${lockName}, 10) AS acquired`;
        if (Number(lockRows[0]?.acquired ?? 0) !== 1) {
          throw conflict("Customer import is busy; please retry");
        }
        try {
          const existing = await findExistingCustomerForUpdate(tx, mobile);

          if (existing) {
            const data: Prisma.CustomerUncheckedUpdateInput = {};
            if (row.values.name !== "") data.name = row.values.name;
            if (row.values.billingAddress !== "") {
              data.billingAddress = row.values.billingAddress;
            }
            if (row.values.gstin !== "") data.gstin = row.values.gstin;
            if (row.values.pan !== "") data.pan = row.values.pan;
            if (row.values.email !== "") data.email = row.values.email;
            if (resolvedExec.matched !== null) data.ownerId = resolvedExec.matched.id;
            await tx.customer.update({ where: { id: existing.id }, data });
            updated += 1;
          } else {
            await tx.customer.create({
              data: {
                id: newId(),
                name: row.values.name,
                mobile,
                email: row.values.email || null,
                billingAddress: row.values.billingAddress,
                gstin: row.values.gstin || null,
                pan: row.values.pan || null,
                dispatchRule: "ADVANCE",
                ownerId: resolvedExec.matched?.id ?? null,
                createdBy: options.actor.actorId,
              },
            });
            created += 1;
          }
          if (resolvedExec.matched !== null) salesAssigned += 1;
        } finally {
          await tx.$queryRaw`SELECT RELEASE_LOCK(${lockName})`;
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
            salesAssigned,
          },
        },
        tx,
      );

      return { created, updated };
    },
    { timeout: 30000, maxWait: 15000 },
  );

  return {
    totalRows: rows.length,
    created: counts.created,
    updated: counts.updated,
    failed: errorRows.length,
    errors,
  };
}
