import Database from 'better-sqlite3';
import crypto from 'node:crypto';

const db = new Database(process.env.DATABASE_FILE || './paylink.sqlite');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, description TEXT NOT NULL,
 amount_kobo INTEGER NOT NULL CHECK(amount_kobo > 0), currency TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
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
 checkout_url_template TEXT NOT NULL, wallet_address TEXT NOT NULL DEFAULT '', network TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
 display_mode TEXT NOT NULL DEFAULT 'auto', created_at TEXT NOT NULL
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
`);
export const now = () => new Date().toISOString();
export const id = () => crypto.randomUUID();
export default db;

// Forward-compatible migration for databases created by earlier PayLink builds.
const providerColumns = db.prepare('PRAGMA table_info(crypto_providers)').all().map(c => c.name);
if (!providerColumns.includes('wallet_address')) db.exec("ALTER TABLE crypto_providers ADD COLUMN wallet_address TEXT NOT NULL DEFAULT ''");
if (!providerColumns.includes('network')) db.exec("ALTER TABLE crypto_providers ADD COLUMN network TEXT NOT NULL DEFAULT ''");
if (!providerColumns.includes('logo_url')) db.exec("ALTER TABLE crypto_providers ADD COLUMN logo_url TEXT NOT NULL DEFAULT ''");
const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
if (!orderColumns.includes('customer_name')) db.exec("ALTER TABLE orders ADD COLUMN customer_name TEXT NOT NULL DEFAULT ''");
