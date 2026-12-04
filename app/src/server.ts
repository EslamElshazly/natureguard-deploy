import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDb } from "./db/client.js";
import { sweepExpiredUploads } from "./modules/media/media.service.js";
import { startHoldSweeper } from "./modules/payments/payments.service.js";
import { logger } from "./shared/logger.js";

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT },
    `NatureGuard API started for ESOF401 by Eslam Ashraf Elshazly (20222022513) on port ${env.PORT}`,
  );
});
const stopSweeper = startHoldSweeper();
const uploadSweep = setInterval(() => {
  sweepExpiredUploads().catch((error) => logger.error({ err: error }, "upload sweep failed"));
}, 10 * 60_000);
uploadSweep.unref();

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  stopSweeper();
  clearInterval(uploadSweep);
  const force = setTimeout(() => process.exit(1), 20_000);
  force.unref();
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
