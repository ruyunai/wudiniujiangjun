import { randomUUID } from 'node:crypto';
import { get, all, run } from '../db.js';
import { sha256Hex } from '../lib/crypto.js';
import { badRequest, conflict, HttpError, nowIso } from '../lib/http.js';
import { logEvent } from './events.js';

export const PROMPT_STAGES = ['S1_SEMANTIC', 'S2_IMAGE', 'S3_IMAGE', 'S4_FILL', 'S6_VIDEO'];

export function listPrompts() {
  return all('SELECT * FROM prompt_versions ORDER BY stage, version DESC');
}

export function getPromptById(promptId) {
  return get('SELECT * FROM prompt_versions WHERE prompt_id = ?', promptId);
}

export function createPromptVersion({ stage, content, notes = '' }, adminUserId) {
  if (!PROMPT_STAGES.includes(stage)) {
    throw badRequest('未知的提示词阶段');
  }
  if (typeof content !== 'string' || content.trim().length < 10 || content.length > 20000) {
    throw badRequest('提示词内容长度需要在 10-20000 字符之间');
  }
  const max = get('SELECT COALESCE(MAX(version), 0) AS version FROM prompt_versions WHERE stage = ?', stage);
  const version = max.version + 1;
  const promptId = randomUUID();
  const now = nowIso();
  run(
    'INSERT INTO prompt_versions (prompt_id, stage, version, content, active, traffic_percent, notes, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)',
    promptId,
    stage,
    version,
    content,
    notes,
    now,
    now,
  );
  logEvent('prompt_created', { userId: adminUserId, payload: { stage, version } });
  return getPromptById(promptId);
}

export function updatePrompt(promptId, patch, adminUserId) {
  const prompt = getPromptById(promptId);
  if (!prompt) {
    throw new HttpError(404, 'NOT_FOUND', '提示词版本不存在');
  }
  const now = nowIso();
  if (patch.content !== undefined) {
    if (typeof patch.content !== 'string' || patch.content.trim().length < 10 || patch.content.length > 20000) {
      throw badRequest('提示词内容长度需要在 10-20000 字符之间');
    }
    run('UPDATE prompt_versions SET content = ?, updated_at = ? WHERE prompt_id = ?', patch.content, now, promptId);
    logEvent('prompt_content_updated', { userId: adminUserId, payload: { prompt_id: promptId, stage: prompt.stage } });
  }
  if (patch.activate === true) {
    run('UPDATE prompt_versions SET active = 0, traffic_percent = 0 WHERE stage = ?', prompt.stage);
    run(
      'UPDATE prompt_versions SET active = 1, traffic_percent = 0, updated_at = ? WHERE prompt_id = ?',
      now,
      promptId,
    );
    logEvent('prompt_activated', {
      userId: adminUserId,
      payload: { stage: prompt.stage, version: prompt.version },
    });
  }
  if (patch.traffic_percent !== undefined) {
    const percent = Number(patch.traffic_percent);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      throw badRequest('灰度比例必须是 0-100 的整数');
    }
    if (percent === 0) {
      run(
        'UPDATE prompt_versions SET traffic_percent = 0, updated_at = ? WHERE prompt_id = ?',
        now,
        promptId,
      );
    } else {
      const base = get(
        'SELECT prompt_id FROM prompt_versions WHERE stage = ? AND active = 1 AND traffic_percent = 0 AND prompt_id != ? LIMIT 1',
        prompt.stage,
        promptId,
      );
      if (!base) {
        throw conflict(
          'PROMPT_NEEDS_BASE',
          '该阶段还没有正式在用的版本。请先把一个版本设为正式上线，再给其他版本设置灰度比例。',
        );
      }
      run(
        'UPDATE prompt_versions SET traffic_percent = 0 WHERE stage = ? AND prompt_id != ?',
        prompt.stage,
        promptId,
      );
      run(
        'UPDATE prompt_versions SET active = 1, traffic_percent = ?, updated_at = ? WHERE prompt_id = ?',
        percent,
        now,
        promptId,
      );
    }
    logEvent('prompt_traffic_updated', {
      userId: adminUserId,
      payload: { stage: prompt.stage, version: prompt.version, traffic_percent: percent },
    });
  }
  if (patch.active === false) {
    const others = get(
      'SELECT COUNT(*) AS count FROM prompt_versions WHERE stage = ? AND active = 1 AND prompt_id != ?',
      prompt.stage,
      promptId,
    );
    if (others.count === 0 && prompt.active === 1) {
      throw conflict('PROMPT_REQUIRES_ACTIVE', '该阶段至少要保留一个启用中的版本');
    }
    run('UPDATE prompt_versions SET active = 0, traffic_percent = 0, updated_at = ? WHERE prompt_id = ?', now, promptId);
  }
  return getPromptById(promptId);
}

export function selectPrompt(stage, sessionId) {
  const versions = all('SELECT * FROM prompt_versions WHERE stage = ? AND active = 1 ORDER BY version DESC', stage);
  if (!versions.length) {
    throw new HttpError(500, 'PROMPT_NOT_CONFIGURED', `阶段 ${stage} 没有启用中的提示词版本`);
  }
  const base = versions.find((item) => item.traffic_percent === 0);
  const experiment = versions.find((item) => item.traffic_percent > 0);
  if (experiment) {
    const bucket = parseInt(sha256Hex(`${sessionId}:${stage}`).slice(0, 8), 16) % 100;
    if (bucket < experiment.traffic_percent) {
      return experiment;
    }
  }
  if (!base) {
    throw new HttpError(500, 'PROMPT_NOT_CONFIGURED', `阶段 ${stage} 缺少正式版本，灰度版本无法生效`);
  }
  return base;
}

export function renderTemplate(content, variables) {
  let result = String(content);
  for (const [key, value] of Object.entries(variables)) {
    result = result.split(`{{${key}}}`).join(String(value));
  }
  return result;
}

export function promptStats(stage) {
  const rows = all(
    'SELECT prompt_version, status, started_at, finished_at FROM model_invocations WHERE stage = ? AND prompt_version IS NOT NULL',
    stage,
  );
  const stats = new Map();
  for (const row of rows) {
    if (!stats.has(row.prompt_version)) {
      stats.set(row.prompt_version, { prompt_version: row.prompt_version, total: 0, succeeded: 0, failed: 0, latency_ms_sum: 0, latency_samples: 0 });
    }
    const item = stats.get(row.prompt_version);
    item.total += 1;
    if (row.status === 'succeeded') item.succeeded += 1;
    if (row.status === 'failed') item.failed += 1;
    if (row.started_at && row.finished_at) {
      item.latency_ms_sum += new Date(row.finished_at).getTime() - new Date(row.started_at).getTime();
      item.latency_samples += 1;
    }
  }
  return [...stats.values()].map((item) => ({
    prompt_version: item.prompt_version,
    total: item.total,
    succeeded: item.succeeded,
    failed: item.failed,
    success_rate: item.total ? Number(((item.succeeded / item.total) * 100).toFixed(1)) : 0,
    avg_latency_ms: item.latency_samples ? Math.round(item.latency_ms_sum / item.latency_samples) : null,
  }));
}
