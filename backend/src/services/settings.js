import { get, run, all } from '../db.js';
import { SETTINGS_DEFAULTS } from '../defaults.js';
import { nowIso } from '../lib/http.js';

export function getSetting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return SETTINGS_DEFAULTS[key];
  try {
    return JSON.parse(row.value);
  } catch {
    return SETTINGS_DEFAULTS[key];
  }
}

export function setSetting(key, value) {
  const exists = get('SELECT 1 AS ok FROM settings WHERE key = ?', key);
  if (exists) {
    run('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?', JSON.stringify(value), nowIso(), key);
  } else {
    run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', key, JSON.stringify(value), nowIso());
  }
}

export function allSettings() {
  const result = {};
  for (const row of all('SELECT key, value, updated_at FROM settings ORDER BY key')) {
    let parsed = row.value;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = row.value;
    }
    result[row.key] = { value: parsed, updated_at: row.updated_at };
  }
  return result;
}
