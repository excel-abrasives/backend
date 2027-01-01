import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { config } from "../config.js";
import { forbidden, notFound } from "../lib/errors.js";
import { authenticate } from "../middleware/auth.js";

export function defaultAndroidApkPath(): string {
  return path.join(path.resolve(config.STORAGE_DIR), "excel-sales.apk");
}

export function createAppApkRouter(
  apkPath: string = config.ANDROID_APK_PATH ?? defaultAndroidApkPath(),
): Router {
  const router = Router();
  const resolvedPath = path.resolve(apkPath);

  router.get("/android", authenticate(), (req, res, next) => {
    if (!req.auth || req.auth.user.role !== "SALES_EXEC") {
      next(forbidden("Android app download is for sales executives"));
      return;
    }
    let isFile = false;
    try {
      isFile = fs.statSync(resolvedPath).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      next(notFound("Android app package is not available yet"));
      return;
    }
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", 'attachment; filename="excel-sales.apk"');
    res.sendFile(resolvedPath, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });

  return router;
}
