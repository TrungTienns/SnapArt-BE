import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
  if (error instanceof ZodError) {
    return res.status(400).json({ message: error.issues[0]?.message ?? "Invalid request." });
  }
  if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
    return res.status(error.status).json({ message: "The request body is invalid or too large." });
  }
  console.error("Request failed:", error.code ?? error.name);
  return res.status(500).json({ message: "Something went wrong. Please try again." });
}
