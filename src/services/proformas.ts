import { Prisma, type DispatchRule, type PaymentStatus, type ProformaStatus } from "@prisma/client";
import { config } from "../config.js";
import { validationError } from "../lib/errors.js";
import { formatMoney, formatMoneyNullable, roundHalfUp } from "../lib/money.js";

const ZERO = new Prisma.Decimal(0);
const MAX_MONEY = new Prisma.Decimal("9999999999.99");
const OVERFLOW_MESSAGE = "Total exceeds the maximum allowed amount";

function checkMoneyLimit(
  details: Record<string, unknown>,
  field: string,
  value: Prisma.Decimal,
): void {
  if (value.gt(MAX_MONEY)) {
    details[field] = OVERFLOW_MESSAGE;
    details.items = OVERFLOW_MESSAGE;
  }
}

export const proformaDetailInclude = {
  customer: {
    include: {
      contacts: {
        orderBy: [{ sortIndex: "asc" as const }, { id: "asc" as const }],
        select: { name: true },
      },
    },
  },
  items: { orderBy: [{ sortIndex: "asc" as const }, { id: "asc" as const }] },
  creator: { select: { id: true, name: true } },
  payments: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    include: {
      creator: { select: { id: true, name: true } },
      approver: { select: { id: true, name: true } },
    },
  },
  dispatches: {
    orderBy: [
      { dispatchedAt: "asc" as const },
      { createdAt: "asc" as const },
      { id: "asc" as const },
    ],
    include: {
      marker: { select: { id: true, name: true } },
      items: {
        orderBy: [
          { proformaItem: { sortIndex: "asc" as const } },
          { id: "asc" as const },
        ],
        include: {
          proformaItem: { select: { itemName: true, unit: true } },
        },
      },
    },
  },
  shares: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    include: { sender: { select: { id: true, name: true } } },
  },
} satisfies Prisma.ProformaInclude;

export type ProformaDetailRow = Prisma.ProformaGetPayload<{
  include: typeof proformaDetailInclude;
}>;

export const proformaListInclude = {
  customer: { select: { id: true, name: true, mobile: true } },
  payments: {
    where: { status: { in: ["APPROVED", "CLAIMED"] } },
    select: { amount: true, status: true },
  },
} satisfies Prisma.ProformaInclude;

export type ProformaListRow = Prisma.ProformaGetPayload<{
  include: typeof proformaListInclude;
}>;

export type PaidStatus = "UNPAID" | "PARTLY_PAID" | "FULLY_PAID";

export interface PaidSummary {
  approvedTotal: string;
  claimedTotal: string;
  paidStatus: PaidStatus;
  requiredAmount: string;
  gateMet: boolean;
  gateReason: string;
}

export type DispatchState = "NONE" | "PARTIAL" | "FULL";

export interface DispatchItemResponse {
  proformaItemId: string;
  itemName: string;
  unit: string;
  qty: string;
}

export interface DispatchEntryResponse {
  id: string;
  dispatchedAt: string;
  dispatchRef: string;
  transporterId: string | null;
  transport: string | null;
  notes: string | null;
  markedBy: { id: string; name: string };
  createdAt: string;
  items: DispatchItemResponse[];
}

export interface ProformaItemResponse {
  id: string;
  productId: string;
  variantId: string | null;
  itemName: string;
  spec: unknown;
  qty: string;
  unit: string;
  rate: string;
  taxPct: string;
  lineTotal: string;
  sortIndex: number;
  dispatchedQty: string;
  remainingQty: string;
}

export interface ProformaPaymentResponse {
  id: string;
  amount: string;
  mode: string;
  reference: string | null;
  paidOn: string;
  source: string;
  status: string;
  createdBy: { id: string; name: string } | null;
  approvedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export interface ProformaShareResponse {
  id: string;
  channel: string;
  recipient: string;
  sentBy: { id: string; name: string };
  sentAt: string;
  meta: unknown;
}

export interface ProformaDetail {
  id: string;
  piNo: string | null;
  fiscalYear: string | null;
  status: ProformaStatus;
  revisionNo: number;
  customer: {
    id: string;
    name: string;
    contactPerson: string | null;
    mobile: string;
    email: string | null;
    billingAddress: string;
    gstin: string | null;
    stateCode: string | null;
  };
  dispatchRule: DispatchRule;
  requiredAdvancePct: string | null;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  terms: string | null;
  shareToken: string | null;
  shareUrl: string | null;
  createdBy: { id: string; name: string };
  issuedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  items: ProformaItemResponse[];
  paid: PaidSummary;
  dispatchState: DispatchState;
  dispatches: DispatchEntryResponse[];
  dispatch: {
    dispatchedAt: string;
    dispatchRef: string;
    transport: string | null;
    transporterId: string | null;
    notes: string | null;
    markedBy: { id: string; name: string };
    createdAt: string;
  } | null;
  payments: ProformaPaymentResponse[];
  shares: ProformaShareResponse[];
}

export interface ProformaListItem {
  id: string;
  piNo: string | null;
  fiscalYear: string | null;
  status: ProformaStatus;
  revisionNo: number;
  customer: { id: string; name: string; mobile: string };
  dispatchRule: DispatchRule;
  requiredAdvancePct: string | null;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
  paid: PaidSummary;
}

export function formatQty(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toFixed(3);
}

/** 2-dp percentage with trailing zeros trimmed: "50.00" → "50", "33.50" → "33.5". */
export function formatPercent(value: Prisma.Decimal | string | number): string {
  return formatMoney(value).replace(/\.?0+$/, "");
}

export interface PaidInput {
  total: Prisma.Decimal | string | number;
  dispatchRule: DispatchRule;
  requiredAdvancePct: Prisma.Decimal | string | number | null;
}

export function computePaid(
  proforma: PaidInput,
  payments: Array<{ amount: Prisma.Decimal | string | number; status: PaymentStatus | string }>,
): PaidSummary {
  let approved = ZERO;
  let claimed = ZERO;
  for (const payment of payments) {
    const amount = new Prisma.Decimal(payment.amount);
    if (payment.status === "APPROVED") approved = approved.plus(amount);
    else if (payment.status === "CLAIMED") claimed = claimed.plus(amount);
  }

  const total = new Prisma.Decimal(proforma.total);
  let required: Prisma.Decimal;
  let gateReason: string;
  if (proforma.dispatchRule === "FULL") {
    required = total;
    gateReason = `Full payment = ${formatMoney(required)} → approved ${formatMoney(approved)}`;
  } else if (proforma.dispatchRule === "ADVANCE") {
    const pct =
      proforma.requiredAdvancePct === null || proforma.requiredAdvancePct === undefined
        ? ZERO
        : new Prisma.Decimal(proforma.requiredAdvancePct);
    required = roundHalfUp(total.mul(pct).div(100), 2);
    gateReason = `Advance ${formatPercent(pct)}% = ${formatMoney(required)} → approved ${formatMoney(approved)}`;
  } else {
    required = ZERO;
    gateReason = "Credit — dispatch allowed";
  }

  let paidStatus: PaidStatus;
  if (approved.eq(0)) paidStatus = "UNPAID";
  else if (approved.gte(total)) paidStatus = "FULLY_PAID";
  else paidStatus = "PARTLY_PAID";

  return {
    approvedTotal: formatMoney(approved),
    claimedTotal: formatMoney(claimed),
    paidStatus,
    requiredAmount: formatMoney(required),
    gateMet: approved.gte(required),
    gateReason,
  };
}

/** Outstanding amount: total minus approved payments, never negative. */
export function amountDue(
  total: Prisma.Decimal | string | number,
  payments: Array<{ amount: Prisma.Decimal | string | number; status: PaymentStatus | string }>,
): Prisma.Decimal {
  let approved = ZERO;
  for (const payment of payments) {
    if (payment.status === "APPROVED") approved = approved.plus(new Prisma.Decimal(payment.amount));
  }
  const due = new Prisma.Decimal(total).minus(approved);
  return due.gt(0) ? due : ZERO;
}

export function computeDispatchedQuantities(
  dispatches: Array<{
    items: Array<{ proformaItemId: string; qty: Prisma.Decimal | string | number }>;
  }>,
): Map<string, Prisma.Decimal> {
  const totals = new Map<string, Prisma.Decimal>();
  for (const dispatch of dispatches) {
    for (const item of dispatch.items) {
      const current = totals.get(item.proformaItemId) ?? ZERO;
      totals.set(item.proformaItemId, current.plus(new Prisma.Decimal(item.qty)));
    }
  }
  return totals;
}

export function computeDispatchState(
  items: Array<{ id: string; qty: Prisma.Decimal | string | number }>,
  dispatches: Array<{
    items: Array<{ proformaItemId: string; qty: Prisma.Decimal | string | number }>;
  }>,
): DispatchState {
  if (dispatches.length === 0) return "NONE";
  const dispatched = computeDispatchedQuantities(dispatches);
  for (const item of items) {
    const remaining = new Prisma.Decimal(item.qty).minus(dispatched.get(item.id) ?? ZERO);
    if (remaining.gt(0)) return "PARTIAL";
  }
  return "FULL";
}

export function serializeProformaItem(
  item: {
    id: string;
    productId: string;
    variantId: string | null;
    itemName: string;
    spec: unknown;
    qty: Prisma.Decimal;
    unit: string;
    rate: Prisma.Decimal;
    taxPct: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
    sortIndex: number;
  },
  dispatchedQty: Prisma.Decimal | string | number = ZERO,
): ProformaItemResponse {
  const dispatched = new Prisma.Decimal(dispatchedQty);
  const remaining = new Prisma.Decimal(item.qty).minus(dispatched);
  return {
    id: item.id,
    productId: item.productId,
    variantId: item.variantId,
    itemName: item.itemName,
    spec: item.spec,
    qty: formatQty(item.qty),
    unit: item.unit,
    rate: formatMoney(item.rate),
    taxPct: formatMoney(item.taxPct),
    lineTotal: formatMoney(item.lineTotal),
    sortIndex: item.sortIndex,
    dispatchedQty: formatQty(dispatched.gte(0) ? dispatched : ZERO),
    remainingQty: formatQty(remaining.gte(0) ? remaining : ZERO),
  };
}

export function serializeProformaDetail(row: ProformaDetailRow): ProformaDetail {
  const dispatchedByItem = computeDispatchedQuantities(row.dispatches);
  const dispatches: DispatchEntryResponse[] = row.dispatches.map((dispatch) => ({
    id: dispatch.id,
    dispatchedAt: dispatch.dispatchedAt.toISOString(),
    dispatchRef: dispatch.dispatchRef,
    transporterId: dispatch.transporterId,
    transport: dispatch.transport,
    notes: dispatch.notes,
    markedBy: { id: dispatch.marker.id, name: dispatch.marker.name },
    createdAt: dispatch.createdAt.toISOString(),
    items: dispatch.items.map((item) => ({
      proformaItemId: item.proformaItemId,
      itemName: item.proformaItem.itemName,
      unit: item.proformaItem.unit,
      qty: formatQty(item.qty),
    })),
  }));
  const latest = row.dispatches[row.dispatches.length - 1];
  return {
    id: row.id,
    piNo: row.piNo,
    fiscalYear: row.fiscalYear,
    status: row.status,
    revisionNo: row.revisionNo,
    customer: {
      id: row.customer.id,
      name: row.customer.name,
      contactPerson: row.customer.contacts[0]?.name ?? null,
      mobile: row.customer.mobile,
      email: row.customer.email,
      billingAddress: row.customer.billingAddress,
      gstin: row.customer.gstin,
      stateCode: row.customer.stateCode,
    },
    dispatchRule: row.dispatchRule,
    requiredAdvancePct: formatMoneyNullable(row.requiredAdvancePct),
    subtotal: formatMoney(row.subtotal),
    discountTotal: formatMoney(row.discountTotal),
    taxTotal: formatMoney(row.taxTotal),
    total: formatMoney(row.total),
    notes: row.notes,
    terms: row.terms,
    shareToken: row.shareToken,
    shareUrl: row.shareToken ? `${config.APP_ORIGIN}/pay/${row.shareToken}` : null,
    createdBy: { id: row.creator.id, name: row.creator.name },
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map((item) =>
      serializeProformaItem(item, dispatchedByItem.get(item.id) ?? ZERO),
    ),
    paid: computePaid(row, row.payments),
    dispatchState: computeDispatchState(row.items, row.dispatches),
    dispatches,
    dispatch:
      latest === undefined
        ? null
        : {
            dispatchedAt: latest.dispatchedAt.toISOString(),
            dispatchRef: latest.dispatchRef,
            transport: latest.transport,
            transporterId: latest.transporterId,
            notes: latest.notes,
            markedBy: {
              id: latest.marker.id,
              name: latest.marker.name,
            },
            createdAt: latest.createdAt.toISOString(),
          },
    payments: row.payments.map((payment) => ({
      id: payment.id,
      amount: formatMoney(payment.amount),
      mode: payment.mode,
      reference: payment.reference,
      paidOn: payment.paidOn.toISOString().slice(0, 10),
      source: payment.source,
      status: payment.status,
      createdBy: payment.creator
        ? { id: payment.creator.id, name: payment.creator.name }
        : null,
      approvedBy: payment.approver
        ? { id: payment.approver.id, name: payment.approver.name }
        : null,
      decidedAt: payment.decidedAt ? payment.decidedAt.toISOString() : null,
      rejectionReason: payment.rejectionReason,
      createdAt: payment.createdAt.toISOString(),
    })),
    shares: row.shares.map((share) => ({
      id: share.id,
      channel: share.channel,
      recipient: share.recipient,
      sentBy: { id: share.sender.id, name: share.sender.name },
      sentAt: share.sentAt.toISOString(),
      meta: share.meta,
    })),
  };
}

export function serializeProformaListItem(row: ProformaListRow): ProformaListItem {
  return {
    id: row.id,
    piNo: row.piNo,
    fiscalYear: row.fiscalYear,
    status: row.status,
    revisionNo: row.revisionNo,
    customer: {
      id: row.customer.id,
      name: row.customer.name,
      mobile: row.customer.mobile,
    },
    dispatchRule: row.dispatchRule,
    requiredAdvancePct: formatMoneyNullable(row.requiredAdvancePct),
    subtotal: formatMoney(row.subtotal),
    discountTotal: formatMoney(row.discountTotal),
    taxTotal: formatMoney(row.taxTotal),
    total: formatMoney(row.total),
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    paid: computePaid(row, row.payments),
  };
}

export interface ResolvedItemInput {
  productId: string;
  variantId: string | null;
  itemName: string;
  spec: Record<string, unknown>;
  qty: Prisma.Decimal;
  unit: string;
  rate: Prisma.Decimal;
  taxPct: Prisma.Decimal;
}

export interface ComputedItem extends ResolvedItemInput {
  lineTotal: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  sortIndex: number;
}

export interface Totals {
  subtotal: Prisma.Decimal;
  discountTotal: Prisma.Decimal;
  taxTotal: Prisma.Decimal;
  total: Prisma.Decimal;
}

type ItemLookupClient = Pick<Prisma.TransactionClient, "product" | "productVariant">;

/**
 * Validate items against the catalogue (product exists incl. hidden; variant exists
 * and belongs to the product), compute line totals + sortIndex. Aggregates all
 * failures into one 400 VALIDATION_ERROR keyed by `items.<i>.<field>`.
 */
export async function resolveItems(
  client: ItemLookupClient,
  inputs: ResolvedItemInput[],
): Promise<ComputedItem[]> {
  const details: Record<string, unknown> = {};
  const productIds = [...new Set(inputs.map((item) => item.productId))];
  const variantIds = [
    ...new Set(
      inputs
        .map((item) => item.variantId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];

  const [products, variants] = await Promise.all([
    productIds.length > 0
      ? client.product.findMany({ where: { id: { in: productIds } }, select: { id: true } })
      : Promise.resolve([]),
    variantIds.length > 0
      ? client.productVariant.findMany({
          where: { id: { in: variantIds } },
          select: { id: true, productId: true },
        })
      : Promise.resolve([]),
  ]);
  const productSet = new Set(products.map((p) => p.id));
  const variantById = new Map(variants.map((v) => [v.id, v.productId]));

  inputs.forEach((item, index) => {
    const productExists = productSet.has(item.productId);
    if (!productExists) {
      details[`items.${index}.productId`] = "Unknown product";
    }
    if (item.variantId !== null) {
      const variantProduct = variantById.get(item.variantId);
      if (variantProduct === undefined || variantProduct !== item.productId) {
        details[`items.${index}.variantId`] = "Unknown variant";
      }
    }
  });

  if (Object.keys(details).length > 0) {
    throw validationError("Validation failed", details);
  }

  const computed = inputs.map((item, index) => {
    const lineTotal = roundHalfUp(item.qty.mul(item.rate), 2);
    const taxAmount = roundHalfUp(lineTotal.mul(item.taxPct).div(100), 2);
    const overflow: Record<string, unknown> = {};
    checkMoneyLimit(overflow, `items.${index}.lineTotal`, lineTotal);
    if (Object.keys(overflow).length > 0) {
      details[`items.${index}.lineTotal`] = OVERFLOW_MESSAGE;
      details.items = OVERFLOW_MESSAGE;
    }
    return { ...item, lineTotal, taxAmount, sortIndex: index };
  });
  if (Object.keys(details).length > 0) {
    throw validationError("Validation failed", details);
  }
  return computed;
}

export function computeTotals(items: ComputedItem[]): Totals {
  let subtotal = ZERO;
  let taxTotal = ZERO;
  for (const item of items) {
    subtotal = subtotal.plus(item.lineTotal);
    taxTotal = taxTotal.plus(item.taxAmount);
  }
  const discountTotal = ZERO;
  const total = subtotal.minus(discountTotal).plus(taxTotal);
  const details: Record<string, unknown> = {};
  checkMoneyLimit(details, "subtotal", subtotal);
  checkMoneyLimit(details, "taxTotal", taxTotal);
  checkMoneyLimit(details, "total", total);
  if (Object.keys(details).length > 0) {
    throw validationError("Validation failed", details);
  }
  return { subtotal, discountTotal, taxTotal, total };
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
    .join(",")}}`;
}

export interface ExistingItemRow {
  productId: string;
  variantId: string | null;
  itemName: string;
  spec: unknown;
  qty: Prisma.Decimal;
  unit: string;
  rate: Prisma.Decimal;
  taxPct: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  sortIndex: number;
}

/** True when the incoming computed items differ from the stored items (any field/order). */
export function itemsDiffer(existing: ExistingItemRow[], incoming: ComputedItem[]): boolean {
  if (existing.length !== incoming.length) return true;
  for (let i = 0; i < existing.length; i += 1) {
    const a = existing[i]!;
    const b = incoming[i]!;
    if (a.productId !== b.productId) return true;
    if ((a.variantId ?? null) !== (b.variantId ?? null)) return true;
    if (a.itemName !== b.itemName) return true;
    if (canonicalJson(a.spec) !== canonicalJson(b.spec)) return true;
    if (!new Prisma.Decimal(a.qty).equals(b.qty)) return true;
    if (a.unit !== b.unit) return true;
    if (!new Prisma.Decimal(a.rate).equals(b.rate)) return true;
    if (!new Prisma.Decimal(a.taxPct).equals(b.taxPct)) return true;
    if (!new Prisma.Decimal(a.lineTotal).equals(b.lineTotal)) return true;
    if (a.sortIndex !== b.sortIndex) return true;
  }
  return false;
}

/** Build the pre-change snapshot stored in proforma_revisions.snapshot. */
export function buildRevisionSnapshot(row: ProformaDetailRow): Prisma.InputJsonValue {
  const snapshot = {
    piNo: row.piNo,
    fiscalYear: row.fiscalYear,
    revisionNo: row.revisionNo,
    customer: {
      id: row.customer.id,
      name: row.customer.name,
      contactPerson: row.customer.contacts[0]?.name ?? null,
      mobile: row.customer.mobile,
      email: row.customer.email,
      billingAddress: row.customer.billingAddress,
      gstin: row.customer.gstin,
      stateCode: row.customer.stateCode,
    },
    items: row.items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      itemName: item.itemName,
      spec: item.spec,
      qty: formatQty(item.qty),
      unit: item.unit,
      rate: formatMoney(item.rate),
      taxPct: formatMoney(item.taxPct),
      lineTotal: formatMoney(item.lineTotal),
      sortIndex: item.sortIndex,
    })),
    subtotal: formatMoney(row.subtotal),
    discountTotal: formatMoney(row.discountTotal),
    taxTotal: formatMoney(row.taxTotal),
    total: formatMoney(row.total),
    dispatchRule: row.dispatchRule,
    requiredAdvancePct: formatMoneyNullable(row.requiredAdvancePct),
    notes: row.notes,
    terms: row.terms,
  };
  return snapshot as Prisma.InputJsonValue;
}
