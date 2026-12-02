import { randomUUID } from 'node:crypto';
import { get, all, run } from '../db.js';
import { notFound, nowIso, unprocessable } from '../lib/http.js';

export function parseSnapshotRow(row) {
  if (!row) return null;
  return {
    snapshot_id: row.snapshot_id,
    session_id: row.session_id,
    stage: row.stage,
    payload: JSON.parse(row.stage_payload || '{}'),
    input_assets: JSON.parse(row.input_assets || '[]'),
    output_assets: JSON.parse(row.output_assets || '[]'),
    confirmed: Boolean(row.confirmed),
    model_invocation_ids: JSON.parse(row.model_invocation_ids || '[]'),
    credits_reserved: row.credits_reserved,
    credits_settled: row.credits_settled,
    prompt_version: row.prompt_version,
    risk_flags: JSON.parse(row.risk_flags || '[]'),
    created_at: row.created_at,
  };
}

export function getSession(sessionId) {
  return get('SELECT * FROM production_sessions WHERE session_id = ?', sessionId);
}

export function getOwnedSession(userId, sessionId) {
  const session = getSession(sessionId);
  if (!session || session.user_id !== userId) {
    throw notFound('制作任务不存在');
  }
  return session;
}

export function latestSnapshot(sessionId, stage, confirmed = null) {
  if (confirmed === null) {
    return parseSnapshotRow(
      get(
        'SELECT * FROM stage_snapshots WHERE session_id = ? AND stage = ? ORDER BY created_at DESC LIMIT 1',
        sessionId,
        stage,
      ),
    );
  }
  return parseSnapshotRow(
    get(
      'SELECT * FROM stage_snapshots WHERE session_id = ? AND stage = ? AND confirmed = ? ORDER BY created_at DESC LIMIT 1',
      sessionId,
      stage,
      confirmed ? 1 : 0,
    ),
  );
}

export function getConfirmedSnapshot(sessionId, stage) {
  const snapshot = latestSnapshot(sessionId, stage, true);
  if (!snapshot) {
    throw unprocessable('SNAPSHOT_NOT_CONFIRMED', `请先完成并确认 ${stage} 阶段`, '返回上一步完成确认');
  }
  return snapshot;
}

export function listSnapshots(sessionId) {
  return all('SELECT * FROM stage_snapshots WHERE session_id = ? ORDER BY created_at ASC', sessionId).map(
    parseSnapshotRow,
  );
}

export function insertSnapshot({
  sessionId,
  userId,
  stage,
  payload,
  inputAssets = [],
  outputAssets = [],
  confirmed = false,
  modelInvocationIds = [],
  creditsReserved = 0,
  creditsSettled = 0,
  promptVersion = null,
  riskFlags = [],
}) {
  const snapshotId = randomUUID();
  run(
    `INSERT INTO stage_snapshots
     (snapshot_id, session_id, user_id, stage, stage_payload, input_assets, output_assets, confirmed, model_invocation_ids, credits_reserved, credits_settled, prompt_version, risk_flags, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    snapshotId,
    sessionId,
    userId,
    stage,
    JSON.stringify(payload),
    JSON.stringify(inputAssets),
    JSON.stringify(outputAssets),
    confirmed ? 1 : 0,
    JSON.stringify(modelInvocationIds),
    creditsReserved,
    creditsSettled,
    promptVersion,
    JSON.stringify(riskFlags),
    nowIso(),
  );
  return snapshotId;
}

export function updateSnapshotConfirmed(snapshotId, { riskFlags = null, payloadPatch = null } = {}) {
  if (payloadPatch) {
    const row = get('SELECT stage_payload FROM stage_snapshots WHERE snapshot_id = ?', snapshotId);
    if (row) {
      const payload = { ...JSON.parse(row.stage_payload || '{}'), ...payloadPatch };
      run('UPDATE stage_snapshots SET confirmed = 1, stage_payload = ? WHERE snapshot_id = ?', JSON.stringify(payload), snapshotId);
      if (riskFlags !== null) {
        run('UPDATE stage_snapshots SET risk_flags = ? WHERE snapshot_id = ?', JSON.stringify(riskFlags), snapshotId);
      }
      return;
    }
  }
  if (riskFlags !== null) {
    run(
      'UPDATE stage_snapshots SET confirmed = 1, risk_flags = ? WHERE snapshot_id = ?',
      JSON.stringify(riskFlags),
      snapshotId,
    );
  } else {
    run('UPDATE stage_snapshots SET confirmed = 1 WHERE snapshot_id = ?', snapshotId);
  }
}

export function setSessionStage(sessionId, stage, extra = {}) {
  const fields = ['current_stage = ?', 'updated_at = ?'];
  const params = [stage, nowIso()];
  if (extra.styleId !== undefined) {
    fields.push('style_id = ?');
    params.push(extra.styleId);
  }
  if (extra.resolution !== undefined) {
    fields.push('resolution = ?');
    params.push(extra.resolution);
  }
  if (extra.sessionStatus !== undefined) {
    fields.push('session_status = ?');
    params.push(extra.sessionStatus);
  }
  params.push(sessionId);
  run(`UPDATE production_sessions SET ${fields.join(', ')} WHERE session_id = ?`, ...params);
}

export function sessionsForUser(userId, limit = 20) {
  const rows = all(
    'SELECT * FROM production_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    userId,
    limit,
  );
  return rows.map((session) => {
    const latest = all(
      'SELECT stage, stage_payload, created_at FROM stage_snapshots WHERE session_id = ? ORDER BY created_at DESC LIMIT 6',
      session.session_id,
    );
    let productName = '';
    for (const item of latest) {
      if (item.stage === 'S4') {
        try {
          productName = JSON.parse(item.stage_payload).product_info?.product_name || '';
        } catch {
          productName = '';
        }
        if (productName) break;
      }
    }
    return {
      session_id: session.session_id,
      current_stage: session.current_stage,
      session_status: session.session_status,
      style_id: session.style_id,
      resolution: session.resolution,
      source_asset_id: session.source_asset_id,
      product_name: productName,
      created_at: session.created_at,
      updated_at: session.updated_at,
    };
  });
}
