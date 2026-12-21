import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { unauthenticated } from "../lib/errors.js";
import { formatMoney } from "../lib/money.js";
import { audit } from "../services/audit.js";
import { sendDigestEmail, type DigestCounts } from "../services/email.js";
import { createNotifications } from "../services/notifications.js";
import { computePaid } from "../services/proformas.js";
import { deleteFile, listFiles } from "../services/storage.js";
import { istDayRange } from "./dashboard.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_DRAFT_DAYS = 30;
const PI_FILE_RE = /^pi\/([^/]+)\/rev-(\d+)\.pdf$/;

/** Constant-time comparison of the x-cron-secret header against the configured secret. */
export function isValidCronSecret(header: unknown, expected: string | undefined): boolean {
  if (typeof header !== "string" || typeof expected !== "string") return false;
  if (header.length === 0 || expected.length === 0) return false;
  const a = createHash("sha256").update(header, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function requireCronSecret(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers["x-cron-secret"];
  if (!isValidCronSecret(header, config.CRON_SECRET)) {
    return next(unauthenticated());
  }
  next();
}

interface OverdueProforma {
  id: string;
  piNo: string | null;
  customerName: string;
  outstanding: Prisma.Decimal;
}

async function findOverdueProformas(now: Date): Promise<OverdueProforma[]> {
  const rows = await prisma.proforma.findMany({
    where: {
      status: "ISSUED",
      issuedAt: { not: null },
      customer: { creditDays: { not: null } },
    },
    select: {
      id: true,
      piNo: true,
      total: true,
      issuedAt: true,
      customer: { select: { name: true, creditDays: true } },
      payments: {
        where: { status: "APPROVED" },
        select: { amount: true },
      },
    },
  });

  const overdue: OverdueProforma[] = [];
  for (const row of rows) {
    const creditDays = row.customer.creditDays;
    if (creditDays === null || row.issuedAt === null) continue;
    const cutoff = now.getTime() - creditDays * DAY_MS;
    if (row.issuedAt.getTime() >= cutoff) continue;

    let approved = new Prisma.Decimal(0);
    for (const payment of row.payments) {
      approved = approved.plus(payment.amount);
    }
    const outstanding = new Prisma.Decimal(row.total).minus(approved);
    if (outstanding.gt(0)) {
      overdue.push({
        id: row.id,
        piNo: row.piNo,
        customerName: row.customer.name,
        outstanding,
      });
    }
  }
  return overdue;
}

async function managerAdminRecipients(): Promise<Array<{ id: string; email: string | null }>> {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: ["MANAGER", "ADMIN"] } },
    select: { id: true, email: true },
  });
}

function auditBase(req: Request) {
  return {
    actorId: null,
    actorName: "cron",
    actorRole: null,
    ip: req.ip ?? null,
  };
}

async function clubCounts(now: Date): Promise<DigestCounts> {
  const { start, end } = istDayRange(now);
  const [todayPis, awaitingApproval, dispatchRows, visitsToday, newEnquiries, overdue] =
    await Promise.all([
      prisma.proforma.count({ where: { createdAt: { gte: start, lt: end } } }),
      prisma.payment.count({ where: { status: "CLAIMED" } }),
      prisma.proforma.findMany({
        where: { status: "ISSUED", dispatch: { is: null } },
        select: {
          total: true,
          dispatchRule: true,
          requiredAdvancePct: true,
          payments: { select: { amount: true, status: true } },
        },
      }),
      prisma.visit.count({ where: { checkedInAt: { gte: start, lt: end } } }),
      prisma.enquiry.count({ where: { status: "NEW" } }),
      findOverdueProformas(now),
    ]);

  const dispatchQueue = dispatchRows.filter(
    (row) => computePaid(row, row.payments).gateMet,
  ).length;

  return {
    todayPis,
    awaitingApproval,
    dispatchQueue,
    visitsToday,
    newEnquiries,
    overdue: overdue.length,
  };
}

export function createCronRouter(): Router {
  const router = Router();
  router.use(requireCronSecret);

  // ------------------------------------------------------------------ overdue
  router.post("/overdue", async (req, res, next) => {
    try {
      const now = new Date();
      const overdue = await findOverdueProformas(now);
      const recipients = (await managerAdminRecipients()).map((u) => u.id);

      let notificationRows = 0;
      for (const pi of overdue) {
        const userIds = await createNotifications(prisma, recipients, {
          type: "pi.overdue",
          title: "Payment overdue",
          body: `${pi.piNo ?? ""} — ${pi.customerName}: Rs. ${formatMoney(pi.outstanding)} overdue`,
          entityType: "proforma",
          entityId: pi.id,
        });
        notificationRows += userIds.length;
      }

      const counts = { overdue: overdue.length, notifications: notificationRows };
      await audit({
        ...auditBase(req),
        action: "cron.overdue",
        entityType: "cron",
        entityId: null,
        meta: counts,
      });
      res.status(200).json(counts);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ cleanup
  router.post("/cleanup", async (req, res, next) => {
    try {
      const now = new Date();

      const sessions = await prisma.session.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      const refreshTokens = await prisma.refreshToken.deleteMany({
        where: {
          OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }],
        },
      });

      const [products, productImages, visitPhotos] = await Promise.all([
        prisma.product.findMany({ select: { image: true } }),
        prisma.productImage.findMany({ select: { url: true } }),
        prisma.visitPhoto.findMany({ select: { storageKey: true } }),
      ]);

      const productMediaKeys = new Set<string>();
      for (const url of [...products.map((p) => p.image), ...productImages.map((i) => i.url)]) {
        if (typeof url !== "string") continue;
        const marker = "/media/";
        const idx = url.lastIndexOf(marker);
        if (idx !== -1) productMediaKeys.add(url.slice(idx + marker.length));
      }
      const visitKeys = new Set(visitPhotos.map((p) => p.storageKey));

      let orphanFilesDeleted = 0;

      for (const key of await listFiles("products")) {
        if (!productMediaKeys.has(key)) {
          await deleteFile(key);
          orphanFilesDeleted += 1;
        }
      }

      for (const key of await listFiles("visits")) {
        if (!visitKeys.has(key)) {
          await deleteFile(key);
          orphanFilesDeleted += 1;
        }
      }

      const piFiles = await listFiles("pi");
      const piMatches: Array<{ key: string; proformaId: string; revisionNo: number }> = [];
      for (const key of piFiles) {
        const match = PI_FILE_RE.exec(key);
        if (!match) continue;
        piMatches.push({
          key,
          proformaId: match[1]!,
          revisionNo: Number(match[2]),
        });
      }
      const ids = [...new Set(piMatches.map((m) => m.proformaId))];
      const proformas =
        ids.length > 0
          ? await prisma.proforma.findMany({
              where: { id: { in: ids } },
              select: { id: true, revisionNo: true },
            })
          : [];
      const revisionById = new Map(proformas.map((p) => [p.id, p.revisionNo]));
      for (const match of piMatches) {
        const currentRevision = revisionById.get(match.proformaId);
        if (currentRevision === undefined || match.revisionNo > currentRevision) {
          await deleteFile(match.key);
          orphanFilesDeleted += 1;
        }
      }

      const draftCutoff = new Date(now.getTime() - STALE_DRAFT_DAYS * DAY_MS);
      const staleDrafts = await prisma.proforma.deleteMany({
        where: { status: "DRAFT", createdAt: { lt: draftCutoff } },
      });

      const counts = {
        sessionsDeleted: sessions.count,
        refreshTokensDeleted: refreshTokens.count,
        orphanFilesDeleted,
        staleDraftsDeleted: staleDrafts.count,
      };
      await audit({
        ...auditBase(req),
        action: "cron.cleanup",
        entityType: "cron",
        entityId: null,
        meta: counts,
      });
      res.status(200).json(counts);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ digest
  router.post("/digest", async (req, res, next) => {
    try {
      const now = new Date();
      const counts = await clubCounts(now);
      const recipients = [
        ...new Set(
          (await managerAdminRecipients())
            .map((u) => u.email)
            .filter((email): email is string => typeof email === "string" && email.trim() !== "")
            .map((email) => email.trim()),
        ),
      ];

      const result = await sendDigestEmail({ recipients, counts, generatedAt: now });
      const body = { recipients: recipients.length, sent: result.sent, counts };
      await audit({
        ...auditBase(req),
        action: "cron.digest",
        entityType: "cron",
        entityId: null,
        meta: {
          todayPis: counts.todayPis,
          awaitingApproval: counts.awaitingApproval,
          dispatchQueue: counts.dispatchQueue,
          visitsToday: counts.visitsToday,
          newEnquiries: counts.newEnquiries,
          overdue: counts.overdue,
        },
      });
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
