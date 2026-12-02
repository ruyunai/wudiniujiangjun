import { getSetting, setSetting } from './settings.js';
import { runScheduledBackupIfDue } from './backup.js';
import { runReconciliation } from './reconcile.js';
import { resolvePendingReviews, recoverInvocations } from './invocationRunner.js';
import { cleanupExpiredTokens } from './auth.js';

let timer = null;
let reviewing = false;

function cleanupIfDue() {
  const last = getSetting('last_token_cleanup_at');
  const today = new Date().toISOString().slice(0, 10);
  if (last && String(last).slice(0, 10) === today) return;
  cleanupExpiredTokens();
  setSetting('last_token_cleanup_at', new Date().toISOString());
}

function reconcileIfDue() {
  const target = String(getSetting('reconcile_time') || '03:30');
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const last = getSetting('last_reconcile_at');
  const today = now.toISOString().slice(0, 10);
  if (last && String(last).slice(0, 10) === today) return;
  if (hhmm >= target) {
    try {
      runReconciliation({ trigger: 'schedule' });
    } catch (error) {
      console.error('自动对账失败:', error);
    }
  }
}

async function tick() {
  try {
    cleanupIfDue();
  } catch (error) {
    console.error('登录令牌清理失败:', error);
  }
  try {
    runScheduledBackupIfDue();
  } catch (error) {
    console.error('备份任务失败:', error);
  }
  try {
    reconcileIfDue();
  } catch (error) {
    console.error('对账任务失败:', error);
  }
  if (!reviewing) {
    reviewing = true;
    try {
      await resolvePendingReviews();
    } catch (error) {
      console.error('挂起核对任务失败:', error);
    } finally {
      reviewing = false;
    }
  }
}

export function startScheduler() {
  try {
    recoverInvocations();
  } catch (error) {
    console.error('启动恢复调用失败:', error);
  }
  setSetting('scheduler_started_at', new Date().toISOString());
  timer = setInterval(tick, 60 * 1000);
  tick().catch((error) => console.error('调度任务首次执行失败:', error));
}

export function stopScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
