import { Router, type NextFunction, type Request, type Response } from "express";
import { prisma } from "../db.js";
import { forbidden, unauthenticated } from "../lib/errors.js";
import { authenticate } from "../middleware/auth.js";
import { canViewAllProformas, proformaScopeWhere } from "../lib/scope.js";
import {
  computePaid,
  proformaDetailInclude,
  serializeProformaDetail,
  type ProformaDetailRow,
} from "../services/proformas.js";

function requireDispatchRead(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) return next(unauthenticated());
  if (
    !req.auth.permissions.includes("dispatch.mark") &&
    !canViewAllProformas(req.auth)
  ) {
    return next(forbidden("Missing permission: dispatch.mark or proformas.view_all"));
  }
  next();
}

function dispatchItem(row: ProformaDetailRow) {
  const paid = computePaid(row, row.payments);
  const proforma = serializeProformaDetail(row);
  return {
    gateMet: paid.gateMet,
    gateReason: paid.gateReason,
    dispatchState: proforma.dispatchState,
    item: {
      proforma,
      customer: {
        id: row.customer.id,
        name: row.customer.name,
        mobile: row.customer.mobile,
      },
      paid: {
        approvedTotal: paid.approvedTotal,
        requiredAmount: paid.requiredAmount,
        gateMet: paid.gateMet,
      },
    },
  };
}

export function createDispatchRouter(): Router {
  const router = Router();
  router.use(authenticate());

  // ------------------------------------------------------------------ queue
  router.get("/queue", requireDispatchRead, async (req, res, next) => {
    try {
      const rows = await prisma.proforma.findMany({
        where: { status: "ISSUED", ...proformaScopeWhere(req.auth!) },
        orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
        include: proformaDetailInclude,
      });
      const items = rows
        .map(dispatchItem)
        .filter((entry) => entry.gateMet && entry.dispatchState !== "FULL")
        .map((entry) => entry.item);
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ waiting
  router.get("/waiting", requireDispatchRead, async (req, res, next) => {
    try {
      const rows = await prisma.proforma.findMany({
        where: { status: "ISSUED", ...proformaScopeWhere(req.auth!) },
        orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
        include: proformaDetailInclude,
      });
      const items = rows
        .map(dispatchItem)
        .filter((entry) => !entry.gateMet && entry.dispatchState !== "FULL")
        .map((entry) => ({ ...entry.item, gateReason: entry.gateReason }));
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
