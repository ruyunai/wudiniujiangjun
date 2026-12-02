import express from 'express';
import path from 'node:path';
import { PORT, HOST, FRONTEND_DIR, ADMIN_DIR, APP_VERSION } from './config.js';
import { db } from './db.js';
import { errorHandler } from './lib/http.js';
import authRoutes from './routes/auth.js';
import assetsRoutes from './routes/assets.js';
import sessionsRoutes from './routes/sessions.js';
import invocationsRoutes from './routes/invocations.js';
import creditsRoutes from './routes/credits.js';
import stylesRoutes from './routes/styles.js';
import adminRoutes from './routes/admin.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  next();
});

app.get('/v1/health', (req, res) => {
  res.json({
    ok: true,
    version: APP_VERSION,
    uptime_seconds: Math.round(process.uptime()),
    server_time: new Date().toISOString(),
  });
});

app.use('/v1/auth', authRoutes);
app.use('/v1/assets', assetsRoutes);
app.use('/v1/sessions', sessionsRoutes);
app.use('/v1/invocations', invocationsRoutes);
app.use('/v1/credits', creditsRoutes);
app.use('/v1/styles', stylesRoutes);
app.use('/v1/admin', adminRoutes);

app.use('/v1', (req, res) => {
  res.status(404).json({ code: 'NOT_FOUND', message: '接口不存在' });
});

app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

for (const file of ['app.js', 'styles.css']) {
  app.get(`/${file}`, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(FRONTEND_DIR, file));
  });
}

app.get('/admin', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(ADMIN_DIR, 'index.html'));
});
app.use('/admin', express.static(ADMIN_DIR, { index: 'index.html', maxAge: 0 }));

app.use((req, res) => {
  res.status(404).send('页面不存在');
});

app.use((err, req, res, next) => {
  if (err && err.name === 'MulterError') {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      message: err.code === 'LIMIT_FILE_SIZE' ? '图片大小超出限制' : '上传失败，请重试',
    });
    return;
  }
  next(err);
});

app.use(errorHandler);

const server = app.listen(PORT, HOST, () => {
  console.log(`ProductReel 后端已启动：http://${HOST}:${PORT}`);
  console.log(`管理后台：http://${HOST}:${PORT}/admin`);
  console.log(`前端页面：http://${HOST}:${PORT}/`);
  startScheduler();
});

function shutdown() {
  console.log('正在关闭服务…');
  stopScheduler();
  server.close(() => {
    try {
      db.close();
    } catch {
      // 数据库已关闭
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app };
