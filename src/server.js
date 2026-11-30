import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { startNotificationWorker } from "./modules/notifications/worker.js";

const config = loadConfig();
const pool = createPool(config);

try {
  await pool.query("SELECT max_group_size FROM workshops LIMIT 0");
  await pool.query("SELECT ticket_code FROM booking_requests LIMIT 0");
  await pool.query("SELECT kind FROM email_outbox LIMIT 0");
} catch (error) {
  console.error("Database is unavailable or migrations are missing:", error.code ?? error.name);
  await pool.end();
  process.exit(1);
}

const server = createApp(pool, config).listen(config.PORT, config.HOST, () => {
  console.log(`SnapArt API listening on ${config.HOST}:${config.PORT}`);
  if (!config.MAIL_ENABLED) console.log("Email delivery is disabled. Notifications remain in the outbox.");
});
const stopWorker = startNotificationWorker(pool, config);

async function shutdown() {
  const closed = new Promise((resolve) => server.close(resolve));
  await Promise.all([closed, stopWorker()]);
  await pool.end();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
