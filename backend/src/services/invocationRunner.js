import { get, all, run, tx } from '../db.js';
import { nowIso } from '../lib/http.js';
import { insertSnapshot } from './sessionData.js';
import { executeStage, resolveS6Pending, StageFailure } from './stageExecutors.js';
import { settleTx, releaseTx } from './credits.js';
import { createAlert } from './alerts.js';
import { logEvent } from './events.js';
import { getSetting } from './settings.js';

function parseMeta(invocation) {
  try {
    return JSON.parse(invocation.meta || '{}');
  } catch {
    return {};
  }
}

export function enqueueInvocation(invocationId) {
  setImmediate(() => {
    runInvocation(invocationId).catch((error) => {
      console.error(`调用 ${invocationId} 执行异常:`, error);
      createAlert({
        level: 'error',
        code: 'INVOCATION_EXECUTOR_CRASHED',
        title: '模型调用执行器异常',
        detail: `调用 ${invocationId} 执行时出现未捕获异常：${String(error.message).slice(0, 300)}`,
      });
    });
  });
}

async function runInvocation(invocationId) {
  let invocation = get('SELECT * FROM model_invocations WHERE invocation_id = ?', invocationId);
  if (!invocation || invocation.status !== 'reserved') return;
  run(
    "UPDATE model_invocations SET status = 'running', started_at = ? WHERE invocation_id = ?",
    nowIso(),
    invocationId,
  );
  invocation = { ...invocation, status: 'running' };
  const persistedMeta = parseMeta(invocation);
  const reportProgress = (patch) => {
    const mergedSegments = patch.segments
      ? { ...(persistedMeta.segments || {}), ...patch.segments }
      : null;
    Object.assign(persistedMeta, patch);
    if (mergedSegments) persistedMeta.segments = mergedSegments;
    run('UPDATE model_invocations SET meta = ? WHERE invocation_id = ?', JSON.stringify(persistedMeta), invocationId);
  };
  try {
    const outcome = await executeStage(
      { ...invocation, meta: JSON.stringify(persistedMeta) },
      reportProgress,
    );
    finalizeSuccess(invocationId, outcome, persistedMeta);
    logEvent('model_call_succeeded', {
      userId: invocation.user_id,
      sessionId: invocation.session_id,
      invocationId,
      payload: { stage: invocation.stage },
    });
  } catch (error) {
    handleFailure(invocation, error);
    logEvent('model_call_failed', {
      userId: invocation.user_id,
      sessionId: invocation.session_id,
      invocationId,
      payload: {
        stage: invocation.stage,
        error_code: error.code || error.kind || 'UNKNOWN',
        message: String(error.message).slice(0, 300),
      },
    });
  }
}

function finalizeSuccess(invocationId, outcome, persistedMeta) {
  const invocation = get('SELECT * FROM model_invocations WHERE invocation_id = ?', invocationId);
  if (!invocation) return;
  const mergedMeta = { ...persistedMeta, ...(outcome.meta || {}) };
  try {
    tx(() => {
      let snapshotId = null;
      if (outcome.snapshot) {
        snapshotId = insertSnapshot({
          sessionId: invocation.session_id,
          userId: invocation.user_id,
          stage: outcome.snapshot.stage,
          payload: outcome.snapshot.payload,
          inputAssets: outcome.snapshot.inputAssets || [],
          outputAssets: outcome.snapshot.outputAssets || [],
          confirmed: false,
          modelInvocationIds: [invocationId],
          creditsReserved: invocation.credits_amount,
          creditsSettled: outcome.settle ? invocation.credits_amount : 0,
          promptVersion: invocation.prompt_version,
          riskFlags: outcome.snapshot.riskFlags || [],
        });
        mergedMeta.snapshot_id = snapshotId;
      }
      if (outcome.settle) {
        settleTx({ userId: invocation.user_id, invocationId });
      }
      run(
        "UPDATE model_invocations SET status = 'succeeded', finished_at = ?, result_asset_id = ?, meta = ? WHERE invocation_id = ?",
        nowIso(),
        outcome.snapshot?.outputAssets?.[0] || null,
        JSON.stringify(mergedMeta),
        invocationId,
      );
    });
  } catch (error) {
    createAlert({
      level: 'error',
      code: 'INVOCATION_FINALIZE_FAILED',
      title: '调用结果入账失败',
      detail: `调用 ${invocationId} 已完成但写入快照或结算失败：${String(error.message).slice(0, 300)}。请在调用记录与对账页核对。`,
      meta: { invocation_id: invocationId },
    });
    run(
      "UPDATE model_invocations SET status = 'failed', error_code = 'FINALIZE_FAILED', error_message = ?, finished_at = ?, meta = ? WHERE invocation_id = ?",
      String(error.message).slice(0, 500),
      nowIso(),
      JSON.stringify(mergedMeta),
      invocationId,
    );
    try {
      tx(() => releaseTx({ userId: invocation.user_id, invocationId }));
    } catch {
      // 释放失败会进入对账告警
    }
  }
}

function handleFailure(invocation, error) {
  const fresh = get('SELECT * FROM model_invocations WHERE invocation_id = ?', invocation.invocation_id);
  if (!fresh) return;
  if (fresh.status !== 'running') return;
  const meta = parseMeta(fresh);
  if (error instanceof StageFailure && error.pendingReview) {
    const reviewMinutes = Number(getSetting('review_window_minutes')) || 30;
    run(
      "UPDATE model_invocations SET status = 'timeout_pending_review', error_code = 'UPSTREAM_TIMEOUT', error_message = ?, review_deadline = ?, meta = ? WHERE invocation_id = ?",
      String(error.message).slice(0, 500),
      new Date(Date.now() + reviewMinutes * 60 * 1000).toISOString(),
      JSON.stringify(meta),
      invocation.invocation_id,
    );
    createAlert({
      level: 'warning',
      code: 'INVOCATION_PENDING_REVIEW',
      title: '视频生成超时，等待核对',
      detail: `调用 ${invocation.invocation_id} 超时，积分保持冻结。系统会在 ${reviewMinutes} 分钟内继续向模型方核对结果，核对结束后自动结算或改用兜底镜头交付。`,
      meta: { invocation_id: invocation.invocation_id },
    });
    return;
  }
  try {
    tx(() => {
      let snapshotId = null;
      if (error instanceof StageFailure && error.snapshot) {
        snapshotId = insertSnapshot({
          sessionId: fresh.session_id,
          userId: fresh.user_id,
          stage: error.snapshot.stage,
          payload: error.snapshot.payload,
          inputAssets: error.snapshot.inputAssets || [],
          outputAssets: error.snapshot.outputAssets || [],
          confirmed: false,
          modelInvocationIds: [fresh.invocation_id],
          creditsReserved: fresh.credits_amount,
          creditsSettled: 0,
          promptVersion: fresh.prompt_version,
        });
        meta.snapshot_id = snapshotId;
      }
      const shouldRelease = error instanceof StageFailure ? error.release !== false : true;
      if (shouldRelease) {
        releaseTx({ userId: fresh.user_id, invocationId: fresh.invocation_id });
      }
      run(
        "UPDATE model_invocations SET status = 'failed', error_code = ?, error_message = ?, finished_at = ?, meta = ? WHERE invocation_id = ?",
        error.code || error.kind || 'UPSTREAM_ERROR',
        String(error.message || '调用失败').slice(0, 500),
        nowIso(),
        JSON.stringify(meta),
        fresh.invocation_id,
      );
    });
  } catch (releaseError) {
    createAlert({
      level: 'error',
      code: 'INVOCATION_RELEASE_FAILED',
      title: '失败调用释放积分出错',
      detail: `调用 ${invocation.invocation_id} 失败后释放积分出错：${String(releaseError.message).slice(0, 300)}。请人工核对账本。`,
      meta: { invocation_id: invocation.invocation_id },
    });
  }
}

export async function resolvePendingReviews() {
  const rows = all("SELECT * FROM model_invocations WHERE status = 'timeout_pending_review'");
  for (const invocation of rows) {
    const meta = parseMeta(invocation);
    if (invocation.stage !== 'S6') {
      try {
        tx(() => {
          releaseTx({ userId: invocation.user_id, invocationId: invocation.invocation_id });
          run(
            "UPDATE model_invocations SET status = 'failed', error_code = 'UPSTREAM_TIMEOUT', finished_at = ? WHERE invocation_id = ?",
            nowIso(),
            invocation.invocation_id,
          );
        });
      } catch {
        // 下一轮重试
      }
      continue;
    }
    const deadlinePassed = !invocation.review_deadline || invocation.review_deadline <= nowIso();
    try {
      const result = await resolveS6Pending(invocation, meta, { force: deadlinePassed });
      if (result.stillPending) {
        continue;
      }
      if (result.failed) {
        try {
          tx(() => {
            releaseTx({ userId: invocation.user_id, invocationId: invocation.invocation_id });
            run(
              "UPDATE model_invocations SET status = 'failed', error_code = 'UPSTREAM_TIMEOUT', error_message = '核对窗口结束，分镜兜底也未能完成', finished_at = ?, meta = ? WHERE invocation_id = ?",
              nowIso(),
              JSON.stringify({ ...meta, segments: result.plan }),
              invocation.invocation_id,
            );
          });
        } catch {
          // 释放失败进入对账告警
        }
        createAlert({
          level: 'error',
          code: 'PENDING_REVIEW_FAILED',
          title: '超时核对结束但未能交付',
          detail: `调用 ${invocation.invocation_id} 核对窗口结束，分镜兜底未能完成拼装，积分已退回。`,
          meta: { invocation_id: invocation.invocation_id },
        });
        continue;
      }
      const mergedMeta = { ...meta, ...(result.outcome.meta || {}) };
      const fresh = get('SELECT * FROM model_invocations WHERE invocation_id = ?', invocation.invocation_id);
      if (!fresh || fresh.status !== 'timeout_pending_review') {
        continue;
      }
      finalizeSuccess(invocation.invocation_id, result.outcome, mergedMeta);
      createAlert({
        level: 'info',
        code: 'PENDING_REVIEW_RESOLVED',
        title: '超时调用已核对完成',
        detail: `调用 ${invocation.invocation_id} 已完成核对并交付成片，积分正常结算。`,
        meta: { invocation_id: invocation.invocation_id },
      });
    } catch (error) {
      createAlert({
        level: 'error',
        code: 'PENDING_REVIEW_ERROR',
        title: '超时核对过程出错',
        detail: `调用 ${invocation.invocation_id} 核对时出错：${String(error.message).slice(0, 300)}`,
        meta: { invocation_id: invocation.invocation_id },
      });
    }
  }
}

export function recoverInvocations() {
  const rows = all("SELECT * FROM model_invocations WHERE status IN ('reserved','running')");
  for (const invocation of rows) {
    const meta = parseMeta(invocation);
    if (invocation.stage === 'S6') {
      const segments = meta.segments || {};
      let hasPending = false;
      for (const entry of Object.values(segments)) {
        if (entry.status === 'generating' || entry.status === 'submitting') {
          if (entry.task_id && entry.line_id) {
            entry.status = 'pending_review';
            hasPending = true;
          } else {
            entry.status = 'failed';
          }
        }
        if (entry.status === 'pending_review') hasPending = true;
      }
      if (hasPending) {
        const reviewMinutes = Number(getSetting('review_window_minutes')) || 30;
        run(
          "UPDATE model_invocations SET status = 'timeout_pending_review', error_code = 'UPSTREAM_TIMEOUT', error_message = '服务重启后进入后台核对', review_deadline = ?, meta = ? WHERE invocation_id = ?",
          new Date(Date.now() + reviewMinutes * 60 * 1000).toISOString(),
          JSON.stringify(meta),
          invocation.invocation_id,
        );
        createAlert({
          level: 'warning',
          code: 'INVOCATION_RECOVERED_PENDING',
          title: '服务重启：视频任务转入后台核对',
          detail: `调用 ${invocation.invocation_id} 在服务重启时仍在生成，已转入后台核对，核对窗口 ${reviewMinutes} 分钟。`,
          meta: { invocation_id: invocation.invocation_id },
        });
        continue;
      }
    }
    try {
      tx(() => {
        releaseTx({ userId: invocation.user_id, invocationId: invocation.invocation_id });
        run(
          "UPDATE model_invocations SET status = 'failed', error_code = 'SERVER_RESTARTED', error_message = '服务重启导致调用中断，积分已退回', finished_at = ? WHERE invocation_id = ?",
          nowIso(),
          invocation.invocation_id,
        );
      });
    } catch {
      createAlert({
        level: 'error',
        code: 'STARTUP_RECOVERY_FAILED',
        title: '重启恢复失败',
        detail: `调用 ${invocation.invocation_id} 重启恢复时释放积分失败，请人工核对。`,
        meta: { invocation_id: invocation.invocation_id },
      });
    }
  }
}
