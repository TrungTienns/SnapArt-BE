SET @image_urls_exists = (
    SELECT COUNT(*)
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'products'
      AND column_name = 'image_urls'
);

SET @add_image_urls = IF(
    @image_urls_exists = 0,
    'ALTER TABLE products ADD COLUMN image_urls JSON NULL AFTER image_url',
    'SELECT 1'
);

PREPARE add_image_urls_stmt FROM @add_image_urls;
EXECUTE add_image_urls_stmt;
DEALLOCATE PREPARE add_image_urls_stmt;

UPDATE products
SET image_urls = JSON_ARRAY(image_url)
WHERE image_urls IS NULL;
