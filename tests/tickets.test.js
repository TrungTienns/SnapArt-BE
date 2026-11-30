import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import test from "node:test";
import mysql from "mysql2/promise";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";
import { hashPassword } from "../src/modules/admin/password.js";
import { deliverNextNotification } from "../src/modules/notifications/worker.js";

// Point TEST_MYSQL_SOCKET at a disposable local MySQL instance with a root test user.
test("lost response, ticket delivery and simultaneous group check-in", { skip: !process.env.TEST_MYSQL_SOCKET }, async t => {
  const socketPath = process.env.TEST_MYSQL_SOCKET;
  const name = "snapart_test_" + randomUUID().replaceAll("-", "");
  const schema = await mysql.createConnection({ socketPath, user: "root", multipleStatements: true });
  await schema.query(`CREATE DATABASE ${name}`);
  t.after(async () => {
    await schema.query(`DROP DATABASE ${name}`);
    await schema.end();
  });
  await schema.query(`USE ${name}`);
  for (const file of ["001_core.sql", "002_gallery.sql", "003_workshop_tickets.sql", "seed_workshops.sql"]) {
    await schema.query(await readFile(new URL("../migrations/" + file, import.meta.url), "utf8"));
  }
  const config = {
    DB_SOCKET: socketPath, DB_NAME: name, DB_USER: "root", APP_ORIGIN: "http://localhost",
    ADMIN_NOTIFICATION_EMAIL: "admin@example.test", MAIL_FROM: "studio@example.test",
  };
  const pool = createPool(config);
  const server = createApp(pool, config).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const headers = { "Content-Type": "application/json", "X-SnapArt-Client": "web" };
  const request = (path, method, data, extra = {}) => fetch(base + path, {
    method, headers: { ...headers, ...extra }, body: JSON.stringify(data),
  });
  const guest = { workshopId: "acrylic", preferredDate: "2099-01-02", seatCount: 7,
    contactName: "Test Guest", contactPhone: "0901234567", contactEmail: "guest@example.test" };
  const key = { "Idempotency-Key": randomUUID() };
  assert.equal((await request("/booking-requests", "POST", { ...guest, seatCount: 8 }, key)).status, 400);
  const first = await request("/booking-requests", "POST", guest, key);
  assert.equal(first.status, 201);
  const receipt = await first.json();
  const replay = await request("/booking-requests", "POST", guest, key);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), receipt);
  assert.equal((await request("/booking-requests", "POST", { ...guest, seatCount: 2 }, key)).status, 409);

  const password = randomUUID();
  await pool.execute("INSERT INTO admin_users (email, password_hash, display_name) VALUES (?, ?, ?)",
    [config.ADMIN_NOTIFICATION_EMAIL, await hashPassword(password), "Test"]);
  const login = await request("/admin/login", "POST", { email: config.ADMIN_NOTIFICATION_EMAIL, password });
  assert.equal(login.status, 204);
  const session = { Cookie: login.headers.get("set-cookie").split(";")[0] };
  const confirm = () => request("/admin/bookings/" + receipt.code, "PATCH",
    { status: "confirmed", confirmedStartAt: "2099-01-02T02:00:00Z" }, session);
  assert.equal((await confirm()).status, 204);
  assert.equal((await confirm()).status, 204);
  const messages = [];
  while (await deliverNextNotification(pool, config, async mail => messages.push(mail))) { /* drain fixture */ }
  assert.equal(messages.length, 2);
  const mail = messages.find(message => message.to === guest.contactEmail);
  assert.match(mail.text, /02\/01\/2099 09:00/);
  assert.equal(mail.attachments[0].content.subarray(1, 4).toString(), "PNG");
  const [[ticket]] = await pool.query("SELECT ticket_code AS token FROM booking_requests");
  assert.notEqual(receipt.code, ticket.token);
  const path = "/admin/tickets/" + ticket.token + "/check-in";
  assert.equal((await request(path, "POST", {})).status, 401);
  const scans = await Promise.all([request(path, "POST", {}, session), request(path, "POST", {}, session)]);
  assert.deepEqual(scans.map(result => result.status).sort(), [204, 409]);
  assert.match((await scans.find(result => result.status === 409).json()).message, /Already checked in at/);
  const listed = await fetch(base + "/admin/bookings?code=" + ticket.token, { headers: session });
  assert.ok((await listed.json()).bookings[0].checkedInAt);
});
