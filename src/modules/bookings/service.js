import { randomUUID } from "node:crypto";
import { transaction } from "../../db/pool.js";
import { HttpError } from "../../http/errors.js";
import { studioToday } from "./validation.js";

const findRequest = `SELECT public_code AS code, workshop_id AS workshopId,
  preferred_date AS preferredDate, CAST(seat_count AS UNSIGNED) AS seatCount,
  contact_name AS contactName, contact_phone AS contactPhone,
  contact_email AS contactEmail, notes
  FROM booking_requests WHERE request_key = ?`;

/**
 * Replay an idempotent booking response.
 * Compares each field explicitly to avoid false 409s caused by DB ↔ JS
 * type coercions (e.g. bigNumberStrings turns numbers into strings, NULL
 * vs undefined for optional notes).
 */
function replay(existing, input) {
  const mismatch =
    existing.workshopId !== input.workshopId ||
    existing.preferredDate !== input.preferredDate ||
    Number(existing.seatCount) !== Number(input.seatCount) ||
    existing.contactName !== input.contactName ||
    existing.contactPhone !== input.contactPhone ||
    (existing.contactEmail ?? null) !== (input.contactEmail ?? null) ||
    (existing.notes ?? null) !== (input.notes ?? null);

  if (mismatch) {
    throw new HttpError(409, "This request key was already used for different booking details.");
  }
  return { code: existing.code, created: false };
}

export async function createBooking(pool, input, requestKey, recipientEmail) {
  try {
    return await transaction(pool, async (connection) => {
      const [[existing]] = await connection.execute(findRequest, [requestKey]);
      if (existing) return replay(existing, input);
      if (input.preferredDate < studioToday()) {
        throw new HttpError(400, "Choose today or a later date.");
      }

      const [[workshop]] = await connection.execute(
        "SELECT max_group_size AS maxGroupSize FROM workshops WHERE id = ? AND is_active = TRUE FOR SHARE",
        [input.workshopId],
      );
      if (!workshop) throw new HttpError(409, "This workshop is no longer accepting requests.");

      if (input.seatCount > workshop.maxGroupSize) {
        throw new HttpError(400, `Choose up to ${workshop.maxGroupSize} guests per request.`);
      }
      const code = randomUUID();
      await connection.execute(
        `INSERT INTO booking_requests
          (public_code, request_key, workshop_id, preferred_date, seat_count, contact_name, contact_phone, contact_email, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [code, requestKey, input.workshopId, input.preferredDate, input.seatCount, input.contactName, input.contactPhone, input.contactEmail, input.notes],
      );
      await connection.execute(
        "INSERT INTO email_outbox (booking_request_id, recipient_email) VALUES (LAST_INSERT_ID(), ?)",
        [recipientEmail],
      );
      return { code, created: true };
    });
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;
    const [[existing]] = await pool.execute(findRequest, [requestKey]);
    if (!existing) throw error;
    return replay(existing, input);
  }
}
