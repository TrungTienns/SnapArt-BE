# Database migrations

The canonical order for a fresh database is:

1. `001_core.sql`
2. `002_gallery.sql`
3. `003_workshop_tickets.sql`
4. `004_products.sql`
5. `005_seed_products.sql`
6. `006_product_images.sql`
7. `007_demo_product_unsplash.sql` (optional demo data)

`003_products.sql`, `004_seed_products.sql`, `005_product_images.sql`, and `006_demo_product_unsplash.sql` are legacy filenames retained for VPS compatibility. New deployments must use the canonical sequence above. The product table and image-column migrations are idempotent, so the canonical product migrations can safely be re-run during a deploy.
