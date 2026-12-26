import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { DAY_MS } from "../lib/dates.js";
import { formatMoney } from "../lib/money.js";

export interface CustomerLedgerSummary {
  billed: string;
  received: string;
  adjustments: string;
  balance: string;
  overdueCount: number;
  overdueAmount: string;
}

export type LedgerEntryType = "PI" | "PAYMENT" | "ADJUSTMENT";

export interface LedgerEntry {
  date: string;
  type: LedgerEntryType;
  ref: string;
  proformaId?: string;
  paymentId?: string;
  debit: string;
  credit: string;
  balance: string;
}

const ZERO = new Prisma.Decimal(0);
const TYPE_ORDER: Record<LedgerEntryType, number> = {
  PI: 0,
  PAYMENT: 1,
  ADJUSTMENT: 2,
};

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Compute customer ledger summary at read time.
 * billed = Σ issued PI totals; received = Σ approved payments;
 * adjustments = Σ ledger_adjustments.amount (signed);
 * balance = billed − received − adjustments.
 */
export async function customerLedgerSummary(customerId: string): Promise<CustomerLedgerSummary> {
  const [customer, issuedProformas, receivedAgg, adjustmentAgg] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: customerId },
      select: { creditDays: true },
    }),
    prisma.proforma.findMany({
      where: { customerId, status: "ISSUED" },
      select: {
        id: true,
        total: true,
        issuedAt: true,
        payments: {
          where: { status: "APPROVED" },
          select: { amount: true },
        },
      },
    }),
    prisma.payment.aggregate({
      where: { customerId, status: "APPROVED" },
      _sum: { amount: true },
    }),
    prisma.ledgerAdjustment.aggregate({
      where: { customerId },
      _sum: { amount: true },
    }),
  ]);

  let billed = ZERO;
  for (const proforma of issuedProformas) {
    billed = billed.plus(proforma.total);
  }

  const received = new Prisma.Decimal(receivedAgg._sum.amount ?? 0);
  const adjustments = new Prisma.Decimal(adjustmentAgg._sum.amount ?? 0);
  const balance = billed.minus(received).minus(adjustments);

  let overdueCount = 0;
  let overdueAmount = ZERO;
  const creditDays = customer?.creditDays ?? null;
  if (creditDays !== null) {
    const cutoffMs = Date.now() - creditDays * DAY_MS;
    for (const proforma of issuedProformas) {
      let approved = ZERO;
      for (const payment of proforma.payments) {
        approved = approved.plus(payment.amount);
      }
      const outstanding = new Prisma.Decimal(proforma.total).minus(approved);
      if (
        outstanding.gt(0) &&
        proforma.issuedAt !== null &&
        proforma.issuedAt.getTime() < cutoffMs
      ) {
        overdueCount += 1;
        overdueAmount = overdueAmount.plus(outstanding);
      }
    }
  }

  return {
    billed: formatMoney(billed),
    received: formatMoney(received),
    adjustments: formatMoney(adjustments),
    balance: formatMoney(balance),
    overdueCount,
    overdueAmount: formatMoney(overdueAmount),
  };
}

interface SortableEntry {
  date: string;
  type: LedgerEntryType;
  ref: string;
  proformaId?: string;
  paymentId?: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  createdAtMs: number;
  id: string;
}

/**
 * Build chronological ledger entries with a running balance.
 * Order: date asc, then PI → PAYMENT → ADJUSTMENT, then createdAt asc (id tie-break).
 * Only ISSUED proformas, APPROVED payments and adjustments appear.
 */
export async function customerLedgerEntries(customerId: string): Promise<LedgerEntry[]> {
  const [proformas, payments, adjustments] = await Promise.all([
    prisma.proforma.findMany({
      where: { customerId, status: "ISSUED" },
      select: { id: true, piNo: true, total: true, issuedAt: true, createdAt: true },
    }),
    prisma.payment.findMany({
      where: { customerId, status: "APPROVED" },
      select: {
        id: true,
        proformaId: true,
        amount: true,
        mode: true,
        reference: true,
        paidOn: true,
        createdAt: true,
      },
    }),
    prisma.ledgerAdjustment.findMany({
      where: { customerId },
      select: {
        id: true,
        amount: true,
        reason: true,
        entryDate: true,
        createdAt: true,
      },
    }),
  ]);

  const sortable: SortableEntry[] = [];

  for (const proforma of proformas) {
    const date = toDateOnly(proforma.issuedAt ?? proforma.createdAt);
    sortable.push({
      date,
      type: "PI",
      ref: proforma.piNo ?? "",
      proformaId: proforma.id,
      debit: new Prisma.Decimal(proforma.total),
      credit: ZERO,
      createdAtMs: proforma.createdAt.getTime(),
      id: proforma.id,
    });
  }

  for (const payment of payments) {
    const amount = new Prisma.Decimal(payment.amount);
    sortable.push({
      date: toDateOnly(payment.paidOn),
      type: "PAYMENT",
      ref: payment.reference || payment.mode,
      proformaId: payment.proformaId,
      paymentId: payment.id,
      debit: ZERO,
      credit: amount,
      createdAtMs: payment.createdAt.getTime(),
      id: payment.id,
    });
  }

  for (const adjustment of adjustments) {
    const amount = new Prisma.Decimal(adjustment.amount);
    const negative = amount.lt(0);
    sortable.push({
      date: toDateOnly(adjustment.entryDate),
      type: "ADJUSTMENT",
      ref: adjustment.reason,
      debit: negative ? amount.abs() : ZERO,
      credit: negative ? ZERO : amount,
      createdAtMs: adjustment.createdAt.getTime(),
      id: adjustment.id,
    });
  }

  sortable.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const typeDiff = TYPE_ORDER[a.type] - TYPE_ORDER[b.type];
    if (typeDiff !== 0) return typeDiff;
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  let running = ZERO;
  const entries: LedgerEntry[] = [];
  for (const item of sortable) {
    running = running.plus(item.debit).minus(item.credit);
    const entry: LedgerEntry = {
      date: item.date,
      type: item.type,
      ref: item.ref,
      ...(item.proformaId !== undefined ? { proformaId: item.proformaId } : {}),
      ...(item.paymentId !== undefined ? { paymentId: item.paymentId } : {}),
      debit: formatMoney(item.debit),
      credit: formatMoney(item.credit),
      balance: formatMoney(running),
    };
    entries.push(entry);
  }

  return entries;
}
