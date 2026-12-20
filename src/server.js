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
  await pool.query("SELECT status FROM products LIMIT 0");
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

// Graceful shutdown with a hard-kill timeout.
// server.close() stops accepting new connections but keep-alive connections
// stay open indefinitely — closeAllConnections() terminates them immediately.
const SHUTDOWN_TIMEOUT_MS = 15_000;

async function shutdown(signal) {
  console.log(`${signal} received — shutting down.`);
  const timeout = setTimeout(() => {
    console.error("Shutdown timed out; forcing exit.");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  timeout.unref(); // Don't let the timeout itself keep the process alive.

  try {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await Promise.all([closed, stopWorker()]);
    await pool.end();
    clearTimeout(timeout);
    console.log("Shutdown complete.");
  } catch (error) {
    console.error("Error during shutdown:", error.code ?? error.name ?? error.message);
    process.exit(1);
  }
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
