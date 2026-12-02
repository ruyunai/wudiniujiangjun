import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, ASSET_DIR } from '../src/config.js';

const backupDir = process.argv[2];
const confirmed = process.argv.includes('--yes');

if (!backupDir || !confirmed) {
  console.error('用法：node scripts/restore-backup.mjs <备份目录> --yes');
  console.error('恢复前必须先停止后端服务，否则数据库会损坏。');
  process.exit(1);
}

const dbSource = path.join(backupDir, 'app.db');
const assetsSource = path.join(backupDir, 'assets');
if (!fs.existsSync(dbSource)) {
  console.error('备份目录里没有 app.db，请确认路径');
  process.exit(1);
}

fs.copyFileSync(dbSource, DB_PATH);
for (const suffix of ['-wal', '-shm']) {
  fs.rmSync(`${DB_PATH}${suffix}`, { force: true });
}
if (fs.existsSync(assetsSource)) {
  fs.rmSync(ASSET_DIR, { recursive: true, force: true });
  fs.cpSync(assetsSource, ASSET_DIR, { recursive: true });
}
console.log('恢复完成。请重新启动后端服务。');
