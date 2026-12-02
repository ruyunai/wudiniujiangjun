import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { DB_PATH } from './config.js';
import { encryptSecret, hashPassword } from './lib/crypto.js';
import { SETTINGS_DEFAULTS, DEFAULT_PROMPTS, DEFAULT_STYLES, PROVIDER_SEEDS, LEGACY_S6_PROMPT_V1, HARDENED_S6_PROMPT } from './defaults.js';

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

CREATE TABLE IF NOT EXISTS captchas (
  captcha_id TEXT PRIMARY KEY,
  answer TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS credit_accounts (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id),
  available_credits INTEGER NOT NULL DEFAULT 0 CHECK (available_credits >= 0),
  frozen_credits INTEGER NOT NULL DEFAULT 0 CHECK (frozen_credits >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  entry_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id),
  invocation_id TEXT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('reserve','settle','release','topup','grant','deduct')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT,
  source TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at);

CREATE TABLE IF NOT EXISTS production_sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id),
  current_stage TEXT NOT NULL DEFAULT 'upload',
  session_status TEXT NOT NULL DEFAULT 'in_progress',
  source_asset_id TEXT,
  physical_metrics TEXT,
  style_id TEXT,
  resolution TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON production_sessions(user_id, created_at);

CREATE TABLE IF NOT EXISTS stage_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES production_sessions(session_id),
  user_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  stage_payload TEXT NOT NULL,
  input_assets TEXT NOT NULL DEFAULT '[]',
  output_assets TEXT NOT NULL DEFAULT '[]',
  confirmed INTEGER NOT NULL DEFAULT 0,
  model_invocation_ids TEXT NOT NULL DEFAULT '[]',
  credits_reserved INTEGER NOT NULL DEFAULT 0,
  credits_settled INTEGER NOT NULL DEFAULT 0,
  prompt_version TEXT,
  risk_flags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_session ON stage_snapshots(session_id, stage, created_at);

CREATE TABLE IF NOT EXISTS assets (
  asset_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT,
  asset_type TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_user ON assets(user_id, created_at);

CREATE TABLE IF NOT EXISTS model_invocations (
  invocation_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  capability TEXT NOT NULL,
  provider_line_id TEXT,
  model_identifier TEXT,
  prompt_version TEXT,
  request_fingerprint TEXT,
  status TEXT NOT NULL,
  credits_amount INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  upstream_task_id TEXT,
  result_asset_id TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  review_deadline TEXT
);
CREATE INDEX IF NOT EXISTS idx_invocations_session ON model_invocations(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invocations_status ON model_invocations(status);

CREATE TABLE IF NOT EXISTS provider_lines (
  line_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  capability TEXT NOT NULL,
  provider TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model_id TEXT NOT NULL,
  api_key_cipher TEXT,
  key_updated_at TEXT,
  priority INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_probe_at TEXT,
  last_probe_ok INTEGER,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS prompt_versions (
  prompt_id TEXT PRIMARY KEY,
  stage TEXT NOT NULL,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  traffic_percent INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(stage, version)
);

CREATE TABLE IF NOT EXISTS styles (
  style_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  config TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  alert_id TEXT PRIMARY KEY,
  level TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  acked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status, created_at);

CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  user_id TEXT,
  session_id TEXT,
  invocation_id TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, created_at);

CREATE TABLE IF NOT EXISTS backups (
  backup_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

db.exec(SCHEMA);

export function get(sql, ...params) {
  return db.prepare(sql).get(...params);
}

export function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

export function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function migrateLedgerEntryTypes() {
  const row = get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ledger_entries'");
  if (!row || String(row.sql).includes("'deduct'")) return;
  tx(() => {
    db.exec(`CREATE TABLE ledger_entries_new (
      entry_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id),
      invocation_id TEXT,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('reserve','settle','release','topup','grant','deduct')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      idempotency_key TEXT NOT NULL UNIQUE,
      request_fingerprint TEXT,
      source TEXT,
      created_at TEXT NOT NULL
    )`);
    db.exec(`INSERT INTO ledger_entries_new
      (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at)
      SELECT entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at
      FROM ledger_entries`);
    db.exec('DROP TABLE ledger_entries');
    db.exec('ALTER TABLE ledger_entries_new RENAME TO ledger_entries');
    db.exec('CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at)');
  });
  console.log('已升级积分流水表：支持后台扣减积分');
}

function seedSettings() {
  const now = new Date().toISOString();
  const insert = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [key, value] of Object.entries(SETTINGS_DEFAULTS)) {
    const exists = get('SELECT 1 AS ok FROM settings WHERE key = ?', key);
    if (!exists) insert.run(key, JSON.stringify(value), now);
  }
}

function seedPrompts() {
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT INTO prompt_versions (prompt_id, stage, version, content, active, traffic_percent, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const prompt of DEFAULT_PROMPTS) {
    const exists = get('SELECT 1 AS ok FROM prompt_versions WHERE stage = ?', prompt.stage);
    if (!exists) {
      insert.run(
        `prompt_${prompt.stage.toLowerCase()}_v${prompt.version}`,
        prompt.stage,
        prompt.version,
        prompt.content,
        1,
        0,
        prompt.notes || '',
        now,
        now,
      );
    }
  }
}

function seedStyles() {
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT INTO styles (style_id, name, description, config, enabled, updated_at) VALUES (?, ?, ?, ?, 1, ?)',
  );
  for (const style of DEFAULT_STYLES) {
    const exists = get('SELECT 1 AS ok FROM styles WHERE style_id = ?', style.style_id);
    if (!exists) {
      insert.run(style.style_id, style.name, style.description, JSON.stringify(style.config), now);
    }
  }
}

function seedProviders() {
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO provider_lines
      (line_id, name, capability, provider, base_url, model_id, api_key_cipher, key_updated_at, priority, enabled, created_at, updated_at, config)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  );
  for (const line of PROVIDER_SEEDS) {
    const exists = get('SELECT 1 AS ok FROM provider_lines WHERE line_id = ?', line.line_id);
    if (!exists) {
      const envKey = process.env[line.env_key] || '';
      insert.run(
        line.line_id,
        line.name,
        line.capability,
        line.provider,
        line.base_url,
        line.model_id,
        envKey ? encryptSecret(envKey) : null,
        envKey ? now : null,
        line.priority,
        now,
        now,
        JSON.stringify(line.config || {}),
      );
    }
  }
}

function seedAdmin() {
  const existingAdmin = get("SELECT 1 AS ok FROM users WHERE role = 'admin' LIMIT 1");
  if (existingAdmin) return;
  const username = (process.env.ADMIN_USERNAME || 'admin').trim();
  const providedPassword = process.env.ADMIN_INITIAL_PASSWORD || '';
  const password = providedPassword || randomBytes(9).toString('base64url');
  const now = new Date().toISOString();
  run(
    "INSERT INTO users (user_id, username, password_hash, display_name, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'admin', 'active', ?, ?)",
    'user_admin',
    username,
    hashPassword(password),
    '运营管理员',
    now,
    now,
  );
  run(
    'INSERT INTO credit_accounts (user_id, available_credits, frozen_credits, updated_at) VALUES (?, 0, 0, ?)',
    'user_admin',
    now,
  );
  if (!providedPassword) {
    console.log('============================================================');
    console.log(`已创建管理员账号：${username}`);
    console.log(`初始密码：${password}`);
    console.log('该密码只显示这一次，请登录管理后台后立即修改密码。');
    console.log('============================================================');
  }
}

function upgradeS6PromptTextRules() {
  const current = get(
    "SELECT * FROM prompt_versions WHERE stage = 'S6_VIDEO' AND active = 1 ORDER BY traffic_percent ASC, version DESC LIMIT 1",
  );
  if (!current) return;
  if (current.content.includes('画面文字规则')) return;
  if (current.content.trim() !== LEGACY_S6_PROMPT_V1.trim()) return;
  const max = get("SELECT COALESCE(MAX(version), 0) AS version FROM prompt_versions WHERE stage = 'S6_VIDEO'");
  const version = max.version + 1;
  const now = new Date().toISOString();
  tx(() => {
    run("UPDATE prompt_versions SET active = 0, traffic_percent = 0 WHERE stage = 'S6_VIDEO'");
    run(
      "INSERT INTO prompt_versions (prompt_id, stage, version, content, active, traffic_percent, notes, created_at, updated_at) VALUES (?, 'S6_VIDEO', ?, ?, 1, 0, ?, ?, ?)",
      `prompt_s6_video_v${version}`,
      version,
      HARDENED_S6_PROMPT,
      '升级：禁止画面文字与字幕渲染',
      now,
      now,
    );
  });
  console.log('已升级 S6 视频提示词：禁止画面文字');
}

migrateLedgerEntryTypes();
seedSettings();
seedPrompts();
upgradeS6PromptTextRules();
seedStyles();
seedProviders();
seedAdmin();
