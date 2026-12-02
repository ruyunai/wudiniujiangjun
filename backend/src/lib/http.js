export class HttpError extends Error {
  constructor(status, code, message, nextAction = '') {
    super(message);
    this.status = status;
    this.code = code;
    this.nextAction = nextAction;
  }
}

export function badRequest(message, code = 'INVALID_REQUEST') {
  return new HttpError(400, code, message);
}

export function unauthorized(message = '请先登录') {
  return new HttpError(401, 'UNAUTHENTICATED', message, '请重新登录');
}

export function notFound(message = '资源不存在') {
  return new HttpError(404, 'NOT_FOUND', message);
}

export function conflict(code, message, nextAction = '') {
  return new HttpError(409, code, message, nextAction);
}

export function unprocessable(code, message, nextAction = '') {
  return new HttpError(422, code, message, nextAction);
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ code: 'INVALID_REQUEST', message: '请求体不是合法的 JSON' });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({
      code: err.code,
      message: err.message,
      next_action: err.nextAction || undefined,
    });
  }
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} 服务器内部错误:`, err);
  return res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: '服务器内部错误，请稍后重试',
  });
}

export function nowIso() {
  return new Date().toISOString();
}

export function addMinutesIso(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export function addDaysIso(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function requireBodyString(body, key, { min = 1, max = 200 } = {}) {
  const value = body?.[key];
  if (typeof value !== 'string') {
    throw badRequest(`缺少参数 ${key}`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw badRequest(`参数 ${key} 长度不合法`);
  }
  return trimmed;
}

export function optionalString(body, key, max = 2000) {
  const value = body?.[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw badRequest(`参数 ${key} 必须是字符串`);
  }
  return value.slice(0, max);
}

export function requirePositiveInt(value, key) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw badRequest(`参数 ${key} 必须是正整数`);
  }
  return number;
}

export function parseJson(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
