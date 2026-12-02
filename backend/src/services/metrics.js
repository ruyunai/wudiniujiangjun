import { get, all } from '../db.js';
import { storageUsage } from './storage.js';
import { ledgerSummary } from './credits.js';
import { listAlerts, openAlertCount } from './alerts.js';
import { listLines } from './providers.js';
import { reconciliationSummary } from './reconcile.js';
import { databaseSize, listBackups } from './backup.js';
import { recentEvents } from './events.js';
import { nowIso } from '../lib/http.js';

export function dashboard() {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const userCounts = get("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active FROM users");
  const sessionCounts = get(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN session_status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress, SUM(CASE WHEN session_status = 'completed' THEN 1 ELSE 0 END) AS completed FROM production_sessions",
  );
  const invocationCounts = all('SELECT status, COUNT(*) AS count FROM model_invocations GROUP BY status');
  const pendingReview = get("SELECT COUNT(*) AS count FROM model_invocations WHERE status = 'timeout_pending_review'");
  const stageStats = all(
    `SELECT stage, status, COUNT(*) AS count,
      COALESCE(AVG(CASE WHEN started_at IS NOT NULL AND finished_at IS NOT NULL
        THEN (julianday(finished_at) - julianday(started_at)) * 86400000 END), 0) AS avg_latency_ms
     FROM model_invocations WHERE created_at >= ? GROUP BY stage, status`,
    since,
  );
  const settledToday = get(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE entry_type = 'settle' AND created_at >= ?",
    new Date().toISOString().slice(0, 10),
  );
  const recentInvocations = all(
    'SELECT invocation_id, session_id, stage, status, error_code, credits_amount, created_at, finished_at FROM model_invocations ORDER BY created_at DESC LIMIT 20',
  );
  const lines = listLines();
  return {
    generated_at: nowIso(),
    uptime_seconds: Math.round(process.uptime()),
    users: { total: userCounts.total, active: userCounts.active || 0 },
    sessions: { total: sessionCounts.total, in_progress: sessionCounts.in_progress || 0, completed: sessionCounts.completed || 0 },
    invocations: invocationCounts,
    pending_review: pendingReview.count,
    open_alerts: openAlertCount(),
    credits: { ...ledgerSummary(), consumed_today: settledToday.total },
    storage: { ...storageUsage(), database_bytes: databaseSize() },
    stage_stats: stageStats,
    lines,
    backups: listBackups(5),
    reconciliation: reconciliationSummary(),
    alerts: listAlerts({ status: 'open', limit: 10 }),
    recent_invocations: recentInvocations,
    recent_events: recentEvents(15),
  };
}

export function adminInvocations({ status = null, stage = null, limit = 50 } = {}) {
  const clauses = [];
  const params = [];
  if (status) {
    clauses.push('status = ?');
    params.push(status);
  }
  if (stage) {
    clauses.push('stage = ?');
    params.push(stage);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(Math.min(Number(limit) || 50, 200));
  return all(`SELECT * FROM model_invocations ${where} ORDER BY created_at DESC LIMIT ?`, ...params);
}
