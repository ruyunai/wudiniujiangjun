# ProductReel 项目协作说明（AGENTS.md）

本文件面向后续接手本项目的 AI 代理与开发人员，说明项目现状、启动方式、核心流程、数据约定、测试方法与工作守则。修改业务前先读本文件与根目录《产品需求文档.md》。

## 1. 项目现状（2026-12-02）

ProductReel 是一套 AI 产品宣传视频工具：用户上传一张产品照片，经过六个阶段逐步确认，得到 30 秒宣传视频。前台与后端已接通真实模型，管理后台可用。

- 后端：Node.js（Express 5）+ 内置 `node:sqlite`，单体服务，同源提供前台页面与 `/admin` 管理台。
- 当前访问地址：`http://127.0.0.1:8788/`，管理后台 `http://127.0.0.1:8788/admin`。
- 端口可能被本机其他程序占用（例如名为 `veil.exe proxy` 的 Python 代理曾占用 8787）。启动前用 `netstat -ano | findstr :8788` 或 `netstat -ano | grep 8788` 检查端口。
- 真实模型：S1 语义检查使用 Qwen3-VL（硅基流动）；S2/S3 图片编辑使用 Qwen-Image-Edit；S4 产品信息补全使用视觉模型；S6 视频使用 MiniMaxAI/MiniMax-H3（硅基流动视频接口）。
- 30 秒成片由两段 15 秒视频分段生成，经 ffmpeg 拼接成 16:9 母版，再生成 9:16 竖版、封面帧和 SRT 字幕。拼接保留模型自带音轨；没有音轨的静态镜头片段补静音。
- 已有测试：`backend/tests/e2e.mjs` 完整真实链路 36 项检查全部通过，包含音轨断言、视频脚本注入、画面文字抽检结果、片段重生成、交付文件、权限隔离、调账与对账。

## 2. 目录与职责

| 路径 | 职责 |
|---|---|
| `index.html`、`app.js`、`styles.css` | 前台单页应用，负责六个阶段、脚本确认、预览与下载 |
| `产品需求文档.md` | 产品需求基线，流程与计费口径以它为准 |
| `ProductReel-M3E设计.json`、`ProductReel-响应式M3E设计.json`、`.url` | 早期设计资料，运行时不使用 |
| `backend/src/server.js` | 服务入口、静态页面白名单、中间件、错误处理 |
| `backend/src/config.js` | 目录、端口、环境变量读取 |
| `backend/src/db.js` | SQLite 连接、建表、种子数据、表结构迁移 |
| `backend/src/defaults.js` | 默认设置、默认提示词、六种风格、模型线路种子 |
| `backend/src/lib/` | 加密、密码散列、令牌、签名链接、HTTP 错误 |
| `backend/src/services/` | 业务服务：认证、积分、资产、状态机、模型线路、提示词、视频、备份、对账、调度 |
| `backend/src/routes/` | HTTP 路由：认证、资产、会话、调用、积分、风格、管理后台 |
| `backend/admin/` | 独立管理台页面（总览、告警、线路、提示词、风格、用户积分、调用、备份、设置、对账审计） |
| `backend/scripts/` | 管理员密码重置、备份恢复 |
| `backend/tests/` | 端到端测试、测试素材、结果日志 |
| `backend/data/` | `app.db`、`app.secret`、服务日志；生产数据，禁止删除 |
| `backend/storage/assets/` | 用户上传与生成资产（私有目录，不直接对外暴露） |
| `backend/storage/backups/` | 自动与手动备份 |
| `backend/storage/tmp/` | 视频拼接、文字检查临时文件，可清理 |

服务只对外提供 `index.html`、`app.js`、`styles.css` 三个前台文件与 `backend/admin` 目录，不提供整个工作区静态目录。

## 3. 启动、访问与账号

- 日常启动：双击 `backend/启动后台.cmd`。脚本默认设置 `PORT=8788`，在独立窗口运行，关闭窗口才停止。
- 手动启动（PowerShell）：`cd backend; $env:PORT='8788'; npm start`。
- 手动启动（Git Bash）：`cd backend && PORT=8788 npm start`。
- 健康检查：`curl --noproxy "*" http://127.0.0.1:8788/v1/health`。本机代理环境变量可能影响 curl，加 `--noproxy "*"` 直连。
- 管理员账号 `admin`。初始密码只在首次建库时打印一次；忘记密码时在 backend 目录执行 `npm run reset-admin-password`，密码会显示在你自己的终端，不要发到聊天或写入代码。
- 普通用户在首页自行注册，使用用户名、密码与服务器算术验证码；新用户默认赠送 128 积分。
- 手机在同一局域网访问时，启动前设置 `HOST=0.0.0.0`；默认只监听 127.0.0.1。
- Qoder 后台任务最长运行两小时，会被系统停止；长期使用请用 `启动后台.cmd` 或在系统里自行托管进程。

## 4. 敏感信息

- 模型 API Key 在数据库中以 AES-256-GCM 加密保存，密钥材料来自 `backend/data/app.secret` 或环境变量 `APP_SECRET`。不要删除或替换 `app.secret`，否则已有 Key 无法解密。
- 管理台接口只返回“是否已配置密钥”，不返回密钥内容。修改密钥只能整体覆盖。
- 密码使用 `scrypt` 散列；登录令牌只保存 SHA-256 摘要，有效期默认 30 天。
- 备份目录包含数据库与密钥材料，备份文件同样敏感。
- 任何密钥、管理员密码、令牌都不要输出到对话、命令参数或代码仓库。需要填写时使用本机终端或管理台输入框。

## 5. 业务主流程

```mermaid
stateDiagram-v2
    [*] --> 上传
    上传 --> S1: 物理指标检测
    S1 --> 上传: 不通过
    S1 --> S2: 确认质量检查
    S2 --> S3: 接受参考图
    S3 --> S4: 确认或跳过多角度图
    S4 --> S5: 确认或跳过产品信息
    S5 --> 脚本确认: 选择风格与清晰度
    脚本确认 --> S6生成: 确认脚本并扣积分
    S6生成 --> S6预览: 生成完成
    S6预览 --> S6生成: 重生成选中片段
    S6预览 --> S5: 换一个风格
    S6预览 --> 交付: 确认成片
    交付 --> [*]
```

关键约定：

- 每个阶段完成后写入 `stage_snapshots`，只有 `confirmed = 1` 的快照能被下游读取。下游阶段只接收已确认快照里的结构化字段与资产，不读取对话历史或未确认候选。
- S1 物理层为纯代码检测（清晰度、亮度、主体占比、最短边），不通过时不调用模型、不扣积分；通过后自动发起语义层调用。语义层结论分 `accept / review / reject`，`review` 确认时需要勾选风险。
- S5 确认后进入「确认视频脚本」页：两段镜头说明可以编辑，可填写整片补充要求；确认后才发起 S6 并扣视频积分。脚本随调用写入提示词与快照，片段重生成沿用原脚本。
- S6 默认两段 15 秒。生成时把参考图作为首帧，分段提交视频模型；失败自动重试，最终失败的分镜用参考图加镜头缩放（Ken Burns）生成静态替代片段，保证 30 秒成片可以交付。
- 交付包含 16:9 与 9:16 两个 MP4、封面帧、SRT 字幕。字幕取自 S4 已确认卖点，画面内不生成文字。

## 6. 阶段接口与价格（默认值）

| 阶段 | 接口 | 默认积分 | 说明 |
|---|---|---|---|
| S1 语义层 | `POST /v1/sessions/:id/stages/S1/run` | 1 | 物理层通过后自动调用；合法输出结算，调用失败释放 |
| S2 参考图 | `POST /v1/sessions/:id/stages/S2/run` | 2 | 自动重试一次；仍失败写降级快照并释放积分 |
| S3 多角度图 | `POST /v1/sessions/:id/stages/S3/run` | 1 | 可整张重生成；可跳过 |
| S4 AI 填写 | `POST /v1/sessions/:id/stages/S4/run` | 1 | 手动填写不扣积分 |
| S5 风格 | `POST /v1/sessions/:id/stages/S5/confirm` | 0 | 只写快照，不调用模型 |
| 脚本预览 | `GET /v1/sessions/:id/stages/S6/script?style_id=` | 0 | 返回两段镜头说明与字幕参考 |
| S6 成片 | `POST /v1/sessions/:id/stages/S6/run` | 480p 30 / 768p 50 | 片段重生成按受影响分镜时长折算，最低 5 |
| 文字抽检 | S6 内部自动执行 | 0 | 抽 3 帧调用视觉模型，结果写入快照 `text_check` |

价格、阈值、超时、备份时间等都在「站点设置」里，改动即时生效。

## 7. 积分与对账

- 三态账本：`reserve` 可用转冻结、`settle` 冻结转消耗、`release` 冻结退回可用。另有 `grant` 增加与 `deduct` 扣减，只由管理员调账产生。
- 幂等键：预占 `reserve:{invocation_id}`、结算 `settle:{invocation_id}`、释放 `release:{invocation_id}`、调账 `grant:{client_request_id}`。相同幂等键与相同参数返回首次结果，相同键不同参数返回 409。
- 管理员调账金额为非零整数，正数增加，负数扣减；扣减不得超过可用余额。必须填写原因与 `client_request_id`。
- 预占、结算、释放是内部服务函数，不暴露为普通用户接口，避免用户直接修改余额。
- 每日对账与后台手动对账都会核对：账本合计与账户余额、冻结金额与未结算预占、成功调用是否结算、失败调用是否释放。对账发现差异会写入告警中心。
- 视频调用超时进入 `timeout_pending_review`，积分保持冻结；后台任务每分钟核对上游结果，窗口默认 30 分钟。窗口结束后仍未拿到结果的分镜改用静态镜头，成片照常交付并结算。

## 8. 模型线路与协议

线路按“能力 + 协议”组织，不按公司名称限定：

| 能力 | 协议 | 用途 |
|---|---|---|
| `vision` | OpenAI 兼容对话 `/v1/chat/completions` | 任何兼容该协议的厂商均可填写接口地址与模型标识 |
| `image_edit` | `siliconflow` 图片生成协议 | `image / image2 / image3` 输入，`images[].url` 返回结果 |
| `image_edit` | `minimax` 图片编辑协议 | `/v1/images/edits`，最多 16 张参考图 |
| `video` | `siliconflow` 视频协议 | `/v1/video/submit` 与 `/v1/video/status`，首帧参考图，时长 5–15 秒 |

- 接口地址可以带 `/v1` 结尾，也可以不带，服务会自动补齐。
- 线路按优先级从小到大使用。同一条线路连续失败达到阈值（默认 2 次）进入冷却（默认 10 分钟）；鉴权失败立即冷却并告警；冷却结束后按优先级自动回试。
- 可选参数（对话的 `response_format`、图片的 `num_inference_steps`）如果上游返回参数不支持，会自动去掉后重试一次。参考图片与首帧这类关键输入不会被自动丢弃。
- Key 在线路里单独保存，加密入库；支持在线更换，不需要重启。
- 新增协议需要在 `modelClient.js` 增加适配函数，在 `providers.js` 的协议校验里登记，在管理台协议下拉中增加选项，并补测试。只换厂商不需要改代码，填写正确的协议、接口地址与模型标识即可。

## 9. 提示词、风格与热切换

- 提示词版本按阶段保存：`S1_SEMANTIC`、`S2_IMAGE`、`S3_IMAGE`、`S4_FILL`、`S6_VIDEO`。每个阶段有一个正式版本（流量 0）和可选的一个灰度版本（流量 1–100）。选择时按 `hash(session_id + stage)` 稳定分流，快照记录 `prompt_version`。
- 改提示词优先在管理台新建版本，再设置正式上线或灰度；不要直接改数据库。当前 S6 视频提示词为 v2：移除了字幕策略指令，禁止画面出现任何文字，卖点短句不进入视频提示词（仍用于字幕）。
- 风格模板控制用户端六张卡片的名称、描述，以及视频提示词的运镜、光线与每段分镜重点。字幕节奏字段只做记录，不发给视频模型，避免模型把字幕画进画面。风格页有「查看拼接后的提示词」，可直接看到模型收到的两段内容。
- 占位符由服务端替换；S6 支持 `{{duration}}`、`{{product_info_json}}`、`{{style_name}}`、`{{camera}}`、`{{lighting}}`、`{{focus}}`、`{{forbidden_claims}}` 等。修改模板前先确认对应阶段的构建代码确实提供了这些变量。
- 提示词、风格、线路、设置都从数据库读取，修改后对新发起的调用生效；前台静态文件更新后需要浏览器强制刷新（Ctrl+F5）。

## 10. 视频管线细节

- 参考图来自 S2 已确认快照，降级时使用用户原图。首帧会被缩放到 16:9 画布后提交。
- 分镜时长来自设置 `video_segment_durations`，默认 `[15, 15]`，总和必须为 30 秒。分镜重点来自脚本页，脚本为空时使用风格模板里的重点。
- 分段音轨会被保留并统一为 AAC 48kHz 立体声；没有音轨的分段补静音。16:9 母版与 9:16 竖版都包含音轨。
- 拼接后提取封面帧，按 S4 卖点生成 SRT。S6 快照记录分段来源（`generated` 或 `kenburns`）、尝试次数、交付资产、脚本与文字检查结果。
- 文字检查在成片拼接后执行：抽取 20%、50%、80% 三帧，调用视觉线路判断是否存在文字。检查失败不影响交付，只记录 `status: failed`；发现文字时预览页提醒用户重生成片段。可在站点设置关闭。
- ffmpeg 与 ffprobe 必须在 PATH 中；没有安装时视频阶段会失败。当前机器已安装 ffmpeg 9。

## 11. 数据与备份

- SQLite 使用 WAL 模式。数据库文件在 `backend/data/app.db`，密钥材料在同目录 `app.secret`。
- 备份使用 SQLite `VACUUM INTO` 生成一致性数据库副本，再复制 `storage/assets`；清单写入 `manifest.json`。每日自动备份（默认 03:00）保留最近 7 份，后台也可以立即备份。
- 恢复必须停服务后执行：`node scripts/restore-backup.mjs <备份目录> --yes`。恢复脚本会覆盖数据库与资产目录。
- 用户资产访问使用 HMAC 签名链接，默认有效期 10 分钟，链接只校验资产与过期时间；业务接口另做登录与归属校验。
- 尚未实现资产保留期限与自动清理；磁盘占用会随生成量增长，后续需要补清理任务。

## 12. 管理后台

后台地址 `/admin`，只允许管理员登录。页面包括：

- 总览：用户、制作任务、未处理告警、超时核对数量、积分、存储占用、线路状态、阶段统计、最近调用。
- 告警中心：线路故障、超时核对、对账差异、备份失败等，支持标记处理。
- 模型线路：新增与修改线路，测试连通、启用停用、重置冷却、更换密钥、修改模型标识、优先级与高级配置。
- 提示词版本：查看、编辑、另存新版本、正式上线、设置灰度、查看各版本成功率与耗时。
- 风格模板：结构化编辑六种风格与提示词预览。
- 用户与积分：搜索用户、禁用启用、调账（正数增加、负数扣减）、查看流水。
- 调用监控：按阶段与状态查看调用记录。
- 数据备份：立即备份与查看历史。
- 站点设置：价格、阈值、重试与冷却、超时、下载链接有效期、备份与对账时间、文字检查开关等。
- 对账与审计：手动对账、查看审计日志。
- 修改密码。

## 13. 测试

- 快速回归（不调用真实模型）：`cd backend && node --no-warnings tests/e2e.mjs --no-ai`。覆盖认证、上传、物理闸口、权限隔离、管理台、线路协议校验、风格提示词预览、调账与扣减、设置校验、备份、对账。
- 完整回归（会真实调用模型并产生费用）：`node --no-warnings tests/e2e.mjs`。额外覆盖 S1 至 S6、脚本写入、音轨、片段重生成、文字检查结果与交付文件。
- 测试使用随机端口与临时数据目录，写入 `backend/data/test-*` 与 `backend/storage/test-*`；成功时自动清理，失败时保留现场，日志在 `backend/tests/e2e.last.log`。
- 测试素材 `backend/tests/fixtures/product.png` 是一张已裁掉平台水印的产品图，物理指标可以通过。更换素材时先确认最短边、清晰度、亮度与主体占比。
- 涉及前台交互的改动必须在浏览器里实际操作；可用 Qoder 内置浏览器做 DOM 级检查。全局规则禁止主动使用视觉能力，不要依赖截图判断。
- 修改阶段、模型线路、视频拼接、提示词注入、音频或交付资产后，必须跑完整回归；只改管理台静态页面或文案时，快速回归加浏览器检查即可。

## 14. 运维与排障

- 服务无响应时先看 `data/server.out.log` 与 `data/server.err.log`（独立进程方式启动时），再确认端口占用与进程是否存在。
- 端口被其他程序占用时，换一个端口启动并同步更新本文件、启动脚本与告知用户的链接。不要结束后台进程前先确认它属于本项目。
- 服务重启时会做恢复：状态为 `reserved/running` 的调用如果已经拿到上游任务号，转入超时核对；没有任务号的标记失败并释放积分。S6 核对任务会继续拼接或改用静态镜头。
- 超时核对、每日对账、自动备份、过期令牌清理由调度器每分钟检查一次。
- 管理台线路故障告警、对账差异告警与备份失败告警是运营方的主要通知渠道。
- 当前服务可能以独立进程运行，进程号会变化；不要依赖固定进程号。
- 长期运行建议用 `启动后台.cmd` 或系统级进程守护工具；Qoder 后台任务存在两小时上限。

## 15. 已知限制与待办

- S6 单次 30 秒生成不可用，当前按两段 15 秒分段生成再拼接；片段时长可以调整但总和必须为 30 秒。
- 同步阶段（S1 语义、S2、S3、S4）调用超时会重试后释放积分，只有视频阶段支持超时挂起核对，因为只有视频接口提供可查询的任务号。
- 画面文字自动检查是提醒机制，不能保证模型绝不生成文字；用户可以根据提示重生成片段。S6 提示词已禁止字幕与卖点进入画面。
- 修复前生成的旧成片没有音轨；新生成或重新生成片段后会带声音。
- 缺少内容审核、资产保留清理、邮件或 Webhook 告警、TLS 反向代理、系统级进程守护、数据库迁移框架与多实例支持。SQLite 只适合单实例。
- 视频请求显式传入 `X-Enable-Watermark: 0`；对公网正式发布时需要在交付物上补充 AI 生成标识，或去掉该请求头。图片是中间资产，最终进入视频。
- 新厂商只要兼容现有协议即可直接加入；新协议需要补适配器，不能靠修改厂商标识解决。

## 16. 代码规范

本节是编写与修改本项目代码时必须遵守的约定。全局 AGENTS.md 的语言与行为规则同样有效；两者要求不一致时，执行更严格的一条。

### 16.1 运行环境与依赖

- Node.js 版本 ≥ 22.5，后端使用 ESM（`backend/package.json` 中 `"type": "module"`）。全部后端文件使用 `import`，不使用 `require`。
- 直接依赖只有 `express`、`multer`、`sharp`；前端为原生 JavaScript 与 CSS，没有框架、没有构建步骤。
- 数据库使用 Node 内置 `node:sqlite`，不使用 ORM。SQL 直接写在服务与 `db.js` 中，通过统一的 `get / all / run / tx` 辅助函数执行。
- `ffmpeg` 与 `ffprobe` 必须在 PATH 中，视频拼接、封面提取、抽帧与时长检查都依赖它们。
- 新增依赖时同步更新 `package.json`、本文件与测试说明。不要用自写代码替代成熟库，也不要绕过依赖处理成熟文件格式。
- 不提交 `node_modules`、`backend/data`、`backend/storage`、日志文件与测试临时目录。

### 16.2 目录与模块边界

- `routes/` 只处理 HTTP：读取参数、调用服务、设置状态码；业务规则放在 `services/`，不把流程逻辑写进路由。
- `services/` 不依赖 express 的 `req / res`；使用 `HttpError` 或业务错误表达失败，由统一错误中间件输出。
- `lib/` 只放无业务依赖的工具（加密、散列、HTTP 错误、时间函数）。
- `defaults.js` 只放默认设置、默认提示词、默认风格与线路种子；运行时数据必须从数据库读取。
- 新增后台页面：在 `admin/admin.js` 增加 `renderXxx`，注册到 `sections` 数组与 `render()` 分发。
- 新增前台页面：在 `app.js` 增加 `renderXxx`，注册到 `tasks` 与 `document.title` 映射；需要登录与阶段的页面调用 `requireStage`。
- 新增路由文件必须在 `server.js` 挂载；普通接口默认加 `requireAuth`，管理接口加 `requireAuth, requireAdmin`。
- 静态文件只允许服务端白名单中的前台文件与 `backend/admin` 目录；不要把整个工作区或数据目录作为静态目录提供。

### 16.3 命名约定

- 代码标识符保持英文原名，不翻译。数据库列名与 API JSON 字段使用 `snake_case`；JavaScript 变量与函数使用 `camelCase`；常量使用 `UPPER_SNAKE_CASE`；CSS 类名使用 `kebab-case`。
- 用户界面文案使用中文；错误码使用英文大写与下划线，例如 `INSUFFICIENT_CREDITS`。
- 阶段名固定为 `S1`、`S2`、`S3`、`S4`、`S5`、`S6`；提示词阶段固定为 `S1_SEMANTIC`、`S2_IMAGE`、`S3_IMAGE`、`S4_FILL`、`S6_VIDEO`。
- 线路能力固定为 `vision`、`image_edit`、`video`；协议值固定为 `openai_chat`、`siliconflow`、`minimax`（对话线路允许其他厂商标识，实际仍走 OpenAI 兼容适配）。
- 会话阶段值固定为 `upload`、`S1` 至 `S6`、`delivered`；会话状态为 `in_progress`、`completed`、`aborted`。
- 调用状态固定为 `reserved`、`running`、`succeeded`、`failed`、`timeout_pending_review`；不要新增同义状态，需要扩展时同步更新恢复、核对、前端与对账逻辑。
- 资产类型固定为 `source_image`、`light_reference`、`multi_angle`、`video_segment`、`video_16x9`、`video_9x16`、`cover_frame`、`subtitle`。
- 积分流水类型固定为 `reserve`、`settle`、`release`、`grant`、`deduct`、`topup`；金额永远为正整数，方向由类型决定。

### 16.4 代码格式与注释

- 2 个空格缩进；单引号；语句末尾加分号；多行对象与数组保留尾随逗号；保持现有文件风格。
- 注释使用中文，术语保留英文，只解释不明显的约束与原因；不要逐行解释代码在做什么，不要写与当前任务相关的说明。
- 不写文件头说明块，不加 shebang。文档与图示使用 Markdown 与 mermaid，不使用字符画。
- 错误对象使用 `HttpError`；其他数据使用普通对象。不要为简单工具引入类层级。
- 新增数值限制、名称、状态时，集中到常量或 `defaults.js`，避免在多个文件里写重复字面量。
- 执行外部命令使用参数数组（`execFile`），不要拼接 shell 字符串；路径包含中文或空格时使用绝对路径。ffmpeg 调用统一走 `video.js`，不要在业务代码里直接拼命令。
- 临时文件写到 `backend/storage/tmp`，在 `finally` 中清理；不要在系统临时目录或工作区根目录散落中间文件。

### 16.5 标识、时间与金额

- 运行时主键统一使用 `crypto.randomUUID()`；只有种子行使用固定 ID（例如 `user_admin`、`line_sf_vision_primary`）。
- 时间统一使用 ISO 8601 UTC 字符串，通过 `nowIso()`、`addMinutesIso()`、`addDaysIso()` 生成；库内比较按字符串比较。只有备份与对账的每日时刻、界面显示使用本地时间。
- 积分只允许整数，禁止浮点。流水金额存正数，方向由 `entry_type` 决定。
- 幂等指纹使用 `sha256Hex(JSON.stringify(payload))`；相同幂等键与相同指纹返回首次结果，不同指纹返回 `409 IDEMPOTENCY_KEY_CONFLICT`。

### 16.6 SQLite、事务与迁移

- `db.js` 负责建表、索引、种子与迁移；连接开启 WAL、外键与 5 秒忙等待。
- 全部 SQL 使用预编译语句与位置参数 `?`；禁止把用户输入拼接进 SQL。JSON 字段以 TEXT 保存，读取时解析。
- 余额变更、快照写入、调用状态更新等需要原子性的操作使用 `tx()`（`BEGIN IMMEDIATE`）。禁止在事务内再开事务；需要组合时使用 `reserveTx / settleTx / releaseTx / grantTx` 这类内部函数，由外层统一提交。
- 表结构变更必须写可重复执行的迁移：读取 `sqlite_master` 判断当前结构，在事务内重建表、拷贝数据、恢复索引。迁移前先复制生产数据库到副本验证条数与数据完整，再对正式库执行。
- 种子只插入缺失行，不覆盖管理员已经修改的提示词、风格、线路与设置。升级默认内容时，只在现有内容仍等于旧默认值时执行。
- 新增查询条件时补索引；表名与列名保持 `snake_case`。

### 16.7 数据表与快照

当前表：`users`、`auth_tokens`、`captchas`、`credit_accounts`、`ledger_entries`、`production_sessions`、`stage_snapshots`、`assets`、`model_invocations`、`provider_lines`、`prompt_versions`、`styles`、`alerts`、`events`、`backups`、`settings`。

| 表 | 用途 |
|---|---|
| `users` | 用户与管理员账号、密码散列、角色、启用状态 |
| `auth_tokens` | 登录令牌摘要、过期时间、吊销时间 |
| `captchas` | 算术验证码答案、过期时间、是否已使用 |
| `credit_accounts` | 每个用户的可用积分与冻结积分 |
| `ledger_entries` | 只追加的积分流水与幂等键 |
| `production_sessions` | 制作任务当前阶段、状态、原图、风格与分辨率 |
| `stage_snapshots` | 各阶段结果、资产引用、确认标记、计费与提示词版本 |
| `assets` | 资产文件路径、类型、大小、摘要与尺寸 |
| `model_invocations` | 单次模型调用状态、线路、积分、错误与进度 |
| `provider_lines` | 模型线路、协议、模型标识、加密密钥、优先级与冷却 |
| `prompt_versions` | 各阶段提示词版本、启用状态与灰度比例 |
| `styles` | 六种风格的名称、描述、配置与启用状态 |
| `alerts` | 运营方需要处理的告警与处理状态 |
| `events` | 业务审计事件（注册、登录、阶段动作、调账、备份等） |
| `backups` | 备份记录、路径、大小与状态 |
| `settings` | 站点设置，值为 JSON 文本 |

- `stage_snapshots` 是阶段结果的唯一来源。`stage_payload` 保存该阶段输出，`input_assets / output_assets` 保存资产引用，`confirmed = 1` 才能被下游读取；`prompt_version`、`credits_reserved`、`credits_settled`、`risk_flags` 必须写入。
- S1 快照包含物理指标、语义结论、问题列表与建议；S2 包含参考图资产、是否降级、背景色与重试次数；S3 包含合成图资产、角度清单与状态；S4 包含产品信息 JSON、填写方式与是否跳过；S5 包含风格与分辨率；S6 包含双画幅视频、封面、字幕、路径、尝试次数、分镜来源、脚本与文字检查结果。
- `model_invocations.meta` 保存提示词 ID、脚本、分段进度、上游任务号与结果摘要。进度更新统一走 `reportProgress`，`segments` 按分镜编号合并，不能整体覆盖其他分镜状态。
- 资产文件按 `asset_id` 前两位分目录保存；存储路径由服务端生成，禁止使用用户提供的文件名作为路径。

### 16.8 HTTP 接口约定

- 所有业务接口以 `/v1` 开头，使用 `Authorization: Bearer <token>` 鉴权；请求与响应使用 JSON。上传接口使用 `multipart/form-data`，字段名为 `file`。
- 成功响应的结构按端点定义，保持字段 `snake_case`；不额外套一层通用 `data` 包装。错误统一为 `{ code, message, next_action? }`。
- 状态码约定：创建类返回 `201`；查询与动作返回 `200`；参数错误 `400`；未登录 `401`；积分不足 `402`；权限不足 `403`；资源不存在 `404`；状态冲突与幂等冲突 `409`；未确认快照与不可解析输出 `422`；限流 `429`；充值桩 `501`；上游失败 `502`；线路缺失 `503`。
- 常用错误码：`INVALID_REQUEST`、`UNAUTHENTICATED`、`FORBIDDEN`、`NOT_FOUND`、`INSUFFICIENT_CREDITS`、`IDEMPOTENCY_KEY_CONFLICT`、`INVALID_STAGE_TRANSITION`、`SNAPSHOT_NOT_CONFIRMED`、`MODEL_OUTPUT_UNPARSABLE`、`UPSTREAM_ERROR`、`UPSTREAM_TIMEOUT`、`INVOCATION_IN_PROGRESS`、`LOGIN_LOCKED`、`RATE_LIMITED`、`USER_DISABLED`、`USERNAME_TAKEN`、`REGISTRATION_CLOSED`、`PROMPT_NOT_CONFIGURED`、`STYLE_MISSING`、`ASSET_MISSING`、`SEGMENT_NOT_READY`、`VIDEO_INVALID`、`TOPUP_NOT_IMPLEMENTED`、`SERVER_RESTARTED`、`INTERNAL_ERROR`。
- 输入限制：用户名 2–24 个字符；密码 6–100 位；上传图片 15MB 以内且只接受 JPG、PNG；请求体上限 2MB；提示词内容 10–20000 字符；脚本镜头说明与整片要求各不超过 500 字符；分镜时长 5–15 秒的整数且总和为 30。
- 普通用户接口只暴露余额、流水、充值桩与业务动作；`reserve / settle / release` 是内部函数，不提供公开路由。管理员调账只通过 `POST /v1/admin/credits/adjust`。
- 新增接口的固定步骤：服务函数、路由与鉴权、输入校验、错误码、测试、管理台或前端接线、本文件更新。

### 16.9 错误处理与日志

- 使用 `badRequest / unauthorized / notFound / conflict / unprocessable / HttpError` 表达失败；在出错位置就地抛出，让 Express 5 把异步错误交给统一错误中间件。不要用空 catch 吞掉业务错误，也不要为不可能发生的情况添加兜底。清理临时文件、关闭已失效的句柄这类明确无害的步骤可以忽略异常。
- 后台任务（调度器、调用执行器、超时核对、备份）必须捕获异常并写入告警或控制台，不能让单个任务终止进程。辅助检查（成片文字抽检）失败只记录状态，不影响成片交付；这是明确的例外，需要在代码与快照里标明。
- 用户可见错误使用中文，并给出下一步动作；错误码保持英文。不要向用户返回错误细节、SQL、密钥或上游原始响应。
- 内部错误日志使用 `console.error` 并带时间与请求信息；业务事件写入 `events`，运营方需要处理的异常写入 `alerts`。不要用日志输出敏感数据。
- ffmpeg 失败时读取 stderr 末尾几行写入错误信息，便于定位；不要只抛出“命令失败”。

### 16.10 安全编码约定

- 全部 SQL 使用参数绑定；全部用户文本在进入 `innerHTML` 前经过 `escapeHtml`（前台）或 `esc`（管理台）；提示消息用 `textContent`。
- 页面依赖服务端 CSP：脚本只能来自本站，不使用内联脚本与外部 CDN；内联样式允许，新增脚本必须放在独立文件。
- 资源下载使用 HMAC 签名链接，签名覆盖资产与过期时间；业务查询与修改必须校验 `user_id` 归属，管理接口必须校验 `role = admin`。
- 密钥使用 AES-256-GCM 加密，材料来自 `APP_SECRET` 或 `app.secret`；密码使用 scrypt；登录令牌只保存摘要；验证码一次性使用，5 分钟过期。
- 登录失败 5 次锁定 10 分钟；验证码按 IP 限流；注册按 IP 限流。新增入口需要评估限流。
- 上传文件只接受 JPG、PNG，先用 `sharp` 解码验证，再写入私有目录；文件名、MIME 与大小都不能直接信任。
- 不在日志、错误响应、前端状态、命令参数中输出密钥、密码、令牌。管理台只显示“是否已配置”。
- 前台登录令牌保存在 `productreel.token`，当前会话 ID 保存在 `productreel.sessionId`；管理台令牌保存在 `productreel.admin.token`。遇到 401 清除本地状态并回到登录页。

### 16.11 模型调用与提示词代码

- 所有模型请求必须经过 `providers.runWithLines` 与 `modelClient` 适配函数；业务服务不得直接 `fetch` 厂商地址。线路选择、重试、冷却、告警都在 `providers` 内完成。
- 上游错误统一为 `UpstreamError`，带有 `kind`（`timeout / auth / rate_limit / server / invalid_request / network`）与可选 `taskId`；重试与线路切换依据 `kind` 判断，鉴权与参数错误不重试。
- 接口地址使用统一的 `joinUrl`，兼容带 `/v1` 与不带 `/v1`。可选参数遇到参数不支持时去掉后重试一次；参考图片、首帧、提示词这类关键输入不得自动丢弃。
- 结构化输出统一用 `extractJsonObject` 解析并做字段校验；不可解析按 `MODEL_OUTPUT_UNPARSABLE` 失败并释放积分。图像资产必须通过 `sharp` 解码验证后才能保存。
- 提示词通过 `selectPrompt` 按阶段选择，使用 `renderTemplate` 替换占位符；用户输入只作为数据放入，禁止拼成指令。修改模板前确认构建代码确实提供对应变量。
- S6 视频提示词禁止写入字幕策略与卖点短句，避免模型把文字画进画面；卖点只用于生成 SRT。风格模板的字幕节奏字段只做记录。
- 新增能力或协议时，依次修改 `modelClient`、`providers` 协议校验、管理台协议选项、种子或迁移、测试与本文件。只更换厂商时不需要改代码。

### 16.12 异步调用、事务与恢复

- 阶段调用先创建 `model_invocations` 记录并在同一个事务里预占积分，再通过 `enqueueInvocation` 异步执行；HTTP 路由只返回 `invocation_id`，不在请求线程里等待模型。
- 成功时在同一个事务内写入快照、结算积分、更新调用状态；失败时释放积分，降级阶段可以同时写入降级快照；超时且拿到上游任务号时进入 `timeout_pending_review`，保持冻结。
- 进度写入必须合并 `meta.segments`，保留其他分镜的状态；不要在并发分镜更新时覆盖整体 meta。
- 视频临时目录放在 `backend/storage/tmp/<invocation_id>`，在拼接与抽帧结束后清理；清理失败不能影响交付。
- 服务启动时调用恢复逻辑：有上游任务号的调用转入核对，无任务号的标记失败并释放；调度器每分钟处理超时核对、对账、备份与过期令牌清理。
- 同一会话同一阶段同时只允许一个进行中的调用；重复触发返回 `409 INVOCATION_IN_PROGRESS`。

### 16.13 前端与管理台约定

- 前台与管理台都是原生 JavaScript 单页应用，使用 hash 路由；新增页面遵循现有 `renderXxx + bindGlobal + handleGlobalClick` 结构。
- `app.js` 的 `api()` 自动加 `/v1` 前缀与令牌，遇到 401 清除登录状态并回到登录页；管理台的 `api()` 同样处理。不要在页面里直接写 `fetch`。
- 动态内容必须经过 `escapeHtml` 或 `esc`；交互使用 `addEventListener` 与 `data-*` 属性，不写内联事件处理器。
- 异步页面使用 `state.renderSeq` 取消旧请求的写页面操作；轮询使用 `pollInvocation`，同步阶段约 2.5 秒、视频阶段约 5 秒，客户端最长等待 30 分钟。
- 资产通过签名链接显示；不要在前端缓存过期的链接，`assetUrl` 在接近过期时会重新获取。
- 样式沿用 `styles.css` 中的 Material 3 变量、圆角与响应式断点；新增组件优先复用现有类。改动界面后在电脑与手机宽度都检查一次。
- 管理台的协议下拉按能力动态生成；密钥输入使用密码框；不要在任何位置回显已保存的密钥。
- 前台与管理台文案使用用户能理解的任务语言；技术术语留在后台与文档。

### 16.14 测试约定

- 端到端测试使用真实服务进程、临时数据目录与随机端口（8920–8979），禁止 mock 模型或伪造结果。测试启动的服务通过环境变量指定独立的 `PRODUCTREEL_DATA_DIR` 与 `PRODUCTREEL_STORAGE_DIR`。
- 不调用模型的快速回归使用 `--no-ai`；触及阶段执行、提示词、线路、视频拼接、音频、交付资产时，必须运行完整测试并接受真实费用。
- 断言要覆盖状态码、数据结构、积分变化、快照内容、交付文件属性与权限边界；视频相关测试用 `ffprobe` 检查时长与音轨，封面用 `sharp` 解码验证。
- 测试成功时清理临时目录；失败时保留现场并在 `backend/tests/e2e.last.log` 输出服务日志末尾。新增行为必须补充对应检查。
- 涉及前台交互的改动使用 Qoder 内置浏览器做 DOM 级检查；全局规则禁止主动使用视觉能力，不要依赖截图。
- 修改文件后至少运行 `node --check` 对应脚本；修改后端后做健康检查；修改数据库迁移时先在副本上验证。

### 16.15 新增或修改功能的检查清单

1. 阅读《产品需求文档.md》与本节，确认流程、计费与快照规则。
2. 涉及表结构时写可重复执行的迁移，并在生产数据库副本上验证。
3. 在 `services/` 实现业务，在 `routes/` 接入 HTTP，补鉴权、输入校验与错误码。
4. 需要前端时补页面、路由守卫、状态与文案；需要后台时补管理接口与页面。
5. 更新或新增测试；按改动范围选择快速回归或完整回归。
6. 更新本文件的现状、限制与变更记录，必要时更新项目记忆。
7. 重启服务，检查健康接口与前台、后台页面。

### 16.16 环境变量

| 变量 | 默认值 | 读取位置 | 说明 |
|---|---|---|---|
| `PORT` | `8787` | `config.js` | 服务端口；`启动后台.cmd` 在未设置时使用 8788 |
| `HOST` | `127.0.0.1` | `config.js` | 监听地址；局域网访问改为 `0.0.0.0` |
| `PRODUCTREEL_DATA_DIR` | `backend/data` | `config.js` | 数据库、密钥材料与日志目录 |
| `PRODUCTREEL_STORAGE_DIR` | `backend/storage` | `config.js` | 资产、备份与临时目录 |
| `APP_SECRET` | 无（使用 `data/app.secret`） | `lib/crypto.js` | 加密与签名材料；设置后优先于文件 |
| `ADMIN_USERNAME` | `admin` | `db.js` | 首次建库时的管理员用户名 |
| `ADMIN_INITIAL_PASSWORD` | 无（随机生成并打印一次） | `db.js` | 首次建库时的管理员密码 |
| `SILICONFLOW_API_KEY` | 无 | `defaults.js` 种子 | 首次建库时写入硅基流动线路；之后以数据库为准 |
| `MINIMAX_API_KEY` | 无 | `defaults.js` 种子 | 首次建库时写入 MiniMax 备用线路；之后以数据库为准 |

环境变量只在首次建库时用于播种线路密钥；后续换 Key 必须在管理台操作。`APP_SECRET` 与 `app.secret` 必须长期保留，否则已有密钥无法解密。

### 16.17 现有接口与前台路由索引

接口按模块排列，新增接口时保持同一前缀与鉴权方式：

| 模块 | 方法与路径 |
|---|---|
| 健康 | `GET /v1/health` |
| 认证 | `POST /v1/auth/captcha`、`POST /v1/auth/register`、`POST /v1/auth/login`、`POST /v1/auth/logout`、`GET /v1/auth/me`、`POST /v1/auth/password` |
| 资产 | `POST /v1/assets`（multipart，字段 `file`）、`GET /v1/assets/:assetId/url`、`GET /v1/assets/:assetId/download?exp=&sig=`（签名链接） |
| 会话 | `POST /v1/sessions`、`GET /v1/sessions`、`GET /v1/sessions/:sessionId`、`GET /v1/sessions/:sessionId/snapshots` |
| 阶段动作 | `POST /v1/sessions/:sessionId/stages/:stage/run`、`POST /v1/sessions/:sessionId/stages/:stage/confirm`、`POST /v1/sessions/:sessionId/rollback`、`GET /v1/sessions/:sessionId/stages/S6/script?style_id=` |
| 调用查询 | `GET /v1/invocations/:invocationId` |
| 积分 | `GET /v1/credits/balance`、`GET /v1/credits/ledger`、`POST /v1/credits/topup`（返回 501） |
| 风格 | `GET /v1/styles` |
| 管理台 | 看板 `GET /v1/admin/dashboard`；告警 `GET /v1/admin/alerts`、`POST /v1/admin/alerts/:alertId/ack`；线路 `GET/POST /v1/admin/providers`、`PATCH /v1/admin/providers/:lineId`、`POST /v1/admin/providers/:lineId/key|test|cooldown-reset`；提示词 `GET/POST /v1/admin/prompts`、`PATCH /v1/admin/prompts/:promptId`、`GET /v1/admin/prompts/stats`；风格 `GET /v1/admin/styles`、`GET /v1/admin/styles/:styleId/preview`、`PATCH /v1/admin/styles/:styleId`；用户 `GET /v1/admin/users`、`PATCH /v1/admin/users/:userId`；调账 `POST /v1/admin/credits/adjust`、`GET /v1/admin/ledger`；备份 `GET/POST /v1/admin/backups`；设置 `GET/PATCH /v1/admin/settings`；调用 `GET /v1/admin/invocations`；对账 `GET /v1/admin/reconciliation`、`POST /v1/admin/reconciliation/run`；审计 `GET /v1/admin/audit` |

前台 hash 路由：`login`、`register`、`home`、`upload`、`s1` 至 `s5`、`s6-script`、`s6-generating`、`s6-preview`、`s6-delivery`、`profile`。新增路由要同步 `tasks`、页面标题与必要的导航入口。

管理台分区键：`dashboard`、`alerts`、`providers`、`prompts`、`styles`、`users`、`invocations`、`backups`、`settings`、`ops`、`password`。新增分区要同步 `sections` 数组与 `render()` 分发。

## 17. 后续接手守则

- 修改业务流程前先读《产品需求文档.md》和本文件；流程、计费、快照规则以需求文档为准，已有实现与需求不一致的地方在本文件第 15 节记录。
- 生产数据目录 `backend/data` 与 `backend/storage` 不得删除。需要修改表结构时，在 `db.js` 写可重复执行的迁移，并先在生产数据库副本上验证条数与数据完整。
- 实现与测试禁止使用 mock 或伪造模型结果。需要控制费用时使用 `--no-ai` 快速回归；触及模型行为的功能必须真实调用一次。
- 任何模型输出都要按阶段做强校验；不可解析按失败处理并走积分释放。新增字段或阶段时同步更新快照、接口、管理台与测试。
- 密钥、密码、令牌不进入聊天、命令参数、日志与文档。需要填写时放在本机环境变量或管理台加密存储。
- 保留现有同源架构与签名链接；不要把 `backend/data`、`backend/storage` 或整个工作区暴露为静态目录。
- 修改提示词优先新增版本；不要覆盖管理员已经修改过的内容。迁移只处理仍是默认内容的版本。
- 注释使用中文，标识符保持英文原名；不要使用全局规则禁止的句式与用词。
- 改动完成后至少运行 `node --check` 相关脚本、健康检查与对应测试，并在本文件与项目记忆中更新现状。

## 18. 变更记录

| 日期 | 内容 |
|---|---|
| 2026-12-01 | 前后端接通真实模型；六阶段状态机、积分账本、管理台、线路与提示词热切换、备份与对账上线 |
| 2026-12-01 | 线路改为按接口协议开放；调账支持负数扣减；风格模板结构化并提供提示词预览 |
| 2026-12-01 | 修复成片音轨丢失；S6 提示词升级为禁止画面文字；新增成片文字抽检与视频脚本确认页 |
| 2026-12-02 | 补充本文件；服务迁到 8788 端口以避让本机代理进程 |
| 2026-12-02 | 补充代码规范：模块边界、命名、SQLite 与事务、快照结构、接口与错误码、安全、异步调用、前端约定、测试与环境变量 |
