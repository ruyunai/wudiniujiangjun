import { randomUUID } from 'node:crypto';
import { get, all, run, tx } from '../db.js';
import { badRequest, conflict, HttpError, notFound, nowIso, unprocessable } from '../lib/http.js';
import { sha256Hex } from '../lib/crypto.js';
import { getSetting } from './settings.js';
import { getBalance, reserveTx } from './credits.js';
import { selectPrompt } from './prompts.js';
import { enqueueInvocation } from './invocationRunner.js';
import { logEvent } from './events.js';
import { analyzePhysical } from './physical.js';
import { getOwnedAsset, readAssetBuffer } from './storage.js';
import {
  getSession,
  getOwnedSession,
  latestSnapshot,
  getConfirmedSnapshot,
  insertSnapshot,
  updateSnapshotConfirmed,
  setSessionStage,
  listSnapshots,
  sessionsForUser,
} from './sessionData.js';
import { sanitizeProductInfo } from './stageExecutors.js';
import { syncDeliveryToCloud } from './cloudSync.js';

const PROMPT_STAGE = {
  S1: 'S1_SEMANTIC',
  S2: 'S2_IMAGE',
  S3: 'S3_IMAGE',
  S4: 'S4_FILL',
  S6: 'S6_VIDEO',
};

const CAPABILITY = {
  S1: 'vision',
  S2: 'image_edit',
  S3: 'image_edit',
  S4: 'vision',
  S6: 'video',
};

function stagePrice(stage, session, meta = {}) {
  if (stage === 'S1') return Number(getSetting('price_s1_semantic')) || 1;
  if (stage === 'S2') return Number(getSetting('price_s2')) || 2;
  if (stage === 'S3') return Number(getSetting('price_s3')) || 1;
  if (stage === 'S4') return Number(getSetting('price_s4')) || 1;
  if (stage === 'S6') {
    const resolution = session.resolution || getSetting('video_resolution_default') || '768p';
    const fullPrice =
      resolution === '480p'
        ? Number(getSetting('price_s6_480p')) || 30
        : Number(getSetting('price_s6_768p')) || 50;
    if (meta.mode === 'segment') {
      const durations = getSetting('video_segment_durations') || [15, 15];
      const range = meta.segment_range || { start_s: 0, end_s: 30 };
      let touched = 0;
      let cursor = 0;
      for (const duration of durations) {
        const start = cursor;
        const end = cursor + duration;
        if (end > Number(range.start_s) && start < Number(range.end_s)) {
          touched += duration;
        }
        cursor = end;
      }
      const price = Math.round((fullPrice * touched) / 30);
      return Math.max(Number(getSetting('price_s6_segment_min')) || 5, price);
    }
    return fullPrice;
  }
  throw new HttpError(500, 'INTERNAL_ERROR', `未知阶段 ${stage}`);
}

function ensureNoRunningInvocation(sessionId, stage) {
  const running = get(
    "SELECT invocation_id, status FROM model_invocations WHERE session_id = ? AND stage = ? AND status IN ('reserved','running','timeout_pending_review') ORDER BY created_at DESC LIMIT 1",
    sessionId,
    stage,
  );
  if (running) {
    throw new HttpError(409, 'INVOCATION_IN_PROGRESS', '该阶段有任务正在进行，请等待完成后再操作', '稍后刷新查看结果');
  }
}

function sanitizeScript(input) {
  if (!input || typeof input !== 'object') return null;
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) : '';
  const segments = Array.isArray(input.segments)
    ? input.segments.slice(0, 6).map((item) => ({
        visual: typeof item?.visual === 'string' ? item.visual.trim().slice(0, 500) : '',
      }))
    : [];
  if (!note && segments.every((item) => !item.visual)) return null;
  return { note, segments };
}

function startStageInvocation(session, stage, meta = {}) {
  ensureNoRunningInvocation(session.session_id, stage);
  const prompt = selectPrompt(PROMPT_STAGE[stage], session.session_id);
  const price = stagePrice(stage, session, meta);
  const invocationId = randomUUID();
  const promptVersion = `${stage}:v${prompt.version}`;
  const invocationMeta = { ...meta, prompt_id: prompt.prompt_id, prompt_version: promptVersion };
  const fingerprint = sha256Hex(
    JSON.stringify({
      session_id: session.session_id,
      stage,
      mode: meta.mode || 'default',
      segment_range: meta.segment_range || null,
      prompt_version: promptVersion,
    }),
  );
  tx(() => {
    reserveTx({
      userId: session.user_id,
      invocationId,
      amount: price,
      reason: `stage:${stage}`,
    });
    run(
      `INSERT INTO model_invocations
        (invocation_id, session_id, user_id, stage, capability, prompt_version, request_fingerprint, status, credits_amount, meta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?)`,
      invocationId,
      session.session_id,
      session.user_id,
      stage,
      CAPABILITY[stage],
      promptVersion,
      fingerprint,
      price,
      JSON.stringify(invocationMeta),
      nowIso(),
    );
  });
  logEvent('stage_run', {
    userId: session.user_id,
    sessionId: session.session_id,
    invocationId,
    payload: { stage, mode: meta.mode || 'default', price, prompt_version: promptVersion },
  });
  enqueueInvocation(invocationId);
  return { invocation_id: invocationId, status: 'reserved', credits_amount: price, prompt_version: promptVersion };
}

export async function createSession(userId, sourceAssetId) {
  const asset = getOwnedAsset(userId, sourceAssetId);
  if (!['source_image'].includes(asset.asset_type)) {
    throw badRequest('只能使用上传的产品图片创建制作任务');
  }
  const buffer = readAssetBuffer(asset);
  const physical = await analyzePhysical(buffer);
  const sessionId = randomUUID();
  const now = nowIso();
  run(
    `INSERT INTO production_sessions (session_id, user_id, current_stage, session_status, source_asset_id, physical_metrics, created_at, updated_at)
     VALUES (?, ?, 'S1', 'in_progress', ?, ?, ?, ?)`,
    sessionId,
    userId,
    asset.asset_id,
    JSON.stringify(physical.metrics),
    now,
    now,
  );
  logEvent('session_created', { userId, sessionId, payload: { source_asset_id: asset.asset_id } });
  if (!physical.passes) {
    const snapshotId = insertSnapshot({
      sessionId,
      userId,
      stage: 'S1',
      payload: {
        physical_metrics: physical.metrics,
        verdict: 'reject',
        issues: physical.issues.map((item) => item.message),
        suggestion: '请按拍摄建议调整后重新上传。',
        physical_failed: true,
      },
      inputAssets: [asset.asset_id],
      outputAssets: [],
      confirmed: false,
    });
    logEvent('stage_reject', {
      userId,
      sessionId,
      payload: { stage: 'S1', physical: true, issues: physical.issues.map((item) => item.code) },
    });
    return {
      session_id: sessionId,
      stage: 'S1',
      verdict: 'reject',
      physical_metrics: physical.metrics,
      issues: physical.issues,
      suggestion: '请按拍摄建议调整后重新上传。',
      snapshot_id: snapshotId,
      next_action: 'reupload',
    };
  }
  const balance = getBalance(userId);
  const price = Number(getSetting('price_s1_semantic')) || 1;
  if (balance.available_credits < price) {
    return {
      session_id: sessionId,
      stage: 'S1',
      verdict: 'physical_pass_insufficient_credits',
      physical_metrics: physical.metrics,
      issues: [],
      suggestion: '',
      next_action: 'topup',
    };
  }
  const session = getSession(sessionId);
  const invocation = startStageInvocation(session, 'S1');
  return {
    session_id: sessionId,
    stage: 'S1',
    verdict: 'pending_semantic',
    physical_metrics: physical.metrics,
    issues: [],
    suggestion: '',
    invocation_id: invocation.invocation_id,
    next_action: 'wait_semantic',
  };
}

export function startStageRun(user, sessionId, stage, body) {
  const session = getOwnedSession(user.user_id, sessionId);
  if (session.session_status !== 'in_progress') {
    throw new HttpError(409, 'INVALID_STAGE_TRANSITION', '该制作任务已完成或已终止');
  }
  if (stage === 'S1') {
    if (session.current_stage !== 'S1') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能重新执行质量检查');
    }
    const confirmed = latestSnapshot(sessionId, 'S1', true);
    if (confirmed) {
      throw conflict('INVALID_STAGE_TRANSITION', '质量检查已确认，不能重复执行');
    }
    if (!session.physical_metrics) {
      throw conflict('INVALID_STAGE_TRANSITION', '缺少物理指标，请重新上传图片');
    }
  } else if (stage === 'S2') {
    if (session.current_stage !== 'S2') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能执行参考图生成');
    }
    getConfirmedSnapshot(sessionId, 'S1');
    if (latestSnapshot(sessionId, 'S2')) {
      throw conflict('STAGE_ALREADY_GENERATED', '参考图已经生成，请接受结果或重新上传原图');
    }
  } else if (stage === 'S3') {
    if (session.current_stage !== 'S3') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能执行多角度图生成');
    }
    getConfirmedSnapshot(sessionId, 'S2');
  } else if (stage === 'S4') {
    if (session.current_stage !== 'S4') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能执行产品信息填写');
    }
    getConfirmedSnapshot(sessionId, 'S3');
    if (body?.mode !== 'ai_fill') {
      throw badRequest('S4 仅支持 mode=ai_fill');
    }
    const productName = String(body?.product_name || '').trim();
    if (!productName || productName.length > 100) {
      throw badRequest('AI 填写需要提供产品名称（1-100 字）');
    }
    return startStageInvocation(session, 'S4', { mode: 'ai_fill', product_name: productName });
  } else if (stage === 'S6') {
    if (session.current_stage !== 'S6') {
      throw conflict('INVALID_STAGE_TRANSITION', '请先完成风格选择');
    }
    getConfirmedSnapshot(sessionId, 'S5');
    const mode = body?.mode === 'segment' ? 'segment' : 'single';
    const script = sanitizeScript(body?.script);
    if (mode === 'segment') {
      const previous = latestSnapshot(sessionId, 'S6', false);
      if (!previous) {
        throw conflict('INVALID_STAGE_TRANSITION', '当前没有可修改的成片');
      }
      const start = Number(body?.start_s);
      const end = Number(body?.end_s);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 30 || end - start < 1) {
        throw badRequest('片段起止时间不合法');
      }
      return startStageInvocation(session, 'S6', {
        mode: 'segment',
        segment_range: { start_s: start, end_s: end },
        script: script || previous.payload.script || null,
      });
    }
    return startStageInvocation(session, 'S6', { mode: 'single', script });
  } else {
    throw badRequest(`未知阶段 ${stage}`);
  }
  return startStageInvocation(session, stage, {});
}

function confirmedReplay(sessionId, stage) {
  const latest = latestSnapshot(sessionId, stage, null);
  if (latest && latest.confirmed) {
    return latest;
  }
  return null;
}

export function confirmStage(user, sessionId, stage, body) {
  const session = getOwnedSession(user.user_id, sessionId);
  const replay = confirmedReplay(sessionId, stage);
  if (replay) {
    return { snapshot: replay, session: getSession(sessionId), replayed: true };
  }
  if (stage === 'S1') {
    if (session.current_stage !== 'S1') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认质量检查');
    }
    const snapshot = latestSnapshot(sessionId, 'S1', false);
    if (!snapshot || !['accept', 'review'].includes(snapshot.payload.verdict)) {
      throw unprocessable('SNAPSHOT_NOT_CONFIRMED', '质量检查尚未完成或未通过');
    }
    const riskFlags = [];
    if (snapshot.payload.verdict === 'review') {
      if (body?.risk_acknowledged !== true) {
        throw badRequest('该结果存在风险提示，需要勾选确认风险后才能继续');
      }
      riskFlags.push('risk_acknowledged');
    }
    tx(() => {
      updateSnapshotConfirmed(snapshot.snapshot_id, {
        riskFlags,
        payloadPatch: riskFlags.length ? { risk_acknowledged: true } : null,
      });
      setSessionStage(sessionId, 'S2');
    });
    logEvent('stage_confirm', { userId: user.user_id, sessionId, payload: { stage, risk_acknowledged: riskFlags.length > 0 } });
    return { snapshot: latestSnapshot(sessionId, 'S1', null), session: getSession(sessionId) };
  }
  if (stage === 'S2') {
    if (session.current_stage !== 'S2') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认参考图');
    }
    const snapshot = latestSnapshot(sessionId, 'S2', false);
    if (!snapshot) {
      throw unprocessable('SNAPSHOT_NOT_CONFIRMED', '参考图还没有生成结果');
    }
    tx(() => {
      updateSnapshotConfirmed(snapshot.snapshot_id);
      setSessionStage(sessionId, 'S3');
    });
    logEvent('stage_confirm', { userId: user.user_id, sessionId, payload: { stage, degraded: Boolean(snapshot.payload.degraded) } });
    return { snapshot, session: getSession(sessionId) };
  }
  if (stage === 'S3') {
    if (session.current_stage !== 'S3') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认多角度视图');
    }
    getConfirmedSnapshot(sessionId, 'S2');
    if (body?.skip === true) {
      const snapshotId = insertSnapshot({
        sessionId,
        userId: user.user_id,
        stage: 'S3',
        payload: { multi_angle_asset_id: null, angles: [], status: 'skipped' },
        inputAssets: [],
        outputAssets: [],
        confirmed: true,
        creditsReserved: 0,
        creditsSettled: 0,
      });
      setSessionStage(sessionId, 'S4');
      logEvent('stage_skip', { userId: user.user_id, sessionId, payload: { stage: 'S3', item: 'multi_angle' } });
      return { snapshot: latestSnapshot(sessionId, 'S3', null), session: getSession(sessionId), snapshot_id: snapshotId };
    }
    const snapshot = latestSnapshot(sessionId, 'S3', false);
    if (!snapshot || snapshot.payload.status !== 'generated') {
      throw unprocessable('SNAPSHOT_NOT_CONFIRMED', '多角度图还没有生成结果，可以先跳过');
    }
    tx(() => {
      updateSnapshotConfirmed(snapshot.snapshot_id);
      setSessionStage(sessionId, 'S4');
    });
    logEvent('stage_confirm', { userId: user.user_id, sessionId, payload: { stage } });
    return { snapshot, session: getSession(sessionId) };
  }
  if (stage === 'S4') {
    if (session.current_stage !== 'S4') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认产品信息');
    }
    getConfirmedSnapshot(sessionId, 'S3');
    if (body?.skip === true) {
      const snapshotId = insertSnapshot({
        sessionId,
        userId: user.user_id,
        stage: 'S4',
        payload: {
          product_info: sanitizeProductInfo({}, ''),
          filled_by: 'manual',
          skipped: true,
        },
        confirmed: true,
      });
      setSessionStage(sessionId, 'S5');
      logEvent('stage_skip', { userId: user.user_id, sessionId, payload: { stage: 'S4', item: 's4_all_empty' } });
      return { snapshot: latestSnapshot(sessionId, 'S4', null), session: getSession(sessionId), snapshot_id: snapshotId };
    }
    const edits = body?.edits;
    if (!edits || typeof edits !== 'object') {
      throw badRequest('请提交产品信息表单');
    }
    const productInfo = sanitizeProductInfo(edits);
    if (!productInfo.product_name) {
      throw badRequest('产品名称不能为空，或选择确认跳过');
    }
    const filledBy = ['ai', 'manual', 'mixed'].includes(body?.filled_by) ? body.filled_by : 'manual';
    const snapshotId = insertSnapshot({
      sessionId,
      userId: user.user_id,
      stage: 'S4',
      payload: { product_info: productInfo, filled_by: filledBy, skipped: false },
      confirmed: true,
    });
    setSessionStage(sessionId, 'S5');
    logEvent('stage_confirm', { userId: user.user_id, sessionId, payload: { stage, filled_by: filledBy } });
    return { snapshot: latestSnapshot(sessionId, 'S4', null), session: getSession(sessionId), snapshot_id: snapshotId };
  }
  if (stage === 'S5') {
    if (!['S5', 'S6'].includes(session.current_stage)) {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认风格');
    }
    getConfirmedSnapshot(sessionId, 'S4');
    const styleId = String(body?.style_id || '');
    const style = get('SELECT * FROM styles WHERE style_id = ? AND enabled = 1', styleId);
    if (!style) {
      throw badRequest('所选风格不可用，请选择其他风格');
    }
    const resolution = String(body?.resolution || getSetting('video_resolution_default'));
    const allowedResolutions = getSetting('s5_resolutions') || ['480p', '768p'];
    if (!allowedResolutions.includes(resolution)) {
      throw badRequest('分辨率档位不合法');
    }
    const snapshotId = insertSnapshot({
      sessionId,
      userId: user.user_id,
      stage: 'S5',
      payload: { style_id: styleId, resolution },
      confirmed: true,
    });
    setSessionStage(sessionId, 'S6', { styleId, resolution });
    logEvent('stage_confirm', { userId: user.user_id, sessionId, payload: { stage, style_id: styleId, resolution } });
    return { snapshot: latestSnapshot(sessionId, 'S5', null), session: getSession(sessionId), snapshot_id: snapshotId };
  }
  if (stage === 'S6') {
    if (session.current_stage !== 'S6') {
      throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不能确认成片');
    }
    const snapshot = latestSnapshot(sessionId, 'S6', false);
    if (!snapshot) {
      throw unprocessable('SNAPSHOT_NOT_CONFIRMED', '成片还没有生成完成');
    }
    tx(() => {
      updateSnapshotConfirmed(snapshot.snapshot_id);
      setSessionStage(sessionId, 'delivered', { sessionStatus: 'completed' });
    });
    const totalCredits = get(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE user_id = ? AND entry_type = 'settle' AND invocation_id IN (SELECT invocation_id FROM model_invocations WHERE session_id = ?)",
      user.user_id,
      sessionId,
    );
    logEvent('session_completed', {
      userId: user.user_id,
      sessionId,
      payload: { total_credits_consumed: totalCredits.total, path: snapshot.payload.path },
    });
    // 云端交付记录同步：异步执行，失败不影响本地交付结果。
    const s5 = getConfirmedSnapshot(sessionId, 'S5', null);
    const s4 = getConfirmedSnapshot(sessionId, 'S4', null);
    setImmediate(() => {
      syncDeliveryToCloud({
        sessionId,
        userId: user.user_id,
        styleId: s5?.payload?.style_id,
        resolution: s5?.payload?.resolution,
        creditsConsumed: totalCredits.total,
        productName: s4?.payload?.product_info?.product_name,
      }).catch(() => {});
    });
    return { snapshot, session: getSession(sessionId) };
  }
  throw badRequest(`未知阶段 ${stage}`);
}

export function rollbackSession(user, sessionId, { targetStage, reason }) {
  const session = getOwnedSession(user.user_id, sessionId);
  if (targetStage !== 'S1') {
    throw badRequest('MVP 仅支持回退到上传步骤');
  }
  if (!['S1', 'S2'].includes(session.current_stage)) {
    throw conflict('INVALID_STAGE_TRANSITION', '当前阶段不支持回退到上传');
  }
  setSessionStage(sessionId, 'upload');
  logEvent('session_rollback', { userId: user.user_id, sessionId, payload: { target_stage: targetStage, reason: reason || '' } });
  return { session: getSession(sessionId) };
}

export function s6ScriptPreview(user, sessionId, { styleId }) {
  const session = getOwnedSession(user.user_id, sessionId);
  const s4 = getConfirmedSnapshot(sessionId, 'S4');
  const style = get('SELECT * FROM styles WHERE style_id = ? AND enabled = 1', String(styleId || session.style_id || ''));
  if (!style) {
    throw badRequest('请先选择一个可用的风格');
  }
  const config = JSON.parse(style.config || '{}');
  const durations = getSetting('video_segment_durations') || [15, 15];
  const productInfo = s4.payload.skipped ? {} : sanitizeProductInfo(s4.payload.product_info || {});
  const segments = durations.map((duration, index) => ({
    index,
    duration_s: duration,
    visual: config.segments?.[index]?.focus || '产品展示',
    narration: productInfo.key_selling_points?.[index] || '',
  }));
  return {
    style_id: style.style_id,
    style_name: style.name,
    segments,
    note: '',
  };
}

export function sessionDetail(user, sessionId) {
  const session = getOwnedSession(user.user_id, sessionId);
  const snapshots = listSnapshots(sessionId);
  const latest = {};
  const confirmed = {};
  for (const snapshot of snapshots) {
    latest[snapshot.stage] = snapshot;
    if (snapshot.confirmed) confirmed[snapshot.stage] = snapshot;
  }
  const invocations = all(
    'SELECT * FROM model_invocations WHERE session_id = ? ORDER BY created_at DESC LIMIT 12',
    sessionId,
  );
  const latestInvocations = {};
  for (const invocation of invocations) {
    if (!latestInvocations[invocation.stage]) {
      latestInvocations[invocation.stage] = {
        invocation_id: invocation.invocation_id,
        stage: invocation.stage,
        status: invocation.status,
        error_code: invocation.error_code,
        error_message: invocation.error_message,
        credits_amount: invocation.credits_amount,
        review_deadline: invocation.review_deadline,
        created_at: invocation.created_at,
      };
    }
  }
  return {
    session: {
      session_id: session.session_id,
      current_stage: session.current_stage,
      session_status: session.session_status,
      source_asset_id: session.source_asset_id,
      physical_metrics: session.physical_metrics ? JSON.parse(session.physical_metrics) : null,
      style_id: session.style_id,
      resolution: session.resolution,
      created_at: session.created_at,
      updated_at: session.updated_at,
    },
    latest_snapshots: latest,
    confirmed_snapshots: confirmed,
    latest_invocations: latestInvocations,
    credits: getBalance(user.user_id),
  };
}

export function listMySessions(user, limit = 20) {
  return sessionsForUser(user.user_id, Math.min(Number(limit) || 20, 50));
}

export function getInvocationForUser(user, invocationId) {
  const invocation = get('SELECT * FROM model_invocations WHERE invocation_id = ?', invocationId);
  if (!invocation || invocation.user_id !== user.user_id) {
    throw notFound('调用记录不存在');
  }
  const meta = JSON.parse(invocation.meta || '{}');
  const credits = getBalance(user.user_id);
  let state = 'none';
  if (['reserved', 'running', 'timeout_pending_review'].includes(invocation.status)) state = 'frozen';
  if (invocation.status === 'succeeded') state = 'settled';
  if (invocation.status === 'failed') {
    const released = get('SELECT 1 AS ok FROM ledger_entries WHERE idempotency_key = ?', `release:${invocationId}`);
    state = released ? 'released' : 'frozen';
  }
  return {
    invocation_id: invocation.invocation_id,
    session_id: invocation.session_id,
    stage: invocation.stage,
    status: invocation.status,
    error: invocation.error_code
      ? { code: invocation.error_code, message: invocation.error_message }
      : null,
    credits: {
      amount: invocation.credits_amount,
      state,
      balance: credits,
      settled: invocation.status === 'succeeded',
    },
    snapshot_id: meta.snapshot_id || null,
    result: meta.result || null,
    progress: {
      phase: meta.phase || null,
      segments: meta.segments || null,
      segments_total: meta.segments_total || null,
    },
    review_deadline: invocation.review_deadline,
    created_at: invocation.created_at,
    finished_at: invocation.finished_at,
  };
}

export { stagePrice, PROMPT_STAGE };
