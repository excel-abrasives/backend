import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { notFound } from "../lib/errors.js";
import { param } from "../lib/http.js";
import { newId } from "../lib/ulid.js";
import { authenticate } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const registerSchema = z
  .object({
    fcmToken: z.string().trim().min(1).max(255),
    platform: z.literal("ANDROID"),
    deviceId: z.string().trim().min(1).max(120),
    appVersion: z.string().trim().max(40).optional(),
  })
  .strict();

export function createDevicesRouter(): Router {
  const router = Router();
  router.use(authenticate());

  router.post("/", validateBody(registerSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof registerSchema>;
      const auth = req.auth!;
      const now = new Date();

      const device = await prisma.device.upsert({
        where: {
          userId_fcmToken: { userId: auth.user.id, fcmToken: body.fcmToken },
        },
        update: {
          platform: body.platform,
          deviceId: body.deviceId,
          appVersion: body.appVersion ?? null,
          lastSeenAt: now,
        },
        create: {
          id: newId(),
          userId: auth.user.id,
          platform: body.platform,
          deviceId: body.deviceId,
          fcmToken: body.fcmToken,
          appVersion: body.appVersion ?? null,
          lastSeenAt: now,
        },
        select: { id: true },
      });

      res.status(200).json({ id: device.id });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const auth = req.auth!;
      const id = param(req, "id");
      const device = await prisma.device.findFirst({
        where: { id, userId: auth.user.id },
        select: { id: true },
      });
      if (!device) throw notFound();
      await prisma.device.delete({ where: { id: device.id } });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
