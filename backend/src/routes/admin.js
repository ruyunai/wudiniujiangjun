import express from 'express';
import { get, all, run } from '../db.js';
import { nowIso, badRequest, HttpError } from '../lib/http.js';
import { requireAuth, requireAdmin } from '../middleware.js';
import { dashboard, adminInvocations } from '../services/metrics.js';
import { listAlerts, ackAlert } from '../services/alerts.js';
import {
  listLines,
  getLine,
  createLine,
  updateLine,
  setLineKey,
  linePublic,
  clearLineCooldown,
} from '../services/providers.js';
import { probeLine } from '../services/modelClient.js';
import { decryptSecret } from '../lib/crypto.js';
import {
  listPrompts,
  getPromptById,
  createPromptVersion,
  updatePrompt,
  promptStats,
  renderTemplate,
  PROMPT_STAGES,
} from '../services/prompts.js';
import { grant, ledgerForUser } from '../services/credits.js';
import { listBackups, createBackup } from '../services/backup.js';
import { allSettings, setSetting } from '../services/settings.js';
import { runReconciliation, reconciliationSummary } from '../services/reconcile.js';
import { recentEvents, logEvent } from '../services/events.js';
import { SETTINGS_DEFAULTS } from '../defaults.js';
import { listCloudDeliveries } from '../services/cloudSync.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

function validateSettingValue(key, value) {
  const fallback = SETTINGS_DEFAULTS[key];
  if (fallback === undefined) {
    throw badRequest(`未知设置项 ${key}`);
  }
  if (typeof fallback === 'boolean') {
    if (typeof value !== 'boolean') throw badRequest(`${key} 必须是布尔值`);
    return value;
  }
  if (typeof fallback === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest(`${key} 必须是数字`);
    if (value < 0) throw badRequest(`${key} 不能为负数`);
    return value;
  }
  if (typeof fallback === 'string') {
    if (typeof value !== 'string' || value.length > 100) throw badRequest(`${key} 必须是字符串`);
    if (key.endsWith('_time') && !/^\d{2}:\d{2}$/.test(value)) {
      throw badRequest(`${key} 时间格式必须是 HH:MM`);
    }
    return value;
  }
  if (Array.isArray(fallback)) {
    if (!Array.isArray(value) || value.length > 10) throw badRequest(`${key} 必须是数组`);
    if (key === 'video_segment_durations') {
      const numbers = value.map(Number);
      if (numbers.some((item) => !Number.isInteger(item) || item < 5 || item > 15)) {
        throw badRequest('分镜时长必须是 5-15 秒的整数');
      }
      const sum = numbers.reduce((total, item) => total + item, 0);
      if (sum !== 30) {
        throw badRequest('分镜时长之和必须是 30 秒');
      }
      return numbers;
    }
    if (key === 's5_resolutions') {
      if (value.some((item) => !['480p', '768p'].includes(item))) {
        throw badRequest('分辨率只支持 480p / 768p');
      }
      return value;
    }
    if (value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 50)) {
      throw badRequest(`${key} 数组元素必须是不超过 50 字的文本`);
    }
    return value.map((item) => item.trim());
  }
  throw badRequest(`设置项 ${key} 类型不受支持`);
}

router.get('/dashboard', (req, res) => {
  res.json(dashboard());
});

router.get('/alerts', (req, res) => {
  res.json({ alerts: listAlerts({ status: req.query.status || 'open', limit: Number(req.query.limit) || 100 }) });
});

router.post('/alerts/:alertId/ack', (req, res) => {
  res.json({ alert: ackAlert(req.params.alertId) });
});

router.get('/providers', (req, res) => {
  res.json({ lines: listLines(req.query.capability || null) });
});

router.post('/providers', (req, res) => {
  const line = createLine({
    name: req.body?.name,
    capability: req.body?.capability,
    provider: req.body?.provider,
    baseUrl: req.body?.base_url,
    modelId: req.body?.model_id,
    priority: Number(req.body?.priority),
    config: req.body?.config || {},
  });
  if (req.body?.api_key) {
    setLineKey(line.line_id, req.body.api_key);
  }
  logEvent('admin_provider_created', { userId: req.user.user_id, payload: { line_id: line.line_id } });
  res.status(201).json({ line: linePublic(getLine(line.line_id)) });
});

router.patch('/providers/:lineId', (req, res) => {
  const line = updateLine(req.params.lineId, req.body || {});
  logEvent('admin_provider_updated', { userId: req.user.user_id, payload: { line_id: req.params.lineId } });
  res.json({ line });
});

router.post('/providers/:lineId/key', (req, res) => {
  const line = setLineKey(req.params.lineId, req.body?.api_key);
  logEvent('admin_provider_key_set', { userId: req.user.user_id, payload: { line_id: req.params.lineId } });
  res.json({ line });
});

router.post('/providers/:lineId/cooldown-reset', (req, res) => {
  res.json({ line: clearLineCooldown(req.params.lineId) });
});

router.post('/providers/:lineId/test', async (req, res) => {
  const line = getLine(req.params.lineId);
  if (!line) {
    throw new HttpError(404, 'NOT_FOUND', '线路不存在');
  }
  if (!line.api_key_cipher) {
    res.json({ ok: false, detail: '该线路还没有配置 API Key' });
    return;
  }
  try {
    const result = await probeLine(line, decryptSecret(line.api_key_cipher));
    run(
      'UPDATE provider_lines SET last_probe_at = ?, last_probe_ok = 1, last_error = NULL, updated_at = ? WHERE line_id = ?',
      nowIso(),
      nowIso(),
      line.line_id,
    );
    res.json({ ok: true, detail: result.detail });
  } catch (error) {
    run(
      'UPDATE provider_lines SET last_probe_at = ?, last_probe_ok = 0, last_error = ?, updated_at = ? WHERE line_id = ?',
      nowIso(),
      String(error.message).slice(0, 500),
      nowIso(),
      line.line_id,
    );
    res.json({ ok: false, detail: String(error.message).slice(0, 500) });
  }
});

router.get('/prompts', (req, res) => {
  res.json({ prompts: listPrompts(), stages: PROMPT_STAGES });
});

router.post('/prompts', (req, res) => {
  const prompt = createPromptVersion(
    { stage: req.body?.stage, content: req.body?.content, notes: req.body?.notes || '' },
    req.user.user_id,
  );
  res.status(201).json({ prompt });
});

router.patch('/prompts/:promptId', (req, res) => {
  const prompt = updatePrompt(req.params.promptId, req.body || {}, req.user.user_id);
  res.json({ prompt });
});

router.get('/prompts/stats', (req, res) => {
  const stage = String(req.query.stage || '');
  if (!PROMPT_STAGES.includes(stage)) {
    throw badRequest('未知的提示词阶段');
  }
  res.json({ stats: promptStats(stage) });
});

router.get('/users', (req, res) => {
  const query = String(req.query.query || '').trim();
  const like = `%${query}%`;
  const rows = all(
    `SELECT u.user_id, u.username, u.display_name, u.role, u.status, u.created_at,
            c.available_credits, c.frozen_credits,
            (SELECT COUNT(*) FROM production_sessions s WHERE s.user_id = u.user_id) AS session_count
     FROM users u LEFT JOIN credit_accounts c ON c.user_id = u.user_id
     WHERE u.username LIKE ? OR u.display_name LIKE ?
     ORDER BY u.created_at DESC LIMIT 100`,
    like,
    like,
  );
  res.json({ users: rows });
});

router.patch('/users/:userId', (req, res) => {
  const target = get('SELECT * FROM users WHERE user_id = ?', req.params.userId);
  if (!target) {
    throw new HttpError(404, 'NOT_FOUND', '用户不存在');
  }
  const status = req.body?.status;
  if (!['active', 'disabled'].includes(status)) {
    throw badRequest('状态只能是 active 或 disabled');
  }
  if (target.user_id === req.user.user_id && status === 'disabled') {
    throw badRequest('不能禁用当前登录的管理员账号');
  }
  if (target.role === 'admin' && status === 'disabled') {
    const admins = get("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'");
    if (admins.count <= 1) {
      throw badRequest('至少需要保留一个启用中的管理员');
    }
  }
  run('UPDATE users SET status = ?, updated_at = ? WHERE user_id = ?', status, nowIso(), target.user_id);
  logEvent('admin_user_status', {
    userId: req.user.user_id,
    payload: { target_user_id: target.user_id, status },
  });
  res.json({ ok: true });
});

router.post('/credits/adjust', (req, res) => {
  const { user_id, amount, reason, client_request_id } = req.body || {};
  if (!user_id || !reason || !client_request_id) {
    throw badRequest('user_id、reason、client_request_id 为必填项');
  }
  const result = grant({
    userId: String(user_id),
    amount: Number(amount),
    reason: String(reason).slice(0, 200),
    clientRequestId: String(client_request_id),
  });
  logEvent('admin_credits_adjust', {
    userId: req.user.user_id,
    payload: { target_user_id: user_id, amount: Number(amount), reason },
  });
  res.json(result);
});

router.get('/ledger', (req, res) => {
  const userId = String(req.query.user_id || '');
  if (!userId) {
    throw badRequest('缺少 user_id');
  }
  res.json({ entries: ledgerForUser(userId, Number(req.query.limit) || 100) });
});

router.get('/backups', (req, res) => {
  res.json({ backups: listBackups() });
});

router.post('/backups', async (req, res) => {
  const result = await createBackup({ kind: 'manual' });
  logEvent('admin_backup_created', { userId: req.user.user_id, payload: result });
  res.status(201).json(result);
});

router.get('/settings', (req, res) => {
  res.json({ settings: allSettings() });
});

router.patch('/settings', (req, res) => {
  const entries = req.body?.entries;
  if (!entries || typeof entries !== 'object') {
    throw badRequest('请提交要修改的设置项');
  }
  const updated = [];
  for (const [key, raw] of Object.entries(entries)) {
    const value = validateSettingValue(key, raw);
    setSetting(key, value);
    updated.push(key);
  }
  logEvent('admin_settings_updated', { userId: req.user.user_id, payload: { keys: updated } });
  res.json({ ok: true, updated });
});

router.get('/styles', (req, res) => {
  const styles = all('SELECT * FROM styles ORDER BY rowid ASC').map((row) => ({
    style_id: row.style_id,
    name: row.name,
    description: row.description,
    enabled: Boolean(row.enabled),
    config: JSON.parse(row.config || '{}'),
  }));
  res.json({ styles });
});

router.get('/styles/:styleId/preview', (req, res) => {
  const style = get('SELECT * FROM styles WHERE style_id = ?', req.params.styleId);
  if (!style) {
    throw new HttpError(404, 'NOT_FOUND', '风格不存在');
  }
  const config = JSON.parse(style.config || '{}');
  const prompt = get(
    "SELECT * FROM prompt_versions WHERE stage = 'S6_VIDEO' AND active = 1 ORDER BY traffic_percent ASC, version DESC LIMIT 1",
  );
  if (!prompt) {
    throw new HttpError(409, 'PROMPT_NOT_CONFIGURED', 'S6 提示词还没有启用中的版本');
  }
  const sampleProduct = {
    product_name: '示例便携保温杯',
    material: '不锈钢',
    core_function: '保温保冷',
    target_audience: '通勤人群',
    forbidden_claims: ['治疗疾病', '永久保温'],
  };
  const segments =
    Array.isArray(config.segments) && config.segments.length
      ? config.segments
      : [{ focus: '产品展示' }, { focus: '产品细节' }];
  const previews = segments.map((segment, index) => ({
    segment_index: index,
    prompt: renderTemplate(prompt.content, {
      duration: '15',
      product_info_json: JSON.stringify(sampleProduct),
      style_name: style.name,
      camera: config.camera || '',
      lighting: config.lighting || '',
      subtitle: config.subtitle || '',
      focus: segment.focus || '产品展示',
      forbidden_claims: sampleProduct.forbidden_claims.join('；'),
    }),
  }));
  res.json({
    style: { style_id: style.style_id, name: style.name, description: style.description },
    prompt_version: `v${prompt.version}`,
    previews,
  });
});

router.patch('/styles/:styleId', (req, res) => {
  const style = get('SELECT * FROM styles WHERE style_id = ?', req.params.styleId);
  if (!style) {
    throw new HttpError(404, 'NOT_FOUND', '风格不存在');
  }
  const name = req.body?.name !== undefined ? String(req.body.name).slice(0, 50) : style.name;
  const description =
    req.body?.description !== undefined ? String(req.body.description).slice(0, 200) : style.description;
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : style.enabled;
  let config = style.config;
  if (req.body?.config !== undefined) {
    if (typeof req.body.config !== 'object' || Array.isArray(req.body.config)) {
      throw badRequest('风格配置必须是对象');
    }
    config = JSON.stringify(req.body.config);
  }
  run(
    'UPDATE styles SET name = ?, description = ?, config = ?, enabled = ?, updated_at = ? WHERE style_id = ?',
    name,
    description,
    config,
    enabled,
    nowIso(),
    req.params.styleId,
  );
  logEvent('admin_style_updated', { userId: req.user.user_id, payload: { style_id: req.params.styleId } });
  res.json({ ok: true });
});

router.get('/invocations', (req, res) => {
  res.json({
    invocations: adminInvocations({
      status: req.query.status || null,
      stage: req.query.stage || null,
      limit: req.query.limit,
    }),
  });
});

router.post('/reconciliation/run', (req, res) => {
  res.json(runReconciliation({ trigger: 'admin' }));
});

router.get('/reconciliation', (req, res) => {
  res.json(reconciliationSummary());
});

router.get('/audit', (req, res) => {
  res.json({ events: recentEvents(Math.min(Number(req.query.limit) || 100, 300), req.query.type || null) });
});

// 云服务：读取同步到云端的交付记录（对账与连通性验证）
router.get('/cloud/deliveries', async (req, res) => {
  try {
    const deliveries = await listCloudDeliveries(req.query.limit);
    res.json({ ok: true, source: 'workbuddy-cloud', deliveries });
  } catch (error) {
    res.status(502).json({ code: 'CLOUD_READ_FAILED', message: String(error?.message || '云端读取失败').slice(0, 300) });
  }
});

export default router;
