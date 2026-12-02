import { cloud } from './cloudClient.js';

const TABLE = 'productreel_deliveries';

/**
 * 把已交付作品同步到云端数据库（只写非敏感元数据）。
 * 云服务是增强通道：写入失败只记录、不影响本地交付主流程。
 */
export async function syncDeliveryToCloud({ sessionId, userId, styleId, resolution, creditsConsumed, productName }) {
  const row = {
    session_id: String(sessionId || '').slice(0, 100),
    user_id: String(userId || '').slice(0, 100),
    style_id: String(styleId || '').slice(0, 60) || null,
    resolution: String(resolution || '').slice(0, 20) || null,
    credits_consumed: Number.isFinite(creditsConsumed) ? Math.max(0, Math.trunc(creditsConsumed)) : 0,
    product_name: String(productName || '').slice(0, 200) || null,
  };
  try {
    const { data, error } = await cloud.database.from(TABLE).insert(row).select();
    if (error) {
      console.error('[cloud-sync] 云端写入失败：', error.code || error.message);
      return { ok: false, error: error.code || error.message };
    }
    return { ok: true, id: data?.[0]?.id ?? null };
  } catch (error) {
    console.error('[cloud-sync] 云端写入异常：', error?.message || error);
    return { ok: false, error: error?.message || 'unknown' };
  }
}

/** 读取云端交付记录（管理台对账/连通性验证用）。 */
export async function listCloudDeliveries(limit = 20) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const { data, error } = await cloud.database
    .from(TABLE)
    .select('id, session_id, style_id, resolution, credits_consumed, product_name, created_at')
    .order('created_at', { ascending: false })
    .limit(safeLimit);
  if (error) {
    const err = new Error(error.message || '云端读取失败');
    err.code = error.code;
    err.cloud = true;
    throw err;
  }
  return Array.isArray(data) ? data : [];
}
