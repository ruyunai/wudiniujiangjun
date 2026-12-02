import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_DIR = path.resolve(SRC_DIR, '..');
export const FRONTEND_DIR = path.resolve(BACKEND_DIR, '..');

export const DATA_DIR = process.env.PRODUCTREEL_DATA_DIR
  ? path.resolve(process.env.PRODUCTREEL_DATA_DIR)
  : path.join(BACKEND_DIR, 'data');
export const STORAGE_DIR = process.env.PRODUCTREEL_STORAGE_DIR
  ? path.resolve(process.env.PRODUCTREEL_STORAGE_DIR)
  : path.join(BACKEND_DIR, 'storage');
export const ASSET_DIR = path.join(STORAGE_DIR, 'assets');
export const BACKUP_DIR = path.join(STORAGE_DIR, 'backups');

export const DB_PATH = path.join(DATA_DIR, 'app.db');
export const SECRET_PATH = path.join(DATA_DIR, 'app.secret');

export const ADMIN_DIR = path.join(BACKEND_DIR, 'admin');

export const PORT = Number(process.env.PORT || 8787);
export const HOST = process.env.HOST || '127.0.0.1';

for (const dir of [DATA_DIR, STORAGE_DIR, ASSET_DIR, BACKUP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const APP_VERSION = '1.0.0';
