import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ASSET_DIR, BACKUP_DIR, DB_PATH } from '../config.js';
import { db, all, run } from '../db.js';
import { nowIso } from '../lib/http.js';
import { getSetting, setSetting } from './settings.js';
import { createAlert } from './alerts.js';
import { logEvent } from './events.js';

function dirSize(target) {
  let total = 0;
  const stack = [target];
  while (stack.length) {
    const current = stack.pop();
    const stats = fs.statSync(current, { throwIfNoEntry: false });
    if (!stats) continue;
    if (stats.isDirectory()) {
      for (const entry of fs.readdirSync(current)) {
        stack.push(path.join(current, entry));
      }
    } else {
      total += stats.size;
    }
  }
  return total;
}

function copyTree(source, target) {
  const stats = fs.statSync(source, { throwIfNoEntry: false });
  if (!stats) return;
  if (stats.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) {
      copyTree(path.join(source, entry), path.join(target, entry));
    }
    return;
  }
  fs.copyFileSync(source, target);
}

export async function createBackup({ kind = 'manual' } = {}) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = randomUUID();
  const targetDir = path.join(BACKUP_DIR, `${stamp}-${kind}`);
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    const dbTarget = path.join(targetDir, 'app.db');
    db.exec(`VACUUM INTO '${dbTarget.replaceAll("'", "''")}'`);
    const assetsTarget = path.join(targetDir, 'assets');
    fs.mkdirSync(assetsTarget, { recursive: true });
    copyTree(ASSET_DIR, assetsTarget);
    const manifest = {
      backup_id: backupId,
      kind,
      created_at: nowIso(),
      database: 'app.db',
      assets: 'assets',
      version: 1,
    };
    fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const size = dirSize(targetDir);
    run(
      'INSERT INTO backups (backup_id, kind, path, size_bytes, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      backupId,
      kind,
      targetDir,
      size,
      'ok',
      nowIso(),
    );
    setSetting('last_backup_at', nowIso());
    logEvent('backup_created', { payload: { backup_id: backupId, kind, size_bytes: size } });
    if (kind === 'auto') {
      pruneAutoBackups();
    }
    return { backup_id: backupId, path: targetDir, size_bytes: size, kind };
  } catch (error) {
    run(
      'INSERT INTO backups (backup_id, kind, path, size_bytes, status, created_at) VALUES (?, ?, ?, 0, ?, ?)',
      backupId,
      kind,
      targetDir,
      'failed',
      nowIso(),
    );
    createAlert({
      level: 'error',
      code: 'BACKUP_FAILED',
      title: '数据备份失败',
      detail: `本次备份失败：${String(error.message).slice(0, 300)}`,
    });
    throw error;
  }
}

function pruneAutoBackups() {
  const keep = Number(getSetting('backup_keep')) || 7;
  const rows = all("SELECT * FROM backups WHERE kind = 'auto' AND status = 'ok' ORDER BY created_at DESC");
  for (const row of rows.slice(keep)) {
    try {
      fs.rmSync(row.path, { recursive: true, force: true });
    } catch {
      // 磁盘删除失败保留记录，下次继续尝试
    }
    run('DELETE FROM backups WHERE backup_id = ?', row.backup_id);
  }
}

export function listBackups(limit = 30) {
  return all('SELECT * FROM backups ORDER BY created_at DESC LIMIT ?', limit);
}

export function runScheduledBackupIfDue() {
  const target = String(getSetting('backup_time') || '03:00');
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (hhmm < target) return;
  const last = getSetting('last_backup_at');
  const today = now.toISOString().slice(0, 10);
  if (last && String(last).slice(0, 10) === today) return;
  createBackup({ kind: 'auto' }).catch((error) => console.error('自动备份失败:', error));
}

export function databaseSize() {
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const stats = fs.statSync(`${DB_PATH}${suffix}`, { throwIfNoEntry: false });
    if (stats) total += stats.size;
  }
  return total;
}
