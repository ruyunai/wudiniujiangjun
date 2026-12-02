import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_DATA = path.join(BACKEND_DIR, 'data');
const ROOT_STORAGE = path.join(BACKEND_DIR, 'storage');
const RUN_AI = !process.argv.includes('--no-ai');
const stamp = Date.now();
const testData = path.join(ROOT_DATA, `test-${stamp}`);
const testStorage = path.join(ROOT_STORAGE, `test-${stamp}`);
const PORT = 8920 + Math.floor(Math.random() * 60);
const BASE = `http://127.0.0.1:${PORT}`;
const adminPassword = crypto.randomBytes(12).toString('hex');
const username = `tester_${stamp}`;
const username2 = `other_${stamp}`;

let server = null;
let serverLog = '';
let passed = 0;
const failures = [];
let allOk = false;

function ok(name) {
  passed += 1;
  console.log(`PASS  ${name}`);
}

function fail(name, detail) {
  failures.push({ name, detail });
  console.log(`FAIL  ${name}: ${detail}`);
}

async function check(name, fn) {
  try {
    await fn();
    ok(name);
  } catch (error) {
    fail(name, error.message);
    throw error;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function apiJson(routePath, { method = 'GET', token = null, body, formData } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${BASE}${routePath}`, {
    method,
    headers,
    body: formData || (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: response.status, data, text };
}

async function captcha() {
  const result = await apiJson('/v1/auth/captcha', { method: 'POST', body: {} });
  assert(result.status === 200 && result.data?.captcha_id, '获取验证码失败');
  const question = result.data.question;
  let answer;
  const plus = question.match(/(\d+)\s*\+\s*(\d+)/);
  const minus = question.match(/(\d+)\s*-\s*(\d+)/);
  if (plus) answer = String(Number(plus[1]) + Number(plus[2]));
  else if (minus) answer = String(Number(minus[1]) - Number(minus[2]));
  else throw new Error('无法识别的验证码题目');
  return { captcha_id: result.data.captcha_id, answer };
}

async function registerUser(name) {
  const c = await captcha();
  const result = await apiJson('/v1/auth/register', {
    method: 'POST',
    body: {
      username: name,
      password: 'secret123',
      captcha_id: c.captcha_id,
      captcha_answer: c.answer,
      agreement: true,
    },
  });
  assert(result.status === 201, `注册失败：${result.text}`);
  return result.data;
}

async function loginUser(name, password = 'secret123') {
  const c = await captcha();
  return apiJson('/v1/auth/login', {
    method: 'POST',
    body: { username: name, password, captcha_id: c.captcha_id, captcha_answer: c.answer },
  });
}

async function uploadImage(token, buffer, filename = 'product.jpg') {
  const form = new FormData();
  const mime = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
  form.append('file', new Blob([buffer], { type: mime }), filename);
  return apiJson('/v1/assets', { method: 'POST', token, formData: form });
}

async function waitInvocation(token, invocationId, { maxMinutes = 6 } = {}) {
  const deadline = Date.now() + maxMinutes * 60 * 1000;
  let last = null;
  while (Date.now() < deadline) {
    const result = await apiJson(`/v1/invocations/${invocationId}`, { token });
    assert(result.status === 200, `查询调用失败：${result.text}`);
    last = result.data;
    if (last.status === 'succeeded' || last.status === 'failed') {
      return last;
    }
    await sleep(last.stage === 'S6' ? 6000 : 3000);
  }
  throw new Error(`调用 ${invocationId} 等待超时，最后状态 ${last?.status}`);
}

function probeDuration(filePath) {
  return new Promise((resolve, reject) => {
    execFile(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      (error, stdout) => {
        if (error) reject(error);
        else resolve(Number.parseFloat(stdout.trim()));
      },
    );
  });
}

function probeStreams(filePath) {
  return new Promise((resolve, reject) => {
    execFile(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', filePath],
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          resolve((JSON.parse(stdout).streams || []).map((item) => item.codec_type));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

async function fetchBinary(url) {
  const response = await fetch(url);
  assert(response.ok, `下载失败：HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function startServer() {
  fs.mkdirSync(testData, { recursive: true });
  fs.mkdirSync(testStorage, { recursive: true });
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      PRODUCTREEL_DATA_DIR: testData,
      PRODUCTREEL_STORAGE_DIR: testStorage,
      ADMIN_INITIAL_PASSWORD: adminPassword,
      APP_SECRET: crypto.randomBytes(32).toString('hex'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => {
    serverLog += chunk.toString();
  });
  server.stderr.on('data', (chunk) => {
    serverLog += chunk.toString();
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/v1/health`);
      if (response.ok) return;
    } catch {
      // 等待启动
    }
    await sleep(400);
  }
  throw new Error(`后端启动失败：\n${serverLog}`);
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  server.kill('SIGTERM');
  for (let i = 0; i < 40; i += 1) {
    if (server.exitCode !== null) return;
    await sleep(200);
  }
  server.kill('SIGKILL');
  await sleep(500);
}

function makeGoodImage() {
  return fs.readFileSync(path.join(BACKEND_DIR, 'tests', 'fixtures', 'product.png'));
}

function makeSmallImage() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
    <rect width="400" height="300" fill="#e9e5dc"/>
    <rect x="80" y="50" width="240" height="200" rx="20" fill="#274b6d"/>
    <circle cx="200" cy="150" r="60" fill="#d1495b"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
}

async function adminLogin() {
  const c = await captcha();
  const result = await apiJson('/v1/auth/login', {
    method: 'POST',
    body: {
      username: 'admin',
      password: adminPassword,
      captcha_id: c.captcha_id,
      captcha_answer: c.answer,
    },
  });
  assert(result.status === 200, `管理员登录失败：${result.text}`);
  return result.data.token;
}

async function run() {
  await startServer();
  console.log(`测试服务已启动：${BASE}`);

  await check('健康检查', async () => {
    const result = await apiJson('/v1/health');
    assert(result.status === 200 && result.data.ok === true, '健康检查失败');
  });

  const user = await registerUser(username);
  const token = user.token;
  await check('注册赠送积分', async () => {
    assert(user.credits.available_credits === 128, `新用户积分应为 128，实际 ${user.credits.available_credits}`);
  });

  await check('缺少验证码注册被拒绝', async () => {
    const result = await apiJson('/v1/auth/register', {
      method: 'POST',
      body: { username: `x_${stamp}`, password: 'secret123', agreement: true },
    });
    assert(result.status === 400, `应返回 400，实际 ${result.status}`);
  });

  await check('重复用户名被拒绝', async () => {
    const c = await captcha();
    const result = await apiJson('/v1/auth/register', {
      method: 'POST',
      body: {
        username,
        password: 'secret123',
        captcha_id: c.captcha_id,
        captcha_answer: c.answer,
        agreement: true,
      },
    });
    assert(result.status === 409, `应返回 409，实际 ${result.status}`);
  });

  await check('错误密码登录被拒绝', async () => {
    const result = await loginUser(username, 'wrong-password');
    assert(result.status === 401, `应返回 401，实际 ${result.status}`);
  });

  await check('正确密码登录', async () => {
    const result = await loginUser(username);
    assert(result.status === 200 && result.data.token, '登录失败');
  });

  await check('验证码只能使用一次', async () => {
    const c = await captcha();
    const first = await apiJson('/v1/auth/login', {
      method: 'POST',
      body: {
        username,
        password: 'secret123',
        captcha_id: c.captcha_id,
        captcha_answer: c.answer,
      },
    });
    assert(first.status === 200, '首次使用验证码失败');
    const second = await apiJson('/v1/auth/login', {
      method: 'POST',
      body: {
        username,
        password: 'secret123',
        captcha_id: c.captcha_id,
        captcha_answer: c.answer,
      },
    });
    assert(second.status === 400, '同一验证码应被拒绝');
  });

  const goodImage = await makeGoodImage();
  const smallImage = await makeSmallImage();
  let goodAssetId = null;

  await check('上传非图片被拒绝', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'a.txt');
    const result = await apiJson('/v1/assets', { method: 'POST', token, formData: form });
    assert(result.status === 400, `应返回 400，实际 ${result.status}`);
  });

  await check('超大图片被拒绝', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(16 * 1024 * 1024)], { type: 'image/jpeg' }), 'big.jpg');
    const result = await apiJson('/v1/assets', { method: 'POST', token, formData: form });
    assert(result.status === 400, `应返回 400，实际 ${result.status}`);
  });

  await check('上传产品图片', async () => {
    const result = await uploadImage(token, goodImage, 'product.png');
    assert(result.status === 201 && result.data.asset_id, `上传失败：${result.text}`);
    goodAssetId = result.data.asset_id;
  });

  await check('低分辨率图片被物理闸口拦下', async () => {
    const upload = await uploadImage(token, smallImage, 'small.jpg');
    assert(upload.status === 201, '上传低分辨率图片失败');
    const session = await apiJson('/v1/sessions', {
      method: 'POST',
      token,
      body: { source_asset_id: upload.data.asset_id },
    });
    assert(session.status === 201, `创建任务失败：${session.text}`);
    assert(session.data.verdict === 'reject', `应为 reject，实际 ${session.data.verdict}`);
    const issues = session.data.issues || [];
    assert(issues.some((item) => item.code === 'MIN_SIDE'), '缺少分辨率不达标问题');
    const me = await apiJson('/v1/auth/me', { token });
    assert(me.data.credits.available_credits === 128, '物理层拒绝不应扣积分');
  });

  let sessionId = null;
  let invocationChain = {};

  if (RUN_AI) {
    await check('创建制作任务并完成 S1', async () => {
      const result = await apiJson('/v1/sessions', {
        method: 'POST',
        token,
        body: { source_asset_id: goodAssetId },
      });
      assert(result.status === 201 && result.data.session_id, `创建任务失败：${result.text}`);
      assert(result.data.verdict === 'pending_semantic', `应进入语义检查，实际 ${result.data.verdict}`);
      sessionId = result.data.session_id;
      const invocation = await waitInvocation(token, result.data.invocation_id, { maxMinutes: 4 });
      assert(invocation.status === 'succeeded', `S1 调用失败：${JSON.stringify(invocation.error)}`);
      assert(invocation.snapshot_id, 'S1 没有写入快照');
      invocationChain.S1 = invocation;
    });

    await check('S1 确认并进入 S2', async () => {
      const detail = await apiJson(`/v1/sessions/${sessionId}`, { token });
      const snapshot = detail.data.latest_snapshots.S1;
      assert(snapshot && ['accept', 'review'].includes(snapshot.payload.verdict), 'S1 快照结论异常');
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S1/confirm`, {
        method: 'POST',
        token,
        body: { snapshot_id: snapshot.snapshot_id, risk_acknowledged: true },
      });
      assert(confirm.status === 200, `S1 确认失败：${confirm.text}`);
      const run = await apiJson(`/v1/sessions/${sessionId}/stages/S2/run`, { method: 'POST', token, body: {} });
      assert(run.status === 200, `S2 启动失败：${run.text}`);
      invocationChain.S2 = { invocation_id: run.data.invocation_id };
    });

    await check('S2 生成浅色底参考图', async () => {
      const invocation = await waitInvocation(token, invocationChain.S2.invocation_id, { maxMinutes: 10 });
      assert(invocation.status === 'succeeded', `S2 调用失败：${JSON.stringify(invocation.error)}`);
      const detail = await apiJson(`/v1/sessions/${sessionId}`, { token });
      const snapshot = detail.data.latest_snapshots.S2;
      assert(snapshot && !snapshot.payload.degraded, 'S2 快照缺失或处于降级');
      assert(snapshot.payload.reference_asset_id, 'S2 缺少参考图资产');
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S2/confirm`, {
        method: 'POST',
        token,
        body: { snapshot_id: snapshot.snapshot_id },
      });
      assert(confirm.status === 200, `S2 确认失败：${confirm.text}`);
      const run = await apiJson(`/v1/sessions/${sessionId}/stages/S3/run`, { method: 'POST', token, body: {} });
      assert(run.status === 200, `S3 启动失败：${run.text}`);
      invocationChain.S3 = { invocation_id: run.data.invocation_id };
    });

    await check('S3 生成多角度视图', async () => {
      const invocation = await waitInvocation(token, invocationChain.S3.invocation_id, { maxMinutes: 12 });
      assert(invocation.status === 'succeeded', `S3 调用失败：${JSON.stringify(invocation.error)}`);
      const detail = await apiJson(`/v1/sessions/${sessionId}`, { token });
      const snapshot = detail.data.latest_snapshots.S3;
      assert(snapshot?.payload.multi_angle_asset_id, 'S3 缺少合成图资产');
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S3/confirm`, {
        method: 'POST',
        token,
        body: { snapshot_id: snapshot.snapshot_id },
      });
      assert(confirm.status === 200, `S3 确认失败：${confirm.text}`);
    });

    await check('S4 AI 填写产品信息', async () => {
      const run = await apiJson(`/v1/sessions/${sessionId}/stages/S4/run`, {
        method: 'POST',
        token,
        body: { mode: 'ai_fill', product_name: '便携式蓝牙音箱' },
      });
      assert(run.status === 200, `S4 启动失败：${run.text}`);
      const invocation = await waitInvocation(token, run.data.invocation_id, { maxMinutes: 5 });
      assert(invocation.status === 'succeeded', `S4 调用失败：${JSON.stringify(invocation.error)}`);
      const info = invocation.result?.product_info;
      assert(info && info.product_name === '便携式蓝牙音箱', 'S4 返回的产品信息不正确');
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S4/confirm`, {
        method: 'POST',
        token,
        body: {
          edits: {
            ...info,
            key_selling_points: info.key_selling_points?.length ? info.key_selling_points : ['轻巧便携', '续航持久'],
          },
          filled_by: 'mixed',
        },
      });
      assert(confirm.status === 200, `S4 确认失败：${confirm.text}`);
    });

    await check('S5 选择风格并确认视频脚本', async () => {
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S5/confirm`, {
        method: 'POST',
        token,
        body: { style_id: 'tech', resolution: '480p' },
      });
      assert(confirm.status === 200, `S5 确认失败：${confirm.text}`);
      const scriptPreview = await apiJson(
        `/v1/sessions/${sessionId}/stages/S6/script?style_id=tech`,
        { token },
      );
      assert(scriptPreview.status === 200, `脚本预览失败：${scriptPreview.text}`);
      assert(
        Array.isArray(scriptPreview.data.segments) && scriptPreview.data.segments.length === 2,
        '脚本预览应为两段分镜',
      );
      assert(scriptPreview.data.segments[0].visual.includes('冷光'), '脚本预览没有带入风格镜头说明');
      const run = await apiJson(`/v1/sessions/${sessionId}/stages/S6/run`, {
        method: 'POST',
        token,
        body: {
          mode: 'single',
          script: {
            note: '测试脚本说明：镜头更慢，不要出现任何文字',
            segments: [
              { visual: '产品在冷光中缓慢亮相，镜头平稳推近' },
              { visual: '产品细节缓慢滑移展示，画面干净' },
            ],
          },
        },
      });
      assert(run.status === 200, `S6 启动失败：${run.text}`);
      invocationChain.S6 = { invocation_id: run.data.invocation_id };
    });

    await check('S6 生成 30 秒成片（真实视频模型）', async () => {
      const invocation = await waitInvocation(token, invocationChain.S6.invocation_id, { maxMinutes: 32 });
      assert(invocation.status === 'succeeded', `S6 调用失败：${JSON.stringify(invocation.error)}`);
      const detail = await apiJson(`/v1/sessions/${sessionId}`, { token });
      const snapshot = detail.data.latest_snapshots.S6;
      assert(snapshot, 'S6 快照缺失');
      assert(snapshot.payload.video_16x9_asset_id && snapshot.payload.video_9x16_asset_id, '缺少双版本视频');
      assert(snapshot.payload.duration_s >= 27 && snapshot.payload.duration_s <= 32, `成片时长异常：${snapshot.payload.duration_s}`);
      const sources = (snapshot.payload.segments || []).map((item) => item.source);
      console.log(`  S6 分镜来源：${sources.join(',')}；路径：${snapshot.payload.path}`);
      assert(sources.some((source) => source === 'generated'), `所有分镜都退化为静态镜头：${sources.join(',')}`);
      assert(
        snapshot.payload.script?.note === '测试脚本说明：镜头更慢，不要出现任何文字',
        '脚本说明没有写入 S6 快照',
      );
      assert(
        snapshot.payload.script?.segments?.[0]?.visual?.includes('缓慢亮相'),
        '脚本镜头说明没有写入 S6 快照',
      );
      assert(
        snapshot.payload.text_check && ['checked', 'failed', 'disabled'].includes(snapshot.payload.text_check.status),
        '缺少成片文字检查结果',
      );
      console.log(
        `  文字检查：${snapshot.payload.text_check.status}，has_text=${snapshot.payload.text_check.has_text ?? '未知'}`,
      );
      invocationChain.S6.snapshot = snapshot;
    });

    await check('S6 片段重生成', async () => {
      const run = await apiJson(`/v1/sessions/${sessionId}/stages/S6/run`, {
        method: 'POST',
        token,
        body: { mode: 'segment', start_s: 2, end_s: 8 },
      });
      assert(run.status === 200, `片段重生成启动失败：${run.text}`);
      const invocation = await waitInvocation(token, run.data.invocation_id, { maxMinutes: 25 });
      assert(invocation.status === 'succeeded', `片段重生成失败：${JSON.stringify(invocation.error)}`);
      const detail = await apiJson(`/v1/sessions/${sessionId}`, { token });
      const snapshot = detail.data.latest_snapshots.S6;
      assert(snapshot.payload.attempts >= 2, '片段重生成后尝试次数没有增加');
      assert(
        snapshot.payload.script?.note === '测试脚本说明：镜头更慢，不要出现任何文字',
        '片段重生成后脚本说明丢失',
      );
      invocationChain.S6.snapshot = snapshot;
    });

    await check('确认成片并下载交付文件', async () => {
      const snapshot = invocationChain.S6.snapshot;
      const confirm = await apiJson(`/v1/sessions/${sessionId}/stages/S6/confirm`, {
        method: 'POST',
        token,
        body: { snapshot_id: snapshot.snapshot_id },
      });
      assert(confirm.status === 200, `S6 确认失败：${confirm.text}`);
      const assetIds = [
        snapshot.payload.video_16x9_asset_id,
        snapshot.payload.video_9x16_asset_id,
        snapshot.payload.cover_frame_asset_id,
      ];
      if (snapshot.payload.subtitle_asset_id) assetIds.push(snapshot.payload.subtitle_asset_id);
      const downloadDir = path.join(testStorage, 'download-check');
      fs.mkdirSync(downloadDir, { recursive: true });
      for (const assetId of assetIds) {
        const urlResult = await apiJson(`/v1/assets/${assetId}/url`, { token });
        assert(urlResult.status === 200, `获取下载链接失败：${urlResult.text}`);
        const buffer = await fetchBinary(urlResult.data.url);
        const filePath = path.join(downloadDir, `${assetId}.bin`);
        fs.writeFileSync(filePath, buffer);
        if (assetId === snapshot.payload.video_16x9_asset_id) {
          assert(buffer.length > 200 * 1024, `16:9 视频文件过小：${buffer.length} 字节`);
          const duration = await probeDuration(filePath);
          assert(duration >= 27 && duration <= 32, `16:9 视频时长异常：${duration}`);
          const streams = await probeStreams(filePath);
          assert(streams.includes('audio'), `16:9 成片缺少音轨：${streams.join(',')}`);
        } else if (assetId === snapshot.payload.video_9x16_asset_id) {
          assert(buffer.length > 200 * 1024, `9:16 视频文件过小：${buffer.length} 字节`);
          const duration = await probeDuration(filePath);
          assert(duration >= 27 && duration <= 32, `9:16 视频时长异常：${duration}`);
          const streams = await probeStreams(filePath);
          assert(streams.includes('audio'), `9:16 成片缺少音轨：${streams.join(',')}`);
        } else if (assetId === snapshot.payload.cover_frame_asset_id) {
          const metadata = await sharp(buffer).metadata();
          assert(metadata.width > 0 && metadata.height > 0, '封面帧无法解码');
        } else {
          const subtitleSource = buffer.toString('utf8');
          assert(subtitleSource.includes('-->'), '字幕文件内容异常');
        }
      }
      const me = await apiJson('/v1/auth/me', { token });
      assert(me.data.credits.frozen_credits === 0, `完成后仍有冻结积分：${me.data.credits.frozen_credits}`);
    });

    await check('签名失效的下载链接被拒绝', async () => {
      const assetId = invocationChain.S6.snapshot.payload.video_16x9_asset_id;
      const urlResult = await apiJson(`/v1/assets/${assetId}/url`, { token });
      const url = new URL(urlResult.data.url);
      const sig = url.searchParams.get('sig');
      const tampered = `${url.origin}${url.pathname}?exp=${url.searchParams.get('exp')}&sig=${sig.slice(0, -2)}00`;
      const response = await fetch(tampered);
      assert(response.status === 404, `篡改签名应返回 404，实际 ${response.status}`);
    });
  } else {
    console.log('已跳过真实模型流程（--no-ai）');
  }

  const second = await registerUser(username2);
  const token2 = second.token;

  await check('跨用户访问他人任务被拒绝', async () => {
    if (!sessionId) {
      const fake = await apiJson('/v1/sessions/not-exist', { token: token2 });
      assert(fake.status === 404, '不存在的任务应返回 404');
      return;
    }
    const result = await apiJson(`/v1/sessions/${sessionId}`, { token: token2 });
    assert(result.status === 404, `应返回 404，实际 ${result.status}`);
  });

  await check('普通用户访问管理接口被拒绝', async () => {
    const result = await apiJson('/v1/admin/dashboard', { token });
    assert(result.status === 403, `应返回 403，实际 ${result.status}`);
  });

  await check('未登录访问个人数据被拒绝', async () => {
    const result = await apiJson('/v1/auth/me');
    assert(result.status === 401, `应返回 401，实际 ${result.status}`);
  });

  const adminToken = await adminLogin();

  await check('管理员查看看板', async () => {
    const result = await apiJson('/v1/admin/dashboard', { token: adminToken });
    assert(result.status === 200 && result.data.users.total >= 2, '看板数据异常');
  });

  await check('线路列表不泄露密钥', async () => {
    const result = await apiJson('/v1/admin/providers', { token: adminToken });
    assert(result.status === 200, '查询线路失败');
    const text = JSON.stringify(result.data);
    assert(!text.includes('api_key_cipher'), '接口返回了密钥密文');
    assert(result.data.lines.every((line) => typeof line.key_configured === 'boolean'), '线路缺少密钥配置标记');
  });

  await check('线路协议兼容性校验', async () => {
    const vision = await apiJson('/v1/admin/providers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '第三方视觉测试线路',
        capability: 'vision',
        provider: 'openai_chat',
        base_url: 'https://api.example.com/v1',
        model_id: 'vendor/vision-model',
        priority: 90,
      },
    });
    assert(vision.status === 201, `OpenAI 兼容视觉线路应允许创建：${vision.text}`);
    const badImage = await apiJson('/v1/admin/providers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '协议不匹配图片线路',
        capability: 'image_edit',
        provider: 'openai_chat',
        base_url: 'https://api.example.com',
        model_id: 'vendor/image-model',
        priority: 90,
      },
    });
    assert(badImage.status === 400, `图片编辑不兼容的协议应被拒绝，实际 ${badImage.status}`);
    const badVideo = await apiJson('/v1/admin/providers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '协议不匹配视频线路',
        capability: 'video',
        provider: 'minimax',
        base_url: 'https://api.example.com',
        model_id: 'vendor/video-model',
        priority: 90,
      },
    });
    assert(badVideo.status === 400, `视频生成不兼容的协议应被拒绝，实际 ${badVideo.status}`);
  });

  await check('风格模板提示词预览', async () => {
    const result = await apiJson('/v1/admin/styles/tech/preview', { token: adminToken });
    assert(result.status === 200, `预览失败：${result.text}`);
    assert(Array.isArray(result.data.previews) && result.data.previews.length >= 2, '预览缺少分镜');
    assert(result.data.previews[0].prompt.includes('快速切换'), '预览没有带入风格运镜');
    assert(result.data.previews[0].prompt.includes('示例便携保温杯'), '预览没有带入示例产品信息');
  });

  await check('后台调账与幂等（含扣减）', async () => {
    const before = (await apiJson('/v1/auth/me', { token })).data.credits.available_credits;
    const first = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: 30, reason: '测试调账', client_request_id: 'test-adjust-1' },
    });
    assert(first.status === 200, `调账失败：${first.text}`);
    const replay = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: 30, reason: '测试调账', client_request_id: 'test-adjust-1' },
    });
    assert(replay.status === 200 && replay.data.replayed === true, '同参数重放应返回首次结果');
    const conflict = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: 50, reason: '测试调账', client_request_id: 'test-adjust-1' },
    });
    assert(conflict.status === 409 && conflict.data.code === 'IDEMPOTENCY_KEY_CONFLICT', '同键不同参数应返回 409');
    const afterAdd = (await apiJson('/v1/auth/me', { token })).data.credits.available_credits;
    assert(afterAdd === before + 30, `增加积分后余额不正确：${afterAdd}`);

    const deduct = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: -20, reason: '测试扣减', client_request_id: 'test-adjust-2' },
    });
    assert(deduct.status === 200, `扣减积分失败：${deduct.text}`);
    const afterDeduct = (await apiJson('/v1/auth/me', { token })).data.credits.available_credits;
    assert(afterDeduct === before + 10, `扣减积分后余额不正确：${afterDeduct}`);
    const deductReplay = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: -20, reason: '测试扣减', client_request_id: 'test-adjust-2' },
    });
    assert(deductReplay.status === 200 && deductReplay.data.replayed === true, '扣减重放应返回首次结果');
    const afterReplay = (await apiJson('/v1/auth/me', { token })).data.credits.available_credits;
    assert(afterReplay === afterDeduct, '扣减重放不应重复扣积分');

    const insufficient = await apiJson('/v1/admin/credits/adjust', {
      method: 'POST',
      token: adminToken,
      body: { user_id: user.user.user_id, amount: -999999, reason: '测试超额扣减', client_request_id: 'test-adjust-3' },
    });
    assert(
      insufficient.status === 409 && insufficient.data.code === 'INSUFFICIENT_CREDITS',
      `超额扣减应返回 409，实际 ${insufficient.status}`,
    );
  });

  await check('提示词版本与灰度', async () => {
    const created = await apiJson('/v1/admin/prompts', {
      method: 'POST',
      token: adminToken,
      body: { stage: 'S2_IMAGE', content: '测试用提示词版本，保持产品外观一致。', notes: 'e2e' },
    });
    assert(created.status === 201, `创建提示词失败：${created.text}`);
    const promptId = created.data.prompt.prompt_id;
    const traffic = await apiJson(`/v1/admin/prompts/${promptId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { traffic_percent: 20 },
    });
    assert(traffic.status === 200 && traffic.data.prompt.traffic_percent === 20, '设置灰度失败');
    const stats = await apiJson('/v1/admin/prompts/stats?stage=S2_IMAGE', { token: adminToken });
    assert(stats.status === 200 && Array.isArray(stats.data.stats), '提示词统计失败');
    const reset = await apiJson(`/v1/admin/prompts/${promptId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { traffic_percent: 0 },
    });
    assert(reset.status === 200, '关闭灰度失败');
  });

  await check('设置项校验', async () => {
    const invalid = await apiJson('/v1/admin/settings', {
      method: 'PATCH',
      token: adminToken,
      body: { entries: { s5_resolutions: ['1080p'] } },
    });
    assert(invalid.status === 400, `非法设置应被拒绝，实际 ${invalid.status}`);
    const valid = await apiJson('/v1/admin/settings', {
      method: 'PATCH',
      token: adminToken,
      body: { entries: { price_s4: 2 } },
    });
    assert(valid.status === 200, '修改设置失败');
    const settings = await apiJson('/v1/admin/settings', { token: adminToken });
    assert(settings.data.settings.price_s4.value === 2, '设置没有生效');
    await apiJson('/v1/admin/settings', { method: 'PATCH', token: adminToken, body: { entries: { price_s4: 1 } } });
  });

  await check('手动备份生成文件', async () => {
    const result = await apiJson('/v1/admin/backups', { method: 'POST', token: adminToken, body: {} });
    assert(result.status === 201 && result.data.path, `备份失败：${result.text}`);
    assert(fs.existsSync(path.join(result.data.path, 'app.db')), '备份缺少数据库文件');
    assert(fs.existsSync(path.join(result.data.path, 'manifest.json')), '备份缺少清单文件');
  });

  await check('线路故障自动切换并告警', async () => {
    if (!RUN_AI) {
      const created = await apiJson('/v1/admin/providers', {
        method: 'POST',
        token: adminToken,
        body: {
          name: '坏密钥测试线路',
          capability: 'vision',
          provider: 'siliconflow',
          base_url: 'https://api.siliconflow.cn',
          model_id: 'Qwen/Qwen3-VL-8B-Instruct',
          priority: 1,
          api_key: 'sk-invalid-test-key-0000',
        },
      });
      assert(created.status === 201, `创建线路失败：${created.text}`);
      return;
    }
    const created = await apiJson('/v1/admin/providers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '坏密钥测试线路',
        capability: 'vision',
        provider: 'siliconflow',
        base_url: 'https://api.siliconflow.cn',
        model_id: 'Qwen/Qwen3-VL-8B-Instruct',
        priority: 1,
        api_key: 'sk-invalid-test-key-0000',
      },
    });
    assert(created.status === 201, `创建线路失败：${created.text}`);
    const session = await apiJson('/v1/sessions', {
      method: 'POST',
      token,
      body: { source_asset_id: goodAssetId },
    });
    assert(session.status === 201, `创建任务失败：${session.text}`);
    const invocation = await waitInvocation(token, session.data.invocation_id, { maxMinutes: 4 });
    assert(invocation.status === 'succeeded', `故障切换后调用应成功，实际 ${invocation.status}`);
    const alerts = await apiJson('/v1/admin/alerts?status=open', { token: adminToken });
    assert(
      alerts.data.alerts.some((alert) => alert.code === 'PROVIDER_LINE_DOWN'),
      '缺少线路故障告警',
    );
    const lines = await apiJson('/v1/admin/providers', { token: adminToken });
    const broken = lines.data.lines.find((line) => line.name === '坏密钥测试线路');
    assert(broken.cooldown_until, '坏线路没有进入冷却');
  });

  await check('积分对账无差异', async () => {
    const result = await apiJson('/v1/admin/reconciliation/run', { method: 'POST', token: adminToken, body: {} });
    assert(result.status === 200, `对账失败：${result.text}`);
    assert(result.data.issues.length === 0, `对账发现差异：${JSON.stringify(result.data.issues)}`);
  });

  await check('禁用用户后无法登录', async () => {
    const disable = await apiJson(`/v1/admin/users/${second.user.user_id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'disabled' },
    });
    assert(disable.status === 200, '禁用用户失败');
    const login = await loginUser(username2);
    assert(login.status === 403, `禁用后登录应返回 403，实际 ${login.status}`);
    const enable = await apiJson(`/v1/admin/users/${second.user.user_id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'active' },
    });
    assert(enable.status === 200, '恢复用户失败');
  });

  await check('管理员不能禁用自己', async () => {
    const me = await apiJson('/v1/auth/me', { token: adminToken });
    const result = await apiJson(`/v1/admin/users/${me.data.user.user_id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'disabled' },
    });
    assert(result.status === 400, `应返回 400，实际 ${result.status}`);
  });

  console.log('');
  console.log(`通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length) {
    for (const item of failures) console.log(`- ${item.name}: ${item.detail}`);
    console.log('服务日志尾部：');
    console.log(serverLog.split('\n').slice(-40).join('\n'));
    process.exitCode = 1;
  } else {
    allOk = true;
  }
}

process.on('exit', () => {
  if (server) server.kill('SIGKILL');
});

try {
  await run();
} catch (error) {
  console.error('');
  console.error(`测试中断：${error.message}`);
  console.error('服务日志尾部：');
  console.error(serverLog.split('\n').slice(-60).join('\n'));
  process.exitCode = 1;
} finally {
  await stopServer();
  if (allOk) {
    try {
      fs.rmSync(testData, { recursive: true, force: true });
      fs.rmSync(testStorage, { recursive: true, force: true });
    } catch {
      // 清理失败不影响测试结论
    }
  }
}
