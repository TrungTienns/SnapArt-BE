import { createHash } from "node:crypto";
import { parse } from "cookie";
import { HttpError } from "../../http/errors.js";

export const sessionName = "snapart_admin";
export const sessionSeconds = 8 * 60 * 60;
export const tokenHash = (token) => createHash("sha256").update(token).digest();

export function adminCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.APP_ORIGIN.startsWith("https://"),
    sameSite: "strict",
    path: "/",
  };
}

export function requireAdmin(pool) {
  return async (req, _res, next) => {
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
  };
}
