import { randomUUID } from 'node:crypto';
import { run, all } from '../db.js';
import { nowIso } from '../lib/http.js';

export function logEvent(type, { userId = null, sessionId = null, invocationId = null, payload = {} } = {}) {
  run(
    'INSERT INTO events (event_id, type, user_id, session_id, invocation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    randomUUID(),
    type,
    userId,
    sessionId,
    invocationId,
    JSON.stringify(payload),
    nowIso(),
  );
}

export function recentEvents(limit = 100, type = null) {
  if (type) {
    return all('SELECT * FROM events WHERE type = ? ORDER BY created_at DESC LIMIT ?', type, limit);
  }
  return all('SELECT * FROM events ORDER BY created_at DESC LIMIT ?', limit);
}
