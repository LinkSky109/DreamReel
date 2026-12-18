# DreamReel / 梦卷

> AI 短片创作平台 — 从一句话想法到成片输出

DreamReel 让每个人都能像做梦一样拍电影。覆盖剧本、分镜、生成、配音、字幕全链路，核心解决 AI 视频角色/场景不一致和创作流程碎片化两大痛点。

## 功能总览

### 核心创作（P0）

| 功能 | 说明 |
|------|------|
| AI 视频生成 | 集成主流模型，prompt → 短片，支持单镜/批量/并行生成（默认 3 并发）；**单镜头重生成 + 多版本候选（3个）+ 镜头锁定**，批量生成自动跳过已锁定镜头 |
| 图片生成 | **文生图 Provider（Mock 本地真实 PNG / OpenAI Images 兼容），支持 16:9 / 9:16 / 1:1 / 4:3、5 种风格、1-4 张候选；生成图可回填为镜头 / 角色 / 场景参考图，进入既有视频生成链路** |
| 智能剧本助手 | 一句话 → 完整分镜脚本（含角色、台词、运镜、时长） |
| 角色/场景一致性 | 角色锁定 + 参考图注入 + 一致性评分；**角色表情动作库（12种表情 + 10种动作 + 5种位置，按镜头逐角色配置并自动注入 prompt）**；**角色造型室（服装/妆容/整体造型）在镜头生成时自动注入该镜头关联角色的造型 prompt，服务重启后造型不丢失** |
| 场景库 | **22 个内置场景（科幻/自然/城市/室内/奇幻 5 大类），支持用户自定义场景 CRUD，镜头中快速选择并自动关联** |
| 可视化故事板 | **横向时间轴展示所有镜头，支持拖拽排序，实时显示总时长，已生成镜头显示缩略图** |
| 一键配音 + 字幕 | 多语种旁白 + SRT 字幕自动生成，5 种预设音色；**多角色对话配音（按角色自动识别台词并分配独立音色、句间停顿控制、多段时间轴拼接）；BGM 库（20首/9种情绪，AI 推荐）+ 音效库（30个/6类）+ 三轨音量独立调节（配音/BGM/音效）+ BGM 淡入淡出；字幕样式自定义（字体/字号/颜色/描边/位置/粗斜体/阴影 + 双语字幕 + 实时预览）**；**Mock TTS 产本地真实占位音（非真实语音，接口/UI 明示），配置 ElevenLabs 后产真实语音；新增三轨混音预听（真实音频文件）** |
| 智能剪辑 | **规则驱动剪辑方案（快节奏/叙事/抒情/商业广告），目标时长自适应、锁定镜头不压缩、BGM BPM 切点对齐、xfade 能力探测与硬切降级、方案持久化与真实 MP4 渲染；明确不做 ML 内容理解或自动高光识别** |
| 镜头衔接与一致性 | **上一镜头尾帧作为下一镜头参考图（img2img，顺序生成时自动衔接）；全局视觉风格锁定（色温/饱和度/对比度/亮度，生成时自动注入）；场景与角色连续性自动检查并给出提示** |
| 视频合成导出 | ffmpeg 合成多镜头成片，含配音字幕，MP4 输出；**导出时自动三轨混音（amix）** |

### 差异化亮点（P1）

| 功能 | 说明 |
|------|------|
| 风格迁移工坊 | 10 种导演风格预设（诺兰、韦斯·安德森、昆汀、王家卫、吉卜力等），自动注入 prompt 修饰词 |
| 模板市场 | 6 个内置模板（产品广告、旅行 Vlog、故事短片、知识科普、社媒推广、音乐可视化），一键创建 |
| AI 影评分析 | 四维评分（镜头语言/叙事结构/节奏控制/角色一致性）+ 逐镜点评 + 改进建议 |
| 协作共创空间 | 评论系统（按镜头筛选/标记解决）+ 活动记录时间线 + 项目公开分享链接 |
| AI 海报与封面 | **基于剧本/镜头自动生成海报文案与版式，3 种比例（竖版海报/横版封面/方形社媒）× 4 种视觉风格，实时预览** |
| AI 预告片 | **自动挑选高光镜头（特写/对话/已生成优先），生成悬念字幕 + 短镜头快节奏序列 + 标题卡，目标时长可调** |
| 创意片头 | **4 套片头模板（黑底金字经典/故障赛博/水墨国风/霓虹复古），片名与副标题真实绘制上屏（Pillow 渲染标题卡 PNG → ffmpeg loop 合成），3-5 秒 mp4 含静音音轨，可一键插入项目最前；musicMood 为 BGM 选曲建议**（顶部导航「🎞️ 片头」进入） |
| 导演模式 | **5 位导演档案（黑色电影·暗夜低语 / 都市迷离·王家卫式 / 冷峻对称·库布里克式 / 爆裂商业·动作大片 / 治愈自然·吉卜力式），一键为全部分镜编排运镜、镜头时长节奏与角色表演指导，导演指令真实注入视频生成 prompt；含导演阐述与逐镜指导表、可随时开关；配乐情绪仅为 BGM 选曲建议、不自动生成配乐**（顶部导航「🎬 导演」进入） |
| 剧场计划厂牌 | **厂牌 Studio（名称/简介/logo/风格定位/主理人），厂牌下聚合剧集 Shows 与作品、签约创作者；厂牌广场与厂牌详情，作品可归入厂牌或具体剧集并回写作品归属、自动去重**（顶部导航「🎭 剧场」进入） |
| 创作者主页 | **创作者资料编辑、作品网格、作品统计（数量/总时长/完成/获赞），支持公开主页链接** |
| 作品广场 | **公开作品流，7 大分类筛选 + 最新/最热排序，支持播放统计与点赞（防重复），点击作者跳转主页** |
| 创作挑战 | **官方主题挑战（主题/规则/周期/奖励），一键参与创建投稿项目，挑战详情含按热度排行的作品榜** |
| 团队协作空间 | **创建团队、邀请成员并分配角色（所有者/编辑者/查看者，权限分级），团队项目共享与团队工作台** |
| API 开放平台 | **API Key 创建/吊销、Bearer 鉴权与权限范围（project:read/write、video:generate），开放接口创建项目/生成视频/查询，含开发者控制台与用量统计** |
| 素材商城 | **风格/模板/音效素材包浏览与分类筛选，免费领取或付费购买（模拟支付），我的素材资产与订单记录** |
| 企业版与私有化 | **企业管理概览（团队/成员/项目归集）、SSO(SAML/OIDC)与安全策略（IP白名单/水印/禁止公开分享/数据驻留）、审计日志查询、私有化部署信息** |
| 移动端与 PWA | **响应式适配（小屏紧凑导航/单列/横向滚动标签）、触屏优化（≥40px 触控目标、底部导航栏）、PWA 可安装到主屏幕、Service Worker 离线应用外壳** |
| 影评社区 | **影评发布（四维评分 + 影片标签）、热评榜单（daily/weekly/monthly，含指数时间衰减）、个性化推荐（标签重叠 + 四维评分余弦相似度 + 热度）、内容举报与审核（`approved` 自动隐藏被举报影评）、社区通知（他人点赞自动通知作者、未读数/已读）**（侧边栏「🗣️ 影评社区」`#/community`；`/api/community`，演示数据 `npm run seed:community`） |
| 小说剧场（Sprint 19） | **书名/链接 → 站点 TXT 下载（GB18030 解码）→ 分章切片入库 → 全书分片角色抽取（别名归一合并；离线启发式基线 + LLM 路径）→ 分八大类角色卡（基础档案/能力面板/人际关系网/过往创伤/信念价值观/伏笔隐藏身份/结局遗留/声线成长）→ 人工审核（Web + `npm run novel` CLI），含修订率统计**；**世界观设定集覆盖 13 类模块（另含 other 兜底共 14 项）（世界规则/力量体系/律法禁忌/种族物种/势力组织/重大事件/装备宝物/地域风貌/文化风俗/预言传说/冲突体系/文明体系/叙事特色），每类含专属属性模板**（侧边栏「📚 小说剧场」`#/novels`；`/api/novels`） |

### 账户与商业化

| 功能 | 说明 |
|------|------|
| 用户认证 | 注册/登录/JWT，scrypt 密码哈希，未登录自动使用 default 用户 |
| 订阅付费 | 4 档计划（免费¥0/基础¥29/专业¥99/企业¥499），模拟支付，Stripe 接口预留 |
| 额度系统 | 按订阅计划动态读取额度，视频生成次数/配音时长/分辨率/角色数限制 |
| 数据统计 | 仪表盘（概览/14天趋势/风格分布/平台分布/额度使用/完成率） |

### 项目管理

| 功能 | 说明 |
|------|------|
| 项目搜索筛选 | 搜索框 + 状态/风格/平台/标签/收藏/归档/排序 7 维筛选 |
| 项目标签 | 自定义标签，最多显示 3 个 + 更多 |
| 项目收藏 | 星标收藏，筛选仅看收藏 |
| 项目归档 | 归档/取消归档，默认列表排除归档项目 |
| 项目复制 | 深拷贝项目，镜头状态重置为 pending，不复制视频文件 |
| 批量操作 | 多选模式，批量删除/归档/收藏 |
| 项目版本历史 | 自动保存 + 手动保存，一键回滚，版本对比，最多 50 个版本 |
| 项目导出/导入 | JSON 格式导出/导入，支持跨设备迁移 |
| 项目封面 | 从视频自动提取首帧作为项目封面 |

### 产品体验

| 功能 | 说明 |
|------|------|
| 数据持久化 | JSON 文件存储，debounce 异步落盘，原子写入，启动自动加载 |
| 通知系统 | 8 种通知类型，未读角标，30 秒轮询刷新 |
| 内容审核 | 6 大类别（暴力/色情/仇恨/违法/自残/毒品），3 级分级，审计日志 |
| 键盘快捷键 | 全局 + 编辑器快捷键，Vim 风格双键序列，? 帮助面板 |
| 暗色/亮色主题 | 一键切换，自动检测系统偏好，localStorage 持久化 |
| 多语言支持 | 中英文切换，核心界面全面国际化 |
| 多 Provider 支持 | 视频（Mock/Runway/Pika）、LLM（Mock/OpenAI）、TTS（Mock/ElevenLabs） |
| 系统设置页面 | Provider 状态 + 系统信息 + 配置摘要 |
| API 文档 | 40+ 端点文档，在线浏览 |
| Docker 部署 | 一键容器化部署 |

## 技术栈

- **运行时**: Node.js >= 20.19
- **后端**: Express 5（JavaScript / ES Modules）
- **前端**: React 19 + TypeScript + Vite（源码在 `web/`，构建产物输出到 `public/`）
- **UI 组件**: Radix UI 无头组件 + cmdk（命令面板）+ Sonner（Toast）+ Lucide（1.75px 线性图标）
- **前端测试**: Vitest + Testing Library；类型检查 `tsc --noEmit`
- **视频处理**: ffmpeg（合成、拼接、配音、缩略图提取）
- **测试**: Node.js built-in test runner（后端）+ Vitest（前端）；测试使用独立 STORAGE_PATH 与独立 PostgreSQL 测试库（`<库名>_test`，每次重建），不污染开发库
- **代码规范**: ESLint + Prettier（前端另有 TypeScript 严格模式）
- **提交规范**: Conventional Commits
- **认证**: JWT (HMAC-SHA256, 零依赖)
- **密码哈希**: scrypt (Node.js 内置 crypto)

## 快速开始

### 本地运行

#### 一键启动（推荐）

```bash
./scripts/dev-up.sh          # 自动启动 API + Vite，并打开浏览器
./scripts/dev-up.sh --no-open
./scripts/dev-down.sh        # 只停止脚本启动的进程
```

端口策略：

| 服务 | 默认端口 | 说明 |
|---|---|---|
| API | `3001` | 读 `.env` 的 `PORT`；被其他程序占用则直接报错 |
| Web | `5173` 起自动探测 | `5173` 被占用时自动用 `5174`、`5175`…，脚本会打印实际地址 |
| LiteLLM | `4000` | 未监听时尝试 `docker compose up -d litellm` |
| PostgreSQL | `5432` | 脚本只检测，不自动启动 |
| ComfyUI / film-service | `8188` / `8189` | 需在 `.env` 指向的机器上自行启动 |

脚本会把 PID/日志写到 `.run/`；复用已在运行的 DreamReel 进程时不会重复拉起。

#### 手动启动

```bash
# 安装依赖
npm install

# 复制环境变量
cp .env.example .env

# 构建前端（React → public/）
npm run build

# 启动服务器（默认 mock 模式，无需 API Key）
npm start

# 打开浏览器访问（端口以 .env 的 PORT 为准；.env.example 为 3000）
open http://localhost:3000

# 前端开发（Vite 热更新；:5173 被占用时指定 VITE_PORT=5174）
VITE_PORT=5174 npm run dev:web

# 校验
npm run lint        # 后端 + legacy 前端
npm run typecheck   # React/TypeScript
npm test            # 后端测试
npm run test:web    # 前端测试

# 发布冒烟（health/ready、鉴权 401/200、静态首页；需本地 PostgreSQL，不依赖 Docker）
./scripts/agent/smoke.sh

# 生成程序化 BGM/SFX 素材包（首次使用音频 tab 时执行一次）
npm run seed:audio
```

> **构建产物策略（两个目标，互不覆盖）**：
>
> | 目标 | 命令 | 输出 | 用途 | 是否入库 |
> |---|---|---|---|---|
> | 单进程/发布 | `npm run build` | `public/` | `npm start`、根 `Dockerfile`、`docker compose` | **是**（`public/assets/`、`public/index.html`） |
> | 前后端分离 | `npm run build:web` | `web/dist/` | `Dockerfile.web` + Nginx/CDN | 否（`.gitignore`） |
>
> - `npm run build` 由 `prebuild` 先清空 `public/assets/`，`npm run build:web` 由 `prebuild:web` 先清空 `web/dist/`；同一源码连续构建两次产物无 diff。
> - 修改 `web/src/` 或构建配置后必须执行 `npm run build`，并把源码与生成的哈希产物放在同一个提交里；仅后端改动时不要重建 `public/`。
> - `npm run check:web-build` 校验 `public/index.html` 引用的 hashed 资源存在、入口唯一；CI 与镜像构建都会执行。
> - 前端 API 基址默认同源 `/api`，可通过运行时 `window.ENV_API_URL` 或构建期 `VITE_API_BASE_URL` 覆盖；`localStorage.dreamreel_api_url` 作为最后的本地覆盖。

> **创意片头渲染依赖（可选）**：片头的片名/副标题上屏由 Python + Pillow 绘制标题卡（`scripts/render_title_card.py`），再由 ffmpeg 合成。本机需具备 `python3`、`pip install pillow` 及可渲染中文的字体（macOS 自带 Songti/STHeiti，开箱可用；Linux/容器需安装 CJK 字体，如 `font-noto-cjk`，也可用环境变量 `TITLE_CARD_FONT` 显式指定字体文件）。缺少该运行时，片头会自动回退为纯色氛围背景，并在接口返回中如实标记 `titleRendered:false`，不影响其余功能。Dockerfile 已预装 `python3` + Pillow + `font-noto-cjk`。

> **图片生成 Provider**：`IMAGE_PROVIDER=mock` 时用 Python + Pillow 在本地渲染真实 PNG（可离线运行）；字体缺失时仍产出 PNG，并返回 `textRendered:false`。配置 `IMAGE_PROVIDER=openai` + `OPENAI_IMAGE_API_KEY` 后走 OpenAI Images 兼容接口，可用 `OPENAI_IMAGE_BASE_URL` 指向自建网关。

> **音频口径**：`TTS_PROVIDER=mock` 时产出本地可播放的占位音（用于流程与时长验证，不是真实语音）；配置 `ELEVENLABS_API_KEY` + `TTS_PROVIDER=elevenlabs` 后产真实语音。`npm run seed:audio` 用 ffmpeg 程序化生成 BGM/SFX 素材，属于程序化音频，不是 AI 作曲。

### Docker 部署

```bash
# 先准备 .env（NODE_ENV=production 时 JWT_SECRET 至少 32 字符）
cp .env.example .env

# 构建并启动（compose 内含 PostgreSQL；应用等 DB healthy 后自动迁移再启动）
docker compose up -d

# 访问
open http://localhost:3000

# 就绪检查（包含 PostgreSQL 连通性）
curl -s http://localhost:3000/health/ready

# 查看日志
docker compose logs -f dreamreel

# 停止（加 -v 会同时删除数据卷）
docker compose down
```

> 根 compose 的 `dreamreel` 服务在容器内解析 `DATABASE_URL=postgres://…@postgres:5432/dreamreel`，不会沿用 `.env` 里指向宿主机的地址。入口脚本默认执行迁移（`AUTO_MIGRATE=true`），数据库未就绪时按 `DB_MIGRATE_RETRIES`/`DB_MIGRATE_DELAY` 重试，失败则以非 0 退出；镜像不包含 `.env` 或任何示例密钥。

> **存储卷（macOS / Docker Desktop）**：根 compose 与 `deploy/docker-compose.dev.yml` 默认使用 named volume。首次启动时 `storage-init` 会把宿主 `storage/` 以只读方式复制进卷并修正权限，因此不依赖 File Sharing 的写权限，也不会出现 `/health/ready` 的 `EROFS`/`EACCES`。容器内新生成的文件保存在卷中；需要回写宿主时执行：
>
> ```bash
> docker compose -f deploy/docker-compose.dev.yml cp api:/app/storage/. ./storage/
> ```
>
> 如果改用 bind mount，请确保 Docker Desktop 的 File sharing 对该目录为读写。

### 前后端分离部署

后端默认仍可同时托管前端（`SERVE_STATIC=true`，保持旧行为）。前后端分离时：

```bash
# 1) 前端独立构建到 web/dist（含 legacy 资源与静态素材；不会改动 public/）
npm run build:web

# 2) 只启动 API（不托管 SPA）
SERVE_STATIC=false PORT=3000 CORS_ORIGINS=https://app.example.com npm run start:api

# 3) 用 Nginx 托管 web/dist，并把 /api、/storage 反代到 API
#    配置示例见 deploy/nginx.conf；Dockerfile.web 内部执行的就是 npm run build:web

# 一键本地验证（web + api + postgres，默认 web:8080 / api:3000）
# JWT_SECRET 从仓库根 .env 注入；api 连接 compose 内的 postgres，
# 启动时自动迁移（小说域固定 PostgreSQL 单源）。
docker compose -f deploy/docker-compose.dev.yml up --build

# 端口被占用时用 override 换端口，例如 web:8180 / api:3102
# （compose 的 ports 会追加，需在 override 中显式替换）

# 架构清单（路由、鉴权分布、存储规模）
npm run inventory
```

### E2E（自包含）

```bash
# 自动启动独立 API(:3301) + Vite(:5273)，使用 test-results/e2e-storage
npm run test:e2e

# 完整门禁：npm run check + E2E
npm run check:full
```

- 每次运行重建独立存储，不写开发库；账号、项目、小说都由测试自己创建
- 本地默认复用系统 Chrome；CI 使用 Playwright Chromium
- 端口可用 `E2E_API_PORT` / `E2E_WEB_PORT` 覆盖
- CI 配置见 `.github/workflows/ci.yml`（PostgreSQL service + Chromium + check + E2E + build）

关键环境变量：`SERVE_STATIC`、`CORS_ORIGINS`、`TRUST_PROXY`、`DB_DRIVER`（`json|postgres|dual`）、`DATABASE_URL`、`REDIS_URL`、`AUTH_MODE`、`TENANCY_MODE`、`RATE_LIMIT_ENABLED`、`RATE_LIMIT_MAX`、`RATE_LIMIT_AUTH_MAX`、`IDEMPOTENCY_TTL_MS`。决策记录见 `docs/adr/`，API 契约见 `docs/api/v1.md`。

### 完整创作流程

1. **创建项目** — 从模板创建或空白创建
2. **生成剧本** — 输入一句话想法，AI 扩写为完整分镜脚本
3. **锁定角色** — 创建角色并上传参考图，保持多镜头形象一致
4. **选择风格** — 选择导演风格（诺兰/韦斯·安德森等）
5. **生成视频** — 单镜或批量生成，实时预览
6. **配音字幕** — 选择音色和语言，一键生成
7. **导出成片** — 合成 MP4，含配音字幕，可下载
8. **AI 影评** — 获取专业级镜头语言和叙事结构分析
9. **协作分享** — 邀请评论，生成公开分享链接

## API 端点

### 项目管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/projects` | 项目列表 |
| POST | `/api/projects` | 创建项目 |
| GET | `/api/projects/:id` | 项目详情 |
| PUT | `/api/projects/:id` | 更新项目 |
| DELETE | `/api/projects/:id` | 删除项目 |
| POST | `/api/projects/:id/thumbnail` | 生成项目封面 |

### 剧本

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/script/generate` | AI 生成剧本 |
| POST | `/api/script/revise` | 修改剧本 |

### 视频生成

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/video/generate` | 生成单个镜头 |
| POST | `/api/video/generate-all/:projectId` | 批量生成所有镜头（并行，默认 3 并发） |

> 批量生成采用并行引擎，可通过 `VIDEO_MAX_CONCURRENT` 环境变量调整并发数。相比串行生成，4 个镜头的生成时间从 ~22 秒缩短至 ~14 秒。

### 角色

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/characters` | 创建角色 |
| POST | `/api/characters/:id/lock` | 锁定角色（添加参考图） |
| POST | `/api/characters/:id/evaluate` | 评估角色一致性 |
| PATCH | `/api/characters/:id/styling` | 更新角色造型（wardrobe 服装 / makeup 妆容 / styling 整体风格），生成视频时自动注入该角色造型 prompt |

### 创意片头

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/title-sequences` | 片头模板列表（4 套模板，含 id/name/visualDescription/musicMood/ffmpeg 标题卡参数） |
| POST | `/api/title-sequences/:id/generate` | 生成 3-5 秒片头 mp4，body `{ projectId, title, subtitle }`，返回 `videoUrl/duration/titleRendered/audioTrack/audio`；片名与副标题真实上屏，视频含静音音轨（`audio:'silent'`），`musicMood` 是 BGM 选曲情绪建议而非自带配乐 |

### 导演模式

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/directors` | 导演档案列表（5 位，含运镜/节奏/表演/色调光影/配乐情绪/导演阐述） |
| GET | `/api/directors/:id` | 单个导演档案（不存在 → 404） |
| POST | `/api/directors/:id/apply` | 启用导演并为项目全部分镜编排运镜/时长/表演指导，body `{ projectId }`，返回 `{ director, project, guidance }`；缺 projectId → 400，未知导演/项目 → 404 |
| POST | `/api/directors/disable` | 关闭导演模式（停止向 prompt 注入，保留导演选择与已生成指导），body `{ projectId }`；缺 projectId → 400，未知项目 → 404 |

> 导演模式本质是 **prompt 编排增强**：应用后每个分镜的 cameraMovement / duration / directorGuidance 真实写入项目，生成视频时导演指令（本镜运镜、节奏、表演指导、色调光影、配乐情绪建议）真实拼入**发给视频模型的最终 prompt**；关闭或选择未知导演时不污染 prompt。`配乐情绪` 仅为 BGM 选曲参考，导演模式**不会自动生成配乐或视频**。

### 剧场计划厂牌

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/studios` | 厂牌广场列表 |
| POST | `/api/studios` | 创建厂牌，body `{ name, description, logo, stylePositioning, curatorName }`（name 空 → 400，成功 201） |
| GET | `/api/studios/:id` | 厂牌详情（含签约成员、剧集、聚合作品与计数；不存在 → 404） |
| PUT | `/api/studios/:id` | 更新厂牌资料 |
| POST | `/api/studios/:id/members` | 签约创作者，body `{ userId, name, role }`（重复签约 → 400） |
| DELETE | `/api/studios/:id/members/:userId` | 移除签约成员 |
| POST | `/api/studios/:id/shows` | 创建剧集 Show，body `{ title, synopsis, coverIcon }`（title 空 → 400，成功 201） |
| GET | `/api/studios/:id/shows` | 厂牌剧集列表 |
| GET | `/api/studios/:id/shows/:showId` | 剧集详情（含其下作品；剧集不存在 → 404） |
| POST | `/api/studios/:id/projects/:projectId` | 把作品归入厂牌（项目不存在 → 404），回写 `project.studioId` |
| GET | `/api/studios/:id/projects` | 厂牌全部作品 |
| POST | `/api/studios/:id/shows/:showId/projects/:projectId` | 把作品归入剧集（自动并入厂牌、重复归入自动去重） |

### 图片生成（R32）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/images/providers` | 图片 Provider 状态与模型目录（mock / openai） |
| POST | `/api/images/generate` | 生成 1-4 张图片，body `{ projectId, prompt, aspectRatio, style, count }`；参数越界 → 400，审核/额度不足 → 403，项目不存在 → 404；成功 201 |
| GET | `/api/images/assets?projectId=` | 项目图片资产列表 |
| GET | `/api/images/assets/:id` | 单个图片资产（不存在 → 404） |
| DELETE | `/api/images/assets/:id` | 删除资产与本地文件 |
| POST | `/api/images/assets/:id/apply` | 回填为参考图，body `{ targetType: shot\|character\|scene, targetId, projectId }`；自动去重，目标不存在 → 404 |
| GET | `/api/images/stats` | 图片资产统计 |

### 音频与智能剪辑（R33 / R34）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/audio/preview` | 用已保存的音频配置生成三轨混音预听，body `{ projectId, language, voiceId, speed }`；返回真实音频 URL、轨道数与 `placeholderVoices` |
| GET | `/api/edit-plans/profiles` | 剪辑预设列表（fast / narrative / lyrical / commercial） |
| POST | `/api/edit-plans/generate` | 生成剪辑方案，body `{ projectId, profile, targetDuration, bgmId }`；成功 201 |
| GET | `/api/edit-plans/:projectId` | 读取当前剪辑方案（无方案 → 404） |
| DELETE | `/api/edit-plans/:projectId` | 清除剪辑方案，不修改原镜头 |
| POST | `/api/edit-plans/:projectId/render` | 渲染剪辑成片，返回 MP4 URL、转场应用结果与 `hasAudio` |
| GET | `/api/edit-plans/:projectId/transition-support` | 探测 xfade 转场能力 |

### 影评社区（`/api/community`）

影评社区（Wave 2：影评发布 / 热评榜单 / 个性化推荐 / 内容举报审核）。数据来自社区用户命名空间（`storageService.users`），演示数据用 `npm run seed:community` 幂等写入。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/community/reviews` | 发布影评，body `{ userId, title, movieId?, content?, storyScore?, visualScore?, performanceScore?, soundtrackScore?, movieTags? }`；缺 `userId`/`title` → 400，成功 201（`overallScore` = 四维均值） |
| GET | `/api/community/reviews?userId=&movieId=&status=&limit=` | 影评列表（默认 `status=published`，按创建时间倒序） |
| GET | `/api/community/reviews/:id` | 影评详情（不存在 → 404） |
| POST | `/api/community/reviews/:id/like` | 点赞影评（`likeCount` +1） |
| GET | `/api/community/leaderboard?period=&limit=` | 热评榜单，`period` = daily/weekly/monthly（默认 weekly，非法值 → 400），热度含时间衰减 |
| GET | `/api/community/recommendations?userId=&limit=` | 个性化推荐（标签重叠 + 四维评分余弦相似度 + 热度，排除本人作品）；缺 userId → 400，用户不存在 → 404 |
| POST | `/api/community/reports` | 举报影评，body `{ reviewId, reporterId, reason }`；缺字段 → 400，影评不存在 → 404，同一用户重复举报 → 409，成功 201 |
| GET | `/api/community/reports?status=` | 举报列表（`pending\|approved\|rejected`；不传返回全部） |
| GET | `/api/community/reports/pending` | 待处理举报 |
| GET | `/api/community/reports/:id` | 举报详情（不存在 → 404） |
| POST | `/api/community/reports/:id/process` | 处理举报，body `{ decision: approved\|rejected, adminId, adminNote }`；`approved` 会隐藏被举报影评 |
| GET | `/api/community/notifications?userId=&unreadOnly=&limit=` | 社区通知列表（返回 `items` 与 `unreadCount`） |
| GET | `/api/community/notifications/unread-count?userId=` | 社区通知未读数 |
| POST | `/api/community/notifications/:id/read` | 单条标记已读（不存在 → 404） |
| POST | `/api/community/notifications/read-all` | 全部标记已读，body `{ userId }` |

> 说明：社区通知（互动型：like/reply…）与平台 `/api/notifications`（系统通知）相互独立、各自独立路由；他人点赞影评会自动给作者生成一条 `like` 通知。前端入口：侧边栏「🗣️ 影评社区」（`#/community`），支持发布影评、查看榜单/推荐、点赞/举报、处理举报、查看与已读通知。

### 小说剧场（`/api/novels`，Sprint 19）

书名/链接 → 站点 TXT 下载 → 分章切片 → 角色抽取 → 角色卡 → 人工审核。验证样例：《殖装》（`https://www.qishuxia.com/book/34639/`），取前 100 章。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/novels` | 创建小说项目，body `{ title, author?, category?, sourceType?, sourceRef? }`；缺 title → 400，成功 201 |
| GET | `/api/novels` | 项目列表 |
| GET | `/api/novels/:id` | 项目详情（含 `reviewStats`） |
| PUT | `/api/novels/:id/style` | 设置全书风格（MVP：全书统一） |
| POST | `/api/novels/:id/ingest` | 摄取，body `{ sourceType: 'qishuxia-txt'\|'text', url?, text?, maxChapters? }` |
| GET | `/api/novels/:id/chunks` | 切片列表 |
| POST | `/api/novels/:id/extract` | 角色抽取（全书分片 + 别名合并），body `{ provider?: 'heuristic'\|'llm', maxChapters?, chunkSize?, maxChars?, minFreq? }` |
| GET | `/api/novels/:id/characters` | 角色列表 |
| PATCH | `/api/novels/:id/characters/:cid` | 修订角色（记录 `reviewEdits`；`approve:true` 直接通过） |
| POST | `/api/novels/:id/characters/:cid/approve` | 通过角色 |
| GET | `/api/novels/:id/review-stats` | 审核统计（`revisionRate` = 修订字段数 ÷ 字段总数） |
| POST | `/api/novels/:id/style/generate` | 自动生成全书风格（LLM 优先，启发式回退），返回 `style` |
| GET | `/api/novels/:id/characters/:cid/states` | 角色成长状态列表 |
| POST | `/api/novels/:id/characters/:cid/states` | 追加成长状态（章节/集锚点 + 外貌/关系/能力增量），成功 201 |
| POST | `/api/novels/:id/series/plan` | 分季分集规划，body `{ episodeSeconds?, episodesPerSeason?, charsPerSecond?, maxChapters? }`；**1 章 ≥ 1 集、每季 ≥ 200 集** |
| GET | `/api/novels/:id/seasons` | 季列表 |
| GET | `/api/novels/:id/episodes?seasonId=` | 集列表（可按季过滤） |
| POST | `/api/novels/:id/episodes/:eid/script` | 生成单集分镜剧本，body `{ provider?: 'heuristic'\|'llm' }`；**总时长归一化到 90s（∈[85,95]）** |
| GET | `/api/novels/:id/episodes/:eid/script` | 读取单集剧本 |
| GET | `/api/novels/:id/consistency` | 基础一致性校验（集内出现的全书角色覆盖） |
| POST | `/api/novels/:id/episodes/:eid/assets` | 生成单集图/音/视频资产（视频默认 mock；`VIDEO_PROVIDER=seedance` 走**火山方舟 Doubao-Seedance-2.5**） |
| GET | `/api/novels/:id/episodes/:eid/assets` | 读取单集资产 |
| POST | `/api/novels/:id/episodes/:eid/compose` | 单集成片（片段循环到目标时长 + 混音/静音轨）→ mp4，body `{ seconds? }` |
| GET | `/api/novels/:id/manifest` | 剧集包清单（`?scope=deliverables\|media\|all`，默认 deliverables） |
| GET | `/api/novels/:id/sync/scopes` | 可用同步范围及目录白名单 |
| POST | `/api/novels/:id/sync` | 存储同步，body `{ backend: 'local'\|'webdav'\|'quark', scope?, dryRun?, targetDir?, remoteDir?, onConflict?, onlyChanged?, url?, username?, password?, token?, cookie? }`；本地/WebDAV 真实同步，夸克网盘真实上传（需 `QUARK_COOKIE`，私有接口）|
| GET | `/api/novels/:id/sync/ledger` | 同步历史 + 增量状态（上次同步时间/结果） |
| POST | `/api/cloud-drive/quark/qr` | 生成夸克扫码登录二维码（返回本地渲染的 SVG，不经过第三方） |
| GET | `/api/cloud-drive/quark/qr/:token/status` | 轮询扫码状态；成功后 cookie 落盘 `storage/.quark-cookie`（不返回给前端） |
| GET | `/api/cloud-drive/quark/status` | 网盘登录态（`?verify=1` 会用 cookie 真实验一次） |
| POST | `/api/cloud-drive/quark/logout` | 清除扫码落盘的 cookie |
| POST | `/api/novels/:id/episodes/:eid/handoff` | 导出单集"外部生成"交接包（prompt.txt + spec.json + refs/） |
| POST | `/api/novels/:id/episodes/:eid/handoff/import` | 回传外部产物 mp4，body `{ filePath }` |
| GET | `/api/novels/:id/handoff` | 交接列表 |
| POST | `/api/novels/:id/world/extract` | 抽取世界观（全书分片 + 合并），body `{ provider?: 'llm'\|'heuristic', maxChapters?, chunkSize?, maxChars? }` |
| GET | `/api/novels/:id/world` | 世界观概览（各类型计数 / 关系数 / 缺失核心类型） |
| GET | `/api/novels/:id/world/entities?type=` | 世界观实体列表（可按类型过滤） |
| GET | `/api/novels/:id/schema` | 抽取 schema（角色卡字段分组 + 世界观类型/专属属性模板，供前端渲染） |
| GET | `/api/novels/:id/model-config` | 该小说的模型偏好与生效解析（`resolved.source`: novel/user-default/global-default/fallback） |
| PUT | `/api/novels/:id/model-config` | 设置该小说的 LLM 供应商/模型，body `{ llm: { provider, model } \| null }`（不接受 `config`，避免密钥外泄） |
| GET | `/api/novels/:id/world/relations` | 实体关系列表 |
| POST | `/api/novels/:id/advance` | 推进阶段，body `{ to? }`；进入下一阶段后**之前阶段锁定**（不可修改），锁定操作返回 409 |
| GET | `/api/novels/:id/characters/sets` | 角色备选集合列表 |
| POST | `/api/novels/:id/characters/select` | 选定角色集合，body `{ setId }` |
| GET | `/api/novels/:id/world/sets` | 世界观备选集合列表 |
| POST | `/api/novels/:id/world/select` | 选定世界观集合，body `{ setId }` |

> **阶段与锁定**：`source → characters → world → series → episodes → assets → compose`。**源文本/世界观提取一次**；**角色设定卡与世界观设定集可多次生成备选**，选定后**进入下一阶段即不可修改**。

> CLI：`npm run novel -- <create|ingest|extract|list|show|characters|stats|style|plan|seasons|episodes|script|assets|compose|manifest|sync|ledger|quark-login|quark-check|handoff|handoff-import|handoff-list|world|world-show|world-entities|world-relations>`。`sync` 支持 `--backend local|webdav|quark`（`--target` 本地目录 / `--remote-dir` 远端子目录 / `--dry-run` / `--full` 关闭增量 / `--on-conflict overwrite|skip` / `--scope deliverables|media|all`）；`quark-login` 扫码登录（浏览器入口在小说项目「风格/同步」页），`quark-check` 验证登录态。来源首选站点 **TXT 下载**（两跳 Cookie + GB18030 解码）；**不绕过**登录/验证码/加密。抽取默认**离线启发式**（低精度基线）；**配置 `LLM_PROVIDER=opencode` 后走真实 LLM**（Vercel AI SDK + `ai-sdk-provider-opencode-sdk@5`，需要 **OpenCode 2.x**；系统自带的 `opencode` 1.x 不兼容）。先用 `npm run llm:serve` 拉起本机 2.x 服务（读取 `.env` 的 `OPENCODE_PASSWORD`，默认 `:4096`），并配置 `OPENCODE_BASE_URL`+`OPENCODE_PASSWORD`；或改用 OpenAI 兼容端点（`LLM_PROVIDER=openai`+`OPENAI_BASE_URL`+`OPENAI_API_KEY`）。抽取按**用户级 Provider 偏好**回退解析（用户级 → 全局 → Mock；小说项目当前不参与项目级偏好）。分季分集为**规则驱动**（确定性）；单集剧本启发式必落 85–95s，LLM 可选。视频生成：`VIDEO_PROVIDER=seedance` + `SEEDANCE_API_KEY` + `SEEDANCE_MODEL`（Ark Doubao-Seedance-2.5）。产出落 `storage/novels/<id>/`，成片落 `storage/exports/novels/<id>/`。网盘同步见 `WEBDAV_*` 与 `QUARK_*`（`.env.example`）。夸克为私有接口，已实测通过：扫码登录 → `GET` 列目录 → 预上传 → OSS 并行分片（带 `x-oss-hash-ctx`）→ 合并 → finish；上传域名取 `pre.upload_url` 前置 bucket 子域（实测 `ul-sz.pds.quark.cn`），可用 `QUARK_OSS_HOST` 覆盖。

**单集"外部生成"交接**（视频 plan 受限时的替代流程）：导出提示词/规格/参考图 → 交外部平台生成 → 结果放回视频目录并 import。
```
storage/novels/<novelId>/handoff/<episodeId>/
├─ prompt.txt        生成提示词（风格+分镜+时长/比例）
├─ spec.json         规格（时长/比例/分辨率/建议模型/回传路径/分镜表）
└─ refs/keyframe.png, characters.txt   参考图与角色参考
回传 → storage/videos/novels/<novelId>/<episodeId>.mp4（import 后写入 episode.assets.video）
```

**媒体产物路径规划**（按 `novels/<novelId>/` 归类，均在已服务的媒体根下）：

```
storage/images/novels/<novelId>/<episodeId>_frame.png      单集关键帧图（真实/占位）
storage/videos/novels/<novelId>/<episodeId>.mp4            单集视频片段（真实模型产物下载到此）
storage/audio/voices/novels/<novelId>/<episodeId>.<ext>    单集旁白音
storage/exports/novels/<novelId>/<episodeId>.mp4           单集成片
storage/novels/<novelId>/                                  项目元数据/原文/切片/角色/剧本/清单/同步账本
```
对应 URL：`/storage/images|videos|audio/voices|exports/novels/<novelId>/...`。

### 配音字幕

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/dubbing/generate` | 生成配音 + 字幕 |
| GET | `/api/dubbing/voices` | 可用音色列表 |
| POST | `/api/dubbing/preview` | 预览单句配音 |

### 导出

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/export/project/:id` | 异步导出成片 |
| POST | `/api/export/project/:id/sync` | 同步导出成片 |
| GET | `/api/export/project/:id/history` | 导出历史 |

### 模板

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/templates` | 模板列表（支持分类筛选） |
| GET | `/api/templates/:id` | 模板详情 |
| POST | `/api/templates/:id/create` | 从模板创建项目 |

### 风格

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/styles` | 风格列表 |
| GET | `/api/styles/:id` | 风格详情 |
| POST | `/api/styles/preview` | 风格 prompt 预览 |

### AI 影评

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/analysis/project/:id` | 异步触发分析 |
| POST | `/api/analysis/project/:id/sync` | 同步分析 |
| GET | `/api/analysis/project/:id` | 获取分析结果 |

### 协作

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/collab/:id/comments` | 评论列表（支持按镜头筛选） |
| POST | `/api/collab/:id/comments` | 添加评论 |
| PATCH | `/api/collab/:id/comments/:cid/resolve` | 标记评论已解决 |
| DELETE | `/api/collab/:id/comments/:cid` | 删除评论 |
| GET | `/api/collab/:id/activities` | 活动记录 |
| GET | `/api/collab/:id/share` | 获取分享设置 |
| PUT | `/api/collab/:id/share` | 更新分享设置 |
| GET | `/api/collab/shared/:token` | 通过分享链接访问 |

### 额度

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/quota/:userId` | 额度概览 |

### Provider 配置（Phase 1 — 各阶段模型可自定义）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/providers/available` | 获取全部可用 Provider 目录（含 configured 状态） |
| GET | `/api/providers/available?stage=video` | 按阶段过滤 Provider 目录 |
| GET | `/api/projects/:id/model-config` | 获取项目级 Provider 配置 + 实际生效值 |
| PUT | `/api/projects/:id/model-config` | 更新项目级 Provider 配置（仅所有者/管理员） |
| GET | `/api/auth/me/model-preferences` | 获取用户全局默认 Provider 偏好 + 实际生效值 |
| PUT | `/api/auth/me/model-preferences` | 更新用户全局默认 Provider 偏好 |

> **四级回退链**：项目级配置 → 用户全局默认 → 系统全局默认（`.env`）→ Mock。每次回退前校验目标 Provider 是否已配置 API Key；未配置则自动置灰不可选。切换 Provider 不影响已生成内容（任务级 Provider 快照）。

## 项目结构

```
DreamReel/
├── public/                    # 前端（SPA）
│   ├── index.html             # 主页面
│   ├── css/style.css          # 暗色电影感样式
│   └── js/
│       ├── api.js             # API 客户端
│       ├── app.js             # 应用入口 + 路由
│       └── views/
│           ├── projectList.js # 项目列表页（含模板画廊）
│           ├── directors.js   # 导演模式页
│           ├── studios.js     # 剧场厂牌广场/详情
│           ├── titleSequences.js # 创意片头页
│           └── editor.js      # 编辑器（6 标签页）
├── src/
│   ├── config/                # 配置管理（含额度配置）
│   │   └── directorProfiles.js # 导演档案库 + 编排纯函数
│   ├── models/                # 数据模型
│   │   ├── project.js
│   │   ├── character.js
│   │   ├── scene.js
│   │   ├── shot.js
│   │   └── Studio.js          # 剧场厂牌模型（成员/剧集/作品）
│   ├── providers/             # AI Provider 抽象层
│   │   ├── baseVideoProvider.js
│   │   ├── mockVideoProvider.js
│   │   ├── runwayVideoProvider.js
│   │   ├── baseLLMProvider.js
│   │   ├── mockLLMProvider.js
│   │   ├── openaiLLMProvider.js
│   │   ├── baseTTSProvider.js
│   │   ├── mockTTSProvider.js
│   │   └── *Factory.js        # 工厂模式
│   ├── services/              # 业务逻辑层
│   │   ├── projectService.js
│   │   ├── scriptService.js
│   │   ├── videoService.js
│   │   ├── characterService.js
│   │   ├── dubbingService.js
│   │   ├── videoCompositingService.js
│   │   ├── storageService.js
│   │   ├── quotaService.js
│   │   ├── templateService.js
│   │   ├── styleService.js
│   │   ├── filmAnalysisService.js
│   │   ├── collaborationService.js
│   │   ├── thumbnailService.js
│   │   ├── directorService.js  # 导演模式（应用/编排/开关）
│   │   ├── studioService.js    # 剧场厂牌（成员/剧集/作品归入）
│   │   └── exportHistoryService.js
│   ├── routes/                # API 路由（含 directors / studios 等模块）
│   ├── utils/
│   │   ├── ffmpeg.js          # ffmpeg 封装
│   │   ├── titleCard.js       # 片头标题卡渲染（调用 python Pillow）
│   │   └── logger.js
│   ├── app.js                 # Express 中间件与路由
│   └── server.js              # 监听、优雅停机
├── tests/                     # 测试（*.test.js）
├── scripts/
│   └── render_title_card.py   # Pillow 渲染片头标题卡 PNG（中文宋体/黑体）
├── ai/                        # AI 管理文档
│   ├── workflow/              # 工作流上下文（context-sprint*.yaml）
│   ├── docs/                  # 需求 / 交付报告 / 方案（含 PRD.md）
│   └── refs/                  # 参考与产物（arch_report、ui_design、artifacts…）
├── storage/                   # 代码输出文件（gitignore，运行时生成）
│   ├── novels/<id>/           # 小说项目数据（原文/切片/角色/世界观/剧本/交接/账本）
│   ├── images|videos|audio/   # 媒体产物（按 novels/<id>/ 归类）
│   ├── exports/               # 成片
│   └── data/db.json           # 持久化索引
├── Dockerfile.api             # API-only 镜像
├── Dockerfile.web             # 前端静态镜像（Nginx）
├── deploy/                    # nginx.conf 与 compose
├── package.json
└── .env.example
```

## 配置说明

默认使用 `mock` provider，无需任何 API Key 即可运行和测试。Mock 模式下视频由 ffmpeg 生成真实占位视频。

接入真实服务时，在 `.env` 中配置：

```bash
# 视频生成（mock / runway）
VIDEO_PROVIDER=runway
RUNWAY_API_KEY=your_key

# 剧本生成（mock / openai）
LLM_PROVIDER=openai
OPENAI_API_KEY=your_key
OPENAI_BASE_URL=https://api.openai.com/v1

# 配音（mock）
TTS_PROVIDER=mock

# 免费额度配置
VIDEO_GENERATIONS_PER_DAY=5
DUBBING_MINUTES_PER_MONTH=10
MAX_DURATION_SECONDS=5
MAX_RESOLUTION=720p
```

## 免费额度

| 资源 | 免费额度 |
|------|----------|
| 视频生成 | 5 次/天 |
| 图片生成 | 10 张/天 |
| 配音时长 | 10 分钟/月 |
| 单镜时长 | 最长 5 秒 |
| 分辨率 | 最高 720p |
| 角色数量 | 最多 3 个/项目 |

## 开发规范

遵循 [everything-claude-code-conventions](https://github.com/affaan-m/everything-claude-code)：

- 文件命名：camelCase
- 函数命名：camelCase
- 类命名：PascalCase
- 常量命名：SCREAMING_SNAKE_CASE
- 导入：相对路径
- 错误处理：try-catch
- 提交信息：Conventional Commits（`feat:` / `fix:` / `docs:` / `test:`）

## 路线图

- **Now (MVP)**: 核心闭环 — 剧本→生成→配音→导出 ✅
- **Next (P1)**: 风格迁移、模板市场、AI 影评、协作空间 ✅
- **Later (P2)**: 真实模型接入、用户注册登录、订阅付费、移动端、API 开放平台 ✅
- **Sprint 11–12**: 多模型矩阵、剧本改编、角色造型室、广场一键复刻、创意片头 ✅
- **Sprint 13**: 导演模式（导演 prompt 编排）、剧场计划厂牌体系 ✅
- **Phase 1**: 各阶段模型可自定义 — 全局偏好 + 项目级 Provider 配置 + 四级回退链 ✅
- **Sprint 14（Wave 1 已交付）**: 五合一创作画布（剧本 / 图片 / 视频 / 音频 / 剪辑 + 更多工具）、图片生成独立 tab、生成图回填参考图、测试存储隔离与前端 lint 覆盖 ✅
- **Sprint 15（Wave 2 已交付）**: 音频生成独立 tab（Mock TTS 本地真实占位音 / 程序化 BGM·SFX / 三轨混音预听）、智能剪辑模块（规则 EDL / BPM 对齐 / xfade 探测与硬切降级 / 真实渲染）✅

> 各 Sprint 的范围与证据见 `ai/docs/sprint*-delivery-report.md`，对标 LibTV 的差距分析见 `ai/docs/sprint11-gap-analysis.md`；**工作流说明见 [`ai/workflow/README.md`](ai/workflow/README.md)**；**小说剧场路线与视频/成片待办见 [`ai/docs/novel-series-plan.md`](ai/docs/novel-series-plan.md)**；**外部视频工具对接说明见 [`ai/docs/external-video-handoff-spec.md`](ai/docs/external-video-handoff-spec.md)**。

详见 [ai/docs/PRD.md](ai/docs/PRD.md)

## License

MIT
