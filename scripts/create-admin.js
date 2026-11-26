import { text } from "node:stream/consumers";
import { z } from "zod";
import { loadConfig } from "../src/config/env.js";
import { createPool } from "../src/db/pool.js";
import { hashPassword } from "../src/modules/admin/password.js";

if (process.stdin.isTTY) {
  console.error("Pipe the admin password to stdin. See README.md.");
  process.exit(1);
}

const input = z.object({
  email: z.email().max(254).transform((email) => email.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(12).max(256),
}).safeParse({
  email: process.argv[2],
  name: process.argv[3],
  password: (await text(process.stdin)).replace(/\r?\n$/, ""),
});
if (!input.success) {
  console.error("Provide a valid email, a display name and a password of 12–256 characters.");
  process.exit(1);
}

const pool = createPool(loadConfig());
try {
  const { email, name, password } = input.data;
  await pool.execute(
    "INSERT INTO admin_users (email, display_name, password_hash) VALUES (?, ?, ?)",
    [email, name, await hashPassword(password)],
  );
  console.log("Admin account created.");
} catch (error) {
  console.error(error.code === "ER_DUP_ENTRY" ? "This admin email already exists." : `Admin setup failed: ${error.code ?? error.name}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
