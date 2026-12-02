import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ASSET_DIR } from '../config.js';
import { get, run } from '../db.js';
import { sha256Hex, signAssetUrl, safeEqualHex } from '../lib/crypto.js';
import { notFound, nowIso } from '../lib/http.js';
import { getSetting } from './settings.js';

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'application/x-subrip': 'srt',
};

export function saveBufferAsAsset({ userId, sessionId = null, assetType, buffer, mimeType, width = null, height = null }) {
  const assetId = randomUUID();
  const ext = EXT_BY_MIME[mimeType] || 'bin';
  const storageKey = `${assetId.slice(0, 2)}/${assetId}.${ext}`;
  const absolutePath = path.join(ASSET_DIR, storageKey);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, buffer);
  run(
    `INSERT INTO assets (asset_id, user_id, session_id, asset_type, storage_key, mime_type, size_bytes, sha256, width, height, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    assetId,
    userId,
    sessionId,
    assetType,
    storageKey,
    mimeType,
    buffer.length,
    sha256Hex(buffer),
    width,
    height,
    nowIso(),
  );
  return getAssetById(assetId);
}

export function getAssetById(assetId) {
  return get('SELECT * FROM assets WHERE asset_id = ?', assetId);
}

export function getOwnedAsset(userId, assetId) {
  const asset = getAssetById(assetId);
  if (!asset || asset.user_id !== userId) {
    throw notFound('资产不存在');
  }
  return asset;
}

export function assetAbsolutePath(asset) {
  return path.join(ASSET_DIR, asset.storage_key);
}

export function readAssetBuffer(asset) {
  return fs.readFileSync(assetAbsolutePath(asset));
}

export function encodeAssetUrl(assetId, origin) {
  const ttl = Number(getSetting('asset_url_ttl_seconds')) || 600;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const sig = signAssetUrl(assetId, exp);
  const base = origin || 'http://127.0.0.1:8787';
  return {
    url: `${base}/v1/assets/${assetId}/download?exp=${exp}&sig=${sig}`,
    expires_at: new Date(exp * 1000).toISOString(),
    ttl_seconds: ttl,
  };
}

export function verifyAssetSignature(assetId, exp, sig) {
  const expNumber = Number(exp);
  if (!Number.isInteger(expNumber) || expNumber < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = signAssetUrl(assetId, expNumber);
  return safeEqualHex(expected, String(sig || ''));
}

export function storageUsage() {
  const rows = get('SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM assets');
  return { asset_count: rows.count, asset_bytes: rows.bytes };
}
