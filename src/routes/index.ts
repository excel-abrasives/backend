import { Router } from "express";
import { healthRouter } from "./health.js";
import { createAuthRouter } from "./auth.js";
import type { AppLimiters } from "../middleware/rateLimit.js";

export function createApiRouter(limiters: AppLimiters | null): Router {
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(limiters));
  return router;
}
