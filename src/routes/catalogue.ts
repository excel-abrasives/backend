import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { parseLimit } from "../lib/pagination.js";
import { authenticate } from "../middleware/auth.js";
import { parseOrThrow } from "../middleware/validate.js";
import {
  decodeProductListCursor,
  listSalesProductCards,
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
      const cursor =
        query.cursor !== undefined ? decodeProductListCursor(query.cursor) : undefined;
      const { pageRows, nextCursor } = await listSalesProductCards({
        q,
        category,
        onSite,
        cursor,
        limit,
      });
      const items = pageRows.map((row) => ({
        ...serializeProductCard(row),
        onSite: row.onSite,
      }));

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
