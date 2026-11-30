# SnapArt API

Node.js 22+, Express, MySQL 8.4, and Nodemailer.

```text
migrations/                 MySQL schema and initial workshop catalogue
scripts/create-admin.js     Internal admin account provisioning
src/config/                 Environment validation
src/db/                     Connection pool and transactions
src/http/                   API errors
src/modules/admin/          Sign-in, sessions, and booking management
src/modules/bookings/       Public catalogue and booking requests
src/modules/notifications/  Email delivery and retries
src/app.js                  Express app
src/server.js               Server and worker lifecycle
```

## Run locally

1. Use a MySQL database and account with access to it. For an empty database, import `migrations/001_core.sql`, then `migrations/002_gallery.sql`, then `migrations/003_workshop_tickets.sql`, then `migrations/seed_workshops.sql`. When upgrading an existing installation with migrations 001 and 002, back up the database and apply only 003 once before starting the new release.
2. Run `npm ci` and copy `.env.example` to `.env`. Fill in the database settings and the admin notification address before accepting bookings. Set `DB_SOCKET=/tmp/mysql.sock` if your local account connects through the Unix socket. For managed MySQL, configure the provider's CA with `DB_TLS_CA_FILE`.
3. Run `npm run dev`. The API defaults to `127.0.0.1:4000`. The Next.js frontend proxies `/api/snapart/*` there. If the API runs elsewhere, set `SNAPART_API_ORIGIN` in the frontend environment and restart Next.js. Match `APP_ORIGIN` to the frontend URL in the backend environment.
4. Create the first admin from a shell. Enter a password of at least 12 characters at the hidden prompt.

```sh
read -rs snapart_admin_password
printf '%s' "$snapart_admin_password" | npm run admin:create -- admin@example.com "Studio Admin"
unset snapart_admin_password
```

The public form lives at `/booking`. Admins sign in at `/admin/bookings`. Guest requests use a preferred date in Vietnam time. The admin records the agreed start time in the same time zone, and the API stores it in UTC.

## Email

Set `MAIL_ENABLED=true`, `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, and your provider credentials. Use a sender address your provider authorizes. The default port uses STARTTLS and port 465 uses implicit TLS. With mail disabled, bookings still create durable outbox records. Jobs capture the recipient address at creation. Use the intended address before submitting live bookings. The worker retries temporary failures up to five times and records terminal failures in `email_outbox`. If a worker exits after SMTP accepts mail but before MySQL records it, retry can send a duplicate.

## API

- `GET /api/v1/workshops` returns active workshops.
- `POST /api/v1/booking-requests` accepts the public form and a UUID in `Idempotency-Key`. Reuse the key for retries of the same request.
- `POST /api/v1/admin/login` and `POST /api/v1/admin/logout` manage an HTTP-only session cookie.
- `GET /api/v1/admin/bookings` lists requests, with an optional `code` or pagination cursor `before`.
- `PATCH /api/v1/admin/bookings/:code` updates the booking status.
- Confirmation issues one group ticket and queues a QR attachment for the guest email. Old bookings without email can be served from the admin ticket download. Cancelled tickets cannot check in.
- `POST /api/v1/admin/tickets/:ticket/check-in` consumes a confirmed ticket under a row lock; repeat scans return 409 with the original check-in time.
- Each workshop defaults to seven guests per request. The API imposes no daily capacity.
- `GET /health` checks API connectivity to MySQL.

Browser writes go through the Next.js proxy and send JSON with `X-SnapArt-Client: web`. Keep the API private behind the frontend proxy when deployed. Set `TRUST_PROXY_HOPS` to match the actual proxy path so rate limits use the correct client IP. For multiple API replicas, use a shared or edge rate limiter. Gallery migrations are included for the later upload flow.
