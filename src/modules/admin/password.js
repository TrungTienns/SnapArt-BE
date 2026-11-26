import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64, options);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password, stored) {
  const valid = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(stored ?? "");
  const salt = valid ? Buffer.from(valid[1], "hex") : Buffer.alloc(16);
  const expected = valid ? Buffer.from(valid[2], "hex") : Buffer.alloc(64);
  const actual = await derive(password, salt, expected.length, options);
  return timingSafeEqual(expected, actual) && Boolean(valid);
}
