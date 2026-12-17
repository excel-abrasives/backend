/**
 * Storage abstraction — provider-agnostic file storage.
 *
 * Interface contract (routes/services call ONLY these helpers; swapping local disk for
 * R2/S3/Cloudinary later is a one-module change):
 *   putFile({ key, data, contentType }) → writes bytes under the key, returns { key, bytes }
 *   getFile(key) → returns { data: Buffer, contentType } or null when absent
 *   deleteFile(key) → removes the object if present (no error when absent)
 *   publicUrl(key) → public URL served by the backend (`/media/<key>`)
 *
 * Default driver: local disk under config.STORAGE_DIR (absolute-ised, created lazily).
 * Keys are relative paths with forward slashes; keys containing `..`, a leading `/`
 * or backslashes are rejected, and the resolved path must stay under the storage root.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export interface PutFileInput {
  key: string;
  data: Buffer;
  contentType?: string;
}

export interface PutFileResult {
  key: string;
  bytes: number;
}

export interface StoredFile {
  data: Buffer;
  contentType: string;
}

function assertSafeKey(key: string): void {
  if (typeof key !== "string" || key.length === 0 || key.length > 512) {
    throw new Error("Invalid storage key");
  }
  if (key.startsWith("/") || key.includes("\\") || key.includes("\0") || key.includes("..")) {
    throw new Error("Invalid storage key");
  }
  const segments = key.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error("Invalid storage key");
  }
}

export function contentTypeForKey(key: string): string {
  const ext = path.extname(key).slice(1).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

/** Local-disk path resolution — not part of the public interface contract. */
function resolveLocalPath(key: string): string {
  assertSafeKey(key);
  const root = path.resolve(config.STORAGE_DIR);
  const resolved = path.resolve(root, key);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Invalid storage key");
  }
  return resolved;
}

export async function putFile(input: PutFileInput): Promise<PutFileResult> {
  const target = resolveLocalPath(input.key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, input.data);
  return { key: input.key, bytes: input.data.byteLength };
}

export async function getFile(key: string): Promise<StoredFile | null> {
  const target = resolveLocalPath(key);
  try {
    const data = await fs.readFile(target);
    return { data, contentType: contentTypeForKey(key) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export async function deleteFile(key: string): Promise<void> {
  const target = resolveLocalPath(key);
  await fs.rm(target, { force: true });
}

export function publicUrl(key: string): string {
  assertSafeKey(key);
  return `/media/${key}`;
}
