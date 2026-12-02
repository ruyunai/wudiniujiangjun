import { randomUUID } from 'node:crypto';
import { get, all, run } from '../db.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { badRequest, HttpError, nowIso, sleep } from '../lib/http.js';
import { getSetting } from './settings.js';
import { createAlert } from './alerts.js';
import { logEvent } from './events.js';

const CAPABILITIES = ['vision', 'image_edit', 'video'];
const ADAPTERS_BY_CAPABILITY = {
  image_edit: ['siliconflow', 'minimax'],
  video: ['siliconflow'],
};

export function listLines(capability = null) {
  const rows = capability
    ? all('SELECT * FROM provider_lines WHERE capability = ? ORDER BY priority ASC, created_at ASC', capability)
    : all('SELECT * FROM provider_lines ORDER BY capability ASC, priority ASC, created_at ASC');
  return rows.map(linePublic);
}

export function linePublic(row) {
  return {
    line_id: row.line_id,
    name: row.name,
    capability: row.capability,
    provider: row.provider,
    base_url: row.base_url,
    model_id: row.model_id,
    priority: row.priority,
    enabled: Boolean(row.enabled),
    key_configured: Boolean(row.api_key_cipher),
    key_updated_at: row.key_updated_at,
    last_probe_at: row.last_probe_at,
    last_probe_ok: row.last_probe_ok === null ? null : Boolean(row.last_probe_ok),
    last_error: row.last_error,
    consecutive_failures: row.consecutive_failures,
    cooldown_until: row.cooldown_until,
    created_at: row.created_at,
    updated_at: row.updated_at,
    config: JSON.parse(row.config || '{}'),
  };
}

export function getLine(lineId) {
  return get('SELECT * FROM provider_lines WHERE line_id = ?', lineId);
}

export function createLine({ name, capability, provider, baseUrl, modelId, priority, config }) {
  if (!CAPABILITIES.includes(capability)) {
    throw badRequest('线路能力必须是 vision、image_edit 或 video');
  }
  const adapter = String(provider || '').trim();
  if (!adapter || adapter.length > 50) {
    throw badRequest('线路协议不能为空');
  }
  if (capability !== 'vision') {
    const allowed = ADAPTERS_BY_CAPABILITY[capability] || [];
    if (!allowed.includes(adapter)) {
      throw badRequest(
        `${capability === 'image_edit' ? '图片编辑' : '视频生成'}目前只支持 ${allowed.join('、')} 协议；其他厂商请确认它兼容其中一种协议`,
      );
    }
  }
  if (typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw badRequest('线路名称长度不合法');
  }
  if (typeof baseUrl !== 'string' || !/^https?:\/\//.test(baseUrl)) {
    throw badRequest('接口地址必须以 http:// 或 https:// 开头');
  }
  if (typeof modelId !== 'string' || !modelId.trim() || modelId.length > 200) {
    throw badRequest('模型标识长度不合法');
  }
  const id = randomUUID();
  const now = nowIso();
  run(
    `INSERT INTO provider_lines (line_id, name, capability, provider, base_url, model_id, priority, enabled, created_at, updated_at, config)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    id,
    name.trim(),
    capability,
    adapter,
    baseUrl.replace(/\/$/, ''),
    modelId.trim(),
    Number.isInteger(priority) ? priority : 50,
    now,
    now,
    JSON.stringify(config || {}),
  );
  return linePublic(getLine(id));
}

export function updateLine(lineId, patch) {
  const line = getLine(lineId);
  if (!line) {
    throw new HttpError(404, 'NOT_FOUND', '线路不存在');
  }
  const fields = [];
  const params = [];
  if (patch.name !== undefined) {
    fields.push('name = ?');
    params.push(String(patch.name).trim().slice(0, 100));
  }
  if (patch.base_url !== undefined) {
    if (!/^https?:\/\//.test(String(patch.base_url))) throw badRequest('接口地址格式不正确');
    fields.push('base_url = ?');
    params.push(String(patch.base_url).replace(/\/$/, ''));
  }
  if (patch.model_id !== undefined) {
    fields.push('model_id = ?');
    params.push(String(patch.model_id).trim().slice(0, 200));
  }
  if (patch.priority !== undefined) {
    fields.push('priority = ?');
    params.push(Number(patch.priority) || 50);
  }
  if (patch.enabled !== undefined) {
    fields.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.config !== undefined) {
    fields.push('config = ?');
    params.push(JSON.stringify(patch.config || {}));
  }
  if (!fields.length) {
    return linePublic(line);
  }
  fields.push('updated_at = ?');
  params.push(nowIso(), lineId);
  run(`UPDATE provider_lines SET ${fields.join(', ')} WHERE line_id = ?`, ...params);
  logEvent('provider_line_updated', { payload: { line_id: lineId, patch: { ...patch, config: undefined } } });
  return linePublic(getLine(lineId));
}

export function setLineKey(lineId, apiKey) {
  const line = getLine(lineId);
  if (!line) {
    throw new HttpError(404, 'NOT_FOUND', '线路不存在');
  }
  const key = String(apiKey || '').trim();
  if (key.length < 8 || key.length > 500 || /\s/.test(key)) {
    throw badRequest('API Key 格式不正确');
  }
  run(
    'UPDATE provider_lines SET api_key_cipher = ?, key_updated_at = ?, consecutive_failures = 0, cooldown_until = NULL, updated_at = ? WHERE line_id = ?',
    encryptSecret(key),
    nowIso(),
    nowIso(),
    lineId,
  );
  logEvent('provider_line_key_updated', { payload: { line_id: lineId } });
  return linePublic(getLine(lineId));
}

export function clearLineCooldown(lineId) {
  run(
    'UPDATE provider_lines SET consecutive_failures = 0, cooldown_until = NULL, last_error = NULL, updated_at = ? WHERE line_id = ?',
    nowIso(),
    lineId,
  );
  return linePublic(getLine(lineId));
}

export function eligibleLines(capability) {
  const rows = all(
    'SELECT * FROM provider_lines WHERE capability = ? AND enabled = 1 ORDER BY priority ASC, created_at ASC',
    capability,
  );
  return rows.filter((row) => {
    if (row.cooldown_until && row.cooldown_until > nowIso()) return false;
    return true;
  });
}

function recordSuccess(line) {
  const hadFailures = line.consecutive_failures > 0 || line.cooldown_until;
  run(
    'UPDATE provider_lines SET consecutive_failures = 0, cooldown_until = NULL, last_error = NULL, last_probe_at = ?, last_probe_ok = 1, updated_at = ? WHERE line_id = ?',
    nowIso(),
    nowIso(),
    line.line_id,
  );
  if (hadFailures) {
    createAlert({
      level: 'info',
      code: 'PROVIDER_LINE_RECOVERED',
      title: `线路恢复：${line.name}`,
      detail: '该线路已恢复正常，后续请求会按优先级重新使用这条线路。',
      meta: { line_id: line.line_id },
    });
  }
}

function recordFailure(line, error) {
  const threshold = Number(getSetting('line_failures_to_switch')) || 2;
  const cooldownMinutes = Number(getSetting('line_cooldown_minutes')) || 10;
  const failures = line.consecutive_failures + 1;
  let cooldownUntil = line.cooldown_until;
  const shouldCooldown = failures >= threshold || error.kind === 'auth';
  if (shouldCooldown) {
    cooldownUntil = new Date(Date.now() + cooldownMinutes * 60 * 1000).toISOString();
    createAlert({
      level: 'error',
      code: 'PROVIDER_LINE_DOWN',
      title: `线路故障：${line.name}`,
      detail: `${error.kind === 'auth' ? 'API Key 鉴权失败' : `连续失败 ${failures} 次`}（${error.kind || 'error'}：${String(error.message).slice(0, 300)}）。已自动切换到备用线路，该线路 ${cooldownMinutes} 分钟后重试。`,
      meta: { line_id: line.line_id, capability: line.capability },
    });
  }
  run(
    'UPDATE provider_lines SET consecutive_failures = ?, cooldown_until = ?, last_error = ?, last_probe_at = ?, last_probe_ok = 0, updated_at = ? WHERE line_id = ?',
    failures,
    cooldownUntil,
    String(error.message).slice(0, 500),
    nowIso(),
    nowIso(),
    line.line_id,
  );
}

export async function runWithLines(capability, callFn) {
  const lines = eligibleLines(capability);
  if (!lines.length) {
    throw new HttpError(503, 'NO_MODEL_LINE', '当前能力没有可用线路，请到管理后台检查模型线路配置');
  }
  const retryDelayMs = (Number(getSetting('retry_delay_seconds')) || 5) * 1000;
  const retriesPerLine = Number(getSetting('call_retries_per_line')) || 0;
  let lastError = null;
  for (const line of lines) {
    const keyless = line.provider === 'workbuddy';
    if (!keyless && !line.api_key_cipher) {
      lastError = new HttpError(503, 'MODEL_LINE_NOT_CONFIGURED', `线路「${line.name}」未配置 API Key`);
      continue;
    }
    const apiKey = keyless ? '' : decryptSecret(line.api_key_cipher);
    let attempt = 0;
    while (attempt <= retriesPerLine) {
      attempt += 1;
      try {
        const result = await callFn(line, apiKey);
        recordSuccess(line);
        return { result, line };
      } catch (error) {
        error.line_id = line.line_id;
        lastError = error;
        recordFailure(line, error);
        const retryable = error.kind !== 'auth' && error.kind !== 'invalid_request';
        if (!retryable || attempt > retriesPerLine) break;
        await sleep(retryDelayMs);
      }
    }
  }
  throw lastError || new HttpError(502, 'UPSTREAM_ERROR', '所有模型线路调用失败');
}
