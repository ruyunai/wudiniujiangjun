import sharp from 'sharp';
import { badRequest } from '../lib/http.js';

export async function imageToDataUrl(buffer, { maxSide = 1024, quality = 88 } = {}) {
  const output = await sharp(buffer)
    .rotate()
    .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality })
    .toBuffer();
  return `data:image/jpeg;base64,${output.toString('base64')}`;
}

export async function prepareFirstFrame(buffer, targetWidth, targetHeight) {
  return sharp(buffer)
    .rotate()
    .resize(targetWidth, targetHeight, { fit: 'contain', background: '#f2f2f2' })
    .jpeg({ quality: 92 })
    .toBuffer();
}

export async function cropDetail(buffer) {
  const metadata = await sharp(buffer).rotate().metadata();
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  const side = Math.floor(Math.min(width, height) * 0.6);
  const left = Math.max(0, Math.floor((width - side) / 2));
  const top = Math.max(0, Math.floor((height - side) / 2));
  return sharp(buffer)
    .rotate()
    .extract({ left, top, width: side, height: side })
    .jpeg({ quality: 92 })
    .toBuffer();
}

export async function verifyImageBuffer(buffer) {
  let metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw badRequest('生成的图片无法解码');
  }
  if (!metadata.width || !metadata.height) {
    throw badRequest('生成的图片尺寸无效');
  }
  return { width: metadata.width, height: metadata.height, format: metadata.format };
}

export async function downloadToBuffer(url, { timeoutMs = 120000, maxBytes = 200 * 1024 * 1024 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`下载上游文件失败：HTTP ${response.status}`);
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > maxBytes) {
      throw new Error('上游文件超过大小限制');
    }
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      throw new Error('上游文件超过大小限制');
    }
    return Buffer.from(arrayBuffer);
  } finally {
    clearTimeout(timer);
  }
}

export function mimeFromFormat(format) {
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  return 'image/jpeg';
}
