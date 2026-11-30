import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parse } from "cookie";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { transaction } from "../../db/pool.js";
import { HttpError } from "../../http/errors.js";
import { verifyPassword } from "./password.js";

const sessionName = "snapart_admin";
const sessionSeconds = 8 * 60 * 60;
const tokenHash = (token) => createHash("sha256").update(token).digest();

const credentials = z.object({
  email: z.email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(256),
});
const statusChange = z.discriminatedUnion("status", [
  z.object({ status: z.literal("contacted") }),
  z.object({ status: z.literal("cancelled") }),
  z.object({ status: z.literal("confirmed"), confirmedStartAt: z.iso.datetime() }),
]);

const transitions = {
  pending: ["contacted", "confirmed", "cancelled"],
  contacted: ["confirmed", "cancelled"],
  confirmed: ["cancelled"],
  cancelled: [],
};

export function adminRoutes(pool, config) {
  const router = Router();
  const cookieOptions = {
    httpOnly: true,
    secure: config.APP_ORIGIN.startsWith("https://"),
    sameSite: "strict",
    path: "/api/snapart/admin",
  };

  router.post("/login", rateLimit({
    windowMs: 15 * 60_000,
    limit: 8,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { message: "Too many sign-in attempts. Please try again later." },
  }), async (req, res) => {
    const input = credentials.parse(req.body);
    const [[admin]] = await pool.execute(
      "SELECT id, password_hash FROM admin_users WHERE email = ? AND is_active = TRUE",
      [input.email],
    );
    if (!await verifyPassword(input.password, admin?.password_hash)) {
      throw new HttpError(401, "Invalid email or password.");
    }
    const token = randomBytes(32).toString("base64url");
    const previousToken = parse(req.headers.cookie ?? "")[sessionName];
    await transaction(pool, async (connection) => {
      if (previousToken) {
        await connection.execute(
          "DELETE FROM admin_sessions WHERE token_hash = ?",
          [tokenHash(previousToken)],
        );
      }
      await connection.execute(
        "INSERT INTO admin_sessions (token_hash, admin_user_id, expires_at) VALUES (?, ?, TIMESTAMPADD(SECOND, ?, CURRENT_TIMESTAMP))",
        [tokenHash(token), admin.id, sessionSeconds],
      );
    });
    res.cookie(sessionName, token, { ...cookieOptions, maxAge: sessionSeconds * 1000 });
    res.sendStatus(204);
  });

  router.use(async (req, _res, next) => {
    const token = parse(req.headers.cookie ?? "")[sessionName];
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, "Please sign in.");
    const hash = tokenHash(token);
    const [[admin]] = await pool.execute(
      `SELECT a.id FROM admin_sessions s JOIN admin_users a ON a.id = s.admin_user_id
       WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP AND a.is_active = TRUE`,
      [hash],
    );
    if (!admin) throw new HttpError(401, "Please sign in.");
    req.admin = { id: admin.id, hash };
    next();
  });

  router.post("/logout", async (req, res) => {
    await pool.execute("DELETE FROM admin_sessions WHERE token_hash = ?", [req.admin.hash]);
    res.clearCookie(sessionName, cookieOptions).sendStatus(204);
  });

  router.get("/bookings", async (req, res) => {
    const query = z.object({
      code: z.uuid().optional(),
      before: z.string().regex(/^\d{1,20}$/).optional(),
    }).parse(req.query);
    const conditions = [];
    const params = [];
    if (query.code) {
      conditions.push("(b.public_code = ? OR b.ticket_code = ?)");
      params.push(query.code, query.code);
    }
    if (query.before) {
      conditions.push("b.id < CAST(? AS UNSIGNED)");
      params.push(query.before);
    }

    const [rows] = await pool.execute(
      `SELECT CAST(b.id AS CHAR) AS id, b.public_code AS code, w.title AS workshop,
          b.contact_name AS contactName, b.contact_phone AS contactPhone, b.contact_email AS contactEmail,
          b.ticket_code AS ticketCode, DATE_FORMAT(b.checked_in_at, '%Y-%m-%dT%H:%i:%sZ') AS checkedInAt,
          b.preferred_date AS preferredDate, b.seat_count AS seatCount, b.notes, b.status,
          DATE_FORMAT(b.confirmed_start_at, '%Y-%m-%dT%H:%i:%sZ') AS confirmedStartAt
       FROM booking_requests b JOIN workshops w ON w.id = b.workshop_id
       ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
       ORDER BY b.id DESC LIMIT 31`,
      params,
    );
    const bookings = rows.slice(0, 30);
    res.json({ bookings, nextCursor: rows.length > 30 ? bookings.at(-1).id : null });
  });

  router.post("/tickets/:ticket/check-in", async (req, res) => {
    const ticket = z.uuid().parse(req.params.ticket);
    await transaction(pool, async (connection) => {
      const [[booking]] = await connection.execute(
        "SELECT id, status, checked_in_at FROM booking_requests WHERE ticket_code = ? FOR UPDATE", [ticket],
      );
      if (!booking) throw new HttpError(404, "Ticket not found.");
      if (booking.checked_in_at) throw new HttpError(409, `Already checked in at ${booking.checked_in_at} UTC.`);
      if (booking.status !== "confirmed") throw new HttpError(409, "This ticket is no longer valid.");
      await connection.execute(
        "UPDATE booking_requests SET checked_in_at = UTC_TIMESTAMP(), checked_in_by = ? WHERE id = ?",
        [req.admin.id, booking.id],
      );
    });
    res.sendStatus(204);
  });

  router.patch("/bookings/:code", async (req, res) => {
    const code = z.uuid().parse(req.params.code);
    const change = statusChange.parse(req.body);
    const confirmedStart = change.status === "confirmed" ? new Date(change.confirmedStartAt) : null;
    if (confirmedStart && (confirmedStart <= new Date() || confirmedStart.getUTCFullYear() > 9999)) {
      throw new HttpError(400, "Choose a future start time.");
    }

    await transaction(pool, async (connection) => {
      const [[booking]] = await connection.execute(
        "SELECT id, status, contact_email, checked_in_at, confirmed_start_at AS confirmedStart FROM booking_requests WHERE public_code = ? FOR UPDATE",
        [code],
      );
      if (!booking) throw new HttpError(404, "Booking request not found.");
      const sqlStart = confirmedStart?.toISOString().slice(0, 19).replace("T", " ");
      if (booking.status === change.status &&
        (change.status !== "confirmed" || booking.confirmedStart === sqlStart)) return;
      if (booking.checked_in_at || !transitions[booking.status].includes(change.status)) {
        throw new HttpError(409, "This booking status can no longer be changed to that value.");
      }

      await connection.execute(
        `UPDATE booking_requests SET status = ?,
         contacted_at = IF(? IN ('contacted', 'confirmed'), COALESCE(contacted_at, CURRENT_TIMESTAMP), contacted_at),
         confirmed_start_at = COALESCE(?, confirmed_start_at),
         confirmed_by = COALESCE(?, confirmed_by) WHERE public_code = ?`,
        [change.status, change.status, sqlStart ?? null, sqlStart ? req.admin.id : null, code],
      );
      if (change.status === "confirmed") {
        await connection.execute("UPDATE booking_requests SET ticket_code = ? WHERE id = ?", [randomUUID(), booking.id]);
        if (booking.contact_email) await connection.execute(
          "INSERT INTO email_outbox (booking_request_id, recipient_email, kind) VALUES (?, ?, 'guest_ticket')",
          [booking.id, booking.contact_email],
        );
      }
    });
    res.sendStatus(204);
  });
  return router;
}
