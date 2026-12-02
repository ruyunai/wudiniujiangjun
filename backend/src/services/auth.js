import { randomUUID } from 'node:crypto';
import { get, run, tx } from '../db.js';
import { hashPassword, newToken, sha256Hex, verifyPassword } from '../lib/crypto.js';
import { badRequest, conflict, HttpError, nowIso, unauthorized } from '../lib/http.js';
import { getSetting } from './settings.js';
import { logEvent } from './events.js';

const captchaRate = new Map();
const registerRate = new Map();
const loginFailures = new Map();

const USERNAME_PATTERN = /^[\p{L}\p{N}_-]{2,24}$/u;

function bumpCounter(map, key, windowMs, limit) {
  const now = Date.now();
  const item = map.get(key);
  if (!item || now - item.start > windowMs) {
    map.set(key, { start: now, count: 1 });
    return true;
  }
  item.count += 1;
  return item.count <= limit;
}

export function createCaptcha(ip) {
  if (!bumpCounter(captchaRate, ip, 60 * 60 * 1000, 60)) {
    throw new HttpError(429, 'RATE_LIMITED', '验证码请求过于频繁，请稍后再试');
  }
  const a = 1 + Math.floor(Math.random() * 9);
  const b = 1 + Math.floor(Math.random() * 9);
  const plus = Math.random() >= 0.5;
  const question = plus ? `${a} + ${b} = ?` : `${Math.max(a, b)} - ${Math.min(a, b)} = ?`;
  const answer = String(plus ? a + b : Math.abs(a - b));
  const captchaId = randomUUID();
  run(
    'INSERT INTO captchas (captcha_id, answer, expires_at) VALUES (?, ?, ?)',
    captchaId,
    answer,
    new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  );
  return { captcha_id: captchaId, question };
}

function verifyCaptcha(captchaId, answer) {
  const row = get('SELECT * FROM captchas WHERE captcha_id = ?', String(captchaId || ''));
  if (!row || row.consumed) {
    throw badRequest('验证码无效，请重新获取');
  }
  run('UPDATE captchas SET consumed = 1 WHERE captcha_id = ?', row.captcha_id);
  if (row.expires_at < nowIso()) {
    throw badRequest('验证码已过期，请重新获取');
  }
  if (String(answer || '').trim() !== row.answer) {
    throw badRequest('验证码不正确');
  }
}

function issueToken(userId) {
  const token = newToken();
  const ttlDays = Number(getSetting('session_ttl_days')) || 30;
  run(
    'INSERT INTO auth_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    sha256Hex(token),
    userId,
    nowIso(),
    new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString(),
  );
  return token;
}

export function userPublic(user) {
  return {
    user_id: user.user_id,
    username: user.username,
    display_name: user.display_name,
    role: user.role,
    status: user.status,
  };
}

export function getCredits(userId) {
  const account = get('SELECT available_credits, frozen_credits FROM credit_accounts WHERE user_id = ?', userId);
  return {
    available_credits: account?.available_credits ?? 0,
    frozen_credits: account?.frozen_credits ?? 0,
  };
}

export function register({ username, password, captchaId, captchaAnswer, agreement }, ip) {
  if (!getSetting('registration_enabled')) {
    throw new HttpError(403, 'REGISTRATION_CLOSED', '注册通道已关闭，请联系管理员');
  }
  if (!bumpCounter(registerRate, ip, 60 * 60 * 1000, 30)) {
    throw new HttpError(429, 'RATE_LIMITED', '注册请求过于频繁，请稍后再试');
  }
  if (agreement !== true) {
    throw badRequest('请先阅读并同意产品免责协议');
  }
  const name = String(username || '').trim();
  if (!USERNAME_PATTERN.test(name)) {
    throw badRequest('用户名需要 2-24 个字符，只能包含中文、字母、数字、下划线或短横线');
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) {
    throw badRequest('密码长度需要 6-100 位');
  }
  verifyCaptcha(captchaId, captchaAnswer);

  const existing = get('SELECT user_id FROM users WHERE LOWER(username) = LOWER(?)', name);
  if (existing) {
    throw conflict('USERNAME_TAKEN', '该用户名已被注册');
  }
  const userId = randomUUID();
  const now = nowIso();
  const welcomeCredits = Number(getSetting('new_user_credits')) || 0;
  tx(() => {
    run(
      "INSERT INTO users (user_id, username, password_hash, display_name, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)",
      userId,
      name,
      hashPassword(password),
      name,
      now,
      now,
    );
    run(
      'INSERT INTO credit_accounts (user_id, available_credits, frozen_credits, updated_at) VALUES (?, ?, 0, ?)',
      userId,
      welcomeCredits,
      now,
    );
    if (welcomeCredits > 0) {
      run(
        "INSERT INTO ledger_entries (entry_id, user_id, invocation_id, entry_type, amount, idempotency_key, request_fingerprint, source, created_at) VALUES (?, ?, NULL, 'grant', ?, ?, ?, 'welcome', ?)",
        randomUUID(),
        userId,
        welcomeCredits,
        `grant:welcome:${userId}`,
        sha256Hex(`welcome:${userId}:${welcomeCredits}`),
        now,
      );
    }
  });
  const token = issueToken(userId);
  logEvent('user_register', { userId, payload: { username: name } });
  const user = get('SELECT * FROM users WHERE user_id = ?', userId);
  return { token, user: userPublic(user), credits: getCredits(userId) };
}

export function login({ username, password, captchaId, captchaAnswer }, ip) {
  const key = `${String(username || '').trim().toLowerCase()}|${ip}`;
  const failure = loginFailures.get(key);
  if (failure && failure.lockedUntil && Date.now() < failure.lockedUntil) {
    throw new HttpError(429, 'LOGIN_LOCKED', '密码错误次数过多，请 10 分钟后再试');
  }
  const name = String(username || '').trim();
  if (!name || typeof password !== 'string' || !password) {
    throw badRequest('请输入用户名和密码');
  }
  verifyCaptcha(captchaId, captchaAnswer);

  const user = get('SELECT * FROM users WHERE LOWER(username) = LOWER(?)', name);
  if (!user || !verifyPassword(password, user.password_hash)) {
    const item = failure && !failure.lockedUntil ? failure : { count: 0 };
    item.count += 1;
    if (item.count >= 5) {
      item.lockedUntil = Date.now() + 10 * 60 * 1000;
    }
    loginFailures.set(key, item);
    throw unauthorized('用户名或密码不正确');
  }
  if (user.status !== 'active') {
    throw new HttpError(403, 'USER_DISABLED', '账号已被禁用，请联系管理员');
  }
  loginFailures.delete(key);
  const token = issueToken(user.user_id);
  logEvent('user_login', { userId: user.user_id });
  return { token, user: userPublic(user), credits: getCredits(user.user_id) };
}

export function logout(tokenHash) {
  run('UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ?', nowIso(), tokenHash);
}

export function changePassword(user, { oldPassword, newPassword }) {
  if (!verifyPassword(String(oldPassword || ''), user.password_hash)) {
    throw badRequest('原密码不正确');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 100) {
    throw badRequest('新密码长度需要 6-100 位');
  }
  run(
    'UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?',
    hashPassword(newPassword),
    nowIso(),
    user.user_id,
  );
  run('UPDATE auth_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), user.user_id);
  logEvent('password_changed', { userId: user.user_id });
}

export function findUserByToken(rawToken) {
  if (!rawToken) return null;
  const row = get(
    `SELECT u.*, t.token_hash, t.expires_at, t.revoked_at
     FROM auth_tokens t JOIN users u ON u.user_id = t.user_id
     WHERE t.token_hash = ?`,
    sha256Hex(rawToken),
  );
  if (!row || row.revoked_at) return null;
  if (row.expires_at < nowIso()) return null;
  if (row.status !== 'active') return null;
  return row;
}

export function cleanupExpiredTokens() {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  run('DELETE FROM auth_tokens WHERE expires_at < ?', nowIso());
  run('DELETE FROM auth_tokens WHERE revoked_at IS NOT NULL AND revoked_at < ?', cutoff);
  run('DELETE FROM captchas WHERE expires_at < ?', cutoff);
}
