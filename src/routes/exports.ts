import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { notFound, validationError } from "../lib/errors.js";
import { formatMoney, formatMoneyNullable } from "../lib/money.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import {
  customerScopeWhere,
  dispatchScopeWhere,
  paymentScopeWhere,
  proformaScopeWhere,
  visitScopeWhere,
} from "../lib/scope.js";
import type { AuthContext } from "../types.js";
import { parseOrThrow } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import { buildCsv, isExportResource, type ExportResource } from "../services/exports.js";
import { formatQty } from "../services/proformas.js";
import { isValidDateOnly, parseUtcDay } from "./audit.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const querySchema = z
  .object({
    from: z
      .string()
      .refine(isValidDateOnly, "Must be a valid date (YYYY-MM-DD)")
      .optional(),
    to: z
      .string()
      .refine(isValidDateOnly, "Must be a valid date (YYYY-MM-DD)")
      .optional(),
  })
  .strict();

const HEADERS: Record<ExportResource, readonly string[]> = {
  customers: [
    "id",
    "name",
    "contactPerson",
    "mobile",
    "email",
    "billingAddress",
    "gstin",
    "stateCode",
    "dispatchRule",
    "advancePctDefault",
    "creditLimit",
    "creditDays",
    "isActive",
    "createdAt",
    "contact2Name",
    "contact2Mobile",
    "contact2Email",
    "preferredTransport",
  ],
  proformas: [
    "id",
    "piNo",
    "fiscalYear",
    "status",
    "revisionNo",
    "customerId",
    "customerName",
    "dispatchRule",
    "requiredAdvancePct",
    "subtotal",
    "discountTotal",
    "taxTotal",
    "total",
    "issuedAt",
    "createdAt",
  ],
  payments: [
    "id",
    "proformaId",
    "piNo",
    "customerId",
    "customerName",
    "amount",
    "mode",
    "reference",
    "paidOn",
    "source",
    "status",
    "createdById",
    "createdByName",
    "approvedById",
    "approvedByName",
    "decidedAt",
    "rejectionReason",
    "createdAt",
  ],
  dispatch: [
    "id",
    "proformaId",
    "piNo",
    "customerId",
    "customerName",
    "dispatchedAt",
    "dispatchRef",
    "transport",
    "notes",
    "markedById",
    "markedByName",
    "createdAt",
    "item",
    "qty",
    "unit",
  ],
  visits: [
    "id",
    "execId",
    "execName",
    "customerId",
    "placeName",
    "lat",
    "lng",
    "accuracyM",
    "notes",
    "checkedInAt",
    "checkedOutAt",
    "receivedAt",
    "photoCount",
    "createdAt",
  ],
};

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function dateOnly(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(0, 10);
}

function dateRange(from?: string, to?: string): { gte?: Date; lt?: Date } | undefined {
  if (from === undefined && to === undefined) return undefined;
  const range: { gte?: Date; lt?: Date } = {};
  if (from !== undefined) range.gte = parseUtcDay(from);
  if (to !== undefined) range.lt = new Date(parseUtcDay(to).getTime() + DAY_MS);
  return range;
}

async function buildRows(
  resource: ExportResource,
  range: { gte?: Date; lt?: Date } | undefined,
  auth: AuthContext,
): Promise<unknown[][]> {
  switch (resource) {
    case "customers": {
      const rows = await prisma.customer.findMany({
        where: { ...(range ? { createdAt: range } : {}), ...customerScopeWhere(auth) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          contacts: {
            orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
            select: { name: true, mobile: true, email: true },
          },
          preferredTransport: { select: { name: true } },
        },
      });
      return rows.map((r) => [
        r.id,
        r.name,
        r.contacts[0]?.name ?? null,
        r.mobile,
        r.email,
        r.billingAddress,
        r.gstin,
        r.stateCode,
        r.dispatchRule,
        formatMoneyNullable(r.advancePctDefault),
        formatMoneyNullable(r.creditLimit),
        r.creditDays,
        r.isActive,
        r.createdAt.toISOString(),
        r.contacts[1]?.name ?? null,
        r.contacts[1]?.mobile ?? null,
        r.contacts[1]?.email ?? null,
        r.preferredTransport?.name ?? null,
      ]);
    }
    case "proformas": {
      const rows = await prisma.proforma.findMany({
        where: { ...(range ? { createdAt: range } : {}), ...proformaScopeWhere(auth) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { customer: { select: { name: true } } },
      });
      return rows.map((r) => [
        r.id,
        r.piNo,
        r.fiscalYear,
        r.status,
        r.revisionNo,
        r.customerId,
        r.customer.name,
        r.dispatchRule,
        formatMoneyNullable(r.requiredAdvancePct),
        formatMoney(r.subtotal),
        formatMoney(r.discountTotal),
        formatMoney(r.taxTotal),
        formatMoney(r.total),
        iso(r.issuedAt),
        r.createdAt.toISOString(),
      ]);
    }
    case "payments": {
      const rows = await prisma.payment.findMany({
        where: { ...(range ? { createdAt: range } : {}), ...paymentScopeWhere(auth) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          proforma: { select: { piNo: true } },
          customer: { select: { name: true } },
          creator: { select: { id: true, name: true } },
          approver: { select: { id: true, name: true } },
        },
      });
      return rows.map((r) => [
        r.id,
        r.proformaId,
        r.proforma.piNo,
        r.customerId,
        r.customer.name,
        formatMoney(r.amount),
        r.mode,
        r.reference,
        dateOnly(r.paidOn),
        r.source,
        r.status,
        r.creator?.id ?? null,
        r.creator?.name ?? null,
        r.approver?.id ?? null,
        r.approver?.name ?? null,
        iso(r.decidedAt),
        r.rejectionReason,
        r.createdAt.toISOString(),
      ]);
    }
    case "dispatch": {
      const rows = await prisma.dispatchEntry.findMany({
        where: { ...(range ? { createdAt: range } : {}), ...dispatchScopeWhere(auth) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          proforma: {
            select: {
              piNo: true,
              customerId: true,
              customer: { select: { name: true } },
            },
          },
          marker: { select: { id: true, name: true } },
          items: {
            orderBy: [
              { proformaItem: { sortIndex: "asc" } },
              { id: "asc" },
            ],
            include: {
              proformaItem: { select: { itemName: true, unit: true } },
            },
          },
        },
      });
      return rows.flatMap((r) => {
        const base = [
          r.id,
          r.proformaId,
          r.proforma.piNo,
          r.proforma.customerId,
          r.proforma.customer.name,
          r.dispatchedAt.toISOString(),
          r.dispatchRef,
          r.transport,
          r.notes,
          r.marker.id,
          r.marker.name,
          r.createdAt.toISOString(),
        ];
        if (r.items.length === 0) return [[...base, null, null, null]];
        return r.items.map((item) => [
          ...base,
          item.proformaItem.itemName,
          formatQty(item.qty),
          item.proformaItem.unit,
        ]);
      });
    }
    case "visits": {
      const rows = await prisma.visit.findMany({
        where: { ...(range ? { checkedInAt: range } : {}), ...visitScopeWhere(auth) },
        orderBy: [{ checkedInAt: "asc" }, { id: "asc" }],
        include: {
          exec: { select: { id: true, name: true } },
          _count: { select: { photos: true } },
        },
      });
      return rows.map((r) => [
        r.id,
        r.execId,
        r.exec.name,
        r.customerId,
        r.placeName,
        r.lat.toString(),
        r.lng.toString(),
        r.accuracyM === null ? null : formatMoney(r.accuracyM),
        r.notes,
        r.checkedInAt.toISOString(),
        iso(r.checkedOutAt),
        r.receivedAt.toISOString(),
        r._count.photos,
        r.receivedAt.toISOString(),
      ]);
    }
  }
}

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

export function createExportsRouter(): Router {
  const router = Router();
  router.use(authenticate());
  router.use(requirePermission("reports.export"));

  router.get("/:file", async (req, res, next) => {
    try {
      const file = req.params.file;
      if (typeof file !== "string" || !file.endsWith(".csv")) throw notFound();
      const resource = file.slice(0, -4);
      if (!isExportResource(resource)) throw notFound();

      const query = parseOrThrow(querySchema, req.query);
      if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
        throw validationError("Validation failed", {
          from: "Must be on or before to",
        });
      }
      const rows = await buildRows(
        resource,
        dateRange(query.from, query.to),
        req.auth!,
      );
      const csv = buildCsv(HEADERS[resource], rows);

      await audit({
        ...auditBase(req),
        action: `export.${resource}`,
        entityType: "export",
        entityId: null,
        meta: {
          resource,
          from: query.from ?? null,
          to: query.to ?? null,
          rows: rows.length,
        },
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${resource}.csv"`);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
