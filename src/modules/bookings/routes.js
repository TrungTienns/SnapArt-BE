import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { createBooking } from "./service.js";
import { bookingInput } from "./validation.js";

// Shared rate-limit config helper
const makeLimit = (opts) => rateLimit({
  standardHeaders: "draft-8",
  legacyHeaders: false,
  ...opts,
});

export function bookingRoutes(pool, config) {
  const router = Router();

  // Public workshop list — data changes rarely; cache for 60 s on shared caches.
  router.get("/workshops", makeLimit({ windowMs: 60_000, limit: 60 }), async (_req, res) => {
    const [rows] = await pool.execute(
      "SELECT id, title, description, max_group_size AS maxGroupSize FROM workshops WHERE is_active = TRUE ORDER BY title, id",
    );
    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    res.json(rows);
  });

  router.post("/booking-requests", makeLimit({
    windowMs: 15 * 60_000,
    limit: 12,
    message: { message: "Too many requests. Please try again in a few minutes." },
  }), async (req, res) => {
    const key = z.uuid({ error: "A valid request key is required." }).parse(req.get("Idempotency-Key"));
    const input = bookingInput.parse(req.body);
    const result = await createBooking(pool, input, key, config.ADMIN_NOTIFICATION_EMAIL);
    res.status(result.created ? 201 : 200).json({ code: result.code });
  });
  return router;
}
