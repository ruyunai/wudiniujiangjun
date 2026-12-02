import { findUserByToken } from './services/auth.js';
import { unauthorized, HttpError } from './lib/http.js';

export function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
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
