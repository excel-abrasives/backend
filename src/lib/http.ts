import type { Request } from "express";
import { notFound } from "./errors.js";

/** Read a route parameter as a non-empty string (throws 404 when absent). */
export function param(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value === "string" && value.length > 0) return value;
  if (Array.isArray(value) && value.length > 0) return value.join("/");
  throw notFound();
}
