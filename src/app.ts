import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import cookieParser from "cookie-parser";
import { config } from "./config.js";
import { csrf } from "./middleware/csrf.js";
import { errorHandler } from "./middleware/error.js";
import { apiRouter } from "./routes/index.js";

export function createApp(): Express {
  const app = express();
  app.set("trust proxy", 1);

  app.use(helmet());
  if (!config.isTest) {
    app.use(pinoHttp({ level: config.LOG_LEVEL }));
  }
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // CSRF applies to cookie-session portal mutations; public/cron/Bearer paths are exempt inside.
  app.use("/api/v1", csrf);
  app.use("/api/v1", apiRouter);

  // JSON 404 for unknown API paths.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  app.use(errorHandler);
  return app;
}
