import { Router } from "express";
import { healthRouter } from "./health.js";
import { createAdminRouter } from "./admin.js";
import { createAuthRouter } from "./auth.js";
import { createCatalogueRouter } from "./catalogue.js";
import { createCustomersRouter } from "./customers.js";
import { createDevicesRouter } from "./devices.js";
import { createDispatchRouter } from "./dispatch.js";
import { createNotificationsRouter } from "./notifications.js";
import { createPaymentsRouter } from "./payments.js";
import { createPublicRouter, type PublicRouterOptions } from "./public.js";
import { createProformasRouter } from "./proformas.js";
import { createSettingsRouter } from "./settings.js";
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
  router.use("/public", createPublicRouter(limiters, options));
  router.use("/admin", createAdminRouter(limiters, options));
  router.use("/products", createCatalogueRouter());
  router.use("/customers", createCustomersRouter());
  router.use("/proformas", createProformasRouter());
  router.use("/dispatch", createDispatchRouter());
  router.use("/payments", createPaymentsRouter());
  router.use("/visits", createVisitsRouter());
  router.use("/notifications", createNotificationsRouter());
  router.use("/devices", createDevicesRouter());
  router.use("/settings", createSettingsRouter());
  router.use("/users", createUsersRouter());
  return router;
}
