import { findUserByToken } from './services/auth.js';
import { unauthorized, HttpError } from './lib/http.js';

export function requireAuth(req, res, next) {
  // 优先用自定义头：WorkBuddy 分享网关会改写 Authorization 为会话 token，
  // 自定义头可完整透传，保证线上分享链接下登录态可用；本地/直连仍兼容 Authorization。
  const custom = String(req.headers['x-app-token'] || '').trim();
  const authHeader = String(req.headers.authorization || '');
  const token = custom || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');
  const user = findUserByToken(token);
  if (!user) {
    return next(unauthorized());
  }
  req.user = user;
  req.tokenHash = user.token_hash;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return next(new HttpError(403, 'FORBIDDEN', '需要管理员权限'));
  }
  next();
}

export function requestOrigin(req) {
  return `${req.protocol}://${req.get('host')}`;
}
