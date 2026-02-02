"use strict";

import "@/lib/initialize.ts";
import server from "@/lib/server.ts";
import routes from "@/api/routes/index.ts";
import logger from "@/lib/logger.ts";

const startupTime = performance.now();

// 全局错误处理
process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// 优雅关闭处理
let isShuttingDown = false;

const gracefulShutdown = async (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Received ${signal}, shutting down...`);
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

(async () => {
  server.attachRoutes(routes);
  await server.listen();
})()
  .then(() => {
    const duration = Math.floor(performance.now() - startupTime);
    logger.info(`Started server process [${process.pid}]`);
    logger.info(`Service startup completed (${duration}ms)`);
  })
  .catch((err) => {
    logger.error("Service startup failed:", err);
    process.exit(1);
  });
