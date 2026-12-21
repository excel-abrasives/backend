import fs from "node:fs/promises";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { getFile, listFiles, putFile } from "../src/services/storage.js";
import { isValidCronSecret } from "../src/routes/cron.js";
import { istDayRange } from "../src/routes/dashboard.js";
import { sendDigestEmail } from "../src/services/email.js";
import { resetDb } from "./db.js";

vi.mock("../src/services/email.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/email.js")>();
  return {
    ...actual,
    sendDigestEmail: vi.fn(),
  };
});

const API = "/api/v1";
const DAY_MS = 24 * 60 * 60 * 1000;
const CRON_SECRET =
  config.CRON_SECRET ?? "test-cron-secret-0123456789abcdef0123456789abcdef";

let app: Express;
let passwordHash: string;
let userSeq = 0;

function tokenHash(): string {
  userSeq += 1;
  return String(userSeq).padStart(64, "0");
}

function cronRequest(path: string, secret: string | null = CRON_SECRET) {
  const req = request(app).post(`${API}/cron/${path}`);
  if (secret !== null) req.set("x-cron-secret", secret);
  return req;
}

async function createUser(input: {
  role: "ADMIN" | "MANAGER" | "DISPATCH" | "SALES_EXEC";
  email?: string | null;
  isActive?: boolean;
  name?: string;
}): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: input.name ?? `User ${id.slice(-4)}`,
      email: input.email === undefined ? `user-${id.slice(-6)}@test.local` : input.email,
      phone: null,
      passwordHash,
      role: input.role,
      permissions: [],
      isActive: input.isActive ?? true,
      mustChangePassword: false,
    },
  });
  return id;
}

async function createCustomer(input: {
  createdBy: string;
  creditDays?: number | null;
  name?: string;
}): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: input.name ?? `Customer ${id.slice(-4)}`,
      mobile: "9876500001",
      billingAddress: "Faridabad",
      creditDays: input.creditDays ?? null,
      createdBy: input.createdBy,
    },
  });
  return id;
}

async function createProforma(input: {
  customerId: string;
  createdBy: string;
  status?: "DRAFT" | "ISSUED" | "CANCELLED";
  dispatchRule?: "FULL" | "ADVANCE" | "CREDIT";
  requiredAdvancePct?: string | null;
  total?: string;
  revisionNo?: number;
  issuedAt?: Date | null;
  createdAt?: Date;
}): Promise<{ id: string; piNo: string | null }> {
  const id = newId();
  const status = input.status ?? "ISSUED";
  const dispatchRule = input.dispatchRule ?? "ADVANCE";
  const total = input.total ?? "10000.00";
  const piNo = status === "DRAFT" ? null : `EA/PI/2026-27/${id.slice(-10)}`;
  const requiredAdvancePct =
    input.requiredAdvancePct !== undefined
      ? input.requiredAdvancePct
      : dispatchRule === "ADVANCE"
        ? "50"
        : null;
  await prisma.proforma.create({
    data: {
      id,
      piNo,
      fiscalYear: status === "DRAFT" ? null : "2026-27",
      customerId: input.customerId,
      status,
      revisionNo: input.revisionNo ?? (status === "DRAFT" ? 0 : 1),
      dispatchRule,
      requiredAdvancePct:
        requiredAdvancePct === null ? null : new Prisma.Decimal(requiredAdvancePct),
      subtotal: new Prisma.Decimal(total),
      discountTotal: new Prisma.Decimal(0),
      taxTotal: new Prisma.Decimal(0),
      total: new Prisma.Decimal(total),
      createdBy: input.createdBy,
      issuedAt: input.issuedAt === undefined ? null : input.issuedAt,
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    },
  });
  return { id, piNo };
}

async function createPayment(input: {
  proformaId: string;
  customerId: string;
  amount: string;
  status: "CLAIMED" | "APPROVED" | "REJECTED";
  createdBy?: string | null;
  approvedBy?: string | null;
}): Promise<void> {
  await prisma.payment.create({
    data: {
      id: newId(),
      proformaId: input.proformaId,
      customerId: input.customerId,
      amount: new Prisma.Decimal(input.amount),
      mode: "UPI",
      reference: null,
      paidOn: new Date("2026-01-15T00:00:00.000Z"),
      source: "EXEC",
      status: input.status,
      createdBy: input.createdBy ?? null,
      approvedBy: input.approvedBy ?? null,
      decidedAt: input.status === "CLAIMED" ? null : new Date("2026-01-16T00:00:00.000Z"),
    },
  });
}

async function createVisit(input: {
  execId: string;
  checkedInAt: Date;
}): Promise<void> {
  await prisma.visit.create({
    data: {
      id: newId(),
      execId: input.execId,
      customerId: null,
      placeName: "Site A",
      lat: new Prisma.Decimal("28.4089123"),
      lng: new Prisma.Decimal("77.3177894"),
      checkedInAt: input.checkedInAt,
      receivedAt: input.checkedInAt,
    },
  });
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  passwordHash = await hashPassword("CronTestPass123!");
  if (!config.CRON_SECRET) config.CRON_SECRET = CRON_SECRET;
});

beforeEach(async () => {
  await resetDb();
  await fs.rm(config.STORAGE_DIR, { recursive: true, force: true });
  vi.mocked(sendDigestEmail).mockReset();
  vi.mocked(sendDigestEmail).mockResolvedValue({ sent: true, skipped: false });
});

describe("isValidCronSecret", () => {
  it("accepts only an exact non-empty secret", () => {
    expect(isValidCronSecret(CRON_SECRET, CRON_SECRET)).toBe(true);
    expect(isValidCronSecret("wrong", CRON_SECRET)).toBe(false);
    expect(isValidCronSecret(undefined, CRON_SECRET)).toBe(false);
    expect(isValidCronSecret([CRON_SECRET], CRON_SECRET)).toBe(false);
    expect(isValidCronSecret(CRON_SECRET, undefined)).toBe(false);
    expect(isValidCronSecret(CRON_SECRET, "")).toBe(false);
    expect(isValidCronSecret("", "")).toBe(false);
  });
});

describe("Cron auth", () => {
  it("returns 401 UNAUTHENTICATED for missing or wrong x-cron-secret on all endpoints", async () => {
    for (const path of ["overdue", "cleanup", "digest"]) {
      const missing = await cronRequest(path, null);
      expect(missing.status).toBe(401);
      expect(missing.body.error.code).toBe("UNAUTHENTICATED");

      const wrong = await cronRequest(path, "definitely-wrong");
      expect(wrong.status).toBe(401);
      expect(wrong.body.error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("returns 401 when CRON_SECRET is unset even with a previously valid header", async () => {
    const saved = config.CRON_SECRET;
    config.CRON_SECRET = undefined;
    try {
      const res = await cronRequest("overdue", CRON_SECRET);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHENTICATED");
    } finally {
      config.CRON_SECRET = saved;
    }
  });
});

describe("POST /api/v1/cron/overdue", () => {
  it("notifies active MANAGER/ADMIN once per overdue PI and audits the run", async () => {
    const adminId = await createUser({
      role: "ADMIN",
      email: "cron-admin@test.local",
      name: "Cron Admin",
    });
    const managerId = await createUser({
      role: "MANAGER",
      email: "cron-manager@test.local",
      name: "Cron Manager",
    });
    await createUser({
      role: "MANAGER",
      email: "cron-inactive-manager@test.local",
      isActive: false,
    });
    const dispatchId = await createUser({ role: "DISPATCH", email: "cron-dispatch@test.local" });
    const execId = await createUser({ role: "SALES_EXEC", email: "cron-exec@test.local" });

    const now = new Date();
    const cust30 = await createCustomer({
      createdBy: adminId,
      creditDays: 30,
      name: "Thirty Days Co",
    });
    const cust10 = await createCustomer({
      createdBy: adminId,
      creditDays: 10,
      name: "Ten Days Co",
    });
    const custNull = await createCustomer({
      createdBy: adminId,
      creditDays: null,
      name: "No Credit Co",
    });

    const pi1 = await createProforma({
      customerId: cust30,
      createdBy: adminId,
      dispatchRule: "FULL",
      total: "10000.00",
      issuedAt: new Date(now.getTime() - 40 * DAY_MS),
    });
    await createPayment({
      proformaId: pi1.id,
      customerId: cust30,
      amount: "4000.00",
      status: "APPROVED",
      createdBy: adminId,
      approvedBy: adminId,
    });
    // CLAIMED payment must not reduce the outstanding balance.
    await createPayment({
      proformaId: pi1.id,
      customerId: cust30,
      amount: "1000.00",
      status: "CLAIMED",
      createdBy: adminId,
    });

    const pi2 = await createProforma({
      customerId: cust30,
      createdBy: adminId,
      dispatchRule: "FULL",
      total: "500.00",
      issuedAt: new Date(now.getTime() - 31 * DAY_MS),
    });
    await createPayment({
      proformaId: pi2.id,
      customerId: cust30,
      amount: "100.00",
      status: "APPROVED",
      createdBy: adminId,
      approvedBy: adminId,
    });

    // Fully paid -> not overdue.
    const piPaid = await createProforma({
      customerId: cust10,
      createdBy: adminId,
      dispatchRule: "FULL",
      total: "5000.00",
      issuedAt: new Date(now.getTime() - 20 * DAY_MS),
    });
    await createPayment({
      proformaId: piPaid.id,
      customerId: cust10,
      amount: "5000.00",
      status: "APPROVED",
      createdBy: adminId,
      approvedBy: adminId,
    });

    // Within credit days -> not overdue.
    await createProforma({
      customerId: cust10,
      createdBy: adminId,
      dispatchRule: "FULL",
      total: "7000.00",
      issuedAt: new Date(now.getTime() - 5 * DAY_MS),
    });

    // Customer without creditDays -> not overdue.
    await createProforma({
      customerId: custNull,
      createdBy: adminId,
      dispatchRule: "FULL",
      total: "1000.00",
      issuedAt: new Date(now.getTime() - 100 * DAY_MS),
    });

    // Draft / cancelled -> never overdue.
    await createProforma({
      customerId: cust30,
      createdBy: adminId,
      status: "DRAFT",
      dispatchRule: "FULL",
      total: "100.00",
      issuedAt: new Date(now.getTime() - 50 * DAY_MS),
    });
    await createProforma({
      customerId: cust30,
      createdBy: adminId,
      status: "CANCELLED",
      dispatchRule: "FULL",
      total: "100.00",
      issuedAt: new Date(now.getTime() - 50 * DAY_MS),
    });

    const res = await cronRequest("overdue");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ overdue: 2, notifications: 4 });

    const rows = await prisma.notification.findMany({ where: { type: "pi.overdue" } });
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.userId))).toEqual(new Set([adminId, managerId]));
    expect(rows.filter((r) => r.userId === adminId)).toHaveLength(2);
    expect(rows.filter((r) => r.userId === managerId)).toHaveLength(2);
    expect(rows.some((r) => r.userId === dispatchId || r.userId === execId)).toBe(false);

    const pi1Row = rows.find((r) => r.entityId === pi1.id)!;
    expect(pi1Row).toMatchObject({
      type: "pi.overdue",
      title: "Payment overdue",
      body: `${pi1.piNo} — Thirty Days Co: Rs. 6000.00 overdue`,
      entityType: "proforma",
      entityId: pi1.id,
    });
    const pi2Row = rows.find((r) => r.entityId === pi2.id)!;
    expect(pi2Row.body).toBe(`${pi2.piNo} — Thirty Days Co: Rs. 400.00 overdue`);

    const auditRow = await prisma.auditLog.findFirst({ where: { action: "cron.overdue" } });
    expect(auditRow).not.toBeNull();
    expect(auditRow).toMatchObject({
      actorId: null,
      actorName: "cron",
      actorRole: null,
      action: "cron.overdue",
      entityType: "cron",
      entityId: null,
      meta: { overdue: 2, notifications: 4 },
    });
    expect(auditRow!.ip).toBeTruthy();
  });
});

describe("POST /api/v1/cron/cleanup", () => {
  it("deletes only expired tokens/sessions, orphan uploads and stale drafts", async () => {
    const execId = await createUser({ role: "SALES_EXEC", email: "cleanup-exec@test.local" });
    const adminId = await createUser({ role: "ADMIN", email: "cleanup-admin@test.local" });
    const now = new Date();

    // Sessions: expired deleted; unexpired (even revoked) kept.
    const expiredSessionId = newId();
    await prisma.session.create({
      data: {
        id: expiredSessionId,
        userId: adminId,
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() - DAY_MS),
      },
    });
    const activeSessionId = newId();
    await prisma.session.create({
      data: {
        id: activeSessionId,
        userId: adminId,
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() + DAY_MS),
      },
    });
    const revokedUnexpiredSessionId = newId();
    await prisma.session.create({
      data: {
        id: revokedUnexpiredSessionId,
        userId: adminId,
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() + 2 * DAY_MS),
        revokedAt: new Date(now.getTime() - 3600_000),
      },
    });

    // Refresh tokens: expired or revoked deleted.
    const expiredRtId = newId();
    await prisma.refreshToken.create({
      data: {
        id: expiredRtId,
        userId: adminId,
        deviceId: "dev-1",
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() - DAY_MS),
      },
    });
    const revokedRtId = newId();
    await prisma.refreshToken.create({
      data: {
        id: revokedRtId,
        userId: adminId,
        deviceId: "dev-2",
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() + DAY_MS),
        revokedAt: new Date(now.getTime() - 3600_000),
      },
    });
    const activeRtId = newId();
    await prisma.refreshToken.create({
      data: {
        id: activeRtId,
        userId: adminId,
        deviceId: "dev-3",
        tokenHash: tokenHash(),
        expiresAt: new Date(now.getTime() + DAY_MS),
      },
    });

    // Product media references: exact /media/<key> and absolute .../media/<key>.
    const categoryId = newId();
    await prisma.category.create({
      data: {
        id: categoryId,
        slug: "cleanup-cat",
        name: "Cleanup",
        short: "Cleanup",
        blurb: "Cleanup category",
        sortIndex: 0,
      },
    });
    const productId = newId();
    await prisma.product.create({
      data: {
        id: productId,
        slug: "cleanup-product",
        categoryId,
        name: "Cleanup Product",
        tagline: "tag",
        summary: "summary",
        intro: [],
        highlights: [],
        facts: [],
        applications: [],
        image: "/media/products/keep-product.png",
        sortIndex: 0,
      },
    });
    await prisma.productImage.create({
      data: {
        id: newId(),
        productId,
        url: "https://sales.excelabrasive.com/media/products/keep-gallery.png",
        sortIndex: 0,
      },
    });

    await putFile({ key: "products/keep-product.png", data: Buffer.from("keep") });
    await putFile({ key: "products/keep-gallery.png", data: Buffer.from("keep") });
    await putFile({ key: "products/orphan.png", data: Buffer.from("orphan") });
    await putFile({ key: "products/nested/orphan2.png", data: Buffer.from("orphan") });

    // Visit photo reference.
    const visitId = newId();
    await prisma.visit.create({
      data: {
        id: visitId,
        execId,
        customerId: null,
        placeName: "Site",
        lat: new Prisma.Decimal("28.4089123"),
        lng: new Prisma.Decimal("77.3177894"),
        checkedInAt: now,
        receivedAt: now,
      },
    });
    const keepVisitKey = `visits/${execId}/2026-01/keep.jpg`;
    const orphanVisitKey = `visits/${execId}/2026-01/orphan.jpg`;
    await prisma.visitPhoto.create({
      data: {
        id: newId(),
        visitId,
        execId,
        storageKey: keepVisitKey,
        takenAtDevice: now,
        lat: new Prisma.Decimal("28.4089123"),
        lng: new Prisma.Decimal("77.3177894"),
        deviceId: "device-1",
        width: 100,
        height: 100,
        bytes: 4,
        sha256: "b".repeat(64),
        receivedAt: now,
      },
    });
    await putFile({ key: keepVisitKey, data: Buffer.from("keep") });
    await putFile({ key: orphanVisitKey, data: Buffer.from("orphan") });

    // PI PDFs: keep revisions <= current, delete future revisions and missing proforma.
    const customerId = await createCustomer({ createdBy: execId, creditDays: null });
    const oldIssued = await createProforma({
      customerId,
      createdBy: execId,
      status: "ISSUED",
      dispatchRule: "FULL",
      total: "100.00",
      revisionNo: 2,
      createdAt: new Date(now.getTime() - 40 * DAY_MS),
    });
    await putFile({ key: `pi/${oldIssued.id}/rev-0.pdf`, data: Buffer.from("pdf") });
    await putFile({ key: `pi/${oldIssued.id}/rev-2.pdf`, data: Buffer.from("pdf") });
    await putFile({ key: `pi/${oldIssued.id}/rev-3.pdf`, data: Buffer.from("pdf") });
    const missingPiId = newId();
    await putFile({ key: `pi/${missingPiId}/rev-0.pdf`, data: Buffer.from("pdf") });
    await putFile({ key: "pi/readme.txt", data: Buffer.from("not a pdf key") });

    // Stale draft (>30 days) with an item, fresh draft and old issued PI.
    const staleDraft = await createProforma({
      customerId,
      createdBy: execId,
      status: "DRAFT",
      dispatchRule: "ADVANCE",
      total: "100.00",
      createdAt: new Date(now.getTime() - 31 * DAY_MS),
    });
    await prisma.proformaItem.create({
      data: {
        id: newId(),
        proformaId: staleDraft.id,
        productId,
        variantId: null,
        itemName: "Line item",
        spec: {},
        qty: new Prisma.Decimal("1"),
        unit: "PCS",
        rate: new Prisma.Decimal("100"),
        taxPct: new Prisma.Decimal("0"),
        lineTotal: new Prisma.Decimal("100"),
        sortIndex: 0,
      },
    });
    const freshDraft = await createProforma({
      customerId,
      createdBy: execId,
      status: "DRAFT",
      dispatchRule: "ADVANCE",
      total: "100.00",
      createdAt: new Date(now.getTime() - 10 * DAY_MS),
    });

    expect(await listFiles("products")).toHaveLength(4);
    expect(await listFiles("products/")).toHaveLength(4);
    expect(await listFiles("does-not-exist")).toEqual([]);
    await expect(listFiles("../etc")).rejects.toThrow();
    await expect(listFiles("products//")).rejects.toThrow();

    const res = await cronRequest("cleanup");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sessionsDeleted: 1,
      refreshTokensDeleted: 2,
      orphanFilesDeleted: 5,
      staleDraftsDeleted: 1,
    });

    // Sessions / refresh tokens.
    const sessionIds = (await prisma.session.findMany()).map((s) => s.id);
    expect(new Set(sessionIds)).toEqual(new Set([activeSessionId, revokedUnexpiredSessionId]));
    expect(await prisma.session.count({ where: { id: expiredSessionId } })).toBe(0);
    const rtIds = (await prisma.refreshToken.findMany()).map((r) => r.id);
    expect(rtIds).toEqual([activeRtId]);
    expect(await prisma.refreshToken.count({ where: { id: { in: [expiredRtId, revokedRtId] } } })).toBe(0);

    // Files.
    expect(await listFiles("products")).toEqual([
      "products/keep-gallery.png",
      "products/keep-product.png",
    ]);
    expect(await getFile("products/orphan.png")).toBeNull();
    expect(await getFile("products/nested/orphan2.png")).toBeNull();
    expect(await getFile(keepVisitKey)).not.toBeNull();
    expect(await getFile(orphanVisitKey)).toBeNull();
    expect(await getFile(`pi/${oldIssued.id}/rev-0.pdf`)).not.toBeNull();
    expect(await getFile(`pi/${oldIssued.id}/rev-2.pdf`)).not.toBeNull();
    expect(await getFile(`pi/${oldIssued.id}/rev-3.pdf`)).toBeNull();
    expect(await getFile(`pi/${missingPiId}/rev-0.pdf`)).toBeNull();
    expect(await getFile("pi/readme.txt")).not.toBeNull();

    // Drafts.
    expect(await prisma.proforma.findUnique({ where: { id: staleDraft.id } })).toBeNull();
    expect(await prisma.proformaItem.count({ where: { proformaId: staleDraft.id } })).toBe(0);
    expect(await prisma.proforma.findUnique({ where: { id: freshDraft.id } })).not.toBeNull();
    expect(await prisma.proforma.findUnique({ where: { id: oldIssued.id } })).not.toBeNull();

    const auditRow = await prisma.auditLog.findFirst({ where: { action: "cron.cleanup" } });
    expect(auditRow).not.toBeNull();
    expect(auditRow).toMatchObject({
      actorId: null,
      actorName: "cron",
      actorRole: null,
      action: "cron.cleanup",
      entityType: "cron",
      meta: {
        sessionsDeleted: 1,
        refreshTokensDeleted: 2,
        orphanFilesDeleted: 5,
        staleDraftsDeleted: 1,
      },
    });
  });
});

describe("POST /api/v1/cron/digest", () => {
  it("computes club-wide counts, emails active MANAGER/ADMIN and audits the run", async () => {
    await createUser({ role: "ADMIN", email: "digest-admin@test.local" });
    await createUser({ role: "MANAGER", email: "digest-manager@test.local" });
    await createUser({
      role: "MANAGER",
      email: "digest-inactive@test.local",
      isActive: false,
    });
    await createUser({ role: "MANAGER", email: null });
    await createUser({ role: "DISPATCH", email: "digest-dispatch@test.local" });

    const admin = await prisma.user.findFirstOrThrow({
      where: { email: "digest-admin@test.local" },
    });
    const now = new Date();
    const { start } = istDayRange(now);
    const oldDate = new Date("2020-01-01T00:00:00Z");

    const noCredit = await createCustomer({ createdBy: admin.id, creditDays: null });
    const credit30 = await createCustomer({ createdBy: admin.id, creditDays: 30 });

    // todayPis: 2 drafts created today; old PIs excluded.
    await createProforma({
      customerId: noCredit,
      createdBy: admin.id,
      status: "DRAFT",
      total: "100.00",
      createdAt: new Date(start.getTime() + 3600_000),
    });
    await createProforma({
      customerId: noCredit,
      createdBy: admin.id,
      status: "DRAFT",
      total: "100.00",
      createdAt: new Date(start.getTime() + 7200_000),
    });

    // dispatchQueue: CREDIT issued, no dispatch -> gate met (1).
    await createProforma({
      customerId: noCredit,
      createdBy: admin.id,
      status: "ISSUED",
      dispatchRule: "CREDIT",
      total: "1000.00",
      issuedAt: new Date(now.getTime() - 2 * DAY_MS),
      createdAt: oldDate,
    });

    // FULL issued no payments -> gate not met, and 2 CLAIMED payments for awaitingApproval.
    const fullPi = await createProforma({
      customerId: noCredit,
      createdBy: admin.id,
      status: "ISSUED",
      dispatchRule: "FULL",
      total: "1000.00",
      issuedAt: new Date(now.getTime() - 2 * DAY_MS),
      createdAt: oldDate,
    });
    await createPayment({
      proformaId: fullPi.id,
      customerId: noCredit,
      amount: "50.00",
      status: "CLAIMED",
      createdBy: admin.id,
    });
    await createPayment({
      proformaId: fullPi.id,
      customerId: noCredit,
      amount: "60.00",
      status: "CLAIMED",
      createdBy: admin.id,
    });

    // Overdue: customer creditDays 30, issued 40d ago, FULL no payments (gate false).
    await createProforma({
      customerId: credit30,
      createdBy: admin.id,
      status: "ISSUED",
      dispatchRule: "FULL",
      total: "1000.00",
      issuedAt: new Date(now.getTime() - 40 * DAY_MS),
      createdAt: oldDate,
    });

    // visitsToday: 2 today, 1 yesterday.
    await createVisit({ execId: admin.id, checkedInAt: new Date(start.getTime() + 3600_000) });
    await createVisit({ execId: admin.id, checkedInAt: new Date(start.getTime() + 7200_000) });
    await createVisit({ execId: admin.id, checkedInAt: new Date(start.getTime() - 3600_000) });

    // newEnquiries: 2 NEW, 1 CLOSED.
    for (const status of ["NEW", "NEW", "CLOSED"] as const) {
      await prisma.enquiry.create({
        data: {
          id: newId(),
          name: "Buyer",
          phone: "9999900000",
          message: "Quote please",
          status,
        },
      });
    }

    const expectedCounts = {
      todayPis: 2,
      awaitingApproval: 2,
      dispatchQueue: 1,
      visitsToday: 2,
      newEnquiries: 2,
      overdue: 1,
    };

    const res = await cronRequest("digest");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      recipients: 2,
      sent: true,
      counts: expectedCounts,
    });

    expect(vi.mocked(sendDigestEmail)).toHaveBeenCalledTimes(1);
    const input = vi.mocked(sendDigestEmail).mock.calls[0]![0];
    expect(new Set(input.recipients)).toEqual(
      new Set(["digest-admin@test.local", "digest-manager@test.local"]),
    );
    expect(input.recipients).toHaveLength(2);
    expect(input.counts).toEqual(expectedCounts);
    expect(input.generatedAt).toBeInstanceOf(Date);

    const auditRow = await prisma.auditLog.findFirst({ where: { action: "cron.digest" } });
    expect(auditRow).not.toBeNull();
    expect(auditRow).toMatchObject({
      actorId: null,
      actorName: "cron",
      actorRole: null,
      action: "cron.digest",
      entityType: "cron",
      entityId: null,
      meta: expectedCounts,
    });

    // Skip path: sendDigestEmail reports skipped/not sent.
    vi.mocked(sendDigestEmail).mockResolvedValueOnce({ sent: false, skipped: true });
    const skipped = await cronRequest("digest");
    expect(skipped.status).toBe(200);
    expect(skipped.body).toEqual({
      recipients: 2,
      sent: false,
      counts: expectedCounts,
    });
    expect(await prisma.auditLog.count({ where: { action: "cron.digest" } })).toBe(2);
  });
});
