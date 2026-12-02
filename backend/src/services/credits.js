import { randomUUID } from 'node:crypto';
import { get, all, run, tx } from '../db.js';
import { sha256Hex } from '../lib/crypto.js';
import { HttpError, nowIso } from '../lib/http.js';
import { logEvent } from './events.js';

function fingerprintOf(payload) {
  return sha256Hex(JSON.stringify(payload));
}

function findEntry(idempotencyKey) {
  return get('SELECT * FROM ledger_entries WHERE idempotency_key = ?', idempotencyKey);
}

function assertReplayOrConflict(existing, fingerprint) {
  if (existing.request_fingerprint && existing.request_fingerprint !== fingerprint) {
    throw new HttpError(409, 'IDEMPOTENCY_KEY_CONFLICT', '同一幂等键提交了不同参数');
  }
  return existing;
}

export function getBalance(userId) {
  const account = get('SELECT available_credits, frozen_credits FROM credit_accounts WHERE user_id = ?', userId);
  return {
    available_credits: account?.available_credits ?? 0,
    frozen_credits: account?.frozen_credits ?? 0,
  };
}

export function reserveTx({ userId, invocationId, amount, reason }) {
  const idempotencyKey = `reserve:${invocationId}`;
  const fingerprint = fingerprintOf({ amount, reason, invocation_id: invocationId });
  const existing = findEntry(idempotencyKey);
  if (existing) {
    return { replayed: true, amount: existing.amount, entry: assertReplayOrConflict(existing, fingerprint) };
  }
  const account = get('SELECT * FROM credit_accounts WHERE user_id = ?', userId);
  if (!account) {
    throw new HttpError(402, 'INSUFFICIENT_CREDITS', '积分账户不存在');
  }
  if (account.available_credits < amount) {
    throw new HttpError(
      402,
      'INSUFFICIENT_CREDITS',
      `积分余额不足（需要 ${amount}，当前 ${account.available_credits}），本次操作未执行、未扣费。请联系管理员补充积分。`,
      '联系管理员补充积分',
    );
  }
  const now = nowIso();
  run(
    'UPDATE credit_accounts SET available_credits = available_credits - ?, frozen_credits = frozen_credits + ?, updated_at = ? WHERE user_id = ?',
    amount,
    amount,
    now,
    userId,
  );
  const entryId = randomUUID();
  run(
    "INSERT INTO ledger_entries (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at) VALUES (?, ?, ?, 'reserve', ?, ?, ?, ?, ?)",
    entryId,
    userId,
    invocationId,
    amount,
    idempotencyKey,
    fingerprint,
    reason || 'stage',
    now,
  );
  logEvent('credits_reserve', { userId, invocationId, payload: { amount, reason } });
  return { replayed: false, amount, entry_id: entryId };
}

export function settleTx({ userId, invocationId }) {
  const idempotencyKey = `settle:${invocationId}`;
  const existing = findEntry(idempotencyKey);
  if (existing) {
    return { replayed: true, amount: existing.amount };
  }
  const reserveEntry = findEntry(`reserve:${invocationId}`);
  if (!reserveEntry) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '找不到对应的积分预占记录');
  }
  const released = findEntry(`release:${invocationId}`);
  if (released) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '该笔积分已释放，不能重复结算');
  }
  const amount = reserveEntry.amount;
  const account = get('SELECT * FROM credit_accounts WHERE user_id = ?', userId);
  if (!account || account.frozen_credits < amount) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '冻结积分与预占记录不一致，请检查对账');
  }
  const now = nowIso();
  run(
    'UPDATE credit_accounts SET frozen_credits = frozen_credits - ?, updated_at = ? WHERE user_id = ?',
    amount,
    now,
    userId,
  );
  run(
    "INSERT INTO ledger_entries (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at) VALUES (?, ?, ?, 'settle', ?, ?, ?, 'stage', ?)",
    randomUUID(),
    userId,
    invocationId,
    amount,
    idempotencyKey,
    fingerprintOf({ amount, invocation_id: invocationId }),
    now,
  );
  logEvent('credits_settle', { userId, invocationId, payload: { amount } });
  return { replayed: false, amount };
}

export function releaseTx({ userId, invocationId }) {
  const idempotencyKey = `release:${invocationId}`;
  const existing = findEntry(idempotencyKey);
  if (existing) {
    return { replayed: true, amount: existing.amount };
  }
  const reserveEntry = findEntry(`reserve:${invocationId}`);
  if (!reserveEntry) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '找不到对应的积分预占记录');
  }
  const settled = findEntry(`settle:${invocationId}`);
  if (settled) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '该笔积分已结算，不能释放');
  }
  const amount = reserveEntry.amount;
  const account = get('SELECT * FROM credit_accounts WHERE user_id = ?', userId);
  if (!account || account.frozen_credits < amount) {
    throw new HttpError(409, 'INVALID_LEDGER_STATE', '冻结积分与预占记录不一致，请检查对账');
  }
  const now = nowIso();
  run(
    'UPDATE credit_accounts SET frozen_credits = frozen_credits - ?, available_credits = available_credits + ?, updated_at = ? WHERE user_id = ?',
    amount,
    amount,
    now,
    userId,
  );
  run(
    "INSERT INTO ledger_entries (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at) VALUES (?, ?, ?, 'release', ?, ?, ?, 'stage', ?)",
    randomUUID(),
    userId,
    invocationId,
    amount,
    idempotencyKey,
    fingerprintOf({ amount, invocation_id: invocationId }),
    now,
  );
  logEvent('credits_release', { userId, invocationId, payload: { amount } });
  return { replayed: false, amount };
}

export function reserve(args) {
  return tx(() => reserveTx(args));
}

export function settle(args) {
  return tx(() => settleTx(args));
}

export function release(args) {
  return tx(() => releaseTx(args));
}

export function grantTx({ userId, amount, reason, clientRequestId, entryType = 'grant' }) {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new HttpError(400, 'INVALID_REQUEST', '调账金额必须是非零整数，正数为增加，负数为扣减');
  }
  const idempotencyKey = `grant:${clientRequestId}`;
  const fingerprint = fingerprintOf({ userId, amount, reason, entryType });
  const existing = findEntry(idempotencyKey);
  if (existing) {
    return { replayed: true, amount: existing.amount, entry: assertReplayOrConflict(existing, fingerprint) };
  }
  const account = get('SELECT * FROM credit_accounts WHERE user_id = ?', userId);
  if (!account) {
    throw new HttpError(404, 'NOT_FOUND', '用户积分账户不存在');
  }
  const positive = Math.abs(amount);
  if (amount > 0) {
    run(
      'UPDATE credit_accounts SET available_credits = available_credits + ?, updated_at = ? WHERE user_id = ?',
      positive,
      nowIso(),
      userId,
    );
  } else {
    if (account.available_credits < positive) {
      throw new HttpError(409, 'INSUFFICIENT_CREDITS', '可用积分不足以扣减本次调账金额');
    }
    run(
      'UPDATE credit_accounts SET available_credits = available_credits - ?, updated_at = ? WHERE user_id = ?',
      positive,
      nowIso(),
      userId,
    );
  }
  const rowType = amount > 0 ? (entryType === 'topup' ? 'topup' : 'grant') : 'deduct';
  run(
    'INSERT INTO ledger_entries (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)',
    randomUUID(),
    userId,
    rowType,
    positive,
    idempotencyKey,
    fingerprint,
    reason || 'admin_adjust',
    nowIso(),
  );
  logEvent('credits_grant', { userId, payload: { amount, reason, client_request_id: clientRequestId } });
  return { replayed: false, amount };
}

export function grant(args) {
  return tx(() => grantTx(args));
}

export function ledgerForUser(userId, limit = 100) {
  return all('SELECT * FROM ledger_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', userId, limit).map(
    (row) => ({
      entry_id: row.entry_id,
      invocation_id: row.invocation_id,
      entry_type: row.entry_type,
      amount: row.amount,
      source: row.source,
      created_at: row.created_at,
    }),
  );
}

export function ledgerSummary() {
  const accounts = get(
    'SELECT COALESCE(SUM(available_credits), 0) AS available, COALESCE(SUM(frozen_credits), 0) AS frozen FROM credit_accounts',
  );
  const consumed = get("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE entry_type = 'settle'");
  const granted = get(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE entry_type IN ('grant','topup')",
  );
  return { available: accounts.available, frozen: accounts.frozen, consumed: consumed.total, granted: granted.total };
}
