const TOKEN_KEY = 'productreel.admin.token';
const app = document.querySelector('#app');
let token = localStorage.getItem(TOKEN_KEY) || '';
let me = null;
let promptState = { stage: 'S1_SEMANTIC', prompts: [], selectedId: null, stats: [] };

const SETTING_LABELS = {
  registration_enabled: '开放注册',
  new_user_credits: '新用户赠送积分',
  price_s1_semantic: 'S1 语义检查价格（积分）',
  price_s2: 'S2 参考图价格（积分）',
  price_s3: 'S3 多角度图价格（积分）',
  price_s4: 'S4 AI 填写价格（积分）',
  price_s6_480p: 'S6 成片 480p 价格（积分）',
  price_s6_768p: 'S6 成片 768p 价格（积分）',
  price_s6_segment_min: '片段重生成最低积分',
  s1_sharpness_min: '清晰度阈值（Laplacian 方差）',
  s1_brightness_min: '亮度下限',
  s1_brightness_max: '亮度上限',
  s1_subject_ratio_min: '主体占比下限（0-1）',
  s1_min_side: '最短边下限（px）',
  thresholds_version: '阈值版本号',
  s2_background_mode: 'S2 背景色模式（auto/gray/beige）',
  s3_angles: 'S3 角度清单（逗号分隔）',
  s5_resolutions: '可选分辨率（逗号分隔）',
  video_resolution_default: '默认分辨率',
  video_segment_durations: '分镜时长（逗号分隔，总和 30）',
  video_output_16x9: '16:9 输出尺寸',
  video_output_9x16: '9:16 输出尺寸',
  video_concat_fps: '成片帧率',
  video_kenburns_fps: 'Ken Burns 帧率',
  retry_delay_seconds: '重试间隔（秒）',
  call_retries_per_line: '单线路重试次数',
  line_failures_to_switch: '连续失败几次切换线路',
  line_cooldown_minutes: '线路冷却时间（分钟）',
  timeout_text_seconds: '文本调用超时（秒）',
  timeout_image_seconds: '图片调用超时（秒）',
  timeout_video_seconds: '视频单段等待（秒）',
  review_window_minutes: '超时核对窗口（分钟）',
  asset_url_ttl_seconds: '下载链接有效期（秒）',
  session_ttl_days: '登录有效期（天）',
  upload_max_mb: '上传大小上限（MB）',
  backup_time: '每日备份时间（HH:MM）',
  backup_keep: '自动备份保留份数',
  reconcile_time: '每日对账时间（HH:MM）',
  s6_text_check_enabled: '成片文字自动检查',
};

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function clientRequestId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function ledgerTypeLabel(type) {
  return (
    {
      reserve: '预占',
      settle: '结算',
      release: '退回',
      topup: '充值',
      grant: '调账增加',
      deduct: '调账扣减',
    }[type] || type
  );
}

const PROTOCOL_OPTIONS = {
  vision: [
    { value: 'openai_chat', label: 'OpenAI 兼容对话（/v1/chat/completions）' },
    { value: 'workbuddy', label: 'WorkBuddy 云服务（免密钥，视觉大模型）' },
  ],
  image_edit: [
    { value: 'siliconflow', label: '硅基流动图片协议（image / image2 / image3）' },
    { value: 'minimax', label: 'MiniMax 图片编辑协议（/v1/images/edits）' },
  ],
  video: [{ value: 'siliconflow', label: '硅基流动视频协议（submit / status）' }],
};

function protocolLabel(line) {
  if (line.capability === 'vision' && line.provider === 'workbuddy') return 'WorkBuddy 云服务（免密钥）';
  if (line.capability === 'vision') return 'OpenAI 兼容对话';
  const option = (PROTOCOL_OPTIONS[line.capability] || []).find((item) => item.value === line.provider);
  return option ? option.label : line.provider;
}

function configHint(line) {
  if (line.capability === 'vision') {
    return '可选键：temperature、max_tokens、json_mode、vision_max_side。换模型后如果出现参数不支持，系统会自动去掉可选参数重试一次。';
  }
  if (line.capability === 'image_edit') {
    return line.provider === 'minimax'
      ? '可选键：max_input_side。没有需要可以留空 {}。'
      : '可选键：max_input_side、num_inference_steps。换模型后如果出现参数不支持，系统会自动去掉可选参数重试一次。';
  }
  return '可选键：poll_interval_seconds。';
}

function toast(message, type = '') {
  const region = document.querySelector('#toast-region');
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  region.append(item);
  setTimeout(() => item.remove(), 3600);
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) {
    // 分享网关会改写 Authorization，用自定义头透传应用登录态。
    headers['X-App-Token'] = token;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  const text = await response.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 401) {
      token = '';
      localStorage.removeItem(TOKEN_KEY);
      renderLogin();
    }
    const message = data?.message || `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
  }
  return data;
}

function currentSection() {
  return (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/')[0];
}

function shell(title, subtitle, content) {
  const sections = [
    ['dashboard', '总览'],
    ['alerts', '告警中心'],
    ['providers', '模型线路'],
    ['prompts', '提示词版本'],
    ['styles', '风格模板'],
    ['users', '用户与积分'],
    ['invocations', '调用监控'],
    ['backups', '数据备份'],
    ['settings', '站点设置'],
    ['ops', '对账与审计'],
    ['password', '修改密码'],
  ];
  return `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">PR</span><span>ProductReel<small>运营管理台</small></span></div>
        <nav class="nav">
          ${sections
            .map(
              ([key, label]) =>
                `<button data-nav="${key}" class="${currentSection() === key ? 'active' : ''}">${label}</button>`,
            )
            .join('')}
        </nav>
        <div class="sidebar-foot">
          当前账号：${esc(me?.username || '')}<br />
          <button class="btn small" style="margin-top:8px" data-action="logout">退出登录</button>
        </div>
      </aside>
      <main class="main">
        <div class="top">
          <div>
            <h1>${esc(title)}</h1>
            <div class="sub">${esc(subtitle)}</div>
          </div>
          <button class="btn" data-action="refresh">刷新数据</button>
        </div>
        ${content}
      </main>
    </div>
  `;
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value > 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (value > 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value > 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

function renderLogin() {
  me = null;
  app.innerHTML = `
    <div class="login-page">
      <form class="login-card" id="admin-login">
        <h1>运营管理台登录</h1>
        <p class="muted" style="margin-top:0">只允许管理员账号登录。</p>
        <div class="field"><label>用户名</label><input class="input" name="username" autocomplete="username" /></div>
        <div class="field"><label>密码</label><input class="input" type="password" name="password" autocomplete="current-password" /></div>
        <div class="field">
          <label>验证码</label>
          <div class="row">
            <input class="input grow" name="captcha_answer" inputmode="numeric" />
            <button class="btn" type="button" id="captcha-btn">获取验证码</button>
          </div>
          <span class="muted" id="captcha-question">点击获取验证码</span>
        </div>
        <button class="btn primary" type="submit" style="width:100%">登录</button>
      </form>
    </div>
  `;
  let captchaId = '';
  document.querySelector('#captcha-btn').addEventListener('click', async () => {
    try {
      const data = await api('/auth/captcha', { method: 'POST', body: {} });
      captchaId = data.captcha_id;
      document.querySelector('#captcha-question').textContent = `题目：${data.question}`;
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('#admin-login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: {
          username: String(form.get('username')),
          password: String(form.get('password')),
          captcha_id: captchaId,
          captcha_answer: String(form.get('captcha_answer')),
        },
      });
      if (data.user.role !== 'admin') {
        toast('该账号不是管理员', 'error');
        return;
      }
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      me = data.user;
      location.hash = '/dashboard';
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderDashboard() {
  const data = await api('/admin/dashboard');
  const invMap = Object.fromEntries((data.invocations || []).map((item) => [item.status, item.count]));
  const stageStats = {};
  for (const item of data.stage_stats) {
    stageStats[item.stage] = stageStats[item.stage] || { total: 0, succeeded: 0, failed: 0, latency: 0 };
    stageStats[item.stage].total += item.count;
    if (item.status === 'succeeded') stageStats[item.stage].succeeded += item.count;
    if (item.status === 'failed') stageStats[item.stage].failed += item.count;
    stageStats[item.stage].latency = Math.max(stageStats[item.stage].latency, Math.round(item.avg_latency_ms || 0));
  }
  app.innerHTML = shell(
    '运营总览',
    `生成时间 ${formatTime(data.generated_at)} · 服务已运行 ${Math.floor(data.uptime_seconds / 60)} 分钟`,
    `
    <div class="cards">
      <div class="card"><div class="label">用户</div><div class="value">${data.users.total}</div><div class="note">启用 ${data.users.active} 个</div></div>
      <div class="card"><div class="label">制作任务</div><div class="value">${data.sessions.total}</div><div class="note">进行中 ${data.sessions.in_progress} · 完成 ${data.sessions.completed}</div></div>
      <div class="card"><div class="label">未处理告警</div><div class="value">${data.open_alerts}</div><div class="note">超时核对 ${data.pending_review} 条</div></div>
      <div class="card"><div class="label">今日消耗积分</div><div class="value">${data.credits.consumed_today}</div><div class="note">可用 ${data.credits.available} · 冻结 ${data.credits.frozen}</div></div>
      <div class="card"><div class="label">存储占用</div><div class="value">${formatBytes(data.storage.asset_bytes)}</div><div class="note">数据库 ${formatBytes(data.storage.database_bytes)} · ${data.storage.asset_count} 个文件</div></div>
      <div class="card"><div class="label">上次对账</div><div class="value" style="font-size:16px">${data.reconciliation.last_reconcile_at ? formatTime(data.reconciliation.last_reconcile_at) : '未运行'}</div><div class="note">差异 ${data.reconciliation.last_reconcile_issues ?? '—'} 项</div></div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <h2>模型线路状态</h2>
        <table>
          <thead><tr><th>线路</th><th>能力</th><th>状态</th><th>连续失败</th></tr></thead>
          <tbody>
            ${data.lines
              .map(
                (line) => `
              <tr>
                <td>${esc(line.name)}</td>
                <td>${esc(line.capability)}</td>
                <td>${
                  line.cooldown_until && line.cooldown_until > new Date().toISOString()
                    ? `<span class="pill err">冷却中</span>`
                    : line.key_configured
                      ? `<span class="pill ok">可用</span>`
                      : `<span class="pill warn">未配置密钥</span>`
                }</td>
                <td>${line.consecutive_failures}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="panel">
        <h2>最近告警</h2>
        ${
          data.alerts.length
            ? `<table><tbody>${data.alerts
                .map(
                  (alert) => `<tr><td><span class="pill ${alert.level === 'error' ? 'err' : alert.level === 'warning' ? 'warn' : 'ok'}">${esc(alert.level)}</span></td><td><strong>${esc(alert.title)}</strong><div class="muted">${esc(alert.detail)}</div><div class="muted mono">${formatTime(alert.created_at)}</div></td></tr>`,
                )
                .join('')}</tbody></table>`
            : '<div class="empty">没有未处理的告警</div>'
        }
      </div>
    </div>

    <div class="panel">
      <h2>各阶段 24 小时统计</h2>
      <table>
        <thead><tr><th>阶段</th><th>调用数</th><th>成功</th><th>失败</th><th>平均耗时</th></tr></thead>
        <tbody>
          ${Object.entries(stageStats)
            .map(
              ([stage, item]) => `<tr><td>${esc(stage)}</td><td>${item.total}</td><td>${item.succeeded}</td><td>${item.failed}</td><td>${item.latency ? `${Math.round(item.latency / 1000)} 秒` : '—'}</td></tr>`,
            )
            .join('') || '<tr><td colspan="5" class="empty">近 24 小时没有调用</td></tr>'}
        </tbody>
      </table>
    </div>

    <div class="panel">
      <h2>最近调用</h2>
      <table>
        <thead><tr><th>时间</th><th>阶段</th><th>状态</th><th>积分</th><th>调用编号</th></tr></thead>
        <tbody>
          ${data.recent_invocations
            .map(
              (inv) => `<tr><td>${formatTime(inv.created_at)}</td><td>${esc(inv.stage)}</td><td>${statusPill(inv.status)}</td><td>${inv.credits_amount}</td><td class="mono">${esc(inv.invocation_id)}</td></tr>`,
            )
            .join('') || '<tr><td colspan="5" class="empty">没有调用记录</td></tr>'}
        </tbody>
      </table>
    </div>
  `,
  );
  bindCommon();
}

function statusPill(status) {
  const map = {
    succeeded: ['ok', '成功'],
    failed: ['err', '失败'],
    running: ['warn', '运行中'],
    reserved: ['warn', '排队中'],
    timeout_pending_review: ['warn', '超时核对中'],
  };
  const [kind, label] = map[status] || ['', status];
  return `<span class="pill ${kind}">${esc(label)}</span>`;
}

async function renderAlerts() {
  const data = await api('/admin/alerts?status=' + (location.hash.includes('all') ? 'all' : 'open'));
  app.innerHTML = shell(
    '告警中心',
    '线路故障、超时核对、对账差异和备份失败都会出现在这里',
    `
    <div class="panel">
      <div class="tabs">
        <button data-alert-filter="open" class="${location.hash.includes('all') ? '' : 'active'}">未处理</button>
        <button data-alert-filter="all" class="${location.hash.includes('all') ? 'active' : ''}">全部</button>
      </div>
      ${
        data.alerts.length
          ? `<table>
        <thead><tr><th>级别</th><th>内容</th><th>时间</th><th>状态</th><th></th></tr></thead>
        <tbody>
          ${data.alerts
            .map(
              (alert) => `<tr>
              <td><span class="pill ${alert.level === 'error' ? 'err' : alert.level === 'warning' ? 'warn' : 'ok'}">${esc(alert.level)}</span></td>
              <td><strong>${esc(alert.title)}</strong><div class="muted">${esc(alert.detail)}</div></td>
              <td>${formatTime(alert.created_at)}</td>
              <td>${alert.status === 'open' ? '未处理' : '已处理'}</td>
              <td>${alert.status === 'open' ? `<button class="btn small" data-ack="${esc(alert.alert_id)}">标记处理</button>` : ''}</td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>`
          : '<div class="empty">没有告警</div>'
      }
    </div>
  `,
  );
  bindCommon();
  document.querySelectorAll('[data-alert-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      location.hash = button.dataset.alertFilter === 'all' ? '/alerts/all' : '/alerts';
      render();
    });
  });
  document.querySelectorAll('[data-ack]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/admin/alerts/${button.dataset.ack}/ack`, { method: 'POST', body: {} });
        toast('已标记处理', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

async function renderProviders() {
  const data = await api('/admin/providers');
  const groups = {};
  for (const line of data.lines) {
    groups[line.capability] = groups[line.capability] || [];
    groups[line.capability].push(line);
  }
  app.innerHTML = shell(
    '模型线路',
    '这里的切换立即生效，不需要重启服务。密钥只写入不回显。',
    `
    <div class="panel">
      <h2>新增线路</h2>
      <form id="provider-form">
        <div class="row">
          <div class="field grow"><label>名称</label><input class="input" name="name" placeholder="例如：硅基流动 · 备用视觉模型" /></div>
          <div class="field"><label>能力</label>
            <select class="select" id="provider-capability" name="capability">
              <option value="vision">文字/视觉理解</option>
              <option value="image_edit">图片编辑</option>
              <option value="video">视频生成</option>
            </select>
          </div>
          <div class="field"><label>接口协议</label>
            <select class="select" id="provider-protocol" name="provider"></select>
            <span class="muted" style="font-size:12px">厂商不限，只要接口兼容所选协议；厂商名写在名称里即可。</span>
          </div>
          <div class="field"><label>优先级（数字越小越先使用）</label><input class="input" name="priority" value="50" /></div>
        </div>
        <div class="row">
          <div class="field grow">
            <label>接口地址</label>
            <input class="input" name="base_url" placeholder="https://api.example.com" />
            <span class="muted" style="font-size:12px">不带 /v1 也可以；如果厂商要求带 /v1，直接填到 /v1 也可以。</span>
          </div>
          <div class="field grow"><label>模型标识</label><input class="input" name="model_id" placeholder="vendor/model-name" /></div>
        </div>
        <div class="field"><label>API Key（可留空，稍后单独填写）</label><input class="input" type="password" name="api_key" autocomplete="off" /></div>
        <button class="btn primary" type="submit">创建线路</button>
      </form>
    </div>
    ${Object.entries(groups)
      .map(
        ([capability, lines]) => `
      <div class="panel">
        <h2>${capability === 'vision' ? '文字 / 视觉理解' : capability === 'image_edit' ? '图片编辑' : '视频生成'}</h2>
        ${lines
          .map(
            (line) => `
          <div class="line-card">
            <header>
              <div>
                <div class="title">${esc(line.name)}</div>
                <div class="meta">${esc(protocolLabel(line))} · ${esc(line.model_id)} · 优先级 ${line.priority} · ${esc(line.base_url)}</div>
              </div>
              <div class="row">
                ${line.cooldown_until && line.cooldown_until > new Date().toISOString() ? '<span class="pill err">冷却中</span>' : line.enabled ? '<span class="pill ok">启用</span>' : '<span class="pill">停用</span>'}
                <span class="pill ${line.key_configured ? 'ok' : 'warn'}">${line.key_configured ? '已配置密钥' : '未配置密钥'}</span>
              </div>
            </header>
            <div class="meta">
              连续失败 ${line.consecutive_failures} 次 · 最近探测 ${line.last_probe_at ? formatTime(line.last_probe_at) : '未探测'}
              ${line.last_error ? ` · 最近错误：${esc(line.last_error)}` : ''}
              ${line.cooldown_until ? ` · 冷却到 ${formatTime(line.cooldown_until)}` : ''}
            </div>
            <div class="row" style="margin-top:10px">
              <button class="btn small" data-test="${esc(line.line_id)}">测试连通</button>
              <button class="btn small" data-toggle="${esc(line.line_id)}" data-enabled="${line.enabled ? 1 : 0}">${line.enabled ? '停用' : '启用'}</button>
              <button class="btn small" data-reset="${esc(line.line_id)}">重置冷却</button>
            </div>
            <div class="row" style="margin-top:10px">
              <div class="field grow" style="margin:0"><label>模型标识</label><input class="input" data-line-model="${esc(line.line_id)}" value="${esc(line.model_id)}" /></div>
              <div class="field" style="margin:0;max-width:160px"><label>优先级</label><input class="input" type="number" data-line-priority="${esc(line.line_id)}" value="${line.priority}" /></div>
              <div class="field grow" style="margin:0"><label>高级配置 JSON</label><input class="input mono" data-line-config="${esc(line.line_id)}" value="${esc(JSON.stringify(line.config))}" /></div>
              <button class="btn small primary" data-save-line="${esc(line.line_id)}" style="align-self:flex-end">保存设置</button>
            </div>
            <div class="meta" style="margin-top:6px">${esc(configHint(line))}</div>
            <div class="row" style="margin-top:10px">
              <input class="input grow" type="password" placeholder="输入新的 API Key 后点右侧保存" data-key-input="${esc(line.line_id)}" autocomplete="off" style="min-width:220px" />
              <button class="btn small" data-save-key="${esc(line.line_id)}">保存密钥</button>
            </div>
          </div>`,
          )
          .join('')}
      </div>`,
      )
      .join('')}
  `,
  );
  bindCommon();
  const capabilitySelect = document.querySelector('#provider-capability');
  const protocolSelect = document.querySelector('#provider-protocol');
  const fillProtocols = () => {
    const options = PROTOCOL_OPTIONS[capabilitySelect.value] || [];
    protocolSelect.innerHTML = options
      .map((item) => `<option value="${esc(item.value)}">${esc(item.label)}</option>`)
      .join('');
  };
  fillProtocols();
  capabilitySelect.addEventListener('change', fillProtocols);
  document.querySelector('#provider-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api('/admin/providers', {
        method: 'POST',
        body: {
          name: form.get('name'),
          capability: form.get('capability'),
          provider: form.get('provider'),
          base_url: form.get('base_url'),
          model_id: form.get('model_id'),
          priority: Number(form.get('priority')),
          api_key: String(form.get('api_key') || '').trim() || undefined,
        },
      });
      toast('线路已创建', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelectorAll('[data-test]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = '测试中…';
      try {
        const result = await api(`/admin/providers/${button.dataset.test}/test`, { method: 'POST', body: {} });
        toast(result.ok ? `连通正常：${result.detail}` : `测试失败：${result.detail}`, result.ok ? 'success' : 'error');
      } catch (error) {
        toast(error.message, 'error');
      }
      render();
    });
  });
  document.querySelectorAll('[data-toggle]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/admin/providers/${button.dataset.toggle}`, {
          method: 'PATCH',
          body: { enabled: button.dataset.enabled !== '1' },
        });
        toast('已更新', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-reset]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/admin/providers/${button.dataset.reset}/cooldown-reset`, { method: 'POST', body: {} });
        toast('已重置线路状态', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-save-line]').forEach((button) => {
    button.addEventListener('click', async () => {
      const lineId = button.dataset.saveLine;
      const modelId = document.querySelector(`[data-line-model="${lineId}"]`).value.trim();
      const priority = Number(document.querySelector(`[data-line-priority="${lineId}"]`).value);
      const configText = document.querySelector(`[data-line-config="${lineId}"]`).value.trim();
      let config;
      try {
        config = configText ? JSON.parse(configText) : {};
      } catch {
        toast('高级配置不是合法 JSON', 'error');
        return;
      }
      try {
        await api(`/admin/providers/${lineId}`, {
          method: 'PATCH',
          body: { model_id: modelId, priority, config },
        });
        toast('线路设置已保存，立即生效', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-save-key]').forEach((button) => {
    button.addEventListener('click', async () => {
      const input = document.querySelector(`[data-key-input="${button.dataset.saveKey}"]`);
      const key = String(input?.value || '').trim();
      if (!key) {
        toast('请先输入新的 API Key', 'error');
        return;
      }
      try {
        await api(`/admin/providers/${button.dataset.saveKey}/key`, { method: 'POST', body: { api_key: key } });
        input.value = '';
        toast('密钥已加密保存', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

const STAGE_LABELS = {
  S1_SEMANTIC: 'S1 质量检查语义层',
  S2_IMAGE: 'S2 浅色底参考图',
  S3_IMAGE: 'S3 多角度视图',
  S4_FILL: 'S4 产品信息填写',
  S6_VIDEO: 'S6 视频生成',
};

async function renderPrompts() {
  const data = await api('/admin/prompts');
  promptState.prompts = data.prompts;
  if (!data.prompts.some((item) => item.stage === promptState.stage)) {
    promptState.stage = data.stages[0];
  }
  const list = data.prompts.filter((item) => item.stage === promptState.stage);
  if (!list.some((item) => item.prompt_id === promptState.selectedId)) {
    promptState.selectedId = list[0]?.prompt_id || null;
  }
  const selected = list.find((item) => item.prompt_id === promptState.selectedId);
  let stats = [];
  try {
    stats = (await api(`/admin/prompts/stats?stage=${encodeURIComponent(promptState.stage)}`)).stats;
  } catch {
    stats = [];
  }
  app.innerHTML = shell(
    '提示词版本',
    '修改即时生效；灰度版本按会话稳定分流，可用来做 A/B 对比',
    `
    <div class="tabs">
      ${data.stages.map((stage) => `<button data-stage="${stage}" class="${stage === promptState.stage ? 'active' : ''}">${STAGE_LABELS[stage] || stage}</button>`).join('')}
    </div>
    <div class="panel">
      <h2>版本列表</h2>
      <table>
        <thead><tr><th>版本</th><th>状态</th><th>灰度比例</th><th>创建时间</th><th>操作</th></tr></thead>
        <tbody>
          ${list
            .map(
              (prompt) => `<tr>
              <td>v${prompt.version}</td>
              <td>${prompt.active ? '<span class="pill ok">启用</span>' : '<span class="pill">未启用</span>'}</td>
              <td>${prompt.traffic_percent}%</td>
              <td>${formatTime(prompt.created_at)}</td>
              <td><button class="btn small" data-select="${esc(prompt.prompt_id)}">查看 / 编辑</button></td>
            </tr>`,
            )
            .join('') || '<tr><td colspan="5" class="empty">这个阶段还没有版本</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel">
      <h2>${selected ? `编辑 v${selected.version}` : '新建提示词版本'}</h2>
      <div class="hint">占位符只能使用系统提供的变量名，例如 {{product_info_json}}、{{angle_list}}。保存后立即用于新发起的调用。灰度比例改为 0 后该版本会按正式版本参与分流；要回退到旧版本，请到旧版本上点「设为正式上线」。</div>
      <textarea class="textarea" id="prompt-content">${esc(selected?.content || '')}</textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="save-content" ${selected ? '' : 'disabled'}>保存内容</button>
        <button class="btn primary" id="new-version">另存为新版本</button>
        <button class="btn" id="activate" ${selected ? '' : 'disabled'} ${selected?.active ? 'disabled' : ''}>设为正式上线</button>
        <button class="btn" id="set-traffic" ${selected ? '' : 'disabled'}>设置灰度</button>
        <button class="btn danger" id="deactivate" ${selected?.active ? '' : 'disabled'}>停用此版本</button>
      </div>
      ${selected ? `<div class="muted" style="margin-top:10px">当前版本：v${selected.version} · ${selected.active ? `启用中，灰度 ${selected.traffic_percent}%` : '未启用'}</div>` : ''}
    </div>
    <div class="panel">
      <h2>版本表现</h2>
      ${
        stats.length
          ? `<table><thead><tr><th>版本</th><th>调用数</th><th>成功</th><th>失败</th><th>成功率</th><th>平均耗时</th></tr></thead><tbody>
          ${stats.map((item) => `<tr><td>${esc(item.prompt_version)}</td><td>${item.total}</td><td>${item.succeeded}</td><td>${item.failed}</td><td>${item.success_rate}%</td><td>${item.avg_latency_ms ? `${Math.round(item.avg_latency_ms / 1000)} 秒` : '—'}</td></tr>`).join('')}
          </tbody></table>`
          : '<div class="empty">暂无调用数据</div>'
      }
    </div>
  `,
  );
  bindCommon();
  document.querySelectorAll('[data-stage]').forEach((button) => {
    button.addEventListener('click', () => {
      promptState.stage = button.dataset.stage;
      promptState.selectedId = null;
      render();
    });
  });
  document.querySelectorAll('[data-select]').forEach((button) => {
    button.addEventListener('click', () => {
      promptState.selectedId = button.dataset.select;
      render();
    });
  });
  const content = () => document.querySelector('#prompt-content').value;
  document.querySelector('#save-content')?.addEventListener('click', async () => {
    try {
      await api(`/admin/prompts/${promptState.selectedId}`, { method: 'PATCH', body: { content: content() } });
      toast('内容已保存并立即生效', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('#new-version')?.addEventListener('click', async () => {
    try {
      await api('/admin/prompts', {
        method: 'POST',
        body: { stage: promptState.stage, content: content(), notes: '管理台新建' },
      });
      toast('已创建新版本（未启用）', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('#activate')?.addEventListener('click', async () => {
    try {
      await api(`/admin/prompts/${promptState.selectedId}`, { method: 'PATCH', body: { activate: true } });
      toast('已设为正式版本', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('#set-traffic')?.addEventListener('click', async () => {
    const percent = window.prompt('给这个版本分配多少比例的流量？请输入 0-100 的整数。', '10');
    if (percent === null) return;
    try {
      await api(`/admin/prompts/${promptState.selectedId}`, {
        method: 'PATCH',
        body: { traffic_percent: Number(percent) },
      });
      toast('灰度比例已更新', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.querySelector('#deactivate')?.addEventListener('click', async () => {
    try {
      await api(`/admin/prompts/${promptState.selectedId}`, { method: 'PATCH', body: { active: false } });
      toast('版本已停用', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderStyles() {
  const data = await api('/admin/styles');
  app.innerHTML = shell(
    '风格模板',
    '控制用户端六张风格卡片，以及视频模型收到的运镜、光线、字幕节奏和每段分镜重点',
    `
    <div class="panel">
      <h2>这些字段是怎么起作用的</h2>
      <p class="muted" style="line-height:1.8;margin:0">
        用户在 S5 看到的是「名称」和「描述」，点选风格本身不调用模型。
        发起 S6 时，系统从「提示词版本」页取出 S6 的视频模板，把这里的运镜、光线、分镜重点，
        连同用户在 S4 确认的产品信息一起填进模板，再交给视频模型。「字幕节奏」只做记录，暂不发给视频模型，
        避免模型把字幕画进画面；字幕会按已确认卖点单独生成文件。
        30 秒成片默认拆成两个 15 秒分镜，所以「分镜重点」按行填写，每行对应一段；
        分镜数量与每段时长在「站点设置」的 video_segment_durations 里调整。
      </p>
    </div>
    ${data.styles
      .map((style) => {
        const config = style.config || {};
        const segments =
          Array.isArray(config.segments) && config.segments.length ? config.segments : [{ focus: '' }, { focus: '' }];
        const focuses = segments.map((segment) => segment.focus || '').join('\n');
        return `
      <div class="panel">
        <h2>${esc(style.name)} <span class="pill">${esc(style.style_id)}</span> ${style.enabled ? '<span class="pill ok">用户端可见</span>' : '<span class="pill err">已下线</span>'}</h2>
        <div class="grid-2">
          <div class="field"><label>名称（用户端卡片标题）</label><input class="input" data-style-name="${esc(style.style_id)}" value="${esc(style.name)}" /></div>
          <div class="field"><label>描述（用户端卡片副标题）</label><input class="input" data-style-desc="${esc(style.style_id)}" value="${esc(style.description)}" /></div>
          <div class="field"><label>运镜</label><input class="input" data-style-camera="${esc(style.style_id)}" value="${esc(config.camera || '')}" placeholder="例如：缓慢环绕，微距滑移" /></div>
          <div class="field"><label>光线</label><input class="input" data-style-lighting="${esc(style.style_id)}" value="${esc(config.lighting || '')}" placeholder="例如：柔光棚拍，浅色背景" /></div>
          <div class="field"><label>字幕节奏（只做记录，不写入视频提示词）</label><input class="input" data-style-subtitle="${esc(style.style_id)}" value="${esc(config.subtitle || '')}" placeholder="例如：无字幕或底部一行小字" /></div>
          <div class="field"><label>分镜重点（每行一段）</label><textarea class="textarea" style="min-height:110px" data-style-focuses="${esc(style.style_id)}">${esc(focuses)}</textarea></div>
        </div>
        <details class="style-advanced">
          <summary class="muted">高级配置（完整 JSON，供特殊字段使用）</summary>
          <textarea class="textarea" style="min-height:170px" data-style-json="${esc(style.style_id)}">${esc(JSON.stringify(config, null, 2))}</textarea>
          <p class="muted">保存时以结构化字段为准，回写 camera、lighting、subtitle、segments；其他自定义字段会保留。</p>
        </details>
        <div class="row" style="margin-top:12px">
          <label class="pill"><input type="checkbox" data-style-enabled="${esc(style.style_id)}" ${style.enabled ? 'checked' : ''} /> 用户端可见</label>
          <button class="btn primary" data-save-style="${esc(style.style_id)}">保存这个风格</button>
          <button class="btn" data-preview-style="${esc(style.style_id)}">查看拼接后的提示词</button>
        </div>
        <div class="muted" data-style-preview="${esc(style.style_id)}" style="margin-top:10px">预览按钮会读取已保存的配置，展示视频模型实际收到的两段提示词。</div>
      </div>`;
      })
      .join('')}
  `,
  );
  bindCommon();
  document.querySelectorAll('[data-save-style]').forEach((button) => {
    button.addEventListener('click', async () => {
      const styleId = button.dataset.saveStyle;
      const name = document.querySelector(`[data-style-name="${styleId}"]`).value.trim();
      const description = document.querySelector(`[data-style-desc="${styleId}"]`).value.trim();
      const enabled = document.querySelector(`[data-style-enabled="${styleId}"]`).checked;
      const camera = document.querySelector(`[data-style-camera="${styleId}"]`).value.trim();
      const lighting = document.querySelector(`[data-style-lighting="${styleId}"]`).value.trim();
      const subtitle = document.querySelector(`[data-style-subtitle="${styleId}"]`).value.trim();
      const focusesText = document.querySelector(`[data-style-focuses="${styleId}"]`).value;
      const jsonText = document.querySelector(`[data-style-json="${styleId}"]`).value;
      let config;
      try {
        config = jsonText.trim() ? JSON.parse(jsonText) : {};
      } catch {
        toast('高级配置不是合法 JSON', 'error');
        return;
      }
      const oldSegments = Array.isArray(config.segments) ? config.segments : [];
      const focuses = focusesText
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean);
      config = {
        ...config,
        camera,
        lighting,
        subtitle,
        segments: focuses.map((focus, index) => ({ ...(oldSegments[index] || {}), focus })),
      };
      try {
        await api(`/admin/styles/${styleId}`, {
          method: 'PATCH',
          body: { name, description, enabled, config },
        });
        toast('风格已保存，新发起的视频立即生效', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-preview-style]').forEach((button) => {
    button.addEventListener('click', async () => {
      const styleId = button.dataset.previewStyle;
      const target = document.querySelector(`[data-style-preview="${styleId}"]`);
      target.textContent = '正在生成预览…';
      try {
        const result = await api(`/admin/styles/${styleId}/preview`);
        const text = `提示词模板 ${result.prompt_version}\n\n${result.previews
          .map((item) => `【分镜 ${item.segment_index + 1}】\n${item.prompt}`)
          .join('\n\n')}`;
        target.innerHTML = `<div class="mono" style="white-space:pre-wrap;line-height:1.7;background:var(--surface-2);padding:12px;border-radius:10px">${esc(text)}</div>`;
      } catch (error) {
        target.textContent = error.message;
      }
    });
  });
}

async function renderUsers() {
  const query = sessionStorage.getItem('admin.user.query') || '';
  const data = await api(`/admin/users?query=${encodeURIComponent(query)}`);
  app.innerHTML = shell(
    '用户与积分',
    '可以禁用账号、手动调账并查看积分流水',
    `
    <div class="panel">
      <div class="row">
        <input class="input grow" id="user-query" placeholder="按用户名搜索" value="${esc(query)}" />
        <button class="btn primary" id="user-search">搜索</button>
      </div>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>用户名</th><th>角色</th><th>状态</th><th>可用积分</th><th>冻结积分</th><th>制作任务</th><th>注册时间</th><th>操作</th></tr></thead>
        <tbody>
          ${data.users
            .map(
              (user) => `<tr>
              <td>${esc(user.username)}<div class="muted mono">${esc(user.user_id)}</div></td>
              <td>${user.role === 'admin' ? '管理员' : '普通用户'}</td>
              <td>${user.status === 'active' ? '<span class="pill ok">正常</span>' : '<span class="pill err">已禁用</span>'}</td>
              <td>${user.available_credits ?? 0}</td>
              <td>${user.frozen_credits ?? 0}</td>
              <td>${user.session_count}</td>
              <td>${formatTime(user.created_at)}</td>
              <td>
                <div class="row">
                  <button class="btn small" data-adjust="${esc(user.user_id)}" data-name="${esc(user.username)}">调账</button>
                  <button class="btn small" data-ledger="${esc(user.user_id)}">流水</button>
                  <button class="btn small ${user.status === 'active' ? 'danger' : ''}" data-status="${esc(user.user_id)}" data-next="${user.status === 'active' ? 'disabled' : 'active'}">${user.status === 'active' ? '禁用' : '启用'}</button>
                </div>
              </td>
            </tr>`,
            )
            .join('') || '<tr><td colspan="8" class="empty">没有匹配的用户</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" id="ledger-panel" style="display:none">
      <h2>积分流水</h2>
      <div id="ledger-body"></div>
    </div>
  `,
  );
  bindCommon();
  document.querySelector('#user-search').addEventListener('click', () => {
    sessionStorage.setItem('admin.user.query', document.querySelector('#user-query').value.trim());
    render();
  });
  document.querySelectorAll('[data-adjust]').forEach((button) => {
    button.addEventListener('click', async () => {
      const amountText = window.prompt(`调整 ${button.dataset.name} 的积分：正数增加，负数扣减。`, '100');
      if (amountText === null) return;
      const reason = window.prompt('填写调账原因（会写入流水）', '运营调账');
      if (reason === null) return;
      try {
        await api('/admin/credits/adjust', {
          method: 'POST',
          body: {
            user_id: button.dataset.adjust,
            amount: Number(amountText),
            reason,
            client_request_id: clientRequestId(),
          },
        });
        toast('积分已调整', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-ledger]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        const result = await api(`/admin/ledger?user_id=${encodeURIComponent(button.dataset.ledger)}`);
        const panel = document.querySelector('#ledger-panel');
        panel.style.display = 'block';
        document.querySelector('#ledger-body').innerHTML = result.entries.length
          ? `<table><thead><tr><th>时间</th><th>类型</th><th>积分</th><th>调用</th><th>来源</th></tr></thead><tbody>${result.entries
              .map(
                (entry) => `<tr><td>${formatTime(entry.created_at)}</td><td>${ledgerTypeLabel(entry.entry_type)}</td><td>${entry.amount}</td><td class="mono">${esc(entry.invocation_id || '—')}</td><td>${esc(entry.source || '')}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<div class="empty">没有流水</div>';
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  document.querySelectorAll('[data-status]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api(`/admin/users/${button.dataset.status}`, {
          method: 'PATCH',
          body: { status: button.dataset.next },
        });
        toast('用户状态已更新', 'success');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
}

async function renderInvocations() {
  const status = sessionStorage.getItem('admin.inv.status') || '';
  const stage = sessionStorage.getItem('admin.inv.stage') || '';
  const data = await api(`/admin/invocations?status=${encodeURIComponent(status)}&stage=${encodeURIComponent(stage)}&limit=100`);
  app.innerHTML = shell(
    '调用监控',
    '按状态和阶段查看模型调用，用于排查失败与耗时',
    `
    <div class="panel">
      <div class="row">
        <select class="select" id="filter-status">
          <option value="">全部状态</option>
          ${['reserved', 'running', 'succeeded', 'failed', 'timeout_pending_review'].map((item) => `<option ${item === status ? 'selected' : ''} value="${item}">${item}</option>`).join('')}
        </select>
        <select class="select" id="filter-stage">
          <option value="">全部阶段</option>
          ${['S1', 'S2', 'S3', 'S4', 'S6'].map((item) => `<option ${item === stage ? 'selected' : ''} value="${item}">${item}</option>`).join('')}
        </select>
        <button class="btn primary" id="apply-filter">筛选</button>
      </div>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>时间</th><th>阶段</th><th>状态</th><th>积分</th><th>错误</th><th>调用编号</th></tr></thead>
        <tbody>
          ${data.invocations
            .map(
              (inv) => `<tr>
              <td>${formatTime(inv.created_at)}</td>
              <td>${esc(inv.stage)}</td>
              <td>${statusPill(inv.status)}</td>
              <td>${inv.credits_amount}</td>
              <td>${inv.error_code ? `<span class="pill err">${esc(inv.error_code)}</span><div class="muted">${esc(inv.error_message || '')}</div>` : '—'}</td>
              <td class="mono">${esc(inv.invocation_id)}</td>
            </tr>`,
            )
            .join('') || '<tr><td colspan="6" class="empty">没有调用记录</td></tr>'}
        </tbody>
      </table>
    </div>
  `,
  );
  bindCommon();
  document.querySelector('#apply-filter').addEventListener('click', () => {
    sessionStorage.setItem('admin.inv.status', document.querySelector('#filter-status').value);
    sessionStorage.setItem('admin.inv.stage', document.querySelector('#filter-stage').value);
    render();
  });
}

async function renderBackups() {
  const data = await api('/admin/backups');
  app.innerHTML = shell(
    '数据备份',
    '每天自动备份数据库与全部用户资产，默认保留最近 7 份',
    `
    <div class="panel">
      <div class="row">
        <button class="btn primary" id="backup-now">立即备份</button>
        <span class="muted">备份存放在服务器 storage/backups 目录，恢复步骤见说明</span>
      </div>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>时间</th><th>类型</th><th>大小</th><th>状态</th><th>路径</th></tr></thead>
        <tbody>
          ${data.backups
            .map(
              (backup) => `<tr><td>${formatTime(backup.created_at)}</td><td>${backup.kind === 'auto' ? '自动' : '手动'}</td><td>${formatBytes(backup.size_bytes)}</td><td>${backup.status === 'ok' ? '<span class="pill ok">成功</span>' : '<span class="pill err">失败</span>'}</td><td class="mono">${esc(backup.path)}</td></tr>`,
            )
            .join('') || '<tr><td colspan="5" class="empty">还没有备份</td></tr>'}
        </tbody>
      </table>
    </div>
  `,
  );
  bindCommon();
  document.querySelector('#backup-now').addEventListener('click', async (event) => {
    event.target.disabled = true;
    event.target.textContent = '备份中…';
    try {
      await api('/admin/backups', { method: 'POST', body: {} });
      toast('备份完成', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
      render();
    }
  });
}

function settingInput(key, value) {
  if (typeof value === 'boolean') {
    return `<label class="pill"><input type="checkbox" data-setting="${esc(key)}" ${value ? 'checked' : ''} /> 开启</label>`;
  }
  if (typeof value === 'number') {
    return `<input class="input" type="number" step="any" data-setting="${esc(key)}" value="${value}" />`;
  }
  if (Array.isArray(value)) {
    return `<input class="input" data-setting="${esc(key)}" data-type="array" value="${esc(value.join(','))}" />`;
  }
  return `<input class="input" data-setting="${esc(key)}" value="${esc(value)}" />`;
}

async function renderSettings() {
  const data = await api('/admin/settings');
  const entries = Object.entries(data.settings)
    .filter(([key]) => SETTING_LABELS[key])
    .sort(([a], [b]) => (SETTING_LABELS[a] || a).localeCompare(SETTING_LABELS[b] || b));
  app.innerHTML = shell(
    '站点设置',
    '修改后会立即影响新请求；积分价格与阈值请谨慎调整',
    `
    <div class="panel">
      <div class="grid-2">
        ${entries
          .map(
            ([key, item]) => `
          <div class="field">
            <label>${esc(SETTING_LABELS[key] || key)} <span class="mono muted">${esc(key)}</span></label>
            ${settingInput(key, item.value)}
          </div>`,
          )
          .join('')}
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn primary" id="save-settings">保存修改</button>
        <span class="muted">只提交改动过的项目</span>
      </div>
    </div>
  `,
  );
  bindCommon();
  const original = Object.fromEntries(entries.map(([key, item]) => [key, item.value]));
  document.querySelector('#save-settings').addEventListener('click', async () => {
    const updates = {};
    document.querySelectorAll('[data-setting]').forEach((input) => {
      const key = input.dataset.setting;
      let value;
      if (input.type === 'checkbox') {
        value = input.checked;
      } else if (input.dataset.type === 'array') {
        const parts = input.value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        value = key === 'video_segment_durations' ? parts.map(Number) : parts;
      } else if (input.type === 'number') {
        value = Number(input.value);
      } else {
        value = input.value;
      }
      if (JSON.stringify(value) !== JSON.stringify(original[key])) {
        updates[key] = value;
      }
    });
    if (!Object.keys(updates).length) {
      toast('没有修改');
      return;
    }
    try {
      await api('/admin/settings', { method: 'PATCH', body: { entries: updates } });
      toast('设置已保存', 'success');
      render();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function renderOps() {
  const [summary, audit] = await Promise.all([api('/admin/reconciliation'), api('/admin/audit?limit=80')]);
  app.innerHTML = shell(
    '对账与审计',
    '每日自动对账，也可以手动立即运行；所有管理动作都记录在审计日志',
    `
    <div class="panel">
      <h2>积分对账</h2>
      <div class="row">
        <span>上次对账：${summary.last_reconcile_at ? formatTime(summary.last_reconcile_at) : '尚未运行'}</span>
        <span>差异：${summary.last_reconcile_issues ?? '—'} 项</span>
        <button class="btn primary" id="run-reconcile">立即对账</button>
      </div>
      <div id="reconcile-result" style="margin-top:12px"></div>
    </div>
    <div class="panel">
      <h2>审计日志</h2>
      <table>
        <thead><tr><th>时间</th><th>事件</th><th>用户</th><th>详情</th></tr></thead>
        <tbody>
          ${audit.events
            .map(
              (event) => `<tr><td>${formatTime(event.created_at)}</td><td>${esc(event.type)}</td><td class="mono">${esc(event.user_id || '')}</td><td class="mono">${esc(event.payload)}</td></tr>`,
            )
            .join('') || '<tr><td colspan="4" class="empty">暂无日志</td></tr>'}
        </tbody>
      </table>
    </div>
  `,
  );
  bindCommon();
  document.querySelector('#run-reconcile').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      const result = await api('/admin/reconciliation/run', { method: 'POST', body: {} });
      document.querySelector('#reconcile-result').innerHTML =
        result.issues.length === 0
          ? '<span class="pill ok">没有发现差异</span>'
          : `<table><thead><tr><th>类型</th><th>用户</th><th>预期</th><th>实际</th></tr></thead><tbody>${result.issues
              .map(
                (issue) => `<tr><td>${esc(issue.type)}</td><td class="mono">${esc(issue.user_id || issue.invocation_id || '')}</td><td>${issue.expected ?? '—'}</td><td>${issue.actual ?? '—'}</td></tr>`,
              )
              .join('')}</tbody></table>`;
      toast('对账完成', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
    event.target.disabled = false;
  });
}

function renderPassword() {
  app.innerHTML = shell(
    '修改密码',
    '修改后所有登录状态会失效，需要重新登录',
    `
    <div class="panel">
      <form id="password-form" style="max-width:420px">
        <div class="field"><label>原密码</label><input class="input" type="password" name="old_password" autocomplete="current-password" /></div>
        <div class="field"><label>新密码（至少 6 位）</label><input class="input" type="password" name="new_password" autocomplete="new-password" /></div>
        <button class="btn primary" type="submit">确认修改</button>
      </form>
    </div>
  `,
  );
  bindCommon();
  document.querySelector('#password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api('/auth/password', {
        method: 'POST',
        body: {
          old_password: String(form.get('old_password')),
          new_password: String(form.get('new_password')),
        },
      });
      toast('密码已修改，请重新登录', 'success');
      token = '';
      localStorage.removeItem(TOKEN_KEY);
      renderLogin();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

function bindCommon() {
  document.querySelectorAll('[data-nav]').forEach((button) => {
    button.addEventListener('click', () => {
      location.hash = `/${button.dataset.nav}`;
    });
  });
  document.querySelector('[data-action="refresh"]')?.addEventListener('click', () => render());
  document.querySelector('[data-action="logout"]')?.addEventListener('click', async () => {
    try {
      await api('/auth/logout', { method: 'POST', body: {} });
    } catch {
      // 退出失败也清理本地登录态
    }
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    renderLogin();
  });
}

async function render() {
  if (!token) {
    renderLogin();
    return;
  }
  try {
    if (!me) {
      const data = await api('/auth/me');
      if (data.user.role !== 'admin') {
        token = '';
        localStorage.removeItem(TOKEN_KEY);
        renderLogin();
        return;
      }
      me = data.user;
    }
    const section = currentSection();
    if (section === 'alerts') return await renderAlerts();
    if (section === 'providers') return await renderProviders();
    if (section === 'prompts') return await renderPrompts();
    if (section === 'styles') return await renderStyles();
    if (section === 'users') return await renderUsers();
    if (section === 'invocations') return await renderInvocations();
    if (section === 'backups') return await renderBackups();
    if (section === 'settings') return await renderSettings();
    if (section === 'ops') return await renderOps();
    if (section === 'password') return renderPassword();
    return await renderDashboard();
  } catch (error) {
    if (token) {
      toast(error.message, 'error');
    }
  }
}

window.addEventListener('hashchange', render);
render();
