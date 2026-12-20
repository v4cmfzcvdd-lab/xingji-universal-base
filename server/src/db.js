import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.js';

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  openid TEXT UNIQUE,
  username TEXT UNIQUE,
  name TEXT NOT NULL,
  avatar TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  password_hash TEXT,
  invite_code TEXT NOT NULL UNIQUE,
  referred_by INTEGER REFERENCES users(id),
  points INTEGER NOT NULL DEFAULT 0,
  wallet_cents INTEGER NOT NULL DEFAULT 0,
  first_paid_at TEXT,
  source TEXT NOT NULL DEFAULT 'guest',
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  brand TEXT,
  category TEXT NOT NULL,
  spec TEXT,
  description TEXT,
  image TEXT,
  images TEXT DEFAULT '[]',
  price_cents INTEGER NOT NULL,
  market_price_cents INTEGER NOT NULL DEFAULT 0,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  sales INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  tags TEXT DEFAULT '[]',
  detail_design TEXT,
  ai_meta TEXT,
  comparison TEXT,
  barcode TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status, category);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  items TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  pay_mode TEXT NOT NULL DEFAULT 'wechat_jsapi',
  coupon_id INTEGER,
  receiver_name TEXT,
  receiver_phone TEXT,
  address TEXT,
  remark TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_paid ON orders(paid_at);

CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'amount',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  discount_percent INTEGER,
  min_spend_cents INTEGER NOT NULL DEFAULT 0,
  code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'unused',
  source TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_coupons_user ON coupons(user_id, status);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  subtitle TEXT,
  emoji TEXT DEFAULT '🎁',
  status TEXT NOT NULL DEFAULT 'paused',
  config TEXT NOT NULL DEFAULT '{}',
  theme TEXT DEFAULT '{}',
  sort INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  result TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_events_activity ON activity_events(activity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activity_events_user ON activity_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS queue_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  queue_date TEXT NOT NULL,
  number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  reward_json TEXT,
  served_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(activity_id, user_id, queue_date)
);
CREATE INDEX IF NOT EXISTS idx_queue_activity_date ON queue_entries(activity_id, queue_date, status);

CREATE TABLE IF NOT EXISTS user_spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, activity_id)
);

CREATE TABLE IF NOT EXISTS referral_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  cycle INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, activity_id, cycle)
);

CREATE TABLE IF NOT EXISTS referral_qualifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  qualifying_order_id INTEGER NOT NULL REFERENCES orders(id),
  qualifying_amount_cents INTEGER NOT NULL DEFAULT 0,
  qualified_at TEXT NOT NULL,
  reward_cents INTEGER NOT NULL DEFAULT 0,
  rewarded_at TEXT,
  lottery_eligible_at TEXT,
  lottery_round INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(activity_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_referral_qualifications_activity ON referral_qualifications(activity_id, lottery_eligible_at);
CREATE INDEX IF NOT EXISTS idx_referral_qualifications_user ON referral_qualifications(user_id, activity_id);

CREATE TABLE IF NOT EXISTS referral_lottery_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  prize_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(activity_id, user_id)
);

CREATE TABLE IF NOT EXISTS referral_lottery_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  round_no INTEGER NOT NULL,
  threshold_reached_at TEXT,
  draw_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(activity_id, round_no)
);
CREATE INDEX IF NOT EXISTS idx_referral_lottery_rounds_activity ON referral_lottery_rounds(activity_id, round_no);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  recipient TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  status TEXT NOT NULL DEFAULT 'simulated',
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

CREATE TABLE IF NOT EXISTS security_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  score INTEGER NOT NULL,
  severity TEXT NOT NULL,
  summary TEXT,
  checks_json TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  metrics_json TEXT,
  trigger_source TEXT DEFAULT 'manual',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_security_reports_created ON security_reports(created_at);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  severity TEXT NOT NULL,
  rule_key TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  source TEXT NOT NULL DEFAULT 'watchdog',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at, status);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  actor_type TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log(action, created_at);

CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  user_id INTEGER,
  path TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at);

CREATE TABLE IF NOT EXISTS release_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending_confirm',
  stage TEXT NOT NULL DEFAULT 'awaiting_scan',
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  preview_url TEXT,
  logs TEXT DEFAULT '[]',
  result TEXT,
  requested_by INTEGER REFERENCES users(id),
  confirmed_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS bot_bindings (
  channel TEXT NOT NULL,
  external_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel, external_id)
);

-- 微信/企微回调给出的发送者身份（来自平台签名，未绑定前暂存，供管理员在后台确认）。
CREATE TABLE IF NOT EXISTS bot_pending_identities (
  channel TEXT NOT NULL,
  external_id TEXT NOT NULL,
  userid TEXT,
  chat_type TEXT,
  last_text TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (channel, external_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_pending_last_seen ON bot_pending_identities(last_seen_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 微信身份：小程序与公众号的 openid 不同，用 provider 区分；unionid 用于跨应用关联同一用户。
CREATE TABLE IF NOT EXISTS wechat_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,
  appid TEXT,
  openid TEXT NOT NULL,
  unionid TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  UNIQUE(provider, openid)
);
CREATE INDEX IF NOT EXISTS idx_wechat_identities_user ON wechat_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_wechat_identities_unionid ON wechat_identities(unionid);

-- 公众号 OAuth state（一次性、防 CSRF）与 H5 登录一次性 ticket。
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  redirect TEXT,
  ref_code TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS login_tickets (
  ticket_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  redirect TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- 微信支付：一单一条记录，out_trade_no 使用订单号，避免同一订单重复支付。
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  out_trade_no TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'wechat',
  channel TEXT NOT NULL,
  appid TEXT,
  openid TEXT,
  prepay_id TEXT,
  status TEXT NOT NULL DEFAULT 'prepay',
  transaction_id TEXT,
  amount_cents INTEGER NOT NULL,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_out_trade_no ON payments(out_trade_no);

`;

export function resolveDbPath() {
  return config.dbPath === ':memory:' ? ':memory:' : path.resolve(config.dbPath);
}

export function initDb() {
  if (db) return db;
  if (resolveDbPath() !== ':memory:') {
    const dir = path.dirname(resolveDbPath());
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.mkdirSync(config.backupDir, { recursive: true });
  db = new Database(resolveDbPath());
  if (resolveDbPath() !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  migrateLegacyOpenidIdentities(db);
  migrateReferralLotteryQueue(db);
  return db;
}

/** 推三返一抽奖改为分轮排队：旧库补充 lottery_round 列（新库建表时已包含）。 */
function migrateReferralLotteryQueue(database) {
  try {
    const columns = database.prepare('PRAGMA table_info(referral_qualifications)').all();
    if (!columns.some((column) => column.name === 'lottery_round')) {
      database.exec('ALTER TABLE referral_qualifications ADD COLUMN lottery_round INTEGER');
    }
  } catch { /* 迁移失败不阻断启动，新建/读取时会补跑队列同步 */ }
}

/** 把旧版本 users.openid（仅小程序）迁移到 wechat_identities，保证老用户不丢。 */
function migrateLegacyOpenidIdentities(database) {
  try {
    const rows = database.prepare("SELECT id, openid, created_at, last_seen_at FROM users WHERE openid IS NOT NULL AND openid <> ''").all();
    if (!rows.length) return;
    const insert = database.prepare(`INSERT OR IGNORE INTO wechat_identities (user_id, provider, appid, openid, created_at, last_seen_at) VALUES (?, 'wechat_mini', ?, ?, ?, ?)`);
    const appId = config.wechat?.appId || null;
    const tx = database.transaction(() => {
      for (const row of rows) insert.run(row.id, appId, row.openid, row.created_at || new Date().toISOString(), row.last_seen_at || null);
    });
    tx();
  } catch { /* 迁移失败不阻断启动，登录查询仍会按 users.openid 兜底 */ }
}

export function getDb() {
  if (!db) return initDb();
  return db;
}

export function closeDb() {
  if (db) {
    try { db.close(); } catch { /* ignore */ }
    db = null;
  }
}

export function transaction(fn) {
  return getDb().transaction(fn);
}

/** Consistent copy of the SQLite database into data/backups. */
export async function backupDatabase(tag = 'daily') {
  const database = getDb();
  fs.mkdirSync(config.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `xingji-${tag}-${stamp}.db`;
  const target = path.join(config.backupDir, filename);
  if (resolveDbPath() === ':memory:') {
    return { ok: false, filename: null, error: '内存数据库不支持备份' };
  }
  try {
    await database.backup(target);
    pruneBackups(14);
    return { ok: true, filename, path: target, size: fs.statSync(target).size };
  } catch (error) {
    return { ok: false, filename: null, error: error.message };
  }
}

export function pruneBackups(keep = 14) {
  try {
    const files = fs.readdirSync(config.backupDir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => ({ name, mtime: fs.statSync(path.join(config.backupDir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(keep)) {
      fs.rmSync(path.join(config.backupDir, file.name), { force: true });
    }
  } catch { /* ignore */ }
}

export function latestBackup() {
  try {
    const files = fs.readdirSync(config.backupDir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => {
        const stat = fs.statSync(path.join(config.backupDir, name));
        return { name, mtime: stat.mtimeMs, size: stat.size };
      })
      .sort((a, b) => b.mtime - a.mtime);
    return files[0] || null;
  } catch {
    return null;
  }
}

export function getSetting(key, fallback = null) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function setSetting(key, value) {
  getDb().prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
}

export function deleteSetting(key) {
  getDb().prepare('DELETE FROM settings WHERE key = ?').run(key);
}
