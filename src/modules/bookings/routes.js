import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { createBooking } from "./service.js";
import { bookingInput } from "./validation.js";

export function bookingRoutes(pool, config) {
  const router = Router();
  router.get("/workshops", async (_req, res) => {
    const [rows] = await pool.execute(
      "SELECT id, title, description, max_group_size AS maxGroupSize FROM workshops WHERE is_active = TRUE ORDER BY title, id",
    );
    res.json(rows);
  });

  router.post("/booking-requests", rateLimit({
    windowMs: 15 * 60_000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many requests. Please try again in a few minutes." },
  }), async (req, res) => {
    const key = z.uuid({ error: "A valid request key is required." }).parse(req.get("Idempotency-Key"));
    const input = bookingInput.parse(req.body);
    const result = await createBooking(pool, input, key, config.ADMIN_NOTIFICATION_EMAIL);
    res.status(result.created ? 201 : 200).json({ code: result.code });
  });
  return router;
}
