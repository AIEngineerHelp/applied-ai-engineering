-- Production schema for the store-associate service (the sample app keeps data in memory).
CREATE TABLE products (
  sku TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  colour TEXT NOT NULL,
  price_pence INTEGER NOT NULL
);
CREATE INDEX idx_products_category ON products (category, sku);

CREATE TABLE stock (
  sku TEXT NOT NULL REFERENCES products (sku),
  store_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (sku, store_id)
);

CREATE TABLE holds (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL REFERENCES products (sku),
  customer_email TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  hold_days INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
