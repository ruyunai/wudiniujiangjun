import express from 'express';
import multer from 'multer';
import { badRequest, notFound } from '../lib/http.js';
import { requireAuth, requestOrigin } from '../middleware.js';
import { getSetting } from '../services/settings.js';
import { getAssetById, getOwnedAsset, saveBufferAsAsset, encodeAssetUrl, verifyAssetSignature, assetAbsolutePath } from '../services/storage.js';
import { verifyImageBuffer, mimeFromFormat } from '../services/imaging.js';
import { logEvent } from '../services/events.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!['image/jpeg', 'image/png'].includes(file.mimetype)) {
      callback(badRequest('仅支持 JPG 或 PNG 图片'));
      return;
    }
    callback(null, true);
  },
});

router.post('/', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) {
    throw badRequest('请选择要上传的图片');
  }
  const maxBytes = (Number(getSetting('upload_max_mb')) || 15) * 1024 * 1024;
  if (req.file.size > maxBytes) {
    throw badRequest(`图片大小不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB`);
  }
  const info = await verifyImageBuffer(req.file.buffer);
  if (!['jpeg', 'png'].includes(info.format)) {
    throw badRequest('仅支持 JPG 或 PNG 图片');
  }
  const asset = saveBufferAsAsset({
    userId: req.user.user_id,
    assetType: 'source_image',
    buffer: req.file.buffer,
    mimeType: mimeFromFormat(info.format),
    width: info.width,
    height: info.height,
  });
  logEvent('asset_uploaded', {
    userId: req.user.user_id,
    payload: { asset_id: asset.asset_id, size_bytes: req.file.size },
  });
  res.status(201).json({
    asset_id: asset.asset_id,
    width: info.width,
    height: info.height,
    size_bytes: req.file.size,
    mime_type: asset.mime_type,
  });
});

router.get('/:assetId/url', requireAuth, (req, res) => {
  const asset = getOwnedAsset(req.user.user_id, req.params.assetId);
  res.json({ asset_id: asset.asset_id, ...encodeAssetUrl(asset.asset_id, requestOrigin(req)) });
});

router.get('/:assetId/download', (req, res) => {
  const { exp, sig } = req.query;
  if (!verifyAssetSignature(req.params.assetId, exp, sig)) {
    throw notFound('下载链接无效或已过期');
  }
  const asset = getAssetById(req.params.assetId);
  if (!asset) {
    throw notFound('资产不存在');
  }
  res.setHeader('Content-Type', asset.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.setHeader('Content-Disposition', `inline; filename="${asset.asset_id}"`);
  res.sendFile(assetAbsolutePath(asset), (error) => {
    if (error && !res.headersSent) {
      res.status(404).end();
    }
  });
});

export default router;
