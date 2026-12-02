// 云服务接入自检：验证云 LLM（含视觉+JSON）、云数据库写入回读。
// 运行：node scripts/verify-cloud.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloud, cloudListModels } from '../src/services/cloudClient.js';
import { syncDeliveryToCloud, listCloudDeliveries } from '../src/services/cloudSync.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
}

console.log('== WorkBuddy 云服务接入自检 ==');

try {
  const ids = await cloudListModels();
  check('云端模型列表可读', ids.length > 0, `${ids.length} 个模型`);
} catch (error) {
  check('云端模型列表可读', false, error?.message || String(error));
}

// 视觉 + JSON 输出（对应 S1 语义检查的真实调用形态）
try {
  const imagePath = path.join(ROOT, 'tests', 'fixtures', 'product.png');
  const dataUrl = `data:image/png;base64,${fs.readFileSync(imagePath).toString('base64')}`;
  const { cloudChatText } = await import('../src/services/cloudClient.js');
  const text = await cloudChatText({
    system: '你是图片检查助手。只输出 JSON：{"verdict":"accept|review|reject","issues":[],"suggestion":""}',
    userText: '检查这张产品图，只输出 JSON。',
    images: [dataUrl],
    model: 'auto',
    timeoutMs: 90000,
  });
  let verdict = null;
  try {
    verdict = JSON.parse(text).verdict;
  } catch {
    // 容忍模型输出包裹在代码块里
    const m = text.match(/\{[\s\S]*\}/);
    if (m) verdict = JSON.parse(m[0]).verdict;
  }
  check('云 LLM 视觉 + JSON 调用', ['accept', 'review', 'reject'].includes(verdict), `verdict=${verdict}`);
} catch (error) {
  check('云 LLM 视觉 + JSON 调用', false, error?.message || String(error));
}

// 云数据库写入回读
const probeId = `probe-${Date.now()}`;
try {
  const written = await syncDeliveryToCloud({
    sessionId: probeId,
    userId: 'verify-script',
    styleId: 'tech',
    resolution: '768p',
    creditsConsumed: 0,
    productName: '云服务接入自检',
  });
  check('云数据库写入', written.ok, written.ok ? `id=${written.id}` : written.error);
  const rows = await listCloudDeliveries(20);
  const found = rows.some((row) => row.session_id === probeId);
  check('云数据库回读', found, `${rows.length} 条记录（自检记录 ${probeId} 保留在云端，供对账核对）`);
} catch (error) {
  check('云数据库写入回读', false, error?.message || String(error));
}

console.log(failed === 0 ? '\n全部通过。' : `\n${failed} 项失败。`);
process.exit(failed === 0 ? 0 : 1);
