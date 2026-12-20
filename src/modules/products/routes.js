import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../http/errors.js";
import { parse } from "cookie";
import { createHash } from "node:crypto";

const sessionName = "snapart_admin";
const tokenHash = (token) => createHash("sha256").update(token).digest();
const productInput = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(5000).default(""),
  price: z.coerce.number().finite().min(0).max(999999999.99),
  imageUrl: z.string().trim().min(1).max(500).refine((value) => value.startsWith("/") || /^https?:\/\//i.test(value), "Use a public URL or an /assets path."),
  imageUrls: z.array(z.string().trim().min(1).max(500).refine((value) => value.startsWith("/") || /^https?:\/\//i.test(value), "Use public URLs or /assets paths.")).max(12).optional(),
  status: z.enum(["available", "sold"]).default("available"),
});
const idSchema = z.uuid();

function mapProduct(row) {
  let imageUrls = row.imageUrls;
  if (typeof imageUrls === "string") {
    try { imageUrls = JSON.parse(imageUrls); } catch { imageUrls = null; }
  }
  return { id: row.id, title: row.title, description: row.description, price: Number(row.price), imageUrl: row.imageUrl, imageUrls: Array.isArray(imageUrls) && imageUrls.length ? imageUrls : [row.imageUrl], status: row.status, soldAt: row.soldAt, createdAt: row.createdAt };
}

export function productRoutes(pool) {
  const router = Router();
  router.get("/products", async (req, res) => {
    const status = z.enum(["available", "sold"]).optional().parse(req.query.status);
    const [rows] = await pool.execute(
      `SELECT id, title, description, price, image_url AS imageUrl, image_urls AS imageUrls, status,
        DATE_FORMAT(sold_at, '%Y-%m-%dT%H:%i:%sZ') AS soldAt,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
       FROM products ${status ? "WHERE status = ?" : ""} ORDER BY created_at DESC`,
      status ? [status] : [],
    );
    res.json({ products: rows.map(mapProduct) });
  });
  router.get("/products/:id", async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const [[row]] = await pool.execute("SELECT id, title, description, price, image_url AS imageUrl, image_urls AS imageUrls, status, DATE_FORMAT(sold_at, '%Y-%m-%dT%H:%i:%sZ') AS soldAt, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt FROM products WHERE id = ?", [id]);
    if (!row) throw new HttpError(404, "Product not found.");
    res.json({ product: mapProduct(row) });
  });

  const admin = Router();
  admin.use(async (req, _res, next) => {
    const token = parse(req.headers.cookie ?? "")[sessionName];
    if (!token) throw new HttpError(401, "Please sign in.");
    const [[user]] = await pool.execute("SELECT a.id FROM admin_sessions s JOIN admin_users a ON a.id = s.admin_user_id WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP AND a.is_active = TRUE", [tokenHash(token)]);
    if (!user) throw new HttpError(401, "Please sign in.");
    next();
  });
  admin.get("/products", async (_req, res) => {
    const [rows] = await pool.execute("SELECT id, title, description, price, image_url AS imageUrl, image_urls AS imageUrls, status, DATE_FORMAT(sold_at, '%Y-%m-%dT%H:%i:%sZ') AS soldAt, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt FROM products ORDER BY created_at DESC");
    res.json({ products: rows.map(mapProduct) });
  });
  admin.post("/products", async (req, res) => {
    const input = productInput.parse(req.body);
    const id = randomUUID();
    await pool.execute("INSERT INTO products (id, title, description, price, image_url, image_urls, status, sold_at) VALUES (?, ?, ?, ?, ?, ?, ?, IF(? = 'sold', CURRENT_TIMESTAMP, NULL))", [id, input.title, input.description, input.price, input.imageUrl, JSON.stringify(input.imageUrls?.length ? input.imageUrls : [input.imageUrl]), input.status, input.status]);
    res.status(201).json({ product: { id, ...input, soldAt: input.status === "sold" ? new Date().toISOString() : null } });
  });
  admin.patch("/products/:id", async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const input = productInput.partial().parse(req.body);
    const fields = Object.entries(input);
    if (!fields.length) throw new HttpError(400, "No product changes supplied.");
    const columns = { title: "title", description: "description", price: "price", imageUrl: "image_url", imageUrls: "image_urls", status: "status" };
    const values = fields.map(([key, value]) => key === "imageUrls" ? JSON.stringify(value) : value);
    const assignments = fields.map(([key]) => `${columns[key]} = ?`);
    if (input.status) { assignments.push("sold_at = IF(? = 'sold', COALESCE(sold_at, CURRENT_TIMESTAMP), NULL)"); values.push(input.status); }
    values.push(id);
    const [result] = await pool.execute(`UPDATE products SET ${assignments.join(", ")} WHERE id = ?`, values);
    if (!result.affectedRows) throw new HttpError(404, "Product not found.");
    res.sendStatus(204);
  });
  admin.delete("/products/:id", async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const [result] = await pool.execute("DELETE FROM products WHERE id = ?", [id]);
    if (!result.affectedRows) throw new HttpError(404, "Product not found.");
    res.sendStatus(204);
  });
  router.use("/admin/products", admin);
  return router;
}
