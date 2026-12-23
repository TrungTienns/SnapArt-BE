import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);
const schema = z.object({
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: port.default(4000),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  DB_HOST: z.string().min(1).default("127.0.0.1"),
  DB_PORT: port.default(3306),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(""),
  DB_SOCKET: z.string().optional(),
  DB_TLS_CA_FILE: z.string().optional(),
  UPLOAD_DIR: z.string().min(1).default("uploads/products"),
  ADMIN_NOTIFICATION_EMAIL: z.email(),
  MAIL_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: port.default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
});

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid configuration: ${fields}`);
  }
  const config = parsed.data;
  if (config.MAIL_ENABLED && (!config.SMTP_HOST || !config.MAIL_FROM ||
    Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD))) {
    throw new Error("Configure SMTP_HOST, MAIL_FROM and matching SMTP credentials before enabling mail.");
  }
  return { ...config, APP_ORIGIN: new URL(config.APP_ORIGIN).origin };
}
