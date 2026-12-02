import { downloadToBuffer, mimeFromFormat, verifyImageBuffer } from './imaging.js';
import { getSetting } from './settings.js';
import { sleep } from '../lib/http.js';
import { cloudChatText, cloudListModels } from './cloudClient.js';

export class UpstreamError extends Error {
  constructor(kind, message, { status = 0, taskId = null } = {}) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.taskId = taskId;
  }
}

function classifyStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 400 || status === 404 || status === 422) return 'invalid_request';
  if (status >= 500) return 'server';
  return 'server';
}

async function postJson(url, { headers = {}, body, timeoutMs = 120000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const message =
        (data && (data.message || data.error?.message || data.data?.message)) ||
        text.slice(0, 300) ||
        `HTTP ${response.status}`;
      throw new UpstreamError(classifyStatus(response.status), String(message), { status: response.status });
    }
    return data;
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    if (error.name === 'AbortError') {
      throw new UpstreamError('timeout', '上游调用超时');
    }
    throw new UpstreamError('network', `上游网络错误：${error.message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, { headers = {}, timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new UpstreamError(classifyStatus(response.status), `HTTP ${response.status}`, {
        status: response.status,
      });
    }
    return data;
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    if (error.name === 'AbortError') {
      throw new UpstreamError('timeout', '上游调用超时');
    }
    throw new UpstreamError('network', `上游网络错误：${error.message}`);
  } finally {
    clearTimeout(timer);
  }
}

function joinUrl(base, path) {
  const trimmed = String(base).replace(/\/$/, '');
  if (path.startsWith('/v1/') && /\/v1$/i.test(trimmed)) {
    return `${trimmed}${path.slice(3)}`;
  }
  return `${trimmed}${path}`;
}

function extractChatText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
      .trim();
  }
  throw new UpstreamError('server', '上游返回内容为空');
}

export async function chatJson({ line, apiKey, system, userText, images = [], timeoutMs }) {
  const config = line.config || {};

  // WorkBuddy 云服务线路：免密钥，走 SDK（模型列表由云端目录提供）。
  if (line.provider === 'workbuddy') {
    try {
      return await cloudChatText({
        system,
        userText,
        images,
        model: line.model_id || 'auto',
        timeoutMs: timeoutMs || 120000,
      });
    } catch (error) {
      throw new UpstreamError(error.kind || 'server', error.message, { status: error.status || 0 });
    }
  }

  const content = [{ type: 'text', text: userText }];
  for (const imageUrl of images) {
    content.push({ type: 'image_url', image_url: { url: imageUrl } });
  }
  const body = {
    model: line.model_id,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content },
    ],
    temperature: config.temperature ?? 0.2,
    max_tokens: config.max_tokens ?? 4096,
  };
  if (config.json_mode !== false) {
    body.response_format = { type: 'json_object' };
  }
  const send = (payload) =>
    postJson(joinUrl(line.base_url, '/v1/chat/completions'), {
      headers: { Authorization: `Bearer ${apiKey}` },
      body: payload,
      timeoutMs,
    });
  let data;
  try {
    data = await send(body);
  } catch (error) {
    if (body.response_format && error.kind === 'invalid_request') {
      const retryBody = { ...body };
      delete retryBody.response_format;
      data = await send(retryBody);
    } else {
      throw error;
    }
  }
  return extractChatText(data);
}

async function decodeImageResponse(entry) {
  if (entry?.b64_json) {
    return Buffer.from(entry.b64_json, 'base64');
  }
  if (entry?.url) {
    return downloadToBuffer(entry.url, { timeoutMs: 120000 });
  }
  throw new UpstreamError('server', '上游没有返回图片地址');
}

export async function editImage({ line, apiKey, prompt, images, timeoutMs }) {
  const config = line.config || {};
  if (line.provider === 'siliconflow') {
    const body = {
      model: line.model_id,
      prompt,
      image: images[0],
    };
    if (images[1]) body.image2 = images[1];
    if (images[2]) body.image3 = images[2];
    if (config.num_inference_steps) body.num_inference_steps = config.num_inference_steps;
    const send = (payload) =>
      postJson(joinUrl(line.base_url, '/v1/images/generations'), {
        headers: { Authorization: `Bearer ${apiKey}`, 'X-Enable-Watermark': '0' },
        body: payload,
        timeoutMs,
      });
    let data;
    try {
      data = await send(body);
    } catch (error) {
      if (body.num_inference_steps && error.kind === 'invalid_request') {
        const retryBody = { ...body };
        delete retryBody.num_inference_steps;
        data = await send(retryBody);
      } else {
        throw error;
      }
    }
    const entry = data?.images?.[0] || data?.data?.[0];
    const buffer = await decodeImageResponse(entry);
    const info = await verifyImageBuffer(buffer);
    return { buffer, mime: mimeFromFormat(info.format), width: info.width, height: info.height };
  }
  if (line.provider === 'minimax') {
    const body = {
      model: line.model_id,
      prompt,
      images,
      response_format: 'url',
    };
    const data = await postJson(joinUrl(line.base_url, '/v1/images/edits'), {
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
      timeoutMs,
    });
    if (data?.base_resp && data.base_resp.status_code !== 0) {
      throw new UpstreamError('server', `MiniMax 调用失败：${data.base_resp.status_msg || data.base_resp.status_code}`);
    }
    const entry = data?.data?.[0];
    if (entry?.error) {
      throw new UpstreamError('server', `MiniMax 图片生成失败：${entry.error}`);
    }
    const buffer = await decodeImageResponse(entry);
    const info = await verifyImageBuffer(buffer);
    return { buffer, mime: mimeFromFormat(info.format), width: info.width, height: info.height };
  }
  throw new UpstreamError('invalid_request', `不支持的图片线路类型：${line.provider}`);
}

export async function videoSubmit({ line, apiKey, prompt, duration, resolution, ratio, firstFrame, timeoutMs }) {
  const body = {
    model: line.model_id,
    prompt,
    duration,
    resolution,
    ratio,
  };
  if (firstFrame) {
    body.images = [{ url: firstFrame, role: 'first_frame' }];
  }
  const data = await postJson(joinUrl(line.base_url, '/v1/video/submit'), {
    headers: { Authorization: `Bearer ${apiKey}`, 'X-Enable-Watermark': '0' },
    body,
    timeoutMs,
  });
  const requestId = data?.requestId || data?.taskId;
  if (!requestId) {
    throw new UpstreamError('server', '上游没有返回视频任务 ID');
  }
  return { requestId };
}

export async function videoStatus({ line, apiKey, requestId, timeoutMs }) {
  const data = await postJson(joinUrl(line.base_url, '/v1/video/status'), {
    headers: { Authorization: `Bearer ${apiKey}` },
    body: { requestId },
    timeoutMs,
  });
  return data;
}

export async function waitVideo({
  line,
  apiKey,
  requestId,
  deadlineMs,
  onProgress = () => {},
  timeoutMs = 30000,
}) {
  const config = line.config || {};
  const intervalMs = (Number(config.poll_interval_seconds) || 8) * 1000;
  let lastTaskId = requestId;
  while (Date.now() < deadlineMs) {
    const data = await videoStatus({ line, apiKey, requestId, timeoutMs });
    const status = data?.status;
    if (status === 'Succeed') {
      const url = data?.results?.videos?.[0]?.url;
      if (!url) {
        throw new UpstreamError('server', '上游任务成功但没有返回视频地址', { taskId: lastTaskId });
      }
      const buffer = await downloadToBuffer(url, { timeoutMs: 180000 });
      return buffer;
    }
    if (status === 'Failed') {
      throw new UpstreamError('server', `上游视频生成失败：${data?.reason || '未知原因'}`, {
        taskId: lastTaskId,
      });
    }
    onProgress({ provider_status: status });
    await sleep(intervalMs);
  }
  throw new UpstreamError('timeout', '视频生成超时，等待后台核对结果', { taskId: lastTaskId });
}

export async function probeLine(line, apiKey) {
  if (line.provider === 'workbuddy') {
    const ids = await cloudListModels();
    const wanted = String(line.model_id || 'auto');
    const autoAvailable = ids.includes('auto') || ids.length > 0;
    if (wanted !== 'auto' && !ids.includes(wanted) && !autoAvailable) {
      throw new UpstreamError('invalid_request', `云端模型 ${wanted} 不在可用列表中`);
    }
    return { ok: true, detail: `WorkBuddy 云服务连通，模型 ${wanted} 可用（免密钥）` };
  }
  if (line.capability === 'vision') {
    const text = await chatJson({
      line,
      apiKey,
      system: '只回复 JSON。',
      userText: '回复 {"ok":true}',
      timeoutMs: 30000,
    });
    return { ok: true, detail: `模型响应正常：${text.slice(0, 60)}` };
  }
  if (line.provider === 'siliconflow') {
    const data = await getJson(joinUrl(line.base_url, '/v1/models'), {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const ids = (data?.data || []).map((item) => item.id);
    if (!ids.includes(line.model_id)) {
      throw new UpstreamError('invalid_request', `模型 ${line.model_id} 不在当前账号可用列表中`);
    }
    return { ok: true, detail: `模型 ${line.model_id} 在可用列表中` };
  }
  // MiniMax 没有免费探测接口，这里只确认鉴权与接口可达
  const response = await fetch(joinUrl(line.base_url, '/v1/models'), {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.status === 401 || response.status === 403) {
    throw new UpstreamError('auth', `鉴权失败（HTTP ${response.status}）`, { status: response.status });
  }
  return { ok: true, detail: `接口可达（HTTP ${response.status}），生成能力将在首次实际调用时验证` };
}
