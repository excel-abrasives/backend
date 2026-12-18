import { Router } from "express";
import type { AppLimiters } from "../middleware/rateLimit.js";
import type { PublicRouterOptions } from "./public.js";
import { createAdminCatalogueRouter } from "./adminCatalogue.js";
import { createAdminContentRouter } from "./adminContent.js";
import { createAdminEnquiriesRouter } from "./adminEnquiries.js";
import { createAdminUploadsRouter } from "./adminUploads.js";
import { revalidateAfterMutation, tagsForMutationPath } from "../services/revalidate.js";

export function createAdminRouter(
  limiters: AppLimiters | null,
  _options: PublicRouterOptions = {},
): Router {
  const router = Router();
  router.use(revalidateAfterMutation((req) => tagsForMutationPath(req.path)));
  router.use("/", createAdminCatalogueRouter());
  router.use("/", createAdminContentRouter());
  router.use("/enquiries", createAdminEnquiriesRouter());
  router.use("/uploads", createAdminUploadsRouter(limiters));
  return router;
}
