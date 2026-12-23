import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { HttpError, errorHandler } from "./http/errors.js";
import { adminRoutes } from "./modules/admin/routes.js";
import { bookingRoutes } from "./modules/bookings/routes.js";
import { productRoutes } from "./modules/products/routes.js";

export function createApp(pool, config) {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY_HOPS || false);
  app.use(helmet());
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api/v1", (req, _res, next) => {
    if (["POST", "PATCH"].includes(req.method)) {
      const origin = req.get("Origin");
      if (req.get("X-SnapArt-Client") !== "web" || (origin && origin !== config.APP_ORIGIN)) {
        throw new HttpError(403, "This request is not allowed.");
      }
      if (!req.is("application/json") && !req.is("multipart/form-data")) {
        throw new HttpError(415, "Send the request as JSON.");
      }
    }
    next();
  });
  app.use(express.json({ limit: "8kb" }));

  // Health check: rate-limited to prevent DB connection pool exhaustion.
  app.get("/health", rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }), async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ status: "ok" });
    } catch (error) {
      console.error("Health check: database unreachable:", error.code ?? error.name);
      res.status(503).json({ status: "error", detail: "database" });
    }
  });

  app.use("/api/v1", bookingRoutes(pool, config));
  app.use("/api/v1", productRoutes(pool, config));
  app.use("/api/v1/admin", adminRoutes(pool, config));
  app.use((_req, res) => res.status(404).json({ message: "Endpoint not found." }));
  app.use(errorHandler);
  return app;
}
