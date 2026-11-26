import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

export function createPool(config) {
  const pool = mysql.createPool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    socketPath: config.DB_SOCKET || undefined,
    database: config.DB_NAME,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    ssl: config.DB_TLS_CA_FILE
      ? { ca: readFileSync(config.DB_TLS_CA_FILE), rejectUnauthorized: true, verifyIdentity: true }
      : undefined,
    timezone: "Z",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 10,
    queueLimit: 50,
  });
  pool.on("connection", (connection) => {
    connection.query("SET time_zone = '+00:00'", (error) => {
      if (error) connection.destroy();
    });
  });
  return pool;
}

export async function transaction(pool, operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
