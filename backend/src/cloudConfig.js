// 云服务公开配置：来自 workbuddy_cloud_service 的 publicConfig 返回值。
// 这些值本身不含权限（publishableKey 只标识应用，服务端按 Origin 校验），可随应用分发。
// 若重新激活云服务导致域名或密钥轮换，只需更新本文件的三个值。
export const CLOUD_PUBLIC_CONFIG = {
  resourceId: 'wbcs_47ZQoVpVL4eaKD1IbC0Euf',
  endpoint: 'https://productreel-video.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_xMQWXiLI7B9UqVpXfo7Gkd_e8bliwE6yJg9vFsbWpOmJxWQYmWATMID',
};

// 供管理台/健康检查展示，不返回密钥类字段。
export function publicCloudInfo() {
  return {
    resourceId: CLOUD_PUBLIC_CONFIG.resourceId,
    endpoint: CLOUD_PUBLIC_CONFIG.endpoint,
    configured: Boolean(CLOUD_PUBLIC_CONFIG.endpoint && CLOUD_PUBLIC_CONFIG.publishableKey),
  };
}
