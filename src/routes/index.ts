import { Router } from "express";
import { healthRouter } from "./health.js";
import { createAuthRouter } from "./auth.js";
import { createPublicRouter, type PublicRouterOptions } from "./public.js";
import type { AppLimiters } from "../middleware/rateLimit.js";

export function createApiRouter(
  limiters: AppLimiters | null,
  options: PublicRouterOptions = {},
): Router {
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(limiters));
  router.use("/public", createPublicRouter(limiters, options));
  return router;
}
