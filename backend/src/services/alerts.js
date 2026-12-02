import { randomUUID } from 'node:crypto';
import { get, run, all } from '../db.js';
import { nowIso } from '../lib/http.js';

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

export function createAlert({ level = 'warning', code, title, detail = '', meta = {} }) {
  const recent = get(
    "SELECT alert_id FROM alerts WHERE code = ? AND title = ? AND status = 'open' AND created_at > ? LIMIT 1",
    code,
    title,
    new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString(),
  );
  if (recent) {
    return recent.alert_id;
  }
  const alertId = randomUUID();
  run(
    'INSERT INTO alerts (alert_id, level, code, title, detail, status, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    alertId,
    level,
    code,
    title,
    detail,
    'open',
    JSON.stringify(meta),
    nowIso(),
  );
  return alertId;
}

export function listAlerts({ status = 'open', limit = 100 } = {}) {
  if (status === 'all') {
    return all('SELECT * FROM alerts ORDER BY created_at DESC LIMIT ?', limit);
  }
  return all('SELECT * FROM alerts WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, limit);
}

export function ackAlert(alertId) {
  run("UPDATE alerts SET status = 'acked', acked_at = ? WHERE alert_id = ? AND status = 'open'", nowIso(), alertId);
  return get('SELECT * FROM alerts WHERE alert_id = ?', alertId);
}

export function openAlertCount() {
  return get("SELECT COUNT(*) AS count FROM alerts WHERE status = 'open'").count;
}
