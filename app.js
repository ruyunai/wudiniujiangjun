const TOKEN_KEY = 'productreel.token';
const SESSION_KEY = 'productreel.sessionId';
const emptyProduct = {
  product_name: '',
  material: '',
  core_function: '',
  target_audience: '',
  key_selling_points: [],
  forbidden_claims: [],
};

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  user: null,
  credits: { available_credits: 0, frozen_credits: 0 },
  sessionId: localStorage.getItem(SESSION_KEY) || '',
  session: null,
  latest: {},
  confirmed: {},
  latestInvocations: {},
  sessions: [],
  styles: [],
  resolutions: ['480p', '768p'],
  defaultResolution: '768p',
  productInfo: { ...emptyProduct },
  aiFilled: false,
  style: 'tech',
  resolution: '768p',
  upload: { assetId: null, dataUrl: '', name: '', size: 0 },
  renderSeq: 0,
  urlCache: new Map(),
  regCaptcha: null,
  loginCaptcha: null,
  busy: false,
  ledger: [],
  segment: { start: 12, end: 18 },
  deliverySide: '16x9',
};

const app = document.querySelector('#app');

const stylesList = [
  { id: 'minimal', name: '极简留白', desc: '静态机位 · 柔光棚拍 · 产品特写' },
  { id: 'lifestyle', name: '生活方式', desc: '手持跟随 · 自然光 · 场景交替' },
  { id: 'tech', name: '科技动效', desc: '快速切换 · 冷光高对比 · 参数卡点' },
  { id: 'social_fast', name: '快节奏种草', desc: '快切节奏 · 明亮高饱和 · 大号字幕' },
  { id: 'premium', name: '高端质感', desc: '缓慢环绕 · 暗调轮廓光 · 克制排版' },
  { id: 'demo', name: '功能演示', desc: '固定机位 · 局部特写 · 步骤字幕' },
];

const iconPaths = {
  home: '<path d="M3 10.8 12 3l9 7.8v9.2a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  addCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  addPhoto: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 13h8M12 9v8M4 17l5-5 4 4 3-3 4 4"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 17v3h16v-3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  arrowLeft: '<path d="m15 18-6-6 6-6"/>',
  arrowRight: '<path d="m9 18 6-6-6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 8a7 7 0 0 1 11.6-2L20 8M4 16l2.3 2A7 7 0 0 0 18 16"/>',
  skip: '<path d="m5 5 10 7-10 7zM19 5v14"/>',
  sparkles: '<path d="m12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  pin: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 9h3v3H7zM14 9h3M14 13h3M7 16h10"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18h1.5a1.5 1.5 0 0 0 0-3H12a2 2 0 0 1 0-4h3a6 6 0 0 0 0-11z"/><circle cx="7.5" cy="10" r="1"/><circle cx="10" cy="6.5" r="1"/><circle cx="15" cy="7" r="1"/>',
  movie: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/>',
  camera: '<path d="M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
  shield: '<path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z"/><path d="m8 12 3 3 5-6"/>',
  receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  gavel: '<path d="m14 4 6 6M12 6l6 6M4 20l7-7M3 21l4-1-3-3zM10 3l11 11"/>',
  logout: '<path d="M10 4H4v16h6M14 8l4 4-4 4M8 12h10"/>',
  edit: '<path d="m4 20 4.5-1 11-11a2 2 0 0 0-4.5-4.5l-11 11z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  play: '<path d="m8 5 11 7-11 7z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  warning: '<path d="M12 3 2 21h20z"/><path d="M12 9v5M12 18h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  toll: '<circle cx="12" cy="12" r="9"/><path d="M15 8.5c-.5-1-1.5-1.5-3-1.5-2 0-3 1-3 2.5 0 3.5 6 1.5 6 5 0 1.5-1 2.5-3 2.5-1.5 0-2.5-.5-3-1.5M12 5v14"/>',
  folder: '<path d="M3 6h7l2 2h9v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="3"/><path d="M8 21h8M12 17v4"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4M11 18h2"/>',
};

function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name] || iconPaths.info}</svg>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function navigate(route) {
  if (currentRoute() === route) {
    renderRoute();
    return;
  }
  location.hash = `/${route}`;
}

function currentRoute() {
  return location.hash.replace(/^#\/?/, '') || 'home';
}

function clearAuth() {
  state.token = '';
  state.user = null;
  state.sessionId = '';
  state.session = null;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(SESSION_KEY);
}

async function api(path, { method = 'GET', body, formData = null } = {}) {
  const headers = {};
  if (state.token) {
    // 分享网关会改写 Authorization，用自定义头透传应用登录态。
    headers['X-App-Token'] = state.token;
  }
  if (body !== undefined && !formData) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/v1${path}`, {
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
  if (!response.ok) {
    if (response.status === 401) {
      clearAuth();
      navigate('login');
    }
    const error = new Error(data?.message || `请求失败（HTTP ${response.status}）`);
    error.code = data?.code;
    error.data = data;
    throw error;
  }
  return data;
}

function toast(message, type = '') {
  const region = document.querySelector('#toast-region');
  if (!region) return;
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  region.append(item);
  window.setTimeout(() => item.remove(), 3200);
}

async function refreshMe() {
  const data = await api('/auth/me');
  state.user = data.user;
  state.credits = data.credits;
  return data;
}

function shell(content, nav = 'create') {
  const initial = state.user?.username?.trim()?.charAt(0) || '访';
  return `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">${icon('video', 20)}</span>ProductReel</div>
        <nav class="side-nav" aria-label="主导航">
          <button class="nav-item ${nav === 'home' ? 'active' : ''}" data-route="home">${icon('home')}首页</button>
          <button class="nav-item ${nav === 'create' ? 'active' : ''}" data-route="upload">${icon('addCircle')}创作</button>
          <button class="nav-item" data-route="home">${icon('video')}作品</button>
          <button class="nav-item ${nav === 'profile' ? 'active' : ''}" data-route="profile">${icon('user')}个人中心</button>
        </nav>
        <div class="sidebar-foot">
          <button class="nav-item" data-action="open-guide">${icon('info')}使用说明</button>
          <button class="nav-item" data-route="profile">${icon('user')}${escapeHtml(state.user?.username || '未登录')}</button>
        </div>
      </aside>
      <header class="mobile-header">
        <div class="brand"><span class="brand-mark">${icon('video', 18)}</span>ProductReel</div>
        <button class="icon-btn" data-route="profile" aria-label="个人中心">${icon('user', 22)}</button>
      </header>
      <main class="main-shell">${content}</main>
      <nav class="bottom-nav" aria-label="移动端导航">
        <button class="${nav === 'home' ? 'active' : ''}" data-route="home">${icon('home')}首页</button>
        <button class="${nav === 'create' ? 'active' : ''}" data-route="upload">${icon('addCircle')}创作</button>
        <button data-route="home">${icon('video')}作品</button>
        <button class="${nav === 'profile' ? 'active' : ''}" data-route="profile">${icon('user')}我的</button>
      </nav>
      <div class="toast-region" id="toast-region" aria-live="polite"></div>
    </div>
  `;
}

function pageHeader(title, subtitle, eyebrow = '') {
  return `
    <header class="page-header">
      <div>
        ${eyebrow ? `<span class="eyebrow">${escapeHtml(eyebrow)}</span>` : ''}
        <h1 class="page-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="page-subtitle">${escapeHtml(subtitle)}</p>` : ''}
      </div>
    </header>
  `;
}

function stepper(current) {
  const labels = ['上传图片', '质量检查', '参考图', '多角度', '产品信息', '风格与成片'];
  return `<div class="stepper" aria-label="制作进度">${labels
    .map((label, index) => {
      const step = index + 1;
      return `<div class="step ${step < current ? 'done' : ''} ${step === current ? 'active' : ''}"><div class="step-bar"></div><span class="step-label">${label}</span></div>`;
    })
    .join('')}</div>`;
}

function stageStep(stage) {
  return { upload: 1, S1: 2, S2: 3, S3: 4, S4: 5, S5: 6, S6: 6, delivered: 6 }[stage] || 1;
}

function emptyState(title, text, action = 'upload', button = '去上传产品图') {
  return `
    <div class="empty">
      <div class="empty-icon">${icon('image', 30)}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(text)}</p>
      <button class="btn btn-primary" data-route="${action}">${icon('addCircle')}${escapeHtml(button)}</button>
    </div>
  `;
}

function notice(kind, text, iconName = 'info') {
  return `<div class="notice ${kind}">${icon(iconName)}<span>${text}</span></div>`;
}

function loadingPanel(text) {
  return `<div class="card card-pad"><div class="progress-track progress-indeterminate"><div class="progress-fill"></div></div><p class="card-text" style="margin-top:14px">${escapeHtml(text)}</p></div>`;
}

function statusLabel(status) {
  return (
    {
      reserved: '排队中',
      running: '处理中',
      succeeded: '已完成',
      failed: '失败',
      timeout_pending_review: '核对中',
    }[status] || status
  );
}

async function assetUrl(assetId) {
  if (!assetId) return '';
  const cached = state.urlCache.get(assetId);
  if (cached && new Date(cached.expires_at).getTime() - Date.now() > 30000) {
    return cached.url;
  }
  const data = await api(`/assets/${assetId}/url`);
  state.urlCache.set(assetId, { url: data.url, expires_at: data.expires_at });
  return data.url;
}

async function hydrateAssets() {
  const nodes = document.querySelectorAll('[data-asset]');
  for (const node of nodes) {
    try {
      const url = await assetUrl(node.dataset.asset);
      if (node.tagName === 'IMG' || node.tagName === 'VIDEO' || node.tagName === 'A') {
        node.src = url;
        if (node.tagName === 'VIDEO') node.load();
      }
    } catch {
      // 单个资源加载失败不阻塞页面
    }
  }
}

async function loadSession() {
  if (!state.sessionId) return null;
  const data = await api(`/sessions/${state.sessionId}`);
  state.session = data.session;
  state.latest = data.latest_snapshots;
  state.confirmed = data.confirmed_snapshots;
  state.latestInvocations = data.latest_invocations;
  state.credits = data.credits;
  if (data.session.style_id) state.style = data.session.style_id;
  if (data.session.resolution) state.resolution = data.session.resolution;
  return state.session;
}

function stageRoute(session) {
  if (!session) return 'upload';
  if (session.current_stage === 'upload') return 'upload';
  if (session.current_stage === 'S1') return 's1';
  if (session.current_stage === 'S2') return 's2';
  if (session.current_stage === 'S3') return 's3';
  if (session.current_stage === 'S4') return 's4';
  if (session.current_stage === 'S5') return 's5';
  if (session.current_stage === 'delivered') return 's6-delivery';
  if (session.current_stage === 'S6') {
    const invocation = state.latestInvocations.S6;
    if (invocation && ['reserved', 'running', 'timeout_pending_review'].includes(invocation.status)) {
      return 's6-generating';
    }
    if (state.latest.S6 && !state.latest.S6.confirmed) return 's6-preview';
    if (invocation && invocation.status === 'failed') return 's6-generating';
    return 's6-script';
  }
  return 'upload';
}

async function requireStage(expectedStage) {
  if (!state.token) {
    navigate('login');
    return false;
  }
  if (!state.sessionId) {
    navigate('upload');
    return false;
  }
  const seq = ++state.renderSeq;
  try {
    const session = await loadSession();
    if (seq !== state.renderSeq) return false;
    if (!session) {
      navigate('upload');
      return false;
    }
    if (expectedStage === 'delivered') {
      return session.current_stage === 'delivered';
    }
    if (expectedStage === 'S5' && session.current_stage === 'S6') {
      return true;
    }
    if (session.current_stage !== expectedStage) {
      navigate(stageRoute(session));
      return false;
    }
    return true;
  } catch (error) {
    toast(error.message, 'error');
    navigate('home');
    return false;
  }
}

async function pollInvocation(invocationId, { seq, onTick } = {}) {
  const startedAt = Date.now();
  for (;;) {
    if (seq !== undefined && seq !== state.renderSeq) return null;
    const data = await api(`/invocations/${invocationId}`);
    if (onTick) onTick(data);
    if (data.status === 'succeeded' || data.status === 'failed') {
      return data;
    }
    if (Date.now() - startedAt > 30 * 60 * 1000) {
      throw new Error('等待时间太长，请刷新页面查看最新结果');
    }
    await sleep(data.stage === 'S6' ? 5000 : 2500);
  }
}

function bindCaptcha(buttonId, questionId, key) {
  const button = document.getElementById(buttonId);
  const question = document.getElementById(questionId);
  if (!button) return;
  button.addEventListener('click', async () => {
    try {
      const data = await api('/auth/captcha', { method: 'POST', body: {} });
      state[key] = data;
      button.textContent = '换一题';
      question.textContent = `题目：${data.question}`;
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

function authLayout(content) {
  return `
    <main class="auth-page">
      <div class="auth-wrap">
        <section class="auth-brand">
          <div class="brand"><span class="brand-mark">${icon('video', 22)}</span>ProductReel</div>
          <h1>一张产品图，<br />完成 30 秒宣传视频。</h1>
          <p>六步确认，质量可控。每个阶段的结果都会保存，随时可以从上次进度继续。</p>
          <div class="notice">${icon('shield')}<span>生成内容仅供创作参考，发布前请自行核实产品信息与素材版权。</span></div>
        </section>
        <section class="auth-card">${content}</section>
      </div>
      <div class="toast-region" id="toast-region" aria-live="polite"></div>
    </main>
  `;
}

function renderLogin() {
  app.innerHTML = authLayout(`
    <h1 class="auth-title">登录账号</h1>
    <p class="auth-sub">用户名、密码和验证码。</p>
    <form id="login-form" novalidate>
      <label class="field">
        <span class="field-label">用户名</span>
        <span class="input-wrap"><span class="input-icon">${icon('user')}</span><input class="input has-icon" name="username" autocomplete="username" placeholder="请输入用户名" /></span>
        <span class="field-error" data-error="username"></span>
      </label>
      <label class="field">
        <span class="field-label">密码</span>
        <span class="input-wrap"><span class="input-icon">${icon('lock')}</span><input class="input has-icon" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" /></span>
        <span class="field-error" data-error="password"></span>
      </label>
      <div class="field">
        <span class="field-label">验证码</span>
        <div class="captcha-row">
          <span class="input-wrap"><span class="input-icon">${icon('pin')}</span><input class="input has-icon" name="captcha" inputmode="numeric" autocomplete="off" placeholder="请输入验证码" /></span>
          <button class="captcha-code" type="button" id="login-captcha-btn">获取</button>
        </div>
        <span class="field-help" id="login-captcha-question">点击右侧按钮获取题目</span>
        <span class="field-error" data-error="captcha"></span>
      </div>
      <button class="btn btn-primary btn-block" type="submit">登录${icon('arrowRight')}</button>
    </form>
    <div class="notice" style="margin-top:18px">${icon('info')}<span>还没有账号？<a href="#/register">去注册</a></span></div>
  `);
  bindCaptcha('login-captcha-btn', 'login-captcha-question', 'loginCaptcha');
  document.querySelector('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    if (!state.loginCaptcha) {
      toast('请先获取验证码', 'error');
      return;
    }
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: {
          username: String(form.get('username') || '').trim(),
          password: String(form.get('password') || ''),
          captcha_id: state.loginCaptcha.captcha_id,
          captcha_answer: String(form.get('captcha') || '').trim(),
        },
      });
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, state.token);
      state.user = data.user;
      state.credits = data.credits;
      state.loginCaptcha = null;
      toast('登录成功', 'success');
      navigate('home');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

function renderRegister() {
  app.innerHTML = authLayout(`
    <h1 class="auth-title">注册账号</h1>
    <p class="auth-sub">只需用户名、密码和验证码。</p>
    <form id="register-form" novalidate>
      <label class="field">
        <span class="field-label">用户名</span>
        <span class="input-wrap"><span class="input-icon">${icon('user')}</span><input class="input has-icon" name="username" autocomplete="username" placeholder="2-24 个字，支持中文、字母、数字" /></span>
        <span class="field-error" data-error="username"></span>
      </label>
      <label class="field">
        <span class="field-label">密码</span>
        <span class="input-wrap"><span class="input-icon">${icon('lock')}</span><input class="input has-icon" name="password" type="password" autocomplete="new-password" placeholder="至少 6 位" /></span>
        <span class="field-error" data-error="password"></span>
      </label>
      <div class="field">
        <span class="field-label">验证码</span>
        <div class="captcha-row">
          <span class="input-wrap"><span class="input-icon">${icon('pin')}</span><input class="input has-icon" name="captcha" inputmode="numeric" autocomplete="off" placeholder="请输入验证码" /></span>
          <button class="captcha-code" type="button" id="register-captcha-btn">获取</button>
        </div>
        <span class="field-help" id="register-captcha-question">点击右侧按钮获取题目</span>
        <span class="field-error" data-error="captcha"></span>
      </div>
      <label class="checkbox-row"><input type="checkbox" name="agreement" /><span>我已阅读并同意《产品免责协议》</span></label>
      <span class="field-error" data-error="agreement"></span>
      <button class="btn btn-primary btn-block" type="submit">注册并开始使用${icon('arrowRight')}</button>
    </form>
    <div class="notice" style="margin-top:18px">${icon('info')}<span>已有账号？<a href="#/login">去登录</a></span></div>
  `);
  bindCaptcha('register-captcha-btn', 'register-captcha-question', 'regCaptcha');
  document.querySelector('#register-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    const username = String(data.get('username') || '').trim();
    const password = String(data.get('password') || '');
    const agreement = data.get('agreement') === 'on';
    const errors = {
      username: username ? '' : '请输入用户名',
      password: password.length >= 6 ? '' : '密码至少需要 6 位',
      captcha: state.regCaptcha ? '' : '请先获取验证码',
      agreement: agreement ? '' : '请先阅读并同意产品免责协议',
    };
    for (const [key, message] of Object.entries(errors)) {
      const target = document.querySelector(`[data-error="${key}"]`);
      if (target) target.textContent = message;
    }
    if (Object.values(errors).some(Boolean)) {
      toast('请检查注册信息', 'error');
      return;
    }
    try {
      const result = await api('/auth/register', {
        method: 'POST',
        body: {
          username,
          password,
          captcha_id: state.regCaptcha.captcha_id,
          captcha_answer: String(data.get('captcha') || '').trim(),
          agreement,
        },
      });
      state.token = result.token;
      localStorage.setItem(TOKEN_KEY, state.token);
      state.user = result.user;
      state.credits = result.credits;
      state.regCaptcha = null;
      toast('注册成功', 'success');
      navigate('home');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderHome() {
  if (!state.token) return navigate('login');
  const seq = ++state.renderSeq;
  try {
    const [me, sessions] = await Promise.all([refreshMe(), api('/sessions?limit=10')]);
    if (seq !== state.renderSeq) return;
    state.sessions = sessions.sessions;
    const recent = state.sessions[0];
    const hasProject = Boolean(recent);
    app.innerHTML = shell(`
      <section class="page">
        <div class="hero">
          <h1>把一张产品图，变成 30 秒宣传视频</h1>
          <p>六个步骤，每步确认。每一步的结果都保存在服务器上，随时继续。</p>
          <div class="hero-actions">
            <button class="btn btn-primary" data-route="upload">${icon('addCircle')}开始制作</button>
            <button class="btn btn-outline" data-action="open-guide">${icon('info')}查看使用说明</button>
          </div>
        </div>
        <div class="stat-grid" style="margin-top:18px">
          <div class="stat"><div class="stat-label">${icon('toll', 16)}可用积分</div><div class="stat-value">${me.credits.available_credits}</div><div class="stat-note">冻结积分 ${me.credits.frozen_credits}</div></div>
          <div class="stat"><div class="stat-label">${icon('video', 16)}我的作品</div><div class="stat-value">${state.sessions.length}</div><div class="stat-note">${hasProject ? '最近任务可继续' : '还没有制作任务'}</div></div>
          <div class="stat"><div class="stat-label">${icon('schedule', 16)}制作方式</div><div class="stat-value" style="font-size:20px">逐步确认</div><div class="stat-note">每个阶段都可以检查与修改</div></div>
        </div>
        <div class="section-title"><h2>最近作品</h2><button class="btn btn-text btn-sm" data-route="profile">查看全部${icon('chevronRight', 16)}</button></div>
        ${hasProject
          ? `<div class="list">${state.sessions
              .slice(0, 3)
              .map(
                (session) => `
            <button class="list-item" data-open-session="${escapeHtml(session.session_id)}">
              <span class="list-icon">${icon('movie')}</span>
              <span class="list-copy">
                <span class="list-label">${escapeHtml(session.product_name || '未命名作品')}</span>
                <span class="list-support">${escapeHtml(stageName(session.current_stage))} · ${new Date(session.updated_at).toLocaleString('zh-CN', { hour12: false })}</span>
              </span>
              ${icon('chevronRight')}
            </button>`,
              )
              .join('')}</div>`
          : emptyState('还没有作品', '上传一张产品图，开始创建你的第一条产品宣传视频。', 'upload', '开始制作')}
        <div class="section-title"><h2>制作流程</h2></div>
        <div class="grid grid-3">
          <div class="card card-pad"><div class="card-title">1. 确认图片</div><p class="card-text">检查清晰度、亮度、主体占比与分辨率。</p></div>
          <div class="card card-pad"><div class="card-title">2. 确认视觉</div><p class="card-text">确认浅色底参考图与多角度视图。</p></div>
          <div class="card card-pad"><div class="card-title">3. 确认成片</div><p class="card-text">填写产品信息、选择风格并检查最终视频。</p></div>
        </div>
      </section>
    `, 'home');
    bindGlobal();
    hydrateAssets();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function stageName(stage) {
  return (
    {
      upload: '待上传',
      S1: '质量检查',
      S2: '参考图',
      S3: '多角度视图',
      S4: '产品信息',
      S5: '风格选择',
      S6: '成片生成',
      delivered: '已交付',
    }[stage] || stage
  );
}

async function renderUpload() {
  if (!state.token) return navigate('login');
  app.innerHTML = shell(`
    <section class="page">
      ${pageHeader('上传产品图', '上传一张清晰的产品照片，服务器会先检查图片质量。', '第 1 步 / 共 6 步')}
      <div class="upload-zone ${state.upload.dataUrl ? 'has-image' : ''}" id="upload-zone">
        ${
          state.upload.dataUrl
            ? `<img src="${state.upload.dataUrl}" alt="已上传的产品图片" />`
            : `<div class="upload-copy">
              <div class="upload-icon">${icon('addPhoto', 34)}</div>
              <h3>选择或拖入产品图片</h3>
              <p>支持 JPG、PNG，最短边至少 640px。建议产品主体清晰、无遮挡、避免过度反光。</p>
              <button class="btn btn-primary" type="button" data-action="choose-file">${icon('upload')}选择产品图片</button>
            </div>`
        }
        <input class="file-input" id="product-file" type="file" accept="image/png,image/jpeg" />
      </div>
      ${
        state.upload.dataUrl
          ? `<div class="preview-toolbar">
            <div class="file-meta">${escapeHtml(state.upload.name)} · ${(state.upload.size / 1024 / 1024).toFixed(2)} MB</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-outline btn-sm" data-action="choose-file">${icon('refresh')}更换图片</button>
              <button class="btn btn-primary btn-sm" id="start-check" ${state.busy ? 'disabled' : ''}>${icon('arrowRight')}${state.busy ? '正在上传…' : '开始质量检查'}</button>
            </div>
          </div>`
          : ''
      }
      ${notice('', `${icon('shield')}<strong>隐私说明：</strong>图片会上传到你自己部署的服务器，存放在私有目录，只有登录后的临时链接可以访问。`)}
    </section>
  `, 'create');
  bindGlobal();
  if (state.upload.assetId) {
    document.querySelector('#start-check')?.addEventListener('click', startSessionFromUpload);
  }
}

function bindUploadZone() {
  const input = document.querySelector('#product-file');
  const zone = document.querySelector('#upload-zone');
  if (!input || !zone) return;
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('dragging');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('dragging');
    const file = event.dataTransfer.files[0];
    if (file) handleUploadFile(file);
  });
  input.addEventListener('change', () => {
    const file = input.files[0];
    if (file) handleUploadFile(file);
  });
}

async function handleUploadFile(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type)) {
    toast('请选择 JPG 或 PNG 图片', 'error');
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    toast('图片大小不能超过 15MB', 'error');
    return;
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
  const formData = new FormData();
  formData.append('file', file);
  state.busy = true;
  try {
    toast('正在上传…');
    const result = await api('/assets', { method: 'POST', formData });
    state.upload = { assetId: result.asset_id, dataUrl, name: file.name, size: file.size };
    state.busy = false;
    toast('图片已上传', 'success');
    renderRoute();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.busy = false;
  }
}

async function startSessionFromUpload() {
  if (!state.upload.assetId || state.busy) return;
  state.busy = true;
  const button = document.querySelector('#start-check');
  if (button) {
    button.disabled = true;
    button.textContent = '正在检查物理指标…';
  }
  try {
    const result = await api('/sessions', {
      method: 'POST',
      body: { source_asset_id: state.upload.assetId },
    });
    state.sessionId = result.session_id;
    localStorage.setItem(SESSION_KEY, state.sessionId);
    state.upload = { assetId: null, dataUrl: state.upload.dataUrl, name: state.upload.name, size: state.upload.size };
    if (result.verdict === 'physical_pass_insufficient_credits') {
      toast('物理指标已通过，但积分不足，请联系管理员补充积分', 'error');
    }
    navigate('s1');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.busy = false;
  }
}

async function renderS1() {
  if (!(await requireStage('S1'))) return;
  const seq = ++state.renderSeq;
  const s1 = state.latest.S1;
  const invocation = state.latestInvocations.S1;
  const metrics = state.session.physical_metrics;
  const metricCards = metrics
    ? `<div class="metric-grid">
        <div class="metric"><div class="metric-head"><span>清晰度</span>${icon('info', 18)}</div><div class="metric-value">${escapeHtml(metrics.laplacian_var)}</div><div class="metric-note">Laplacian 方差</div></div>
        <div class="metric"><div class="metric-head"><span>亮度</span>${icon('info', 18)}</div><div class="metric-value">${escapeHtml(metrics.brightness_mean)}</div><div class="metric-note">画面平均亮度</div></div>
        <div class="metric"><div class="metric-head"><span>主体占比</span>${icon('info', 18)}</div><div class="metric-value">${Math.round((metrics.subject_bbox_ratio || 0) * 100)}%</div><div class="metric-note">产品在画面中的占比</div></div>
        <div class="metric"><div class="metric-head"><span>分辨率</span>${icon('info', 18)}</div><div class="metric-value">${escapeHtml(metrics.min_side_px)}px</div><div class="metric-note">最短边</div></div>
      </div>`
    : '';
  let body = '';
  const semanticRunning = invocation && ['reserved', 'running'].includes(invocation.status);
  if (semanticRunning) {
    body = loadingPanel('正在做语义质量检查，通常需要 10-30 秒…');
  } else if (!s1) {
    if (invocation && invocation.status === 'failed') {
      body = `${notice('notice-error', `质量检查服务调用失败：${escapeHtml(invocation.error_message || '请稍后重试')}`, 'warning')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-route="upload">${icon('upload')}重新上传</button>
          <button class="btn btn-primary" data-action="retry-s1">${icon('refresh')}重试质量检查</button>
        </div>`;
    } else {
      body = `${notice('notice-warning', '物理指标已通过，语义检查尚未开始（可能是积分不足或中断）。', 'warning')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-route="upload">${icon('upload')}重新上传</button>
          <button class="btn btn-primary" data-action="retry-s1">${icon('refresh')}开始质量检查</button>
        </div>`;
    }
  } else if (s1.payload.verdict === 'reject') {
    const issues = s1.payload.issues || [];
    body = `
      ${notice('notice-error', `<strong>图片未通过质量检查。</strong>`, 'warning')}
      <div class="issue-list">${issues.map((issue) => `<div class="issue-item">${escapeHtml(issue)}</div>`).join('')}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button class="btn btn-primary" data-route="upload">${icon('upload')}重新上传</button>
      </div>`;
  } else {
    const review = s1.payload.verdict === 'review';
    body = `
      ${notice(review ? 'notice-warning' : 'notice-success', review ? '检测到轻微问题，继续生成可能影响成片质量。' : '图片检查通过，可以生成浅色底参考图。', review ? 'warning' : 'checkCircle')}
      ${review ? `<div class="issue-list">${(s1.payload.issues || []).map((issue) => `<div class="issue-item">${escapeHtml(issue)}</div>`).join('')}</div>
        <label class="checkbox-row" style="margin-top:12px"><input type="checkbox" id="risk-ack" /><span>我已知晓风险，仍要继续</span></label>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button class="btn btn-outline" data-route="upload">${icon('upload')}重新上传</button>
        <button class="btn btn-primary" id="confirm-s1">${icon('check')}确认，生成参考图</button>
      </div>`;
  }
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(2)}
      ${pageHeader(s1 && s1.payload.verdict === 'reject' ? '图片需要调整后重新上传' : 'S1 质量闸口', '服务器会根据当前配置判定清晰度、亮度、主体占比与分辨率，再做语义检查。', 'S1 质量闸口')}
      <div class="grid grid-2">
        <div class="image-panel">
          <div class="image-stage">${
            state.upload.dataUrl
              ? `<img src="${state.upload.dataUrl}" alt="待检查产品图片" />`
              : `<img data-asset="${escapeHtml(state.session.source_asset_id || '')}" alt="待检查产品图片" />`
          }</div>
          <div class="image-caption"><span>产品原图</span><span>${escapeHtml(state.session.source_asset_id ? '已上传到服务器' : '')}</span></div>
        </div>
        <div>${metricCards}</div>
      </div>
      <div class="card card-pad" style="margin-top:16px">${body}</div>
    </section>
  `, 'create');
  bindGlobal();
  hydrateAssets();
  if (invocation && ['reserved', 'running'].includes(invocation.status)) {
    try {
      const result = await pollInvocation(invocation.invocation_id, { seq });
      if (!result || seq !== state.renderSeq) return;
      renderRoute();
    } catch (error) {
      toast(error.message, 'error');
    }
  }
  document.querySelector('#confirm-s1')?.addEventListener('click', async () => {
    const risk = document.querySelector('#risk-ack');
    if (risk && !risk.checked) {
      toast('请先勾选风险确认', 'error');
      return;
    }
    try {
      await api(`/sessions/${state.sessionId}/stages/S1/confirm`, {
        method: 'POST',
        body: { snapshot_id: s1.snapshot_id, risk_acknowledged: Boolean(risk?.checked) },
      });
      try {
        await api(`/sessions/${state.sessionId}/stages/S2/run`, { method: 'POST', body: {} });
      } catch (runError) {
        toast(runError.message, 'error');
      }
      navigate('s2');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('[data-action="retry-s1"]')?.addEventListener('click', async () => {
    try {
      await api(`/sessions/${state.sessionId}/stages/S1/run`, { method: 'POST', body: {} });
      renderRoute();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderS2() {
  if (!(await requireStage('S2'))) return;
  const seq = ++state.renderSeq;
  let s2 = state.latest.S2;
  let invocation = state.latestInvocations.S2;
  if (!s2 && (!invocation || invocation.status === 'failed')) {
    try {
      await api(`/sessions/${state.sessionId}/stages/S2/run`, { method: 'POST', body: {} });
      await loadSession();
      invocation = state.latestInvocations.S2;
      s2 = state.latest.S2;
    } catch (error) {
      if (error.code !== 'INVOCATION_IN_PROGRESS') {
        toast(error.message, 'error');
      }
      await loadSession();
      invocation = state.latestInvocations.S2;
      s2 = state.latest.S2;
    }
  }
  if (seq !== state.renderSeq) return;
  if (!s2 && invocation && ['reserved', 'running'].includes(invocation.status)) {
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(3)}
        ${pageHeader('正在生成浅色底参考图', '生成通常需要 30-90 秒，可以先离开页面，稍后回来查看。', 'S2 浅色底参考图')}
        ${loadingPanel('图像模型正在处理中…')}
      </section>
    `, 'create');
    bindGlobal();
    try {
      const result = await pollInvocation(invocation.invocation_id, { seq });
      if (!result || seq !== state.renderSeq) return;
      renderRoute();
    } catch (error) {
      toast(error.message, 'error');
    }
    return;
  }
  if (!s2) {
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(3)}
        ${pageHeader('S2 浅色底参考图', '参考图还没有生成结果。', 'S2 浅色底参考图')}
        ${notice('notice-error', '参考图生成没有完成，请重试或重新上传原图。', 'warning')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-route="upload">${icon('upload')}重新上传原图</button>
          <button class="btn btn-primary" data-action="retry-s2">${icon('refresh')}重试生成</button>
        </div>
      </section>
    `, 'create');
    bindGlobal();
    document.querySelector('[data-action="retry-s2"]')?.addEventListener('click', async () => {
      try {
        await api(`/sessions/${state.sessionId}/stages/S2/run`, { method: 'POST', body: {} });
        renderRoute();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
    return;
  }
  const degraded = Boolean(s2.payload.degraded);
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(3)}
      ${pageHeader('确认浅色底参考图', degraded ? '参考图生成失败，已退回你上传的原图。' : '对比原图和参考图，确认后进入多角度视图。', 'S2 浅色底参考图')}
      <div class="compare-grid">
        <div class="image-panel">
          <div class="image-stage"><img data-asset="${escapeHtml(state.confirmed.S1?.input_assets?.[0] || state.session.source_asset_id)}" alt="原图" /></div>
          <div class="image-caption"><span>原图</span><span>上传图片</span></div>
        </div>
        <div class="image-panel">
          <div class="image-stage" style="background:#f2f2f2"><img data-asset="${escapeHtml(s2.payload.reference_asset_id)}" alt="浅色底参考图" /></div>
          <div class="image-caption"><span>浅色底参考图</span><span>${degraded ? '降级：使用原图' : '模型生成'}</span></div>
        </div>
      </div>
      ${degraded ? notice('notice-warning', '浅色底参考图生成失败，已退回你上传的原图，积分已退回。建议重新上传对比度更高的原图，或接受当前结果继续。', 'warning') : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:22px">
        <button class="btn btn-outline" data-action="reupload">${icon('upload')}重新上传原图</button>
        <button class="btn btn-primary" id="accept-s2">${icon('check')}接受此参考图</button>
      </div>
    </section>
  `, 'create');
  bindGlobal();
  hydrateAssets();
  document.querySelector('#accept-s2').addEventListener('click', async () => {
    try {
      await api(`/sessions/${state.sessionId}/stages/S2/confirm`, {
        method: 'POST',
        body: { snapshot_id: s2.snapshot_id },
      });
      await api(`/sessions/${state.sessionId}/stages/S3/run`, { method: 'POST', body: {} });
      navigate('s3');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderS3() {
  if (!(await requireStage('S3'))) return;
  const seq = ++state.renderSeq;
  let s3 = state.latest.S3;
  let invocation = state.latestInvocations.S3;
  if (!s3 && !invocation) {
    try {
      await api(`/sessions/${state.sessionId}/stages/S3/run`, { method: 'POST', body: {} });
      await loadSession();
      invocation = state.latestInvocations.S3;
      s3 = state.latest.S3;
    } catch (error) {
      toast(error.message, 'error');
      await loadSession();
    }
  }
  if (seq !== state.renderSeq) return;
  if (invocation && ['reserved', 'running'].includes(invocation.status)) {
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(4)}
        ${pageHeader('正在生成多角度视图', '通常需要 40-120 秒，可以先离开页面，稍后回来查看。', 'S3 多角度视图')}
        ${loadingPanel('图像模型正在合成多角度视图…')}
      </section>
    `, 'create');
    bindGlobal();
    try {
      const result = await pollInvocation(invocation.invocation_id, { seq });
      if (!result || seq !== state.renderSeq) return;
      renderRoute();
    } catch (error) {
      toast(error.message, 'error');
    }
    return;
  }
  if (!s3) {
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(4)}
        ${pageHeader('S3 多角度视图', '多角度合成图还没有生成结果。', 'S3 多角度视图')}
        ${notice('notice-error', escapeHtml(invocation?.error_message || '生成失败，积分已退回。可以重新生成，或跳过继续。'), 'warning')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-action="regen-s3">${icon('refresh')}重新生成（1 积分）</button>
          <button class="btn btn-text" data-action="skip-s3">${icon('skip')}跳过</button>
        </div>
      </section>
    `, 'create');
    bindGlobal();
    document.querySelector('[data-action="regen-s3"]')?.addEventListener('click', () => regenerateS3());
    document.querySelector('[data-action="skip-s3"]')?.addEventListener('click', () => skipS3());
    return;
  }
  const angles = s3.payload.angles || [];
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(4)}
      ${pageHeader('确认多角度视图', '一张合成图内并列展示产品多个角度，确认外观一致后继续。', 'S3 多角度视图')}
      ${invocation && invocation.status === 'failed' ? notice('notice-error', escapeHtml(invocation.error_message || '上次生成失败，积分已退回。'), 'warning') : ''}
      <div class="angle-stage">
        <img data-asset="${escapeHtml(s3.payload.multi_angle_asset_id)}" alt="多角度视图" />
        <div class="angle-overlay">${angles.map((angle, index) => `<span class="chip ${index === 0 ? 'selected' : ''}">${escapeHtml(angle)}</span>`).join('')}</div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:22px">
        <button class="btn btn-outline" data-action="regen-s3">${icon('refresh')}重新生成（1 积分）</button>
        <button class="btn btn-text" data-action="skip-s3">${icon('skip')}跳过</button>
        <button class="btn btn-primary" id="confirm-s3">${icon('arrowRight')}确认，继续</button>
      </div>
    </section>
  `, 'create');
  bindGlobal();
  hydrateAssets();
  document.querySelector('#confirm-s3').addEventListener('click', async () => {
    try {
      await api(`/sessions/${state.sessionId}/stages/S3/confirm`, {
        method: 'POST',
        body: { snapshot_id: s3.snapshot_id },
      });
      navigate('s4');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('[data-action="regen-s3"]')?.addEventListener('click', () => regenerateS3());
  document.querySelector('[data-action="skip-s3"]')?.addEventListener('click', () => skipS3());
}

async function regenerateS3() {
  try {
    await api(`/sessions/${state.sessionId}/stages/S3/run`, { method: 'POST', body: { regenerate: true } });
    renderRoute();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function skipS3() {
  try {
    await api(`/sessions/${state.sessionId}/stages/S3/confirm`, { method: 'POST', body: { skip: true } });
    navigate('s4');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function repeatRows(key, placeholder) {
  const values = state.productInfo[key] || [];
  if (!values.length) {
    return `<div class="repeat-list" data-repeat="${key}"><div class="repeat-row"><input class="input" data-repeat-input="${key}" placeholder="${escapeHtml(placeholder)}" /><button class="icon-btn" type="button" data-action="remove-repeat" data-key="${key}" aria-label="删除">${icon('trash', 18)}</button></div></div>`;
  }
  return `<div class="repeat-list" data-repeat="${key}">${values
    .map(
      (value, index) => `
    <div class="repeat-row">
      <input class="input" data-repeat-input="${key}" data-index="${index}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" />
      <button class="icon-btn" type="button" data-action="remove-repeat" data-key="${key}" data-index="${index}" aria-label="删除">${icon('trash', 18)}</button>
    </div>`,
    )
    .join('')}</div>`;
}

async function renderS4() {
  if (!(await requireStage('S4'))) return;
  ++state.renderSeq;
  const p = state.productInfo;
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(5)}
      ${pageHeader('填写产品信息', '确认后的产品信息会作为视频脚本与字幕的唯一文本来源。', 'S4 产品信息')}
      <form class="form-card form-card-wide" id="product-form" novalidate>
        <div class="grid grid-2">
          <div>
            <label class="field"><span class="field-label">产品名称</span><input class="input" name="product_name" value="${escapeHtml(p.product_name)}" placeholder="例如：便携式蓝牙音箱" /></label>
            <label class="field"><span class="field-label">材质</span><input class="input" name="material" value="${escapeHtml(p.material)}" placeholder="例如：铝合金 / 硅胶" /></label>
            <label class="field"><span class="field-label">核心功能</span><textarea class="textarea" name="core_function" placeholder="用一句话说明产品用途">${escapeHtml(p.core_function)}</textarea></label>
            <label class="field"><span class="field-label">目标人群</span><input class="input" name="target_audience" value="${escapeHtml(p.target_audience)}" placeholder="例如：通勤上班族" /></label>
          </div>
          <div>
            <div class="field"><span class="field-label">核心卖点</span>${repeatRows('key_selling_points', '输入一个卖点')}<button class="btn btn-text btn-sm" type="button" data-action="add-repeat" data-key="key_selling_points">${icon('add')}添加卖点</button><span class="field-help">卖点将作为字幕短句来源。</span></div>
            <div class="field"><span class="field-label">禁止出现的主张</span>${repeatRows('forbidden_claims', '输入一个禁止主张')}<button class="btn btn-text btn-sm" type="button" data-action="add-repeat" data-key="forbidden_claims">${icon('add')}添加禁止主张</button></div>
            <button class="btn btn-tonal btn-block" type="button" data-action="ai-fill">${icon('sparkles')}AI 一键填写（1 积分）</button>
          </div>
        </div>
        ${notice('', 'AI 只会根据图片和产品名称填写，无法确定的内容会留空。填写结果请自行检查后再确认。')}
        <div id="ai-fill-status"></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-outline" type="button" data-action="skip-product">${icon('skip')}确认跳过（不填信息）</button>
          <button class="btn btn-primary" type="submit">确认并继续${icon('arrowRight')}</button>
        </div>
      </form>
    </section>
  `, 'create');
  bindGlobal();
  bindProductForm();
}

function collectProductForm(form) {
  return {
    product_name: form.elements.product_name.value.trim(),
    material: form.elements.material.value.trim(),
    core_function: form.elements.core_function.value.trim(),
    target_audience: form.elements.target_audience.value.trim(),
    key_selling_points: Array.from(document.querySelectorAll('[data-repeat-input="key_selling_points"]'))
      .map((input) => input.value.trim())
      .filter(Boolean),
    forbidden_claims: Array.from(document.querySelectorAll('[data-repeat-input="forbidden_claims"]'))
      .map((input) => input.value.trim())
      .filter(Boolean),
  };
}

function bindProductForm() {
  const form = document.querySelector('#product-form');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const productInfo = collectProductForm(form);
    if (!productInfo.product_name) {
      toast('请输入产品名称，或选择确认跳过', 'error');
      form.elements.product_name.focus();
      return;
    }
    try {
      await api(`/sessions/${state.sessionId}/stages/S4/confirm`, {
        method: 'POST',
        body: {
          edits: productInfo,
          filled_by: state.aiFilled ? 'mixed' : 'manual',
        },
      });
      state.productInfo = productInfo;
      navigate('s5');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  form.addEventListener('input', (event) => {
    if (['product_name', 'material', 'core_function', 'target_audience'].includes(event.target.name)) {
      state.productInfo[event.target.name] = event.target.value;
    }
    if (event.target.matches('[data-repeat-input]')) {
      const key = event.target.dataset.repeatInput;
      state.productInfo[key] = Array.from(document.querySelectorAll(`[data-repeat-input="${key}"]`)).map(
        (input) => input.value,
      );
    }
  });
  document.querySelector('[data-action="ai-fill"]').addEventListener('click', async () => {
    const name = form.elements.product_name.value.trim();
    if (!name) {
      toast('请先填写产品名称，AI 会以名称为依据补全其他字段', 'error');
      form.elements.product_name.focus();
      return;
    }
    const status = document.querySelector('#ai-fill-status');
    status.innerHTML = loadingPanel('AI 正在根据图片填写产品信息，通常需要 10-30 秒…');
    try {
      const run = await api(`/sessions/${state.sessionId}/stages/S4/run`, {
        method: 'POST',
        body: { mode: 'ai_fill', product_name: name },
      });
      const seq = state.renderSeq;
      const result = await pollInvocation(run.invocation_id, { seq });
      if (!result || seq !== state.renderSeq) return;
      if (result.status !== 'succeeded' || !result.result?.product_info) {
        status.innerHTML = notice('notice-error', escapeHtml(result.error?.message || 'AI 填写失败，积分已退回。可以手动填写或重试。'), 'warning');
        return;
      }
      const info = result.result.product_info;
      state.productInfo = {
        product_name: info.product_name || name,
        material: info.material || '',
        core_function: info.core_function || '',
        target_audience: info.target_audience || '',
        key_selling_points: info.key_selling_points || [],
        forbidden_claims: info.forbidden_claims || [],
      };
      state.aiFilled = true;
      status.innerHTML = '';
      toast('AI 已填写，请检查后确认', 'success');
      renderRoute();
    } catch (error) {
      status.innerHTML = notice('notice-error', escapeHtml(error.message), 'warning');
    }
  });
  document.querySelector('[data-action="skip-product"]').addEventListener('click', async () => {
    try {
      await api(`/sessions/${state.sessionId}/stages/S4/confirm`, { method: 'POST', body: { skip: true } });
      state.productInfo = { ...emptyProduct };
      navigate('s5');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function ensureStyles() {
  const data = await api('/styles');
  state.styles = data.styles;
  state.resolutions = data.resolutions;
  state.defaultResolution = data.default_resolution;
  if (!state.styles.some((style) => style.style_id === state.style)) {
    state.style = state.styles[0]?.style_id || 'tech';
  }
  if (!state.resolutions.includes(state.resolution)) {
    state.resolution = state.defaultResolution;
  }
}

async function renderS5() {
  if (!(await requireStage('S5'))) return;
  ++state.renderSeq;
  await ensureStyles();
  const styleMeta = new Map(stylesList.map((item) => [item.id, item]));
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(6)}
      ${pageHeader('选择视频风格', '六种预设风格分别对应不同的运镜、光线、字幕和节奏。', 'S5 风格选择')}
      <div class="style-grid">
        ${state.styles
          .map((style) => {
            const meta = styleMeta.get(style.style_id) || {};
            return `<button class="style-card style-${escapeHtml(style.style_id)} ${state.style === style.style_id ? 'selected' : ''}" data-style="${escapeHtml(style.style_id)}">
              <div class="style-preview"></div>
              <div class="style-copy">
                <div class="style-name">${escapeHtml(style.name)}${state.style === style.style_id ? icon('checkCircle', 20) : ''}</div>
                <div class="style-desc">${escapeHtml(style.description || meta.desc || '')}</div>
              </div>
            </button>`;
          })
          .join('')}
      </div>
      <div class="card card-pad" style="margin-top:18px">
        <div class="field-label" style="margin-bottom:8px">清晰度</div>
        <div class="chip-row">
          ${state.resolutions
            .map(
              (resolution) =>
                `<button class="chip ${state.resolution === resolution ? 'selected' : ''}" data-resolution="${resolution}">${resolution === '480p' ? '480p · 更省积分' : '768p · 更清晰'}</button>`,
            )
            .join('')}
        </div>
        <p class="card-text" style="margin-top:8px">成片按分辨率与时长计费，选择风格本身不扣费。</p>
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:18px" id="start-s6">${icon('arrowRight')}下一步：确认视频脚本</button>
    </section>
  `, 'create');
  bindGlobal();
  document.querySelectorAll('[data-style]').forEach((button) => {
    button.addEventListener('click', () => {
      state.style = button.dataset.style;
      renderRoute();
    });
  });
  document.querySelectorAll('[data-resolution]').forEach((button) => {
    button.addEventListener('click', () => {
      state.resolution = button.dataset.resolution;
      renderRoute();
    });
  });
  document.querySelector('#start-s6').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      await api(`/sessions/${state.sessionId}/stages/S5/confirm`, {
        method: 'POST',
        body: { style_id: state.style, resolution: state.resolution },
      });
      navigate('s6-script');
    } catch (error) {
      toast(error.message, 'error');
      event.target.disabled = false;
    }
  });
}

async function renderS6Script() {
  if (!(await requireStage('S6'))) return;
  const seq = ++state.renderSeq;
  const runningInvocation = state.latestInvocations.S6;
  if (runningInvocation && ['reserved', 'running', 'timeout_pending_review'].includes(runningInvocation.status)) {
    return navigate('s6-generating');
  }
  if (state.latest.S6 && !state.latest.S6.confirmed) {
    return navigate('s6-preview');
  }
  const s5 = state.confirmed.S5;
  if (!s5) {
    return navigate('s5');
  }
  let script;
  try {
    script = await api(
      `/sessions/${state.sessionId}/stages/S6/script?style_id=${encodeURIComponent(s5.payload.style_id)}`,
    );
  } catch (error) {
    toast(error.message, 'error');
    return navigate('s5');
  }
  if (seq !== state.renderSeq) return;
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(6)}
      ${pageHeader(
        '确认视频脚本',
        '先确认两段镜头的内容，再生成视频，可以明显降低随机性。脚本不会额外扣积分。',
        'S6 视频脚本',
      )}
      <div class="card card-pad">
        ${script.segments
          .map(
            (segment) => `
          <div class="field">
            <span class="field-label">第 ${segment.index + 1} 段 · ${segment.duration_s} 秒 · ${escapeHtml(script.style_name)}</span>
            <textarea class="textarea" data-script-visual="${segment.index}" style="min-height:90px">${escapeHtml(segment.visual)}</textarea>
            <span class="field-help">${
              segment.narration
                ? `字幕文案参考：${escapeHtml(segment.narration)}（字幕单独交付，画面内不生成文字）`
                : '本段没有字幕文案'
            }</span>
          </div>`,
          )
          .join('')}
        <div class="field">
          <span class="field-label">整片补充要求（可留空）</span>
          <textarea class="textarea" id="script-note" style="min-height:80px" placeholder="例如：不要出现任何文字与标签；镜头更慢；避免特写包装正面"></textarea>
        </div>
      </div>
      ${notice('notice-warning', '确认后会按所选清晰度扣视频积分；镜头说明和补充要求会写进视频提示词，画面中不会生成文字或字幕。', 'info')}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button class="btn btn-outline" data-route="s5">${icon('arrowLeft')}返回风格选择</button>
        <button class="btn btn-primary" id="script-generate">${icon('movie')}确认脚本并生成视频</button>
      </div>
    </section>
  `, 'create');
  bindGlobal();
  document.querySelector('#script-generate').addEventListener('click', async (event) => {
    const segments = Array.from(document.querySelectorAll('[data-script-visual]')).map((element) => ({
      visual: element.value.trim(),
    }));
    const note = document.querySelector('#script-note').value.trim();
    event.target.disabled = true;
    try {
      await api(`/sessions/${state.sessionId}/stages/S6/run`, {
        method: 'POST',
        body: { mode: 'single', script: { segments, note } },
      });
      navigate('s6-generating');
    } catch (error) {
      toast(error.message, 'error');
      event.target.disabled = false;
    }
  });
}

function segmentSummary(progress) {
  const segments = progress?.segments ? Object.values(progress.segments) : [];
  if (!segments.length) return '';
  const done = segments.filter((item) => item.status === 'done').length;
  const generating = segments.filter((item) => item.status === 'generating' || item.status === 'submitting').length;
  const pending = segments.filter((item) => item.status === 'pending_review').length;
  return `<div class="progress-note">分镜进度：完成 ${done} / ${segments.length}${generating ? ` · 生成中 ${generating}` : ''}${pending ? ` · 核对中 ${pending}` : ''}</div>`;
}

async function renderS6Generating() {
  if (!(await requireStage('S6'))) return;
  const seq = ++state.renderSeq;
  const invocation = state.latestInvocations.S6;
  if (!invocation) {
    return navigate('s6-script');
  }
  if (invocation.status === 'succeeded') {
    return navigate(state.latest.S6 && !state.latest.S6.confirmed ? 's6-preview' : 's5');
  }
  if (invocation.status === 'failed') {
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(6)}
        ${pageHeader('视频生成没有完成', '积分已经退回。可以重试完整生成，或换一个风格重新生成。', 'S6 成片生成')}
        ${notice('notice-error', escapeHtml(invocation.error_message || '视频生成失败'), 'warning')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-route="s5">${icon('arrowLeft')}返回风格选择</button>
          <button class="btn btn-primary" data-action="retry-s6">${icon('refresh')}重试完整生成</button>
        </div>
      </section>
    `, 'create');
    bindGlobal();
    document.querySelector('[data-action="retry-s6"]')?.addEventListener('click', async () => {
      try {
        await api(`/sessions/${state.sessionId}/stages/S6/run`, { method: 'POST', body: { mode: 'single' } });
        renderRoute();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
    return;
  }
  const probe = await api(`/invocations/${invocation.invocation_id}`);
  if (seq !== state.renderSeq) return;
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(6)}
      ${pageHeader('正在生成 30 秒宣传视频', '生成任务已提交，可以离开页面，完成后会自动保存结果。', 'S6 成片生成')}
      <div class="card card-pad">
        <div class="progress-track progress-indeterminate"><div class="progress-fill"></div></div>
        <div id="s6-progress">${segmentSummary(probe.progress)}${probe.status === 'timeout_pending_review' ? notice('notice-warning', '视频生成超时，积分保持冻结。系统会在核对窗口内继续向模型方确认结果，完成后自动交付，不会重复扣费。', 'warning') : ''}</div>
        <div class="notice" style="margin-top:16px">${icon('info')}<span>视频生成通常需要 4-8 分钟。生成期间可以关闭页面，稍后回到首页继续查看。</span></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <button class="btn btn-outline" data-route="s5">${icon('arrowLeft')}返回风格选择</button>
        </div>
      </div>
    </section>
  `, 'create');
  bindGlobal();
  try {
    const result = await pollInvocation(invocation.invocation_id, {
      seq,
      onTick: (data) => {
        const holder = document.querySelector('#s6-progress');
        if (holder) {
          holder.innerHTML =
            segmentSummary(data.progress) +
            (data.status === 'timeout_pending_review'
              ? notice('notice-warning', '视频生成超时，积分保持冻结。后台核对中，完成后自动交付。', 'warning')
              : '');
        }
      },
    });
    if (!result || seq !== state.renderSeq) return;
    navigate('s6-preview');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function renderS6Preview() {
  if (!(await requireStage('S6'))) return;
  ++state.renderSeq;
  const snapshot = state.latest.S6;
  if (!snapshot || snapshot.confirmed) {
    return navigate('s6-generating');
  }
  const side = state.deliverySide;
  const assetId = side === '16x9' ? snapshot.payload.video_16x9_asset_id : snapshot.payload.video_9x16_asset_id;
  const fallbackNote =
    snapshot.payload.path === 'fallback'
      ? notice('notice-warning', '部分分镜使用了静态镜头替代，成片已完整交付。', 'warning')
      : '';
  const textCheck = snapshot.payload.text_check;
  const textWarning =
    textCheck && textCheck.has_text
      ? `${notice('notice-warning', '自动文字检查发现画面里有文字或类似文字的符号，建议用下方时间范围重新生成对应分镜。', 'warning')}
        <div class="issue-list">${(textCheck.findings || []).map((item) => `<div class="issue-item">${escapeHtml(item)}</div>`).join('')}</div>`
      : textCheck && textCheck.status === 'failed'
        ? notice('', '本次自动文字检查没有完成，不影响成片播放。', 'info')
        : '';
  app.innerHTML = shell(`
    <section class="page">
      ${stepper(6)}
      ${pageHeader('预览并标记问题片段', '播放成片，标记问题片段后可以单独重生成，也可以换一个风格重新生成。', 'S6 成片预览')}
      <div class="video-stage">
        <video data-asset="${escapeHtml(assetId)}" controls playsinline style="width:100%;height:100%;object-fit:contain;background:#000"></video>
      </div>
      <div class="chip-row" style="margin-top:12px">
        <button class="chip ${side === '16x9' ? 'selected' : ''}" data-side="16x9">16:9 横版</button>
        <button class="chip ${side === '9x16' ? 'selected' : ''}" data-side="9x16">9:16 竖版</button>
        <span class="chip">${escapeHtml(snapshot.payload.resolution || '')} · ${escapeHtml(snapshot.payload.duration_s || 30)} 秒 · 第 ${snapshot.payload.attempts} 次尝试</span>
      </div>
      ${fallbackNote}
      ${textWarning}
      ${notice('', '拖动下面两个时间点，选择需要重新生成的时间范围。系统会重新生成覆盖该范围的分镜并重新拼接成片。')}
      <div class="card card-pad" style="margin-top:14px">
        <div class="grid grid-2">
          <label class="field"><span class="field-label">片段开始时间（秒）</span><input class="input" type="number" min="0" max="29" step="1" id="segment-start" value="${state.segment.start}" /></label>
          <label class="field"><span class="field-label">片段结束时间（秒）</span><input class="input" type="number" min="1" max="30" step="1" id="segment-end" value="${state.segment.end}" /></label>
        </div>
        <button class="btn btn-outline" id="regen-segment">${icon('refresh')}重生成所选片段（按片段时长计费）</button>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button class="btn btn-text" data-route="s5">${icon('palette')}换一个风格重生成</button>
        <button class="btn btn-primary" id="confirm-s6">${icon('download')}确认成片并下载</button>
      </div>
    </section>
  `, 'create');
  bindGlobal();
  hydrateAssets();
  document.querySelectorAll('[data-side]').forEach((button) => {
    button.addEventListener('click', () => {
      state.deliverySide = button.dataset.side;
      renderRoute();
    });
  });
  document.querySelector('#regen-segment').addEventListener('click', async (event) => {
    const start = Number(document.querySelector('#segment-start').value);
    const end = Number(document.querySelector('#segment-end').value);
    if (!(end > start) || start < 0 || end > 30) {
      toast('片段起止时间不合法', 'error');
      return;
    }
    state.segment = { start, end };
    event.target.disabled = true;
    try {
      await api(`/sessions/${state.sessionId}/stages/S6/run`, {
        method: 'POST',
        body: { mode: 'segment', start_s: start, end_s: end },
      });
      navigate('s6-generating');
    } catch (error) {
      toast(error.message, 'error');
      event.target.disabled = false;
    }
  });
  document.querySelector('#confirm-s6').addEventListener('click', async () => {
    try {
      await api(`/sessions/${state.sessionId}/stages/S6/confirm`, {
        method: 'POST',
        body: { snapshot_id: snapshot.snapshot_id },
      });
      navigate('s6-delivery');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderDelivery() {
  if (!state.token) return navigate('login');
  if (!state.sessionId) return navigate('upload');
  const seq = ++state.renderSeq;
  try {
    await loadSession();
    if (seq !== state.renderSeq) return;
    if (state.session.current_stage !== 'delivered') {
      return navigate(stageRoute(state.session));
    }
    const snapshot = state.confirmed.S6;
    if (!snapshot) {
      return navigate('s6-generating');
    }
    const product = state.confirmed.S4?.payload?.product_info || {};
    const name = product.product_name || 'ProductReel';
    const downloads = [
      ['video_16x9_asset_id', '16:9 横版 MP4', '30 秒 · 已生成', 'movie'],
      ['video_9x16_asset_id', '9:16 竖版 MP4', '30 秒 · 已生成', 'phone'],
      ['cover_frame_asset_id', '封面帧', '来自成片首帧', 'image'],
      ['subtitle_asset_id', '字幕文件', snapshot.payload.subtitle_asset_id ? '来自已确认卖点' : '未填写卖点，无字幕', 'receipt'],
    ];
    app.innerHTML = shell(`
      <section class="page">
        ${stepper(6)}
        ${pageHeader('你的成片已准备好', '下载链接是临时的，过期后重新点击即可。', 'S6 交付')}
        <div class="delivery-grid">
          ${downloads
            .map(
              ([key, title, note, iconName]) => `
            <div class="download-card">
              <div class="download-icon">${icon(iconName)}</div>
              <div class="download-copy"><div class="download-title">${escapeHtml(title)}</div><div class="download-note">${escapeHtml(note)}</div></div>
              ${
                snapshot.payload[key]
                  ? `<button class="btn btn-tonal btn-sm" data-download="${escapeHtml(snapshot.payload[key])}" data-filename="${escapeHtml(name)}-${escapeHtml(title.replaceAll(' ', '-').replace('MP4', 'mp4'))}">${icon('download')}下载</button>`
                  : '<button class="btn btn-outline btn-sm" disabled>无此文件</button>'
              }
            </div>`,
            )
            .join('')}
        </div>
        ${snapshot.payload.path === 'fallback' ? notice('notice-warning', '部分分镜使用了静态镜头替代，成片已完整交付。', 'warning') : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:22px">
          <button class="btn btn-outline" data-route="upload">${icon('addCircle')}再做一个新品</button>
          <button class="btn btn-primary" data-route="home">${icon('check')}完成</button>
        </div>
      </section>
    `, 'create');
    bindGlobal();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function downloadAsset(assetId, filename) {
  try {
    const url = await assetUrl(assetId);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename || 'download';
    anchor.rel = 'noopener';
    anchor.target = '_blank';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function renderProfile() {
  if (!state.token) return navigate('login');
  const seq = ++state.renderSeq;
  try {
    const [me, sessionsData, ledgerData] = await Promise.all([
      refreshMe(),
      api('/sessions?limit=20'),
      api('/credits/ledger?limit=20'),
    ]);
    if (seq !== state.renderSeq) return;
    state.sessions = sessionsData.sessions;
    state.ledger = ledgerData.entries;
    const initial = state.user.username.trim().charAt(0);
    app.innerHTML = shell(`
      <section class="page">
        ${pageHeader('个人中心', '管理账号、作品、积分和使用记录。')}
        <div class="profile-head">
          <div class="avatar">${escapeHtml(initial)}</div>
          <div><h2 class="profile-name">${escapeHtml(state.user.username)}</h2><p class="profile-sub">${state.user.role === 'admin' ? '管理员' : '普通用户'} · 登录状态保持 30 天</p></div>
        </div>
        <div class="stat-grid" style="margin-top:16px">
          <div class="stat"><div class="stat-label">${icon('toll', 16)}可用积分</div><div class="stat-value">${me.credits.available_credits}</div><div class="stat-note">冻结积分 ${me.credits.frozen_credits}</div></div>
          <div class="stat"><div class="stat-label">${icon('video', 16)}我的作品</div><div class="stat-value">${state.sessions.length}</div><div class="stat-note">进行中与已完成</div></div>
          <div class="stat"><div class="stat-label">${icon('shield', 16)}账号状态</div><div class="stat-value" style="font-size:20px">正常</div><div class="stat-note">数据保存在服务器</div></div>
        </div>
        <div class="section-title"><h2>我的作品</h2></div>
        ${
          state.sessions.length
            ? `<div class="list">${state.sessions
                .map(
                  (session) => `
              <button class="list-item" data-open-session="${escapeHtml(session.session_id)}">
                <span class="list-icon">${icon('movie')}</span>
                <span class="list-copy"><span class="list-label">${escapeHtml(session.product_name || '未命名作品')}</span><span class="list-support">${escapeHtml(stageName(session.current_stage))} · ${new Date(session.updated_at).toLocaleString('zh-CN', { hour12: false })}</span></span>
                ${icon('chevronRight')}
              </button>`,
                )
                .join('')}</div>`
            : emptyState('还没有作品', '上传一张产品图，开始创建你的第一条产品宣传视频。', 'upload', '开始制作')
        }
        <div class="section-title"><h2>积分明细</h2></div>
        ${
          state.ledger.length
            ? `<div class="card card-pad"><table class="simple-table">
                <thead><tr><th>时间</th><th>类型</th><th>积分</th><th>说明</th></tr></thead>
                <tbody>${state.ledger
                  .map(
                    (entry) => `<tr><td>${new Date(entry.created_at).toLocaleString('zh-CN', { hour12: false })}</td><td>${ledgerTypeName(entry.entry_type)}</td><td>${entry.amount}</td><td>${escapeHtml(ledgerSourceName(entry.source))}</td></tr>`,
                  )
                  .join('')}</tbody>
              </table></div>`
            : '<div class="card card-pad"><p class="card-text">还没有积分记录。</p></div>'
        }
        <div class="section-title"><h2>账号安全</h2></div>
        <form class="card card-pad" id="password-form" style="max-width:460px">
          <label class="field"><span class="field-label">原密码</span><input class="input" type="password" name="old_password" autocomplete="current-password" /></label>
          <label class="field"><span class="field-label">新密码（至少 6 位）</span><input class="input" type="password" name="new_password" autocomplete="new-password" /></label>
          <button class="btn btn-outline" type="submit">修改密码</button>
        </form>
        <button class="btn btn-outline btn-block" style="margin-top:22px" data-action="logout">${icon('logout')}退出登录</button>
      </section>
    `, 'profile');
    bindGlobal();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function ledgerTypeName(type) {
  return (
    {
      reserve: '预占',
      settle: '结算',
      release: '退回',
      grant: '调账',
      deduct: '扣减',
      topup: '充值',
    }[type] || type
  );
}

function ledgerSourceName(source) {
  return (
    {
      welcome: '注册赠送',
      stage: '制作消耗',
      admin_adjust: '管理员调账',
    }[source] || source || ''
  );
}

function bindGlobal() {
  document.querySelectorAll('[data-open-session]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.sessionId = button.dataset.openSession;
      localStorage.setItem(SESSION_KEY, state.sessionId);
      state.upload = { assetId: null, dataUrl: '', name: '', size: 0 };
      try {
        await loadSession();
        navigate(stageRoute(state.session));
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  const passwordForm = document.querySelector('#password-form');
  if (passwordForm) {
    passwordForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(passwordForm);
      try {
        await api('/auth/password', {
          method: 'POST',
          body: {
            old_password: String(form.get('old_password')),
            new_password: String(form.get('new_password')),
          },
        });
        toast('密码已修改，请重新登录', 'success');
        clearAuth();
        navigate('login');
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }
}

function handleGlobalClick(event) {
  const routeButton = event.target.closest('[data-route]');
  if (routeButton) {
    navigate(routeButton.dataset.route);
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) {
    const downloadButton = event.target.closest('[data-download]');
    if (downloadButton) {
      downloadAsset(downloadButton.dataset.download, downloadButton.dataset.filename);
    }
    return;
  }
  const action = actionButton.dataset.action;
  if (action === 'choose-file') {
    document.querySelector('#product-file')?.click();
  } else if (action === 'open-guide') {
    toast('上传图片后按六个步骤逐步确认；每一步的结果都会自动保存。');
  } else if (action === 'add-repeat') {
    const key = actionButton.dataset.key;
    state.productInfo[key] = [...(state.productInfo[key] || []), ''];
    renderRoute();
    window.setTimeout(() => {
      const inputs = document.querySelectorAll(`[data-repeat-input="${key}"]`);
      inputs[inputs.length - 1]?.focus();
    }, 0);
  } else if (action === 'remove-repeat') {
    const key = actionButton.dataset.key;
    const index = Number(actionButton.dataset.index || 0);
    state.productInfo[key] = (state.productInfo[key] || []).filter((_, itemIndex) => itemIndex !== index);
    renderRoute();
  } else if (action === 'reupload') {
    state.upload = { assetId: null, dataUrl: '', name: '', size: 0 };
    navigate('upload');
  } else if (action === 'logout') {
    try {
      api('/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    } finally {
      clearAuth();
      toast('已退出登录');
      navigate('login');
    }
  }
}

function renderRoute() {
  state.renderSeq += 1;
  const route = currentRoute();
  const tasks = {
    login: renderLogin,
    register: renderRegister,
    home: renderHome,
    upload: async () => {
      if (!state.token) return navigate('login');
      await renderUpload();
      bindUploadZone();
    },
    s1: renderS1,
    s2: renderS2,
    s3: renderS3,
    s4: renderS4,
    s5: renderS5,
    's6-script': renderS6Script,
    's6-generating': renderS6Generating,
    's6-preview': renderS6Preview,
    's6-delivery': renderDelivery,
    profile: renderProfile,
  };
  const task = tasks[route] || renderHome;
  document.title = `ProductReel · ${{ login: '登录', register: '注册账号', home: '首页', upload: '上传产品图', s1: '质量检查', s2: '参考图', s3: '多角度视图', s4: '产品信息', s5: '风格选择', 's6-script': '视频脚本', 's6-generating': '正在生成', 's6-preview': '成片预览', 's6-delivery': '下载成片', profile: '个人中心' }[route] || '首页'}`;
  Promise.resolve()
    .then(() => task())
    .catch((error) => {
      toast(error.message, 'error');
    });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

const rippleSelector = '.hero, .card, .stat, .list-item, .style-card, .download-card, .image-panel, .profile-head, .upload-zone, .angle-stage, .video-stage';
const ripplePanels = new WeakSet();
const lastRippleAt = new WeakMap();

function prepareRipplePanel(panel) {
  if (ripplePanels.has(panel)) return;
  const layer = document.createElement('span');
  layer.className = 'ripple-layer';
  layer.setAttribute('aria-hidden', 'true');
  panel.append(layer);
  panel.classList.add('ripple-panel');
  ripplePanels.add(panel);
}

function addWaterRipple(panel, event) {
  if (event.pointerType === 'touch' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const now = performance.now();
  if (now - (lastRippleAt.get(panel) || 0) < 150) return;
  lastRippleAt.set(panel, now);
  prepareRipplePanel(panel);
  const layer = panel.querySelector(':scope > .ripple-layer');
  const rect = panel.getBoundingClientRect();
  const diameter = Math.max(92, Math.min(rect.width, rect.height) * 0.46);
  const ripple = document.createElement('span');
  ripple.className = 'water-ripple';
  ripple.style.width = `${diameter}px`;
  ripple.style.height = `${diameter}px`;
  ripple.style.left = `${event.clientX - rect.left - diameter / 2}px`;
  ripple.style.top = `${event.clientY - rect.top - diameter / 2}px`;
  layer.append(ripple);
  while (layer.children.length > 7) layer.firstElementChild.remove();
  window.setTimeout(() => ripple.remove(), 1400);
}

document.addEventListener('pointermove', (event) => {
  const panel = event.target.closest(rippleSelector);
  if (panel) addWaterRipple(panel, event);
});

document.addEventListener('click', handleGlobalClick);
window.addEventListener('hashchange', renderRoute);

async function boot() {
  if (!state.token) {
    if (currentRoute() !== 'register') {
      navigate('login');
      return;
    }
    renderRoute();
    return;
  }
  try {
    await refreshMe();
    renderRoute();
  } catch {
    clearAuth();
    navigate('login');
  }
}

boot();
