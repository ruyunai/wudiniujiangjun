import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';
import { CLOUD_PUBLIC_CONFIG } from '../cloudConfig.js';

// 全应用共用一个客户端实例：Auth / Database / Storage / LLM 复用同一会话层。
export const cloud = createWorkBuddyCloud({
  endpoint: CLOUD_PUBLIC_CONFIG.endpoint,
  oauthRelayBaseUrl: CLOUD_PUBLIC_CONFIG.oauthRelayBaseUrl,
  publishableKey: CLOUD_PUBLIC_CONFIG.publishableKey,
});

/**
 * 通过 WorkBuddy 云服务调用大模型（免密钥）。
 * SDK 仅支持流式调用，这里收集完整文本后返回，保持与现有 chatJson 相同的返回形态。
 * @returns {Promise<string>}
 */
export async function cloudChatText({ system, userText, images = [], model = 'auto', timeoutMs = 120000 }) {
  const content = [{ type: 'text', text: userText }];
  for (const imageUrl of images) {
    content.push({ type: 'image_url', image_url: { url: imageUrl } });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let text = '';
  try {
    for await (const chunk of cloud.llm.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
      stream: true,
      response_format: { type: 'json_object' },
      signal: controller.signal,
    })) {
      const delta = chunk?.choices?.[0]?.delta;
      if (delta?.content) text += delta.content;
    }
  } catch (error) {
    const code = error?.error?.code || error?.code || '';
    const message = error?.error?.message || error?.message || '云服务模型调用失败';
    const err = new Error(message);
    err.kind = code.startsWith('quota_') ? 'rate_limit' : code.startsWith('auth_') ? 'auth' : 'server';
    err.code = code;
    err.upstream = 'workbuddy-cloud';
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!text.trim()) {
    const err = new Error('云服务模型返回内容为空');
    err.kind = 'server';
    err.upstream = 'workbuddy-cloud';
    throw err;
  }
  return text;
}

/** 拉取云端可用模型 id，用于探测线路连通性。 */
export async function cloudListModels() {
  const models = await cloud.llm.models.list();
  if (!Array.isArray(models)) return [];
  return models.filter((item) => item && item.disabled !== true && item.id).map((item) => item.id);
}
