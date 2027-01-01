import { Router } from "express";
import { healthRouter } from "./health.js";
import { createAdminRouter } from "./admin.js";
import { createAdminImportRouter } from "./adminImport.js";
import { createAppApkRouter } from "./appApk.js";
import { createAuditLogRouter } from "./audit.js";
import { createAuthRouter } from "./auth.js";
import { createCatalogueRouter } from "./catalogue.js";
import { createCronRouter } from "./cron.js";
import { createCustomersRouter } from "./customers.js";
import { createDashboardRouter } from "./dashboard.js";
import { createDevicesRouter } from "./devices.js";
import { createDispatchRouter } from "./dispatch.js";
import { createExportsRouter } from "./exports.js";
import { createNotificationsRouter } from "./notifications.js";
import { createPaymentsRouter } from "./payments.js";
import { createPublicRouter, type PublicRouterOptions } from "./public.js";
import { createProformasRouter } from "./proformas.js";
import { createSettingsRouter } from "./settings.js";
import { createTransportersRouter } from "./transporters.js";
import { createUsersRouter } from "./users.js";
import { createVisitsRouter } from "./visits.js";
import type { AppLimiters } from "../middleware/rateLimit.js";

export function createApiRouter(
  limiters: AppLimiters | null,
  options: PublicRouterOptions = {},
): Router {
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(limiters));
  router.use("/app", createAppApkRouter());
  router.use("/public", createPublicRouter(limiters, options));
  router.use("/admin/import", createAdminImportRouter(limiters));
  router.use("/admin", createAdminRouter(limiters));
  router.use("/products", createCatalogueRouter());
  router.use("/customers", createCustomersRouter());
  router.use("/proformas", createProformasRouter());
  router.use("/dispatch", createDispatchRouter());
  router.use("/payments", createPaymentsRouter());
  router.use("/visits", createVisitsRouter(limiters));
  router.use("/notifications", createNotificationsRouter());
  router.use("/devices", createDevicesRouter());
  router.use("/settings", createSettingsRouter());
  router.use("/transporters", createTransportersRouter());
  router.use("/users", createUsersRouter());
  router.use("/dashboard", createDashboardRouter());
  router.use("/audit-log", createAuditLogRouter());
  router.use("/exports", createExportsRouter());
  router.use("/cron", createCronRouter(limiters));
  return router;
}
