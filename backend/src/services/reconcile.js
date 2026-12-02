import { get, all } from '../db.js';
import { nowIso } from '../lib/http.js';
import { setSetting, getSetting } from './settings.js';
import { createAlert } from './alerts.js';
import { logEvent } from './events.js';

export function runReconciliation({ trigger = 'manual' } = {}) {
  const issues = [];

  const accounts = all('SELECT * FROM credit_accounts');
  for (const account of accounts) {
    const inflow = get(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE user_id = ? AND entry_type IN ('grant','topup')",
      account.user_id,
    ).total;
    const consumed = get(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE user_id = ? AND entry_type = 'settle'",
      account.user_id,
    ).total;
    const deducted = get(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE user_id = ? AND entry_type = 'deduct'",
      account.user_id,
    ).total;
    const expected = inflow - consumed - deducted;
    const actual = account.available_credits + account.frozen_credits;
    if (expected !== actual) {
      issues.push({
        type: 'BALANCE_MISMATCH',
        user_id: account.user_id,
        expected,
        actual,
      });
    }
    const frozenExpected = get(
      `SELECT COALESCE(SUM(r.amount), 0) AS total
       FROM ledger_entries r
       WHERE r.user_id = ? AND r.entry_type = 'reserve'
         AND NOT EXISTS (SELECT 1 FROM ledger_entries s WHERE s.idempotency_key = 'settle:' || r.invocation_id)
         AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.idempotency_key = 'release:' || r.invocation_id)`,
      account.user_id,
    ).total;
    if (frozenExpected !== account.frozen_credits) {
      issues.push({
        type: 'FROZEN_MISMATCH',
        user_id: account.user_id,
        expected: frozenExpected,
        actual: account.frozen_credits,
      });
    }
  }

  const succeededWithoutSettle = all(
    `SELECT i.invocation_id, i.user_id FROM model_invocations i
     WHERE i.status = 'succeeded'
       AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.idempotency_key = 'settle:' || i.invocation_id)
     LIMIT 50`,
  );
  for (const row of succeededWithoutSettle) {
    issues.push({ type: 'SUCCESS_WITHOUT_SETTLE', invocation_id: row.invocation_id, user_id: row.user_id });
  }

  const failedWithFrozen = all(
    `SELECT i.invocation_id, i.user_id FROM model_invocations i
     WHERE i.status = 'failed'
       AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.idempotency_key = 'release:' || i.invocation_id)
       AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.idempotency_key = 'settle:' || i.invocation_id)
     LIMIT 50`,
  );
  for (const row of failedWithFrozen) {
    issues.push({ type: 'FAILED_WITHOUT_RELEASE', invocation_id: row.invocation_id, user_id: row.user_id });
  }

  setSetting('last_reconcile_at', nowIso());
  setSetting('last_reconcile_issues', issues.length);
  logEvent('reconciliation_run', { payload: { trigger, issues: issues.length } });
  if (issues.length) {
    createAlert({
      level: 'error',
      code: 'RECONCILIATION_DIFF',
      title: '积分对账发现差异',
      detail: `本次对账发现 ${issues.length} 项差异，请到对账明细中查看。`,
      meta: { trigger },
    });
  }
  return { ran_at: nowIso(), issues };
}

export function reconciliationSummary() {
  return {
    last_reconcile_at: getSetting('last_reconcile_at') || null,
    last_reconcile_issues: getSetting('last_reconcile_issues') ?? null,
  };
}
