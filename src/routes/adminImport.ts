import path from "node:path";
import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import ExcelJS from "exceljs";
import { prisma } from "../db.js";
import { AppError, payloadTooLarge, validationError } from "../lib/errors.js";
import {
  cellValueToText,
  mapRawRows,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  parseCsv,
  resolveHeaderColumns,
  TEMPLATE_HEADERS,
  validateImportRows,
  type RawSheetRow,
} from "../lib/customerImport.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import type { AppLimiters } from "../middleware/rateLimit.js";
import { parseOrThrow } from "../middleware/validate.js";
import { assertAssignableExec } from "../services/customers.js";
import { commitCustomerImport, previewCustomerImport } from "../services/customerImport.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_FILE_BYTES, files: 1 },
});

const passThrough: RequestHandler = (_req, _res, next) => next();

const singleFile: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return next(payloadTooLarge("File exceeds the 2 MB limit"));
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

const importBodySchema = z
  .object({
    mode: z.enum(["preview", "commit"]),
    ownerId: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().min(1).optional(),
    ),
  })
  .strict();

function auditBase(req: Request) {
  const auth = req.auth!;
  return {
    actorId: auth.user.id,
    actorName: auth.user.name,
    actorRole: auth.user.role,
    ip: req.ip ?? null,
  };
}

async function readXlsxRows(
  buffer: Buffer,
): Promise<{ headers: string[]; rawRows: RawSheetRow[] }> {
  if (buffer.length < 2 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw validationError("Validation failed", { file: "Invalid .xlsx file" });
  }
  const workbook = new ExcelJS.Workbook();
  try {
    const data = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    await workbook.xlsx.load(data);
  } catch {
    throw validationError("Validation failed", { file: "Invalid .xlsx file" });
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) return { headers: [], rawRows: [] };

  const headerRow = sheet.getRow(1);
  const headerValues = Array.isArray(headerRow.values) ? headerRow.values : [];
  const maxHeaderCol = Math.max(0, headerValues.length - 1);
  const headers: string[] = [];
  for (let col = 1; col <= maxHeaderCol; col += 1) {
    headers.push(cellValueToText(headerRow.getCell(col).value));
  }

  const rawRows: RawSheetRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells: string[] = [];
    for (let col = 1; col <= maxHeaderCol; col += 1) {
      cells.push(cellValueToText(row.getCell(col).value));
    }
    rawRows.push({ row: rowNumber, cells });
  });
  return { headers, rawRows };
}

function readCsvRows(buffer: Buffer): { headers: string[]; rawRows: RawSheetRow[] } {
  if (buffer.includes(0)) {
    throw validationError("Validation failed", { file: "Invalid CSV file" });
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw validationError("Validation failed", { file: "Invalid CSV file" });
  }
  let parsed: string[][];
  try {
    parsed = parseCsv(text);
  } catch {
    throw validationError("Validation failed", { file: "Invalid CSV file" });
  }
  if (parsed.length === 0) return { headers: [], rawRows: [] };
  const headers = parsed[0]!.map((cell) => cellValueToText(cell));
  const rawRows: RawSheetRow[] = parsed.slice(1).map((cells, index) => ({
    row: index + 2,
    cells: cells.map((cell) => cellValueToText(cell)),
  }));
  return { headers, rawRows };
}

export function createAdminImportRouter(limiters: AppLimiters | null): Router {
  const router = Router();
  const uploadLimiter = limiters?.uploads ?? passThrough;

  router.use(authenticate(), requirePermission("data.import"));

  router.get("/customers/template", async (_req, res, next) => {
    try {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Customers");
      sheet.addRow([...TEMPLATE_HEADERS]);
      const generated = await workbook.xlsx.writeBuffer();
      const buffer = Buffer.isBuffer(generated) ? generated : Buffer.from(generated as ArrayBuffer);
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="customers-import-template.xlsx"',
      );
      res.status(200).send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/customers",
    uploadLimiter,
    singleFile,
    async (req, res, next) => {
      try {
        const body = parseOrThrow(importBodySchema, req.body ?? {});
        const ownerId = body.ownerId ?? null;
        await assertAssignableExec(prisma, ownerId);

        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          throw validationError("Validation failed", { file: "File is required" });
        }
        const originalName = file.originalname || "customers-import";
        const ext = path.extname(originalName).toLowerCase();
        if (ext !== ".xlsx" && ext !== ".csv") {
          throw validationError("Validation failed", {
            file: "File must be .xlsx or .csv",
          });
        }

        let parsed: { headers: string[]; rawRows: RawSheetRow[] };
        try {
          parsed = ext === ".xlsx" ? await readXlsxRows(file.buffer) : readCsvRows(file.buffer);
        } catch (err) {
          if (err instanceof AppError) throw err;
          throw validationError("Validation failed", { file: "Invalid import file" });
        }

        const resolved = resolveHeaderColumns(parsed.headers);
        if (resolved.missing.length > 0) {
          throw validationError("Validation failed", { columns: resolved.missing });
        }

        const mapped = mapRawRows(resolved.columns, parsed.rawRows);
        if (mapped.length > MAX_IMPORT_ROWS) {
          throw validationError("Validation failed", {
            file: `File has more than ${MAX_IMPORT_ROWS} data rows`,
          });
        }
        const validated = validateImportRows(mapped);
        const fileName = path.basename(originalName);

        if (body.mode === "preview") {
          res.status(200).json(await previewCustomerImport(validated));
          return;
        }

        res.status(200).json(
          await commitCustomerImport(validated, {
            ownerId,
            actor: auditBase(req),
            fileName,
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
