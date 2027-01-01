import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { audit } from "../services/audit.js";
import { getSettings, KNOWN_SETTING_KEYS, type KnownSettingKey } from "../services/settings.js";
import { revalidateAfterMutation } from "../services/revalidate.js";

const companySchema = z
  .object({
    name: z.string().max(200),
    legalName: z.string().max(200),
    tagline: z.string().max(500),
    description: z.string().max(10000),
    address: z.string().max(500),
    phone: z.string().max(50),
    email: z.string().max(190),
    gstin: z.string().max(30),
    website: z.string().max(255),
    bankName: z.string().max(120),
    accountName: z.string().max(120),
    accountNumber: z
      .string()
      .max(30)
      .refine((v) => v === "" || /^\d{9,18}$/.test(v), "Account number must be 9-18 digits (or blank)"),
    ifsc: z
      .string()
      .max(15)
      .refine(
        (v) => v === "" || /^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(v),
        "IFSC must look like ABCD0123456 (or blank)",
      ),
    branch: z.string().max(120),
  })
  .strict();

const contactSchema = z
  .object({
    phone: z.string().max(50),
    whatsapp: z.string().max(255),
    email: z.string().max(190),
    hours: z.string().max(255),
    addressLine1: z.string().max(255),
    addressLine2: z.string().max(255),
    region: z.string().max(255),
    mapQuery: z.string().max(500),
  })
  .strict();

const socialsSchema = z
  .object({
    instagram: z.string().max(255).optional(),
    linkedin: z.string().max(255).optional(),
    youtube: z.string().max(255).optional(),
    facebook: z.string().max(255).optional(),
  })
  .strict();

const analyticsSchema = z.record(z.string(), z.unknown());

const enquiryRecipientsSchema = z.array(z.string().trim().email()).max(10);

const paymentSchema = z
  .object({
    upiVpa: z.string().max(255),
    payeeName: z.string().max(255),
    upiNoteTemplate: z.string().max(255).optional(),
  })
  .strict();

const piNumberingSchema = z
  .object({
    format: z.string().min(1).max(80),
    fyStartMonth: z.number().int().min(1).max(12),
    seqPadding: z.number().int().min(1).max(6),
  })
  .strict();

const taxDefaultsSchema = z
  .object({
    defaultGstPct: z.number().min(0).max(100),
    stateCode: z.string().min(1).max(4),
  })
  .strict();

const patchSchema = z
  .object({
    company: companySchema.optional(),
    contact: contactSchema.optional(),
    socials: socialsSchema.optional(),
    analytics: analyticsSchema.optional(),
    enquiryRecipients: enquiryRecipientsSchema.optional(),
    payment: paymentSchema.optional(),
    piNumbering: piNumberingSchema.optional(),
    taxDefaults: taxDefaultsSchema.optional(),
  })
  .strict();

function providedKeys(body: z.infer<typeof patchSchema>): KnownSettingKey[] {
  return KNOWN_SETTING_KEYS.filter((key) => body[key] !== undefined);
}

export function createSettingsRouter(): Router {
  const router = Router();
  router.use(authenticate(), requirePermission("settings.manage"));
  router.use(revalidateAfterMutation(() => ["site"]));

  router.get("/", async (_req, res, next) => {
    try {
      const settings = await getSettings();
      res.status(200).json(settings);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/", validateBody(patchSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof patchSchema>;
      const keys = providedKeys(body);
      const auth = req.auth!;

      const settings = await prisma.$transaction(async (tx) => {
        for (const key of keys) {
          const value = body[key] as unknown;
          await tx.setting.upsert({
            where: { key },
            create: { key, value: value as Prisma.InputJsonValue },
            update: { value: value as Prisma.InputJsonValue },
          });
        }
        if (keys.length > 0) {
          await audit(
            {
              actorId: auth.user.id,
              actorName: auth.user.name,
              actorRole: auth.user.role,
              action: "settings.changed",
              entityType: "settings",
              entityId: null,
              meta: { keys },
              ip: req.ip ?? null,
            },
            tx,
          );
        }
        return getSettings(tx);
      });

      res.status(200).json(settings);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
