INSERT INTO products (id, title, description, price, image_url, status)
VALUES (
    '9c8a50c1-1a58-4ad0-b7df-0c5e4bb8f701',
    'Sunlit study no. 01',
    'A small original painted in warm ochre and quiet blue, made for a corner that needs a little light.',
    1850000.00,
    '/assets/images/gallery/first-mark.jpg',
    'available'
)
ON DUPLICATE KEY UPDATE id = id;
