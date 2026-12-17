import http from "node:http";
import pino from "pino";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

const logger = pino({ level: config.LOG_LEVEL });

const app = createApp();
const server = http.createServer(app);

// Keep connections alive longer than typical proxy idle timeouts; give in-flight
// requests plenty of room before the server closes them.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 110_000;

server.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, "Excel Abrasives API listening");
});

const FORCE_EXIT_MS = 8_000;
let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down");

  const forceTimer = setTimeout(() => {
    logger.error({ signal }, "Forced exit after shutdown timeout");
    process.exit(1);
  }, FORCE_EXIT_MS);
  forceTimer.unref();

  server.close(() => {
    void (async () => {
      try {
        await prisma.$disconnect();
      } catch (err) {
        logger.error({ err }, "Error disconnecting Prisma");
      }
      clearTimeout(forceTimer);
      logger.info({ signal }, "Shutdown complete");
      process.exit(0);
    })();
  });
  // Close idle keep-alive sockets immediately so close() resolves promptly.
  server.closeIdleConnections?.();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "Unhandled promise rejection");
  process.exit(1);
});

process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception");
  process.exit(1);
});
