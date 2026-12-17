import { imageSize } from "image-size";

export type ImageType = "jpg" | "png" | "webp";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Detect JPEG/PNG/WebP from magic bytes only (never trust filename or MIME header). */
export function detectImageType(data: Buffer): ImageType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "jpg";
  }
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_MAGIC)) {
    return "png";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

export interface ImageMeta {
  type: ImageType;
  width: number;
  height: number;
}

/** Wrapper around image-size: returns detected type + dimensions or null when invalid. */
export function getImageMeta(data: Buffer): ImageMeta | null {
  const type = detectImageType(data);
  if (!type) return null;
  try {
    const size = imageSize(data);
    const { width, height } = size;
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1
    ) {
      return null;
    }
    return { type, width, height };
  } catch {
    return null;
  }
}
