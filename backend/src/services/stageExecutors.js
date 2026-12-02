import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { get } from '../db.js';
import { STORAGE_DIR } from '../config.js';
import { getSetting } from './settings.js';
import { getSession, getConfirmedSnapshot, latestSnapshot } from './sessionData.js';
import { getAssetById, readAssetBuffer, assetAbsolutePath, saveBufferAsAsset } from './storage.js';
import {
  imageToDataUrl,
  prepareFirstFrame,
  cropDetail,
  verifyImageBuffer,
  mimeFromFormat,
  downloadToBuffer,
} from './imaging.js';
import { runWithLines, getLine } from './providers.js';
import { chatJson, editImage, videoSubmit, waitVideo, videoStatus } from './modelClient.js';
import { renderTemplate } from './prompts.js';
import { concatSegments, makeKenBurns, makeVertical, extractCover, probeDuration } from './video.js';
import { logEvent } from './events.js';
import { decryptSecret } from '../lib/crypto.js';

export class StageFailure extends Error {
  constructor(code, message, { nextAction = '', snapshot = null, release = true, pendingReview = false } = {}) {
    super(message);
    this.code = code;
    this.nextAction = nextAction;
    this.snapshot = snapshot;
    this.release = release;
    this.pendingReview = pendingReview;
  }
}

export function extractJsonObject(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new StageFailure('MODEL_OUTPUT_UNPARSABLE', '模型输出不是可解析的 JSON', { release: true });
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    throw new StageFailure('MODEL_OUTPUT_UNPARSABLE', '模型输出不是可解析的 JSON', { release: true });
  }
}

function asString(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function asStringArray(value, maxItems = 10, maxLength = 100) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function sanitizeProductInfo(input, forcedName = null) {
  const source = input && typeof input === 'object' ? input : {};
  return {
    product_name: forcedName !== null ? asString(forcedName) : asString(source.product_name),
    material: asString(source.material),
    core_function: asString(source.core_function, 500),
    target_audience: asString(source.target_audience),
    key_selling_points: asStringArray(source.key_selling_points),
    forbidden_claims: asStringArray(source.forbidden_claims),
  };
}

function emptyProductInfo() {
  return sanitizeProductInfo({}, '');
}

function getPromptRow(invocation) {
  const meta = JSON.parse(invocation.meta || '{}');
  const row = get('SELECT * FROM prompt_versions WHERE prompt_id = ?', meta.prompt_id || '');
  if (!row) {
    throw new StageFailure('PROMPT_NOT_CONFIGURED', '提示词版本不存在，请到管理后台检查');
  }
  return row;
}

function assetOrFail(assetId) {
  const asset = getAssetById(assetId);
  if (!asset) {
    throw new StageFailure('ASSET_MISSING', '找不到对应的资产文件');
  }
  return asset;
}

async function referenceAssetForSession(session) {
  const s2 = latestSnapshot(session.session_id, 'S2', true);
  if (!s2) {
    throw new StageFailure('SNAPSHOT_NOT_CONFIRMED', 'S2 参考图尚未确认');
  }
  return assetOrFail(s2.payload.reference_asset_id);
}

function resolveBackground() {
  const mode = String(getSetting('s2_background_mode') || 'auto');
  if (mode === 'beige') return { name: '浅米色', hex: '#F5F0E8' };
  if (mode === 'gray') return { name: '浅灰色', hex: '#F2F2F2' };
  return null;
}

async function autoBackground(sourceBuffer) {
  const stats = await sharp(sourceBuffer).rotate().resize(128, 128, { fit: 'inside' }).greyscale().stats();
  const luminance = stats.channels[0].mean;
  if (luminance < 180) {
    return { name: '浅灰色', hex: '#F2F2F2' };
  }
  return { name: '浅米色', hex: '#F5F0E8' };
}

async function runS1Semantic(invocation) {
  const session = getSession(invocation.session_id);
  const sourceAsset = assetOrFail(session.source_asset_id);
  const sourceBuffer = readAssetBuffer(sourceAsset);
  const prompt = getPromptRow(invocation);
  const imageDataUrl = await imageToDataUrl(sourceBuffer, { maxSide: 1024 });
  const { result: text } = await runWithLines('vision', async (line, apiKey) =>
    chatJson({
      line,
      apiKey,
      system: prompt.content,
      userText: '请检查这张产品图片。参考图是第 1 张图像。只输出 JSON。',
      images: [imageDataUrl],
      timeoutMs: (Number(getSetting('timeout_text_seconds')) || 120) * 1000,
    }),
  );
  const parsed = extractJsonObject(text);
  const verdict = parsed.verdict;
  if (!['accept', 'review', 'reject'].includes(verdict)) {
    throw new StageFailure('MODEL_OUTPUT_UNPARSABLE', '模型 verdict 取值不合法', { release: true });
  }
  const issues = asStringArray(parsed.issues, 20, 300);
  const suggestion = asString(parsed.suggestion, 500);
  const physicalMetrics = JSON.parse(session.physical_metrics || '{}');
  if (verdict === 'reject') {
    logEvent('stage_reject', {
      userId: invocation.user_id,
      sessionId: session.session_id,
      invocationId: invocation.invocation_id,
      payload: { stage: 'S1', issues },
    });
  }
  return {
    settle: true,
    snapshot: {
      stage: 'S1',
      payload: { physical_metrics: physicalMetrics, verdict, issues, suggestion },
      inputAssets: [sourceAsset.asset_id],
      outputAssets: [],
    },
  };
}

async function runS2Image(invocation) {
  const session = getSession(invocation.session_id);
  const s1 = getConfirmedSnapshot(session.session_id, 'S1');
  const sourceAsset = assetOrFail(s1.input_assets[0] || session.source_asset_id);
  const sourceBuffer = readAssetBuffer(sourceAsset);
  const prompt = getPromptRow(invocation);
  const background = resolveBackground() || (await autoBackground(sourceBuffer));
  const promptText = renderTemplate(prompt.content, {
    background_color_name: background.name,
    background_color_hex: background.hex,
  });
  try {
    const { result } = await runWithLines('image_edit', async (line, apiKey) => {
      const maxSide = line.config?.max_input_side || 2048;
      const dataUrl = await imageToDataUrl(sourceBuffer, { maxSide });
      return editImage({
        line,
        apiKey,
        prompt: promptText,
        images: [dataUrl],
        timeoutMs: (Number(getSetting('timeout_image_seconds')) || 360) * 1000,
      });
    });
    const asset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'light_reference',
      buffer: result.buffer,
      mimeType: result.mime,
      width: result.width,
      height: result.height,
    });
    return {
      settle: true,
      snapshot: {
        stage: 'S2',
        payload: {
          reference_asset_id: asset.asset_id,
          degraded: false,
          background_color: background.hex === '#F2F2F2' ? 'gray' : 'beige',
          background_hex: background.hex,
          retry_count: 0,
        },
        inputAssets: [sourceAsset.asset_id],
        outputAssets: [asset.asset_id],
      },
    };
  } catch (error) {
    throw new StageFailure('UPSTREAM_ERROR', String(error.message || '浅色底参考图生成失败'), {
      release: true,
      snapshot: {
        stage: 'S2',
        payload: {
          reference_asset_id: sourceAsset.asset_id,
          degraded: true,
          background_color: background.hex === '#F2F2F2' ? 'gray' : 'beige',
          background_hex: background.hex,
          retry_count: 1,
        },
        inputAssets: [sourceAsset.asset_id],
        outputAssets: [],
      },
      nextAction: '接受当前结果继续，或重新上传对比度更高的原图',
    });
  }
}

async function runS3Image(invocation) {
  const session = getSession(invocation.session_id);
  const s2 = getConfirmedSnapshot(session.session_id, 'S2');
  const referenceAsset = assetOrFail(s2.payload.reference_asset_id);
  const referenceBuffer = readAssetBuffer(referenceAsset);
  const prompt = getPromptRow(invocation);
  const angles = getSetting('s3_angles') || ['正面', '侧面', '背面', '俯视', '局部特写'];
  const detailBuffer = await cropDetail(referenceBuffer);
  const promptText = renderTemplate(prompt.content, {
    detail_note: '细节裁切图是第 2 张图像，只用于参考局部细节。',
    angle_list: angles.join('、'),
    angle_count: String(angles.length),
  });
  try {
    const { result } = await runWithLines('image_edit', async (line, apiKey) => {
      const maxSide = line.config?.max_input_side || 2048;
      const first = await imageToDataUrl(referenceBuffer, { maxSide });
      const second = await imageToDataUrl(detailBuffer, { maxSide: 1024 });
      return editImage({
        line,
        apiKey,
        prompt: promptText,
        images: [first, second],
        timeoutMs: (Number(getSetting('timeout_image_seconds')) || 360) * 1000,
      });
    });
    const asset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'multi_angle',
      buffer: result.buffer,
      mimeType: result.mime,
      width: result.width,
      height: result.height,
    });
    return {
      settle: true,
      snapshot: {
        stage: 'S3',
        payload: { multi_angle_asset_id: asset.asset_id, angles, status: 'generated' },
        inputAssets: [referenceAsset.asset_id],
        outputAssets: [asset.asset_id],
      },
    };
  } catch (error) {
    throw new StageFailure('UPSTREAM_ERROR', String(error.message || '多角度合成图生成失败'), {
      release: true,
      nextAction: '重新生成这张图，或跳过继续（视频将围绕正面视角呈现）',
    });
  }
}

async function runS4Fill(invocation) {
  const session = getSession(invocation.session_id);
  const s3 = getConfirmedSnapshot(session.session_id, 'S3');
  const referenceAsset = await referenceAssetForSession(session);
  const referenceBuffer = readAssetBuffer(referenceAsset);
  const prompt = getPromptRow(invocation);
  const meta = JSON.parse(invocation.meta || '{}');
  const productName = asString(meta.product_name);
  const images = [await imageToDataUrl(referenceBuffer, { maxSide: 1024 })];
  let multiNote = '';
  if (s3.payload.status === 'generated' && s3.payload.multi_angle_asset_id) {
    const multiAsset = assetOrFail(s3.payload.multi_angle_asset_id);
    images.push(await imageToDataUrl(readAssetBuffer(multiAsset), { maxSide: 1024 }));
    multiNote = '多角度合成图是第 2 张图像。';
  }
  const promptText = renderTemplate(prompt.content, { multi_note: multiNote });
  const { result: text } = await runWithLines('vision', async (line, apiKey) =>
    chatJson({
      line,
      apiKey,
      system: promptText,
      userText: `产品名称：${productName}\n请补全产品信息，只输出 JSON。`,
      images,
      timeoutMs: (Number(getSetting('timeout_text_seconds')) || 120) * 1000,
    }),
  );
  const parsed = extractJsonObject(text);
  const productInfo = sanitizeProductInfo(parsed, productName);
  return {
    settle: true,
    snapshot: null,
    meta: { result: { product_info: productInfo, filled_by: 'ai' } },
  };
}

function buildSrt(productInfo) {
  const points = (productInfo?.key_selling_points || []).filter(Boolean);
  if (!points.length) return '';
  const totalSeconds = 30;
  const slot = totalSeconds / points.length;
  const fmt = (seconds) => {
    const total = Math.max(0, Math.floor(seconds));
    const hh = String(Math.floor(total / 3600)).padStart(2, '0');
    const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss},000`;
  };
  return points
    .map((point, index) => `${index + 1}\n${fmt(index * slot)} --> ${fmt((index + 1) * slot - 0.1)}\n${point}\n`)
    .join('\n');
}

function buildVideoPrompt(promptRow, { style, productInfo, focus, duration, note = '' }) {
  const forbidden = (productInfo?.forbidden_claims || []).join('；') || '（无）';
  const videoProductInfo = {
    product_name: productInfo?.product_name || '',
    material: productInfo?.material || '',
    core_function: productInfo?.core_function || '',
    target_audience: productInfo?.target_audience || '',
    forbidden_claims: productInfo?.forbidden_claims || [],
  };
  let text = renderTemplate(promptRow.content, {
    duration: String(duration),
    product_info_json: JSON.stringify(videoProductInfo, null, 0),
    style_name: style.name,
    camera: style.config.camera || '',
    lighting: style.config.lighting || '',
    subtitle: style.config.subtitle || '',
    focus,
    forbidden_claims: forbidden,
  });
  if (note) {
    text += `\n\n创作补充要求（必须遵守）：${note}`;
  }
  return text;
}

function videoLayout() {
  const [w16, h16] = String(getSetting('video_output_16x9') || '1280x720')
    .split('x')
    .map(Number);
  const [w9, h9] = String(getSetting('video_output_9x16') || '720x1280')
    .split('x')
    .map(Number);
  const fps = Number(getSetting('video_concat_fps')) || 30;
  return { w16, h16, w9, h9, fps };
}

async function kenBurnsBuffer({ session, duration, workDir, index }) {
  const referenceAsset = await referenceAssetForSession(session);
  const referenceBuffer = readAssetBuffer(referenceAsset);
  const { w16, h16, fps } = videoLayout();
  fs.mkdirSync(workDir, { recursive: true });
  const sourcePng = path.join(workDir, `kenburns-${index}.png`);
  const outputPath = path.join(workDir, `kenburns-${index}.mp4`);
  await sharp(referenceBuffer).rotate().png().toFile(sourcePng);
  await makeKenBurns({ imagePath: sourcePng, outputPath, width: w16, height: h16, fps, durationSeconds: duration });
  return fs.readFileSync(outputPath);
}

function segmentPlanMap(plan) {
  const map = {};
  for (const entry of plan) {
    map[entry.index] = entry;
  }
  return map;
}

async function generatePendingSegments({ invocation, session, style, promptRow, productInfo, plan, script, reportProgress }) {
  const referenceAsset = await referenceAssetForSession(session);
  const referenceBuffer = readAssetBuffer(referenceAsset);
  const { w16, h16 } = videoLayout();
  const resolution = session.resolution || getSetting('video_resolution_default') || '768p';
  const firstFrame = await prepareFirstFrame(referenceBuffer, w16, h16);
  const firstFrameDataUrl = `data:image/jpeg;base64,${firstFrame.toString('base64')}`;
  const timeoutVideoMs = (Number(getSetting('timeout_video_seconds')) || 900) * 1000;
  const workDir = path.join(STORAGE_DIR, 'tmp', invocation.invocation_id);
  fs.mkdirSync(workDir, { recursive: true });

  const targets = plan.filter((entry) => entry.status === 'todo');
  await Promise.all(
    targets.map(async (entry) => {
      const scriptVisual = script?.segments?.[entry.index]?.visual;
      const focus = scriptVisual || style.config.segments?.[entry.index]?.focus || '产品展示';
      const promptText = buildVideoPrompt(promptRow, {
        style,
        productInfo,
        focus,
        duration: entry.duration_s,
        note: script?.note || '',
      });
      entry.status = 'submitting';
      reportProgress({ segments: { [entry.index]: entry }, phase: 'generating_segments' });
      try {
        const { result } = await runWithLines('video', async (line, apiKey) => {
          const { requestId } = await videoSubmit({
            line,
            apiKey,
            prompt: promptText,
            duration: entry.duration_s,
            resolution,
            ratio: '16:9',
            firstFrame: firstFrameDataUrl,
            timeoutMs: 120000,
          });
          entry.status = 'generating';
          entry.task_id = requestId;
          entry.line_id = line.line_id;
          reportProgress({ segments: { [entry.index]: entry } });
          const buffer = await waitVideo({
            line,
            apiKey,
            requestId,
            deadlineMs: Date.now() + timeoutVideoMs,
            onProgress: (progress) => {
              entry.provider_status = progress.provider_status;
              reportProgress({ segments: { [entry.index]: entry } });
            },
          });
          return { buffer, requestId, lineId: line.line_id };
        });
        const asset = saveBufferAsAsset({
          userId: invocation.user_id,
          sessionId: session.session_id,
          assetType: 'video_segment',
          buffer: result.buffer,
          mimeType: 'video/mp4',
        });
        entry.status = 'done';
        entry.source = 'generated';
        entry.asset_id = asset.asset_id;
        delete entry.provider_status;
        reportProgress({ segments: { [entry.index]: entry } });
      } catch (error) {
        if (error.kind === 'timeout' && error.taskId) {
          entry.status = 'pending_review';
          entry.task_id = error.taskId;
          entry.line_id = error.line_id || entry.line_id || null;
          delete entry.provider_status;
          reportProgress({ segments: { [entry.index]: entry } });
          return;
        }
        entry.status = 'fallback';
        entry.error = String(error.message).slice(0, 200);
        reportProgress({ segments: { [entry.index]: entry } });
        const buffer = await kenBurnsBuffer({ session, duration: entry.duration_s, workDir, index: entry.index });
        const asset = saveBufferAsAsset({
          userId: invocation.user_id,
          sessionId: session.session_id,
          assetType: 'video_segment',
          buffer,
          mimeType: 'video/mp4',
        });
        entry.status = 'done';
        entry.source = 'kenburns';
        entry.asset_id = asset.asset_id;
        reportProgress({ segments: { [entry.index]: entry } });
        logEvent('kenburns_used', {
          userId: invocation.user_id,
          sessionId: session.session_id,
          invocationId: invocation.invocation_id,
          payload: { segment_index: entry.index },
        });
      }
    }),
  );
}

async function assembleFromPlan({ invocation, session, plan }) {
  const { w16, h16, w9, h9, fps } = videoLayout();
  const workDir = path.join(STORAGE_DIR, 'tmp', invocation.invocation_id);
  fs.mkdirSync(workDir, { recursive: true });
  const inputPaths = [];
  const segmentAssets = [];
  try {
    for (const entry of [...plan].sort((a, b) => a.index - b.index)) {
      if (entry.status !== 'done' || !entry.asset_id) {
        throw new StageFailure('SEGMENT_NOT_READY', '还有分镜没有完成，暂时不能拼接');
      }
      const asset = assetOrFail(entry.asset_id);
      const filePath = assetAbsolutePath(asset);
      await probeDuration(filePath);
      inputPaths.push(filePath);
      segmentAssets.push({
        index: entry.index,
        duration_s: entry.duration_s,
        source: entry.source,
        asset_id: entry.asset_id,
      });
    }
    const masterPath = path.join(workDir, 'master-16x9.mp4');
    await concatSegments({ inputPaths, outputPath: masterPath, width: w16, height: h16, fps });
    const masterDuration = await probeDuration(masterPath);
    if (masterDuration < 5) {
      throw new StageFailure('VIDEO_INVALID', '拼接后的视频时长异常');
    }
    const verticalPath = path.join(workDir, 'master-9x16.mp4');
    await makeVertical({ inputPath: masterPath, outputPath: verticalPath, width: w9, height: h9, fps });
    const coverPath = path.join(workDir, 'cover.jpg');
    await extractCover({ videoPath: masterPath, outputPath: coverPath, atSeconds: 0.5 });
    const masterAsset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'video_16x9',
      buffer: fs.readFileSync(masterPath),
      mimeType: 'video/mp4',
      width: w16,
      height: h16,
    });
    const verticalAsset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'video_9x16',
      buffer: fs.readFileSync(verticalPath),
      mimeType: 'video/mp4',
      width: w9,
      height: h9,
    });
    const coverBuffer = fs.readFileSync(coverPath);
    const coverMeta = await verifyImageBuffer(coverBuffer);
    const coverAsset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'cover_frame',
      buffer: coverBuffer,
      mimeType: mimeFromFormat(coverMeta.format),
      width: coverMeta.width,
      height: coverMeta.height,
    });
    return { masterAsset, verticalAsset, coverAsset, duration: masterDuration, segmentAssets };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // 临时目录清理失败不影响交付
    }
  }
}

const TEXT_CHECK_SYSTEM = `你负责检查视频画面中的文字质量。你会看到同一段成片按时间抽取的 3 张画面帧。

请判断画面中是否出现任何可见的文字、字母、数字、汉字、字幕、标签、包装文字、屏幕文字、水印，或模糊、扭曲、拼写错误的伪文字符号。
参考图中原有的 Logo 或图案属于产品本身，不算问题；但如果 Logo 被重绘成乱码文字，需要指出。

只输出一个 JSON 对象：
{"has_text": true 或 false, "findings": ["..."]}

没有文字时 has_text 为 false，findings 为空数组。`;

async function checkVideoText({ invocation, masterAsset }) {
  if (getSetting('s6_text_check_enabled') === false) {
    return { status: 'disabled' };
  }
  const workDir = path.join(STORAGE_DIR, 'tmp', `text-check-${invocation.invocation_id}`);
  fs.mkdirSync(workDir, { recursive: true });
  try {
    const videoPath = assetAbsolutePath(masterAsset);
    const duration = await probeDuration(videoPath);
    const times = [0.2, 0.5, 0.8].map((ratio) => Math.max(0.5, Math.min(duration - 0.3, duration * ratio)));
    const images = [];
    for (let index = 0; index < times.length; index += 1) {
      const framePath = path.join(workDir, `frame-${index}.jpg`);
      await extractCover({ videoPath, outputPath: framePath, atSeconds: times[index] });
      images.push(await imageToDataUrl(fs.readFileSync(framePath), { maxSide: 1024 }));
    }
    const { result: text } = await runWithLines('vision', async (line, apiKey) =>
      chatJson({
        line,
        apiKey,
        system: TEXT_CHECK_SYSTEM,
        userText: '第 1 到 3 张图像依次是成片不同时间的画面帧，请检查画面文字并只输出 JSON。',
        images,
        timeoutMs: (Number(getSetting('timeout_text_seconds')) || 120) * 1000,
      }),
    );
    const parsed = extractJsonObject(text);
    return {
      status: 'checked',
      has_text: parsed.has_text === true || parsed.has_text === 'true',
      findings: asStringArray(parsed.findings || parsed.issues, 5, 200),
      checked_at: new Date().toISOString(),
    };
  } catch (error) {
    return { status: 'failed', message: String(error.message).slice(0, 300) };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // 检查用的临时帧清理失败不影响交付
    }
  }
}

async function buildS6Outcome(invocation, session, plan, script = null) {
  const { masterAsset, verticalAsset, coverAsset, duration, segmentAssets } = await assembleFromPlan({
    invocation,
    session,
    plan,
  });
  const textCheck = await checkVideoText({ invocation, masterAsset });
  const s4 = getConfirmedSnapshot(session.session_id, 'S4');
  const productInfo = s4.payload.skipped ? emptyProductInfo() : sanitizeProductInfo(s4.payload.product_info || {});
  const srt = buildSrt(productInfo);
  let subtitleAsset = null;
  if (srt) {
    subtitleAsset = saveBufferAsAsset({
      userId: invocation.user_id,
      sessionId: session.session_id,
      assetType: 'subtitle',
      buffer: Buffer.from(srt, 'utf8'),
      mimeType: 'application/x-subrip',
    });
  }
  const attemptsRow = get(
    'SELECT COUNT(*) AS count FROM stage_snapshots WHERE session_id = ? AND stage = ?',
    session.session_id,
    'S6',
  );
  const fallbackSegments = segmentAssets
    .filter((item) => item.source === 'kenburns')
    .map((item) => ({ index: item.index, duration_s: item.duration_s, source: 'kenburns' }));
  const assets = [masterAsset.asset_id, verticalAsset.asset_id, coverAsset.asset_id].concat(
    subtitleAsset ? [subtitleAsset.asset_id] : [],
  );
  return {
    settle: true,
    snapshot: {
      stage: 'S6',
      payload: {
        video_16x9_asset_id: masterAsset.asset_id,
        video_9x16_asset_id: verticalAsset.asset_id,
        cover_frame_asset_id: coverAsset.asset_id,
        subtitle_asset_id: subtitleAsset ? subtitleAsset.asset_id : null,
        path: fallbackSegments.length ? 'fallback' : 'single',
        attempts: attemptsRow.count + 1,
        fallback_segments: fallbackSegments,
        segments: segmentAssets,
        duration_s: Number(duration.toFixed(2)),
        resolution: session.resolution,
        script: script || null,
        text_check: textCheck,
      },
      inputAssets: assets,
      outputAssets: assets,
    },
  };
}

function segmentIndicesForRange(startSeconds, endSeconds, durations) {
  const indices = [];
  let cursor = 0;
  for (let index = 0; index < durations.length; index += 1) {
    const start = cursor;
    const end = cursor + durations[index];
    if (end > startSeconds && start < endSeconds) {
      indices.push(index);
    }
    cursor = end;
  }
  return indices;
}

async function runS6(invocation, reportProgress) {
  const session = getSession(invocation.session_id);
  const s5 = getConfirmedSnapshot(session.session_id, 'S5');
  const styleRow = get('SELECT * FROM styles WHERE style_id = ?', s5.payload.style_id);
  if (!styleRow) {
    throw new StageFailure('STYLE_MISSING', '所选风格不存在或已下线，请重新选择风格');
  }
  const s4 = getConfirmedSnapshot(session.session_id, 'S4');
  const style = { ...styleRow, config: JSON.parse(styleRow.config || '{}') };
  const productInfo = s4.payload.skipped ? emptyProductInfo() : sanitizeProductInfo(s4.payload.product_info || {});
  const promptRow = getPromptRow(invocation);
  const durations = getSetting('video_segment_durations') || [15, 15];
  const meta = JSON.parse(invocation.meta || '{}');
  const script = meta.script || null;
  let plan;
  if (meta.mode === 'segment') {
    const previous = latestSnapshot(session.session_id, 'S6', false);
    if (!previous) {
      throw new StageFailure('INVALID_STAGE_TRANSITION', '当前没有可修改的成片快照');
    }
    const range = meta.segment_range || { start_s: 0, end_s: 30 };
    const indices = segmentIndicesForRange(Number(range.start_s), Number(range.end_s), durations);
    if (!indices.length) {
      throw new StageFailure('INVALID_REQUEST', '所选时间范围没有对应的分镜');
    }
    const previousSegments = Array.isArray(previous.payload.segments) ? previous.payload.segments : [];
    plan = durations.map((duration, index) => {
      if (!indices.includes(index)) {
        const old = previousSegments.find((item) => item.index === index);
        if (!old) {
          throw new StageFailure('ASSET_MISSING', `分镜 ${index + 1} 缺少原始素材，请重新生成完整成片`);
        }
        return {
          index,
          duration_s: duration,
          status: 'done',
          source: old.source,
          asset_id: old.asset_id,
          regenerated: false,
        };
      }
      return { index, duration_s: duration, status: 'todo', source: null, asset_id: null, regenerated: true };
    });
  } else {
    plan = durations.map((duration, index) => ({
      index,
      duration_s: duration,
      status: 'todo',
      source: null,
      asset_id: null,
      regenerated: true,
    }));
  }
  reportProgress({ segments: segmentPlanMap(plan), phase: 'preparing' });
  await generatePendingSegments({
    invocation,
    session,
    style,
    promptRow,
    productInfo,
    plan,
    script,
    reportProgress,
  });
  const hasPending = plan.some((entry) => entry.status === 'pending_review');
  if (hasPending) {
    throw new StageFailure('UPSTREAM_TIMEOUT', '视频生成超时，系统正在后台核对结果', {
      release: false,
      pendingReview: true,
      nextAction: '等待后台核对完成，期间不会重复扣费',
    });
  }
  reportProgress({ phase: 'assembling' });
  return buildS6Outcome(invocation, session, plan, script);
}

export async function executeStage(invocation, reportProgress) {
  if (invocation.stage === 'S1') return runS1Semantic(invocation);
  if (invocation.stage === 'S2') return runS2Image(invocation);
  if (invocation.stage === 'S3') return runS3Image(invocation);
  if (invocation.stage === 'S4') return runS4Fill(invocation);
  if (invocation.stage === 'S6') return runS6(invocation, reportProgress);
  throw new StageFailure('INVALID_REQUEST', `未知阶段 ${invocation.stage}`);
}

export async function resolveS6Pending(invocation, meta, { force = false } = {}) {
  const session = getSession(invocation.session_id);
  const planMap = meta.segments || {};
  const plan = Object.values(planMap).sort((a, b) => a.index - b.index);
  const workDir = path.join(STORAGE_DIR, 'tmp', invocation.invocation_id);
  fs.mkdirSync(workDir, { recursive: true });
  const pending = plan.filter((entry) => entry.status === 'pending_review');
  if (!force) {
    for (const entry of pending) {
      if (!entry.line_id || !entry.task_id) {
        entry.status = 'failed';
        continue;
      }
      const line = getLine(entry.line_id);
      if (!line || !line.api_key_cipher) {
        entry.status = 'failed';
        continue;
      }
      try {
        const data = await videoStatus({
          line,
          apiKey: decryptSecret(line.api_key_cipher),
          requestId: entry.task_id,
          timeoutMs: 30000,
        });
        if (data?.status === 'Succeed') {
          const url = data?.results?.videos?.[0]?.url;
          if (!url) {
            entry.status = 'failed';
            continue;
          }
          const buffer = await downloadToBuffer(url, { timeoutMs: 180000 });
          const asset = saveBufferAsAsset({
            userId: invocation.user_id,
            sessionId: session.session_id,
            assetType: 'video_segment',
            buffer,
            mimeType: 'video/mp4',
          });
          entry.status = 'done';
          entry.source = 'generated';
          entry.asset_id = asset.asset_id;
        } else if (data?.status === 'Failed') {
          entry.status = 'failed';
        }
      } catch {
        // 本轮查询失败，保持挂起，等待下一轮或核对窗口结束
      }
    }
  }
  const stillPending = plan.some((entry) => entry.status === 'pending_review');
  if (stillPending) {
    if (force) {
      for (const entry of plan) {
        if (entry.status === 'pending_review') entry.status = 'failed';
      }
    } else {
      return { stillPending: true, plan };
    }
  }
  for (const entry of plan) {
    if (entry.status === 'done' && entry.asset_id) continue;
    try {
      const buffer = await kenBurnsBuffer({ session, duration: entry.duration_s, workDir, index: entry.index });
      const asset = saveBufferAsAsset({
        userId: invocation.user_id,
        sessionId: session.session_id,
        assetType: 'video_segment',
        buffer,
        mimeType: 'video/mp4',
      });
      entry.status = 'done';
      entry.source = 'kenburns';
      entry.asset_id = asset.asset_id;
      logEvent('kenburns_used', {
        userId: invocation.user_id,
        sessionId: session.session_id,
        invocationId: invocation.invocation_id,
        payload: { segment_index: entry.index, trigger: 'pending_review' },
      });
    } catch {
      entry.status = 'failed';
    }
  }
  if (plan.some((entry) => entry.status !== 'done' || !entry.asset_id)) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理失败
    }
    return { stillPending: false, failed: true, plan };
  }
  const outcome = await buildS6Outcome(invocation, session, plan, meta.script || null);
  return { stillPending: false, outcome, plan };
}
