-- name: products_by_category
SELECT sku, name, colour, price_pence FROM products WHERE category = ? ORDER BY sku;

-- name: stock_for_sku
SELECT store_id, quantity FROM stock WHERE sku = ?;

-- name: holds_for_customer
SELECT id, sku, note, hold_days, created_at FROM holds WHERE customer_email = ? ORDER BY created_at DESC;
