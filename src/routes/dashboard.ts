import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { authenticate } from "../middleware/auth.js";
import {
  paymentScopeWhere,
  proformaScopeWhere,
  visitScopeWhere,
} from "../lib/scope.js";
import { computeDispatchState, computePaid } from "../services/proformas.js";
import { istDayRange } from "../lib/dates.js";

export { istDayRange };

export function createDashboardRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req, res, next) => {
    try {
      const auth = req.auth!;
      const now = new Date();
      const { start, end } = istDayRange(now);
      const canManageEnquiries = auth.permissions.includes("enquiries.manage");

      const todayPisWhere: Prisma.ProformaWhereInput = {
        createdAt: { gte: start, lt: end },
        ...proformaScopeWhere(auth),
      };

      const awaitingWhere: Prisma.PaymentWhereInput = {
        status: "CLAIMED",
        ...paymentScopeWhere(auth),
      };

      const dispatchWhere: Prisma.ProformaWhereInput = {
        status: "ISSUED",
        ...proformaScopeWhere(auth),
      };

      const visitsWhere: Prisma.VisitWhereInput = {
        checkedInAt: { gte: start, lt: end },
        ...visitScopeWhere(auth),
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
              items: { select: { id: true, qty: true } },
              dispatches: {
                select: {
                  items: { select: { proformaItemId: true, qty: true } },
                },
              },
            },
          }),
          prisma.visit.count({ where: visitsWhere }),
          canManageEnquiries
            ? prisma.enquiry.count({ where: { status: "NEW" } })
            : Promise.resolve(0),
          prisma.proforma.count({
            where: { ...proformaScopeWhere(auth), createdBy: auth.user.id, status: "DRAFT" },
          }),
        ]);

      const dispatchQueue = dispatchRows.filter(
        (row) =>
          computeDispatchState(row.items, row.dispatches) !== "FULL" &&
          computePaid(row, row.payments).gateMet,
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
