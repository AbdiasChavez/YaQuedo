const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { dataDir } = require('./config');

fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(process.env.DB_FILE || path.join(dataDir, 'yaquedo.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL, stock INTEGER NOT NULL DEFAULT 0,
  photo TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lives (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL, started_at INTEGER, closed_at INTEGER,
  pay_window_min INTEGER NOT NULL DEFAULT 120, quick_hold_min INTEGER NOT NULL DEFAULT 10,
  threshold_type TEXT NOT NULL DEFAULT 'pieces', threshold_value REAL NOT NULL DEFAULT 3,
  max_unpaid INTEGER NOT NULL DEFAULT 10, score_priority INTEGER NOT NULL DEFAULT 1,
  score_min_level TEXT NOT NULL DEFAULT 'frecuente', waitlist_priority INTEGER NOT NULL DEFAULT 0,
  notify_cancel INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS live_items (
  id INTEGER PRIMARY KEY, live_id INTEGER NOT NULL REFERENCES lives(id), product_id INTEGER REFERENCES products(id),
  code INTEGER NOT NULL, name TEXT NOT NULL, price REAL NOT NULL, stock INTEGER NOT NULL,
  held INTEGER NOT NULL DEFAULT 0, sold INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(live_id, code));
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY, channel TEXT NOT NULL, ext_id TEXT NOT NULL, name TEXT, phone TEXT, address TEXT,
  status TEXT NOT NULL DEFAULT 'normal', vip INTEGER NOT NULL DEFAULT 0, suspect_count INTEGER NOT NULL DEFAULT 0,
  fb_user_id TEXT, bot_paused_until INTEGER NOT NULL DEFAULT 0, conv_state TEXT, conv_data TEXT,
  created_at INTEGER NOT NULL, UNIQUE(channel, ext_id));
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, live_id INTEGER NOT NULL REFERENCES lives(id), client_id INTEGER NOT NULL REFERENCES clients(id),
  status TEXT NOT NULL DEFAULT 'open', tier TEXT NOT NULL DEFAULT 'quick', quick_until INTEGER, intent_until INTEGER,
  grace_until INTEGER, cancel_pending INTEGER NOT NULL DEFAULT 0, charges_count INTEGER NOT NULL DEFAULT 0,
  address TEXT, phone TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, paid_at INTEGER, closed_reason TEXT,
  flagged INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), live_item_id INTEGER NOT NULL REFERENCES live_items(id),
  qty INTEGER NOT NULL, price REAL NOT NULL, status TEXT NOT NULL DEFAULT 'held', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY, live_item_id INTEGER NOT NULL REFERENCES live_items(id), client_id INTEGER NOT NULL REFERENCES clients(id),
  qty INTEGER NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'waiting');
CREATE TABLE IF NOT EXISTS charges (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), amount REAL NOT NULL, status TEXT NOT NULL,
  phone TEXT NOT NULL, num_ref TEXT, pey_tx TEXT, codi_id TEXT, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  paid_at INTEGER, date_paid INTEGER, tracking_key TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS seen_comments (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS contact_messages (id INTEGER PRIMARY KEY, name TEXT, email TEXT, message TEXT NOT NULL, ip_hash TEXT NOT NULL, created_at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, live_id INTEGER, client_id INTEGER, order_id INTEGER, type TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sim_messages (
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL, dir TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX IF NOT EXISTS ix_orders_client ON orders(client_id, status);
CREATE INDEX IF NOT EXISTS ix_orders_live ON orders(live_id, status);
CREATE INDEX IF NOT EXISTS ix_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS ix_charges_order ON charges(order_id, status);
CREATE INDEX IF NOT EXISTS ix_wait_item ON waitlist(live_item_id, status);
CREATE INDEX IF NOT EXISTS ix_sim_client ON sim_messages(client_id, id);
`);

const tx = (fn) => db.transaction(fn);
const now = () => Date.now();

function setting(key, def) {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? JSON.parse(r.value) : def;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
}
function audit(type, { live_id = null, client_id = null, order_id = null, detail = null } = {}) {
  db.prepare('INSERT INTO audit(live_id,client_id,order_id,type,detail,created_at) VALUES(?,?,?,?,?,?)')
    .run(live_id, client_id, order_id, type, detail, now());
}

try { db.exec('ALTER TABLE clients ADD COLUMN sim_mode TEXT'); } catch { /* ya existe */ }
try { db.exec('ALTER TABLE charges ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0'); } catch { /* ya existe */ }

module.exports = { db, tx, now, setting, setSetting, audit };
