import path from "node:path";
import { randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import multer from "multer";
import { payloadTooLarge, validationError } from "../lib/errors.js";
import { getImageMeta } from "../lib/imageMeta.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { publicUrl, putFile } from "../services/storage.js";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
});

const passThrough: RequestHandler = (_req, _res, next) => next();

const singleFile: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return next(payloadTooLarge("Image exceeds the 8 MB limit"));
      }
      return next(
        validationError("Validation failed", {
          file: err.code === "LIMIT_UNEXPECTED_FILE" ? "Unexpected file field or too many files" : "Invalid upload",
        }),
      );
    }
    next(err);
  });
};

export function createAdminUploadsRouter(limiters: AppLimiters | null): Router {
  const router = Router();
  const uploadLimiter = limiters?.uploads ?? passThrough;

  router.post(
    "/images",
    authenticate(),
    requirePermission("products.manage"),
    uploadLimiter,
    singleFile,
    async (req, res, next) => {
      try {
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          throw validationError("Validation failed", { file: "File is required" });
        }

        const meta = getImageMeta(file.buffer);
        if (!meta) {
          throw validationError("Validation failed", {
            file: "Unsupported or invalid image (JPEG, PNG, WebP only)",
          });
        }

        const rawExt = path.extname(file.originalname || "").slice(1).toLowerCase();
        if (rawExt !== "") {
          const normalizedExt = rawExt === "jpeg" ? "jpg" : rawExt;
          if (normalizedExt !== meta.type) {
            throw validationError("Validation failed", {
              file: "File extension does not match image type",
            });
          }
        }

        const key = `products/${randomUUID()}.${meta.type}`;
        await putFile({
          key,
          data: file.buffer,
          contentType: IMAGE_CONTENT_TYPES[meta.type],
        });

        res.status(201).json({
          key,
          url: publicUrl(key),
          width: meta.width,
          height: meta.height,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
