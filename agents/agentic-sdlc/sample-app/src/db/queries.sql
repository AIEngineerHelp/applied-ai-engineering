-- name: products_by_category
SELECT sku, name, colour, price_pence FROM products WHERE category = ? ORDER BY sku;

-- name: stock_for_sku
SELECT store_id, quantity FROM stock WHERE sku = ?;
