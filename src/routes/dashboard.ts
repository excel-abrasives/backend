import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { authenticate, canViewAllProformas } from "../middleware/auth.js";
import { canSeeAllPayments, paymentScopeWhere } from "../services/payments.js";
import { computePaid } from "../services/proformas.js";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Today's calendar day in IST (UTC+05:30) as a UTC instant range [start, end). */
export function istDayRange(now: Date = new Date()): { start: Date; end: Date } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const start = new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

export function createDashboardRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req, res, next) => {
    try {
      const auth = req.auth!;
      const now = new Date();
      const { start, end } = istDayRange(now);
      const canViewAll = canViewAllProformas(auth);
      const canSeeDispatch =
        auth.permissions.includes("dispatch.mark") || canViewAll;
      const canViewAllV = auth.permissions.includes("visits.view_all");
      const canManageEnquiries = auth.permissions.includes("enquiries.manage");

      const todayPisWhere: Prisma.ProformaWhereInput = {
        createdAt: { gte: start, lt: end },
        ...(canViewAll ? {} : { createdBy: auth.user.id }),
      };

      const awaitingWhere: Prisma.PaymentWhereInput = {
        status: "CLAIMED",
        ...(canSeeAllPayments(auth) ? {} : paymentScopeWhere(auth)),
      };

      const dispatchWhere: Prisma.ProformaWhereInput = {
        status: "ISSUED",
        dispatch: { is: null },
        ...(canSeeDispatch ? {} : { createdBy: auth.user.id }),
      };

      const visitsWhere: Prisma.VisitWhereInput = {
        checkedInAt: { gte: start, lt: end },
        ...(canViewAllV ? {} : { execId: auth.user.id }),
      };

      const [todayPis, awaitingApproval, dispatchRows, visitsToday, newEnquiries, myDrafts] =
        await Promise.all([
          prisma.proforma.count({ where: todayPisWhere }),
          prisma.payment.count({ where: awaitingWhere }),
          prisma.proforma.findMany({
            where: dispatchWhere,
            select: {
              total: true,
              dispatchRule: true,
              requiredAdvancePct: true,
              payments: { select: { amount: true, status: true } },
            },
          }),
          prisma.visit.count({ where: visitsWhere }),
          canManageEnquiries
            ? prisma.enquiry.count({ where: { status: "NEW" } })
            : Promise.resolve(0),
          prisma.proforma.count({
            where: { createdBy: auth.user.id, status: "DRAFT" },
          }),
        ]);

      const dispatchQueue = dispatchRows.filter(
        (row) => computePaid(row, row.payments).gateMet,
      ).length;

      res.status(200).json({
        todayPis,
        awaitingApproval,
        dispatchQueue,
        visitsToday,
        newEnquiries,
        myDrafts,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
