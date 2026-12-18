CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, description TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL CHECK(amount_kobo > 0), currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '', rejection_reason TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL, provider TEXT NOT NULL,
  reference TEXT UNIQUE NOT NULL, provider_id TEXT, amount_kobo INTEGER NOT NULL,
  currency TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL, verified_at TEXT,
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE IF NOT EXISTS crypto_providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, website_url TEXT NOT NULL,
  checkout_url_template TEXT NOT NULL, wallet_address TEXT NOT NULL DEFAULT '',
  network TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
  display_mode TEXT NOT NULL DEFAULT 'auto', logo_url TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'onramp',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS crypto_checkouts (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL, provider_id TEXT NOT NULL,
  checkout_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
  FOREIGN KEY(order_id) REFERENCES orders(id), FOREIGN KEY(provider_id) REFERENCES crypto_providers(id)
);
CREATE TABLE IF NOT EXISTS analytics_visits (
  id TEXT PRIMARY KEY, visitor_id TEXT NOT NULL, order_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
  visits INTEGER NOT NULL DEFAULT 1, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
  UNIQUE(visitor_id, order_id),
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_visits_last_seen ON analytics_visits(last_seen);
CREATE TABLE IF NOT EXISTS payment_slips (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL, provider_id TEXT NOT NULL DEFAULT '', provider_name TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploaded', reject_reason TEXT NOT NULL DEFAULT '', uploaded_at TEXT NOT NULL,
  reviewed_at TEXT NOT NULL DEFAULT '', reviewed_by TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE IF NOT EXISTS payment_slip_chunks (
  slip_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(slip_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_slips_order ON payment_slips(order_id);
