import sharp from 'sharp';
import { badRequest } from '../lib/http.js';
import { getSetting } from './settings.js';

function varianceOfLaplacian(gray, width, height) {
  let sum = 0;
  let squareSum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const lap =
        gray[index] * 4 - gray[index - 1] - gray[index + 1] - gray[index - width] - gray[index + width];
      sum += lap;
      squareSum += lap * lap;
      count += 1;
    }
  }
  if (!count) return 0;
  const mean = sum / count;
  return squareSum / count - mean * mean;
}

async function subjectRatio(buffer) {
  const { data, info } = await sharp(buffer)
    .rotate()
    .resize(256, 256, { fit: 'inside' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const border = [0, 0, 0];
  let borderCount = 0;
  const accumulate = (x, y) => {
    const offset = (y * width + x) * channels;
    border[0] += data[offset];
    border[1] += data[offset + 1];
    border[2] += data[offset + 2];
    borderCount += 1;
  };
  for (let x = 0; x < width; x += 1) {
    accumulate(x, 0);
    accumulate(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    accumulate(0, y);
    accumulate(width - 1, y);
  }
  const borderColor = border.map((value) => value / borderCount);
  let subjectPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      const distance = Math.hypot(
        data[offset] - borderColor[0],
        data[offset + 1] - borderColor[1],
        data[offset + 2] - borderColor[2],
      );
      if (distance > 38) {
        subjectPixels += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pixelRatio = subjectPixels / (width * height);
  const boxRatio = subjectPixels ? ((maxX - minX + 1) * (maxY - minY + 1)) / (width * height) : 0;
  return Math.max(pixelRatio, boxRatio * 0.65);
}

export async function analyzePhysical(buffer) {
  let metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw badRequest('图片解码失败，请上传有效的 JPG 或 PNG 图片');
  }
  if (!['jpeg', 'png'].includes(metadata.format)) {
    throw badRequest('仅支持 JPG 或 PNG 格式的图片');
  }
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  if (!width || !height) {
    throw badRequest('无法读取图片尺寸，请更换图片');
  }

  const { data: gray, info } = await sharp(buffer)
    .rotate()
    .resize(512, 512, { fit: 'inside' })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let brightnessSum = 0;
  for (let i = 0; i < gray.length; i += 1) brightnessSum += gray[i];
  const brightness = brightnessSum / gray.length;
  const sharpness = varianceOfLaplacian(gray, info.width, info.height);
  const subjectRatioValue = await subjectRatio(buffer);

  const minSide = Math.min(width, height);
  const thresholds = {
    sharpness_min: Number(getSetting('s1_sharpness_min')),
    brightness_min: Number(getSetting('s1_brightness_min')),
    brightness_max: Number(getSetting('s1_brightness_max')),
    subject_ratio_min: Number(getSetting('s1_subject_ratio_min')),
    min_side: Number(getSetting('s1_min_side')),
    thresholds_version: String(getSetting('thresholds_version') || 'v1'),
  };

  const issues = [];
  if (sharpness < thresholds.sharpness_min) {
    issues.push({
      code: 'SHARPNESS',
      label: '清晰度',
      value: sharpness.toFixed(1),
      threshold: `≥ ${thresholds.sharpness_min}`,
      message: `图片清晰度不达标（当前锐度 ${sharpness.toFixed(1)}，要求 ≥ ${thresholds.sharpness_min}）。拍摄建议：在光线充足处固定手机重拍，避免手抖。`,
    });
  }
  if (brightness < thresholds.brightness_min || brightness > thresholds.brightness_max) {
    issues.push({
      code: 'BRIGHTNESS',
      label: '亮度',
      value: brightness.toFixed(1),
      threshold: `${thresholds.brightness_min}-${thresholds.brightness_max}`,
      message: `图片亮度不达标（当前 ${brightness.toFixed(1)}，要求 ${thresholds.brightness_min}-${thresholds.brightness_max}）。拍摄建议：避免逆光或过暗环境，使用均匀自然光。`,
    });
  }
  if (subjectRatioValue < thresholds.subject_ratio_min) {
    issues.push({
      code: 'SUBJECT_RATIO',
      label: '主体占比',
      value: `${Math.round(subjectRatioValue * 100)}%`,
      threshold: `≥ ${Math.round(thresholds.subject_ratio_min * 100)}%`,
      message: `产品在画面中占比不足（当前 ${Math.round(subjectRatioValue * 100)}%，要求 ≥ ${Math.round(thresholds.subject_ratio_min * 100)}%）。拍摄建议：让产品占据画面 1/3 以上。`,
    });
  }
  if (minSide < thresholds.min_side) {
    issues.push({
      code: 'MIN_SIDE',
      label: '分辨率',
      value: `${minSide}px`,
      threshold: `≥ ${thresholds.min_side}px`,
      message: `图片分辨率不达标（最短边 ${minSide}px，要求 ≥ ${thresholds.min_side}px）。拍摄建议：使用原相机拍摄，避免截图或压缩后的图片。`,
    });
  }

  return {
    passes: issues.length === 0,
    issues,
    metrics: {
      laplacian_var: Number(sharpness.toFixed(2)),
      brightness_mean: Number(brightness.toFixed(2)),
      subject_bbox_ratio: Number(subjectRatioValue.toFixed(4)),
      min_side_px: minSide,
      width,
      height,
      thresholds_version: thresholds.thresholds_version,
    },
  };
}
