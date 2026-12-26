import type { RequestHandler } from "express";
import multer from "multer";
import { payloadTooLarge, validationError } from "../lib/errors.js";

export const passThrough: RequestHandler = (_req, _res, next) => next();

export function singleFileUpload(options: {
  maxBytes: number;
  tooLargeMessage: string;
}): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: options.maxBytes, files: 1 },
  });
  return (req, res, next) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(payloadTooLarge(options.tooLargeMessage));
        }
        return next(
          validationError("Validation failed", {
            file:
              err.code === "LIMIT_UNEXPECTED_FILE"
                ? "Unexpected file field or too many files"
                : "Invalid upload",
          }),
        );
      }
      next(err);
    });
  };
}
