import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { decodeCursor, encodeCursor, parseLimit } from "../lib/cursor.js";
import { escapeLike } from "../lib/search.js";
import { authenticate } from "../middleware/auth.js";
import { parseOrThrow } from "../middleware/validate.js";
import {
  productDetailInclude,
  serializeProductCard,
  serializeSalesProductDetail,
} from "../services/catalogue.js";

const listQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    category: z.string().max(120).optional(),
    onSite: z.enum(["true", "false"]).optional(),
    cursor: z.string().optional(),
    limit: z.string().optional(),
  })
  .strict();

interface ProductCursor {
  s: number;
  i: string;
}

function decodeProductCursor(raw: string): ProductCursor {
  return decodeCursor(raw, (record) => {
    if (
      typeof record.s === "number" &&
      Number.isInteger(record.s) &&
      typeof record.i === "string" &&
      record.i.length > 0
    ) {
      return { s: record.s, i: record.i };
    }
    return null;
  });
}

export function createCatalogueRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.get("/", async (req: Request, res, next) => {
    try {
      const query = parseOrThrow(listQuerySchema, req.query);
      const q = query.q?.trim() ? query.q.trim() : undefined;
      const category = query.category?.trim() ? query.category.trim() : undefined;
      const onSite = query.onSite !== undefined ? query.onSite === "true" : undefined;
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeProductCursor(query.cursor) : undefined;

      const and: Prisma.ProductWhereInput[] = [];
      if (q !== undefined) {
        const needle = escapeLike(q);
        and.push({
          OR: [
            { name: { contains: needle } },
            { tagline: { contains: needle } },
            { slug: { contains: needle } },
          ],
        });
      }
      if (cursor !== undefined) {
        and.push({
          OR: [
            { sortIndex: { gt: cursor.s } },
            { sortIndex: cursor.s, id: { gt: cursor.i } },
          ],
        });
      }

      const where: Prisma.ProductWhereInput = {
        ...(onSite !== undefined ? { onSite } : {}),
        ...(category !== undefined ? { category: { slug: category } } : {}),
        ...(and.length > 0 ? { AND: and } : {}),
      };

      const rows = await prisma.product.findMany({
        where,
        orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
        take: limit + 1,
        select: {
          id: true,
          slug: true,
          name: true,
          tagline: true,
          summary: true,
          image: true,
          imageTone: true,
          sortIndex: true,
          onSite: true,
          category: { select: { slug: true, name: true, short: true } },
        },
      });

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map((row) => ({
        ...serializeProductCard(row),
        onSite: row.onSite,
      }));
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last ? encodeCursor({ s: last.sortIndex, i: last.id }) : null;

      res.status(200).json({ items, nextCursor });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const id = param(req, "id");
      const product = await prisma.product.findUnique({
        where: { id },
        include: productDetailInclude,
      });
      if (!product) throw notFound();
      res.status(200).json(serializeSalesProductDetail(product));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
