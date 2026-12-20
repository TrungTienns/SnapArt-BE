import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import QRCode from "qrcode";
import { transaction } from "../../db/pool.js";

const maxAttempts = 5;

async function claimJob(pool) {
  return transaction(pool, async (connection) => {
    await connection.execute(
      `UPDATE email_outbox SET status = 'failed', claim_token = NULL, lease_expires_at = NULL,
        last_error = 'Delivery lease expired after final attempt'
       WHERE status = 'processing' AND lease_expires_at <= CURRENT_TIMESTAMP AND attempts >= ?`,
      [maxAttempts],
    );
    const [[job]] = await connection.execute(
      `SELECT id, booking_request_id, recipient_email, kind, attempts FROM email_outbox
       WHERE attempts < ? AND (
         (status = 'pending' AND next_attempt_at <= CURRENT_TIMESTAMP)
         OR (status = 'processing' AND lease_expires_at <= CURRENT_TIMESTAMP)
       )
       ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [maxAttempts],
    );
    if (!job) return null;
    const claimToken = randomBytes(16);
    await connection.execute(
      `UPDATE email_outbox SET status = 'processing', claim_token = ?, attempts = attempts + 1,
        lease_expires_at = CURRENT_TIMESTAMP + INTERVAL 5 MINUTE WHERE id = ?`,
      [claimToken, job.id],
    );
    return { ...job, claimToken, attempts: job.attempts + 1 };
  });
}

export async function deliverNextNotification(pool, config, sendMail) {
  const job = await claimJob(pool);
  if (!job) return false;

  try {
    const [[booking]] = await pool.execute(
      `SELECT b.public_code, b.ticket_code, b.status, b.preferred_date, b.seat_count, w.title,
          DATE_FORMAT(DATE_ADD(b.confirmed_start_at, INTERVAL 7 HOUR), '%d/%m/%Y %H:%i') AS studio_start
       FROM booking_requests b JOIN workshops w ON w.id = b.workshop_id WHERE b.id = ?`,
      [job.booking_request_id],
    );
    const link = new URL("/admin/bookings", config.APP_ORIGIN);
    if (job.kind === "guest_ticket" && booking.status !== "confirmed") {
      await pool.execute(
        "UPDATE email_outbox SET status = 'failed', last_error = 'Booking cancelled', claim_token = NULL, lease_expires_at = NULL WHERE id = ? AND claim_token = ?",
        [job.id, job.claimToken],
      );
      return true;
    }
    const guest = job.kind === "guest_ticket";
    link.searchParams.set("code", guest ? booking.ticket_code : booking.public_code);
    const message = guest ? {
      subject: `Your SnapArt workshop ticket · ${booking.title}`,
      text: [
        `Workshop: ${booking.title}`,
        `Confirmed start: ${booking.studio_start} (Vietnam time)`,
        `Guests: ${booking.seat_count}`,
        `Reference: ${booking.public_code}`,
        "Show the attached QR at the studio. This ticket admits your group together once.",
      ].join("\n"),
      attachments: [{ filename: "snapart-ticket.png", content: await QRCode.toBuffer(link.href, { width: 600 }) }],
    } : {
      subject: `SnapArt booking request · ${booking.title}`,
      text: [
        `Reference: ${booking.public_code}`,
        `Workshop: ${booking.title}`,
        `Preferred date: ${booking.preferred_date} (Vietnam time)`,
        `Group size: ${booking.seat_count}`,
        "",
        `Open in SnapArt admin: ${link.href}`,
      ].join("\n"),
    };
    await sendMail({ ...message, from: config.MAIL_FROM, to: job.recipient_email });
  } catch (error) {
    const permanent = Number(error.responseCode) >= 500 || error.code === "EAUTH";
    const status = permanent || job.attempts >= maxAttempts ? "failed" : "pending";
    await pool.execute(
      `UPDATE email_outbox SET status = ?, last_error = ?, next_attempt_at = TIMESTAMPADD(SECOND, ?, CURRENT_TIMESTAMP),
        claim_token = NULL, lease_expires_at = NULL WHERE id = ? AND claim_token = ?`,
      [status, permanent ? "SMTP permanently rejected the message" : "Email delivery attempt failed",
        30 * 2 ** (job.attempts - 1), job.id, job.claimToken],
    );
    return true;
  }

  await pool.execute(
    `UPDATE email_outbox SET status = 'sent', sent_at = CURRENT_TIMESTAMP, last_error = NULL,
      claim_token = NULL, lease_expires_at = NULL WHERE id = ? AND claim_token = ?`,
    [job.id, job.claimToken],
  );
  return true;
}

export function startNotificationWorker(pool, config) {
  if (!config.MAIL_ENABLED) return async () => {};

  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: config.SMTP_PORT !== 465,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  let stopped = false;
  let running;

  function tick() {
    if (running || stopped) return;
    running = (async () => {
      for (let count = 0; count < 10 && !stopped; count += 1) {
        if (!await deliverNextNotification(pool, config, (message) => transporter.sendMail(message))) break;
      }
    })().catch((error) => {
      console.error("Email queue unavailable:", error.code ?? error.name);
    }).finally(() => { running = undefined; });
  }

  const TICK_INTERVAL_MS = 5_000;
  const JITTER_MS = 1_000; // Random 0–1 s offset to avoid thundering herd on horizontal scale.

  const timer = setInterval(() => {
    setTimeout(tick, Math.random() * JITTER_MS);
  }, TICK_INTERVAL_MS);
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
    transporter.close();
  };
}
