# 小说剧场 · 分镜与视频生成设计方案（2026-10-23）

> 目标：把「角色卡 → 本集形象 → 本集设定图 → 分镜参考图 → 分镜提示词 → 逐镜视频 → 成片」做成一条完整、可编辑、可验证的链路。
> 输入样例：用户提供的 8 镜 / 60s 竖屏分镜表（镜号、时间、时长、镜头类型、运镜、画面内容、人物、台词、Seedance 2.5 正向、Seedance 2.0 正向、通用负面、备注）。
> 前置审计：`docs/delivery/2026-10-23-novel-theater-pipeline-audit.md`。
> 状态：设计稿，未改业务代码。

---

## 0. 先说结论

### 0.1 现在视频生成是什么样

| 链路 | 现状 | 关键代码 |
|---|---|---|
| **项目编辑器视频** | 完整：逐镜生成、参考图（最多 3 张）、串行/并行、尾帧连续性、版本、重试、provider 回退链 | `src/services/videoService.js:40-140`、`570-660`、`673-700` |
| **小说单集原生视频** | **单段 5s 文本视频**：只取前 4 镜描述拼一个 prompt，不传参考图，固定 5s；首帧图也是纯文本 | `src/services/episodeAssetService.js:78-88`、`282-289` |
| **小说单集外部交接** | 唯一真正逐镜的路径：导出 `manifest.json + refs/` → 外部工具逐镜生成 → 回传 `shotNN.mp4` → 导入 | `src/services/shotHandoffService.js:84-170`、`ai/docs/external-video-handoff-spec.md` |
| **小说成片** | 优先拼接回传分镜片段；没有则把 `assets.video` 单段循环铺满目标时长 | `src/services/episodeComposeService.js:34-110` |
| **视频长任务** | 只有项目级 `video_jobs`，worker 读 `project.shots`；小说单集没有入队 | `src/workers/videoJobWorker.js`、`src/services/videoJobService.js` |
| **ComfyUI 直连路径（8188）** | **已存在**：`VIDEO_PROVIDER=comfyui` → `COMFYUI_BASE_URL` 指向另一台机器；支持 T2V/I2V、参考图、负面词、9:16、音频注入、异步轮询、下载、取消、主机白名单 | `src/providers/comfyuiVideoProvider.js`、`comfyuiWorkflow.js`、`.env.example:47-65` |
| **远程成片服务（8189）** | **已存在但未接入 DreamReel**：推理机跑 `film_service.py`，客户端 `remote_client/film_client.py`；输入每镜首帧 + 英文运动提示词，2–6 镜/任务，输出带调色/放大/质检的成片 mp4 | `ai/项目交接说明.md`、`ai/剧本到成片.md`、`remote_client/使用手册.md`、`film_client.py` |
| **Seedance 远程调用** | 已有 `SeedanceVideoProvider`（ARK API），但小说调用方不走项目级路由，且参考图 URL/多图/负面词能力未接全；**需要保留可插拔口子** | `src/providers/seedanceVideoProvider.js`、`videoProviderFactory.js`、`.env.example:24-26` |
| **Provider 参考图能力** | 多数只吃 1 张：Seedance `[0]`、Minimax 首帧 `[0]`、Pika `[0]`、Wan `[0]`、Runway 首尾 2 张；ComfyUI 张数取决于模板 `LoadImage` 节点数（默认模板 1 个） | `src/providers/*VideoProvider.js`、`src/config/comfyuiWorkflows/wan22_ti2v.json` |
| **画面比例** | 小说链路**硬编码 16:9**；但 LLM 生成的分镜描述已经写「竖屏竖构图」，用户样例也是 9:16 | `episodeHandoffService.js:38,68`、`shotHandoffService.js:61,149`、`episodeAssetService.js:224,287` |
| **分镜字段** | 实际只有 `index/description/dialogue/duration/referenceImages`；没有人物数组、镜号时间轴、双版本提示词、负面提示词、备注 | DB `episodes.screenplay.shots[0]` 实测 |
| **分镜提示词** | LLM 只输出 4 字段；没有独立 prompt 编译器，没有 Seedance 2.5/2.0 双版本，没有负面词 | `episodeScriptService.js:73` |
| **分镜编辑** | 集级分镜页只能配参考图 + 外部交接；不能编辑/增删/拆分/单镜生成 | `web/src/pages/ShotsPage.tsx:203-250` |

一句话：**项目级视频能力是完整的；小说集级视频是"单段 5s 预览 + 外部逐镜交接"两套半成品，且参考图和比例都没有接通。**

### 0.2 本设计要补齐的三件事

1. **分镜数据模型**：把用户样例里的 11 列全部落成结构化字段，并保留旧字段兼容。
2. **分镜工作台**：表格 + 检查器 + 批量操作，支撑"写、改、拆、合、配图、编译提示词、逐镜生成、看成片"。
3. **逐镜视频链路**：参考图解析 → 提示词编译 → 逐镜任务 → 回写版本 → 成片拼接，原生可用，不依赖外部工具。

### 0.3 ComfyUI 路径现状（重要补充）

**有，而且它是目前能力最完整的自托管视频后端。** 我之前说"小说原生视频不传参考图"，指的是**小说调用方**，不是 ComfyUI provider 本身。

配置方式（`.env.example:47-65`）：

```bash
VIDEO_PROVIDER=comfyui
COMFYUI_BASE_URL=http://192.168.31.113:8188      # 另一台机器
COMFYUI_ALLOWED_HOSTS=                            # 空则自动取 baseUrl 主机名
COMFYUI_API_TOKEN=                                # 反向代理鉴权时用
COMFYUI_MAX_CONCURRENT=1
COMFYUI_WORKFLOW=                                 # 空则用内置 wan22_ti2v.json
COMFYUI_LENGTH=49                                 # 帧数
COMFYUI_FPS=16
COMFYUI_WIDTH=832
COMFYUI_HEIGHT=480
```

ComfyUI provider 已支持：

| 能力 | 证据 |
|---|---|
| T2V / I2V | `comfyuiWorkflow.js:buildWorkflow`：有图则写 `LoadImage` + `Wan22ImageToVideoLatent.start_image`，无图则删除 LoadImage 走 T2V |
| 多参考图 | 按模板里的 `LoadImage` 节点数注入；**默认模板只有 1 个**，超过会抛错 |
| 多负面词 | `negativePrompts/negativePrompt` → 文本节点 |
| 9:16 | `_resolveDims: aspectRatio === '9:16'` 时宽高互换 |
| 音频注入 | `audios[]` → 工作流音频节点 |
| 异步任务 | `/prompt` 提交 → `/history/<id>` 轮询 → `/view` 下载 |
| 取消/看门狗 | `/interrupt` + `/queue` delete；超过 `maxPollMs` 自动取消 |
| 安全 | 主机白名单 + 固定路径白名单 + 下载体积上限 + 并发信号量 |
| 成本 | 自托管 `perSecond: 0`，只记用量不记外部费用 |
| 指标 | 终态写 `provider='comfyui'`、耗时、时长、成功/失败 |

**但小说单集调用它时，只传了 prompt/duration/resolution/aspectRatio：**

```js
// src/services/episodeAssetService.js:282-289
await videoProvider.generateVideo({
  prompt,
  duration: opts.duration || 5,
  resolution: opts.resolution || process.env.VIDEO_RESOLUTION || '480p',
  aspectRatio: opts.aspectRatio || '16:9',
})
```

因此即使 `VIDEO_PROVIDER=comfyui`：

1. **没有 `referenceImages`** → `buildWorkflow` 删除 LoadImage，退化成 T2V，本集角色图白配。
2. **没有 `negativePrompt`** → 通用负面词不会进 ComfyUI。
3. **`duration` 被忽略** → ComfyUI 用 `params.length ?? 49` 帧 + `fps=16` ≈ 3.06s，不是 5s；需要 `length = round(duration * fps)`。
4. **默认 16:9 / 480p** → 和竖屏分镜冲突。
5. **只生成一整集 1 段** → 不是逐镜；成片靠循环。
6. **默认模板只有 1 个 LoadImage** → 即使传多张参考图也会抛错；要多图必须换自定义 workflow（增加 LoadImage 节点）或先合成首帧。
7. **`COMFYUI_MAX_CONCURRENT=1`** → 逐镜批量生成实际是串行，设计上要按"串行队列 + 进度"而不是高并发。

**结论：ComfyUI 是逐镜生成的首选后端，缺的不是 provider，而是小说调用方没有把分镜上下文（参考图、负面词、时长、比例、逐镜循环）传进去。** 本设计把"ComfyUI 逐镜"作为 Phase 5 的主路径，Seedance/其他 provider 作为可选/兜底。

### 0.4 远程成片服务（8189）——另一台电脑的 ComfyUI 管线

`ai/项目交接说明.md`、`ai/剧本到成片.md` 和 `remote_client.7z` 描述的是**第二条路径**：推理机上的 `film_service.py`（8189）+ `film_client.py`。它不是"直接调 ComfyUI 8188"，而是更高层的**成片服务**。

#### 服务契约（从 `film_client.py` 反推）

| 动作 | 接口 | 说明 |
|---|---|---|
| 健康检查 | `GET /health` | `comfy`、`comfyui` 版本、`vram_free/total`、`queue`、`jobs` |
| 提交任务 | `POST /jobs`，body = job spec | 返回 `{ "id": "20261020-093012-a1b2c3" }` |
| 查状态 | `GET /jobs/<id>` | `state`、`stage`、`comfy_prompt_id`、`output_bytes`、`qa_ok`、`error` |
| 取成片 | `GET /jobs/<id>/file` | 下载 mp4 |
| 查日志 | `GET /jobs/<id>/log` | 失败/质检逐项 |
| 取消 | `POST /jobs/<id>/cancel` | interrupt ComfyUI + 清队列 + 杀交付子进程 |
| 鉴权 | `X-Auth-Token` | token 在推理机 `remote/token.txt`；还有 IP 白名单 |

SMB 方式：`\\192.168.31.113\file\wan22_inbox\<jobName>\` 放 `job.json + 首帧`，服务每 3 秒扫描；产物在 `result/<name>_<height>p.mp4` + `_qa.json`。

#### Job spec（`job.example.json` / `使用手册.md`）

```json
{
  "name": "myfilm",
  "orientation": "portrait",
  "quality": "standard",
  "deliver_height": 720,
  "shots": [
    {
      "tag": "a",
      "image": "shot_1_a.png",
      "prompt": "The figure slowly lifts its head toward the camera and its eyes ignite. Extremely slow camera push-in. Stable and consistent, no camera shake.",
      "frames": 81,
      "seed": 2026102001
    }
  ],
  "grade": { "ramp_preset": "crodil" }
}
```

HTTP 模式把 `image` 换成 `image_base64`。

#### 关键约束（必须写进 DreamReel 设计）

| 约束 | 值 | 对 DreamReel 的影响 |
|---|---|---|
| 镜头数/任务 | **2–6** | 90s 的 9–12 镜必须拆成 2–3 个任务，再拼接 |
| 帧数 | **4n+1**，测试范围 9–121（0.33–5.0s @24fps） | 我们 6–12s/镜超出测试范围，必须拆"生成 take"或改远程服务 |
| 输入 | **每个镜头一张首帧** | 角色卡/设定图不能直接进 5B；必须先合成首帧 |
| 提示词 | **英文运动提示词**，一镜一动作 + 一句镜头运动 | 我们的中文 Seedance 提示词不能直接复用 |
| 负面词 | 服务端内置，不建议在 prompt 写 negative | 我们的通用负面词只用于首帧生成，视频阶段不传 |
| 并发 | **一次只跑一个任务**（8GB 显存） | 批量必须串行排队；UI 要显示队列/预计时间 |
| 音频 | **不混音** | 台词/旁白要在 DreamReel 侧后期合成 |
| 产物 | 一个任务一段**带硬切+调色+放大+质检的成片** | 不是逐镜原始片段；要按任务段拼接 |
| 淡入淡出 | 每个任务默认 `crodil` 有 fade in/out | 多任务拼接会在接缝黑一下；需要 `ramp_segments` 或后期裁剪 |
| 服务重启 | 内存队列丢失 | DreamReel 侧必须持久化 job 状态并支持重提 |
| 首帧质检 | 尺寸/画幅/空帧/黑边/模糊柱/重复 | 必须在提交前跑，避免浪费 12 分钟 GPU |
| 首帧合成 | 角色 → 中性底 → 抠图（isnet）→ 场景板 → 可选低 denoise | 需要 `compose_keyframe.py` 同等能力或云端图模 |
| 参考图 | 仅用于**首帧生成**，不是视频模型输入 | 我们的 `references` 应喂给首帧阶段，而不是视频阶段 |

#### 对 DreamReel 的接入建议

1. **新增 Node 客户端** `src/providers/filmServiceProvider.js`，直接实现 `POST /jobs`、`GET /jobs/:id`、`GET /jobs/:id/file`、`POST /jobs/:id/cancel`，不依赖 Python。
2. **两阶段生成**：
   - 阶段 A：角色卡/本集形象/设定图 → 每镜首帧（我们的 image provider 或远程 SDXL+IPAdapter / ARK Seedream）。
   - 阶段 B：首帧 + 英文运动提示词 + frames → film service → 段成片。
3. **故事板镜头 = 叙事单位；生成 take = 2–5s 生成单位**。一个 6–12s 镜头拆 2–3 个 take，生成后按镜内顺序拼接，再按镜头顺序拼成集。
4. **分任务**：每 2–6 个镜头一个 film job；90s 约 2–3 个 job，串行执行。
5. **提示词四件套**：
   - `keyframePrompt`（英文静态：pose/framing/light）
   - `motionPrompt`（英文运动：一个动作 + 镜头运动）
   - `seedance25/seedance20`（中文/风格化，给云端视频模型）
   - `negative`（仅首帧生成/云端模型；film service 不传）
6. **首帧 QA**：移植 `check_keyframes.py` 的检查项到 Node（尺寸、画幅、std、黑边/模糊柱、aHash 重复），FAIL 阻止提交。
7. **任务编排**：DB 持久化 `film_job`（remote id、episode、shotIds、state、stage、qa、output），worker 轮询；服务重启后可重提。
8. **拼接**：各 job 成片按镜头顺序拼接；处理 fade in/out 接缝（优先请求 `ramp_segments` 去掉中间段 fade，其次后期裁剪）。
9. **音频**：DreamReel 侧用 TTS/配音 + ffmpeg 混音，和成片视频轨合并。

---

## 1. 分镜数据模型

### 1.1 目标 DTO

```ts
type ShotType = '大远景' | '远景' | '全景' | '中景' | '近景' | '特写'
type CameraMove = '固定' | '推' | '拉' | '摇' | '移' | '跟' | '环绕' | '升降'

interface NovelShot {
  id: string                     // 稳定 id，新增；旧数据回填
  index: number                  // 1-based 镜号
  startSeconds: number           // 派生：前面所有 duration 之和
  endSeconds: number             // 派生：startSeconds + duration
  duration: number               // 6–12s，规范值
  shotType: ShotType
  cameraMovement: CameraMove
  description: string            // 画面内容（保留旧字段名）
  characters: ShotCharacter[]    // 人物
  dialogue: string               // 台词/旁白
  narration: string              // 旁白/字幕（与 dialogue 分开）
  location: string               // 场景地点
  timeOfDay: string              // 日/夜/黄昏/雨夜…
  emotion: string                // 情绪基调
  props: string[]                // 道具
  actionBeat: string             // 动作节拍/表演提示
  note: string                   // 备注

  prompts: {
    seedance25: string           // Seedance 2.5 正向（云端/远程 Seedance）
    seedance20: string           // Seedance 2.0 正向
    negative: string             // 通用负面（首帧/云端模型用；film service 不传）
    motion?: string              // 英文运动提示词（ComfyUI / film service）
    keyframe?: string            // 英文首帧提示词（首帧生成）
    compiledAt?: string
    source: 'auto' | 'manual'
  }

  references: ShotReference[]    // 结构化参考图
  referenceImages: string[]      // 兼容旧契约：references.map(r => r.url)

  audio?: { voice?: string; music?: string; sfx?: string }
  transitionIn?: string
  transitionOut?: string
  continuity?: {
    prevShotId?: string
    carryLastFrame?: boolean
    carryAppearance?: boolean
  }

  status: 'draft' | 'ready' | 'generating' | 'completed' | 'failed'
  locked?: boolean
  videoUrl?: string | null
  versions?: ShotVersion[]
  lastGeneration?: {
    provider: string
    model: string
    prompt: string
    negativePrompt?: string
    referenceUrls: string[]
    aspectRatio: string
    at: string
    error?: string
  }

  // 兼容旧字段
  referenceImagesCompat?: string[]
}

interface ShotCharacter {
  characterId?: string
  name: string
  role?: 'foreground' | 'background' | 'voice' | 'crowd'
  appearanceNote?: string       // 本集形象补充；默认取 character state
}

interface ShotReference {
  url: string
  assetId?: string
  role: 'character' | 'clothing' | 'equipment' | 'scene' | 'prop' | 'other'
  name: string
  characterId?: string
  episodeNo?: number            // 阶段图所属集号
  sourceId?: string
  primary?: boolean             // 首帧主参考图
  weight?: number
}
```

### 1.2 与用户样例的映射

| 用户列 | 目标字段 | 生成方式 |
|---|---|---|
| 镜号 | `index` | 自动/拖拽排序 |
| 时长（0-6s） | `startSeconds/endSeconds/duration` | `duration` 为源，时间轴派生 |
| 镜头类型 | `shotType` | LLM 输出 + 人工可改 |
| 运镜 | `cameraMovement` | LLM 输出 + 人工可改 |
| 画面内容 | `description` | LLM 输出 + 人工可改 |
| 人物 | `characters[]` | LLM 输出，按名称匹配角色库 |
| 台词 | `dialogue` / `narration` | LLM 输出 + 人工可改 |
| Seedance 2.5 正向 | `prompts.seedance25` | **确定性编译器**生成，可覆盖 |
| Seedance 2.0 正向 | `prompts.seedance20` | **确定性编译器**生成，可覆盖 |
| 通用负面 | `prompts.negative` | 风格包预设 + 镜头级追加 |
| 备注 | `note` | LLM/人工 |

### 1.3 存储与迁移

- 现有存储：`episodes.screenplay` 是 JSONB（`src/db/migrations/003_novels.sql:96-110`），**新增字段不需要迁移**。
- 需要一次**数据回填**（只增不改）：
  - 为已有 `screenplay.shots[]` 补 `id`（建议 `episodeId-s{index}` 或 uuid）。
  - 补 `prompts`（用编译器生成）、`characters`（从 description 名称匹配）、`note=''`、`status='draft'`。
  - 把旧 `referenceImages` 镜像到 `references`（role 从资产推断）。
- 视频规格放在小说/集上：
  - 推荐 `novels.payload.videoSpec = { aspectRatio: '9:16', resolution: '1080p', fps: 24 }`。
  - 单集可覆盖：`episode.payload.videoSpec`。
  - 旧数据默认 `16:9`，新项目默认 `9:16`（竖屏短剧）。
- 兼容策略：
  - 旧字段 `description/dialogue/duration/shotType/cameraMovement/referenceImages` 保留并双向同步一个发布周期。
  - API 返回新旧字段；前端逐步切到新字段。

---

## 2. 提示词编译设计

### 2.1 原则

**LLM 只负责"内容"，不负责"最终提示词"。**

- LLM 输出结构化分镜：画面、人物、台词、景别、运镜、情绪、备注。
- 编译器负责把结构化字段 + 风格包 + 本集形象 + 参考图信息，拼成 provider 可用的正向/负面提示词。
- 这样：
  - 每条分镜都一定有 2.5/2.0/负面三份提示词；
  - 人工改内容后，提示词可一键重编译；
  - 提示词可 diff、可版本化、可测试；
  - 不会出现"某条漏了负面词/漏了风格"。

### 2.2 编译输入

```ts
interface PromptCompileInput {
  style: {
    name: string
    visual: string
    palette?: string
    line?: string
    shading?: string
    rendering?: string
    cameraLanguage?: string
    negativePreset?: string
  }
  videoSpec: { aspectRatio: '9:16' | '16:9'; resolution: string }
  episode: { no: number; title: string }
  shot: NovelShot
  appearanceDirective: string        // 来自 buildAppearanceDirective
  references: ShotReference[]        // 角色阶段图/场景图
  provider: 'seedance-2.5' | 'seedance-2-0-fast'
}
```

### 2.3 编译结构

**稳定前缀（可缓存）：**

```
{画幅}，{风格名}，{画风：干净勾线/平涂上色/低饱和柔和阴影/二次元漫剧/非3D非写实}，
{构图规则：漫剧构图/预留台词气泡位置/高清细腻}，
{角色圣经：本集出场角色的本集形象（外观/装备/伤势/能力）}，
{全局负面预设}
```

**镜头块（动态）：**

```
{景别}，{运镜}，{地点/时间/天气}，
{画面内容}，{人物动作与站位}，{情绪}，{道具}，
{光影/色温}，{构图留白}，{连续性提示}
```

**负面块：**

```
{通用负面预设}，{镜头级追加：如 多人物/特定道具畸变}
```

### 2.4 两个模型版本的差异

| 维度 | Seedance 2.5 | Seedance 2.0 |
|---|---|---|
| 语言 | 自然语言长句，允许复杂光影/情绪/运镜描述 | 关键词短句，少形容词，优先主体+动作+风格 |
| 长度 | 较长（建议 ≤ 300 字） | 较短（建议 ≤ 180 字） |
| 运镜 | 明确写「缓慢推镜/极慢环绕」 | 用「推镜/环绕」等短词 |
| 构图 | 可写「右侧留白放台词」 | 用「右侧留白」 |
| 负面 | 独立负面参数（若 API 支持）或末尾短句 | 同左 |

> 具体长度/参数上限以 Seedance API 为准；当前代码未做能力校验，设计里要加 `providerCapabilities` 校验。

### 2.5 示例（对应用户第 1 镜）

```json
{
  "index": 1,
  "duration": 6,
  "shotType": "近景",
  "cameraMovement": "推",
  "description": "女主坐在书桌前，指尖反复摩挲手机屏幕，屏幕亮着未发出的消息，暖黄台灯光打在侧脸，神情带着期待和不安，画面右侧留白",
  "characters": [{ "name": "女主", "role": "foreground" }],
  "dialogue": "（内心OS）今天应该会早点回来吧。",
  "prompts": {
    "seedance25": "竖屏9:16，日系彩色漫剧，干净勾线，平涂上色，低饱和度柔和阴影，二次元漫画风格，非3D非写实，漫剧构图，画面右侧预留台词气泡位置，高清细腻，人物形象稳定，电影感侧光，流畅动态，近景，清秀黑长直少女，浅杏色家居服，指尖摩挲手机，神情期待不安，暖黄色台灯，缓慢推镜，安静氛围感",
    "seedance20": "9:16竖屏，日系漫剧，平涂漫画，清晰线条，柔和色彩，二次元，漫剧留白放台词，高清视频，近景，清秀黑长直少女，浅杏家居服，摸手机，暖光台灯，期待神情",
    "negative": "畸形五官，扭曲肢体，多手指，崩坏人脸，模糊，低分辨率，水印，logo，文字字幕，真人照片，3D渲染，厚涂油画，噪点，脏画面，刺眼强光，多余杂物",
    "source": "auto"
  },
  "note": "开场情绪铺垫"
}
```

### 2.6 负面提示词

- 风格包维护 `negativePreset`（如"日系漫剧"一套、"写实电影"一套）。
- 镜头级可追加：多人物、特定道具、特定动作风险。
- Provider 支持 `negative_prompt` 就传参；不支持就拼到正向末尾的"不要出现…"短句。当前 Seedance adapter 没有传负面参数，需要新增能力探测。

---

## 3. 参考图与角色一致性

### 3.1 本集参考图解析算法

```
for each shot:
  names = 从 description/dialogue/characters 识别人物与实体（名称+别名）
  for each character:
    candidates = assets where characterId == c.id
      and episodeNo <= currentEpisodeNo
      and imageUrl exists
    pick nearest episodeNo (最大的 <= 当前集)
    if none: fallback assets where sourceId == c.id and imageUrl exists
    if none: mark missing
  for each entity/place/prop:
    match asset by sourceId/name/alias
  order: 主角/前景角色 → 场景 → 装备/道具
  primary = first character-stage or scene image
  never use "dominant image" fallback by default
```

### 3.2 与现有实现的差异

| 现状 | 目标 |
|---|---|
| 只按资产名称/别名 `includes` 匹配 | 人物/实体识别 + `characterId + episodeNo` 最近优先 |
| 阶段图 `sourceId=cid:epN` 不在别名表 | 用 `characterId` 字段直接关联 |
| 无图时把"主导图"塞给所有分镜 | 默认不塞；显式提示缺失，允许开关 |
| 参考图是裸 URL 数组 | 结构化 `references[]`，带角色/集号/主图标记 |
| 选择器不显示集号 | 本集阶段图置顶，静态终态图标记"全书" |

### 3.3 首帧/主参考图

多数视频 provider 只吃 1 张图，因此：

1. 每镜先确定 **primary reference**（角色阶段图优先；无角色则场景图）。
2. 若 provider 支持多图，按 `references` 顺序传（最多 provider 上限）。
3. 若需要多角色一致性：
   - 方案 A：先用图片模型生成"本镜首帧"（带角色/场景参考图），再把首帧交给视频 provider；
   - 方案 B：用支持多图的 ComfyUI workflow；
   - 方案 C：只传主角参考图，其他角色靠 prompt 描述。
4. `primary` 可在前端拖拽调整。

---

## 4. 视频生成方案

### 4.1 目标链路

```
分镜（结构化）
  → 参考图解析（本集阶段图/场景图）
  → 提示词编译（2.5/2.0/负面）
  → 逐镜任务入队（novel shot job）
  → worker：首帧/参考图 + prompt → video provider
  → 回写 shot.videoUrl + version + lastGeneration
  → 全部完成/部分完成 → compose（按分镜顺序拼接）
  → 成片 mp4
```

### 4.2 任务模型

推荐复用现有 `video_jobs`（ADR-0005 / 迁移 015），扩展为双域：

```sql
ALTER TABLE video_jobs ADD COLUMN scope text NOT NULL DEFAULT 'project';
ALTER TABLE video_jobs ADD COLUMN novel_id text;
ALTER TABLE video_jobs ADD COLUMN episode_id text;
ALTER TABLE video_jobs ADD COLUMN aspect_ratio text;
ALTER TABLE video_jobs ADD COLUMN resolution text;
ALTER TABLE video_jobs ADD COLUMN provider text;
ALTER TABLE video_jobs ADD COLUMN model text;
-- shot_ids 复用；project_id 对小说域可为空
```

或者新建 `novel_shot_jobs`。**推荐扩展 `video_jobs`**，复用租约、取消、恢复、进度能力；需要迁移 `016_video_jobs_novel_scope.sql`。

Worker 分支：

- `scope='project'`：现有逻辑不变。
- `scope='novel'`：读取 `episode.screenplay.shots`，逐镜：
  1. 编译 prompt（若 `prompts.source='manual'` 直接用覆盖值）。
  2. 解析 references，选 primary。
  3. 调 provider（带 `referenceImages`、`duration`、`aspectRatio`）。
  4. 下载落盘 `storage/videos/novels/<novelId>/shots/<episodeId>/shotNN.mp4`。
  5. 更新 shot 状态/版本/lastGeneration。
  6. 释放前 heartbeat；支持取消。

### 4.2.1 ComfyUI 逐镜映射

ComfyUI 作为 Phase 5 主路径时，每镜调用参数应这样组装：

```js
await comfyui.generateVideo({
  prompt: shot.prompts.seedance25,          // 或按 COMFYUI 风格模板编译
  negativePrompt: shot.prompts.negative,
  referenceImages: shot.references
    .filter((r) => r.primary || r.role === 'character' || r.role === 'scene')
    .map((r) => r.url),                     // /storage/... 会被上传到 ComfyUI input
  duration: shot.duration,                  // provider 需换算 length = round(duration * fps)
  aspectRatio: videoSpec.aspectRatio,       // '9:16'
  resolution: videoSpec.resolution,         // '720p' / '1080p'
  length: Math.round(shot.duration * fps),  // 显式传帧数，避免默认 49 帧
  fps,                                      // 与工作流一致
  projectId, userId, shotId,                // 指标归属
})
```

改造点：

1. **provider 内换算时长**：`duration` → `length = round(duration * fps)`；否则默认 49 帧 ≈ 3s。
2. **参考图数量与模板对齐**：
   - 默认 `wan22_ti2v.json` 只有 1 个 `LoadImage` → 只传 1 张 primary；
   - 需要多角色 → 自定义 workflow 增加 `LoadImage` 节点，或先合成首帧；
   - 不能把 3 张直接丢给默认模板，会 `throw`。
3. **负向词**：`negativePrompt` 直接传；ComfyUI 工作流已有 2 个 `CLIPTextEncode`（正/负）。
4. **竖屏**：`aspectRatio: '9:16'` → `_resolveDims` 宽高互换；默认 832×480 会变成 480×832，需要按目标分辨率配置。
5. **逐镜串行**：默认 `COMFYUI_MAX_CONCURRENT=1`，批量生成按队列串行，UI 显示"第 k/N 镜"；不要按并发 3 设计。
6. **产物落盘**：ComfyUI 返回 `/storage/videos/<localId>.webm`，逐镜任务需要再移动到 `storage/videos/novels/<id>/shots/<eid>/shotNN.mp4` 并统一转 mp4。
7. **超时**：默认 `maxPollMs=30min`，单镜通常 1–3 分钟；批量要给总体进度和取消。

### 4.2.2 Film Service（8189）编排

如果生产视频后端使用另一台电脑的 `film_service.py`，链路应改成"两阶段 + 多任务"：

```
分镜（6–12s 叙事单位）
  → 拆生成 take（2–5s，4n+1 帧）
  → 每 take 一个首帧（角色/场景/道具合成）
  → 首帧 QA（check_keyframes 同规则）
  → 每 2–6 个 take 组成一个 film job
  → POST /jobs → 轮询 GET /jobs/<id> → GET /jobs/<id>/file
  → 段成片按顺序拼接 → 加配音/字幕 → 集 mp4
```

**映射表：**

| DreamReel | Film Service |
|---|---|
| `videoSpec.aspectRatio=9:16` | `orientation: "portrait"` |
| `quality` | `standard` / `high` |
| `deliver_height` | `720` / `1080` |
| `shot.duration` | `frames = round(duration*24)`，再调整为 `4n+1`；单 take 建议 33/49/81/121 |
| `prompts.motionPrompt` | `shots[].prompt` |
| `keyframe` | `shots[].image`（SMB）或 `image_base64`（HTTP） |
| `seed` | `shots[].seed` |
| 镜头顺序 | `shots[]` 数组顺序（硬切） |
| `negative` | **不传**（服务端内置；首帧阶段才用） |

**拆分示例（90s / 12 镜）：**

```
job1: shot01..shot04  (4 镜，每镜 2–5s take，合计 ~30s)
job2: shot05..shot08  (4 镜，~30s)
job3: shot09..shot12  (4 镜，~30s)
```

每个 job 的 `name` 用 `ep<episodeNo>-part<k>`；产物 `result/ep01-part1_720p.mp4`，最后用 ffmpeg 拼接并处理接缝。

**状态映射：**

| Film state/stage | DreamReel shot/job 状态 |
|---|---|
| `running/starting`, `preflight`, `ramps` | `queued/preparing` |
| `running/generating` | `generating` |
| `running/finishing`, `qa` | `postprocessing` |
| `done` + `qa_ok=true` | `completed` |
| `done` + `qa_ok=false` | `completed_with_warning`（可下载，UI 提示质检） |
| `failed` / `cancelled` | `failed` / `cancelled` |

**关键实现点：**

- 提交前必须做首帧 QA；FAIL 不提交。
- 单图 base64 控制在 5MB 内，否则 HTTP 400。
- 轮询间隔 5s；单 job 12–18 分钟；超时 ≥ 20 分钟。
- 串行：同一时间只提交一个 job；其余在 DreamReel 侧排队。
- 服务重启丢内存队列：DB 里保留 remote job id 和状态，失败可重提。
- `qa_ok=false` 不阻断下载，但要在分镜/集页展示。
- 多 job 接缝：优先在 job spec 里传 `grade.ramp_segments` 去掉中间 fade；若服务不支持，则在拼接时裁掉首尾 fade 段。

### 4.3 Provider 能力表

新增 `src/providers/capabilities.js`（或每个 provider 暴露 `capabilities()`）：

```ts
interface VideoCapabilities {
  referenceImages: number        // 0/1/2/多
  aspectRatios: string[]         // ['9:16','16:9']
  minDuration: number
  maxDuration: number
  negativePrompt: boolean
  promptVariants: string[]       // ['seedance25','seedance20']
}
```

调用前校验：

- 比例不支持 → 报错或自动取最近比例。
- 时长超限 → 分镜时长 clamp 或拒绝。
- 参考图超限 → 按 `primary` 截断。
- 负面词不支持 → 拼进正向。

### 4.4 视频后端抽象层（ComfyUI / Film Service / Seedance）

**不要**把小说链路写死到某一个 provider。定义一个统一的 `VideoBackend` 接口，后端可插拔，Seedance 的口子从一开始就留好。

#### 4.4.1 接口

```ts
type VideoBackendId = 'mock' | 'comfyui' | 'film-service' | 'seedance' | 'seedance-remote'

interface VideoBackendCapabilities {
  kind: 'single-shot' | 'multi-shot-film'
  referenceImages: number          // 0 / 1 / 2 / N
  negativePrompt: boolean
  aspectRatios: string[]           // ['9:16','16:9']
  duration: { min: number; max: number }
  frameRule?: 'any' | '4n+1'
  maxShotsPerJob: number           // single-shot=1, film-service=6
  audio: boolean
  output: 'clip' | 'film'
  async: boolean
}

interface VideoBackend {
  id: VideoBackendId
  capabilities(): VideoBackendCapabilities
  submit(req: NormalizedVideoRequest): Promise<{ remoteId: string; state: VideoJobState }>
  poll(remoteId: string): Promise<VideoJobStatus>
  fetch(remoteId: string, output?: string): Promise<{ filePath: string }>
  cancel(remoteId: string): Promise<void>
}

interface NormalizedVideoRequest {
  backend: VideoBackendId
  model: string
  episode: { novelId: string; episodeId: string; episodeNo: number }
  shots: Array<{
    shotId: string
    index: number
    duration: number
    frames?: number
    keyframeUrl: string | null
    referenceImages: Array<{ url: string; role: string; primary?: boolean }>
    prompts: {
      seedance25?: string
      seedance20?: string
      motion?: string
      keyframe?: string
      negative?: string
    }
    aspectRatio: string
    resolution: string
    seed?: number
  }>
  metadata: { userId?: string; projectId?: string }
}
```

#### 4.4.2 后端注册与路由

| 后端 | 实现 | 粒度 | 适合 |
|---|---|---|---|
| `comfyui` | `ComfyuiVideoProvider`（8188 直连） | 单镜/单段 | 内网自托管、逐镜调试、参考图/负面词 |
| `film-service` | 新增 `FilmServiceProvider`（8189 HTTP） | 2–6 镜/任务 | 正式成片、调色/放大/质检 |
| `seedance` | 现有 `SeedanceVideoProvider`（ARK API） | 单镜 | 云端高质量、Seedance 2.5/2.0 |
| `seedance-remote` | 新增 `RemoteSeedanceProvider`（HTTP 网关） | 单镜 | 另一台机器代理 ARK / 统一出网/统一计费 |
| `mock` | `MockVideoProvider` | 单镜 | 测试 |

路由优先级（与现有 `providerResolver` 对齐）：

```
shot 级覆盖 → 集级 videoBackend → 项目级 providerPreferences.video → 全局 VIDEO_BACKEND → mock
```

- `VIDEO_BACKEND` 是新的统一开关；`VIDEO_PROVIDER` 继续兼容映射。
- `VIDEO_BACKEND_CHAIN=seedance-remote,comfyui,mock` 只做**提交阶段**回退；跨后端回退必须检查能力兼容（例如 film-service 需要 keyframe，不能直接回退到只吃 prompt 的后端）。
- 每次生成记录 `backend/model/remoteId/耗时/成本`，便于切换和复盘。

#### 4.4.3 Seedance 远程调用口子（重点）

现有 `SeedanceVideoProvider` 已实现 ARK `contents/generations/tasks` 的提交/轮询/取消，但有几个口子要预留：

1. **两种远程形态**
   - `seedance`：DreamReel 直接调 ARK（`SEEDANCE_BASE_URL`）。
   - `seedance-remote`：调另一台机器的网关（`SEEDANCE_REMOTE_URL` + `SEEDANCE_REMOTE_TOKEN`），由网关持有 ARK key、统一出网/计费/审计。两者共用同一套 `SeedanceVideoProvider` 逻辑，只是 baseUrl/鉴权不同。
2. **参考图 URL 可达性**
   - ARK 需要可访问的 `image_url`；我们的 `/storage/...` 是内网相对路径，ARK 访问不到。
   - 预留三种模式（`SEEDANCE_REFERENCE_MODE`）：
     - `url`：`REMOTE_MEDIA_BASE_URL` + 签名 URL（推荐生产）；
     - `base64`：`data:image/png;base64,...`（需实测 ARK 是否接受）；
     - `upload`：先上传到对象存储/网关，拿公开 URL。
   - 新增 `resolveRemoteMediaUrl(url)`，所有 provider 统一走它。

   **三种给图方式的区别：**

   | 方式 | 请求里放什么 | ARK 怎么拿到图 | 优点 | 缺点 |
   |---|---|---|---|---|
   | 签名 URL | `https://media.example.com/storage/images/...?expires=...&sig=...` | ARK 服务器主动 GET | 支持大图、可过期/限流/审计、请求体小 | 需要公网域名/隧道或对象存储，需实现签名校验 |
   | base64 | `data:image/png;base64,...` | 内联在请求体 | 不需要公网 URL | 请求体大（1MB 图≈1.4MB base64）、可能超 API 限制、需确认 ARK 是否支持 |
   | 上传换 URL | 先 `POST /upload`，再拿返回的 `fileUrl` | ARK GET 返回的 URL | 大图友好、可复用 | 多一次上传，需存储/清理 |

   **没有公网域名时的推荐（当前项目）：**
   - **默认 `base64`**。Seedance 2.5 / 2.0 官方文档明确支持「图片 Base64 编码」作为传入方式，不需要公网 URL。
   - 限制：单张图片 < 30MB；整个请求体 < 64MB；图片格式 jpeg/png/webp/bmp/tiff/gif/heic/heif；宽高比 [0.4, 2.5]，边长 [300, 6000]px。大文件不要用 Base64。
   - 我们的角色阶段图/首帧通常 < 5MB，Base64 完全够用；发送前统一压到长边 ≤ 2048、单张 ≤ 5MB，避免请求体膨胀。
   - 后续要传大图/视频/音频，再升级为 **TOS 预签名 URL**（火山对象存储，不需要自己的域名）或网关上传换 URL。
   - 如果走 `seedance-remote` 网关：DreamReel 只传 `/storage/...` 路径或 base64，网关在局域网取图后转 base64 给 ARK；ARK key 只留在网关。
   - 签名 URL 仍保留为可选项，不是必需项；它不是裸 URL，必须带 `expires` + `sig=HMAC(path+expires, secret)`。

   **官方限制（Seedance 2.5 / 2.0）：**

   | 项 | Seedance 2.5 | Seedance 2.0 系列 |
   |---|---|---|
   | 图片传入 | URL / Base64 / 素材 ID | URL / Base64（按模型） |
   | 参考图数量 | 首帧 1；首尾 2；全模态参考 1–30 | 首帧 1；首尾 2；参考图按模型 |
   | 单图大小 | < 30MB | < 30MB |
   | 请求体 | < 64MB | < 64MB |
   | 时长 | 最长 30s | 最长约 15s（以模型为准） |
   | 真人脸参考 | **不支持直接上传含真人人脸**（动漫/二次元无此限制） | 同左，按平台规则 |

   > 我们的分镜 6–12s 在 Seedance 2.0/2.5 的时长范围内，**不需要像 film service 那样拆 2–5s take**。这是 Seedance 路径相对 ComfyUI 路径的一个优势。

3. **多参考图**
   - 现有代码只发 `referenceImages[0]`；改为按 `capabilities.referenceImages` 发送 N 张（ARK 支持多图时）。
   - 顺序：角色阶段图 → 场景 → 道具；第一张为主参考。
4. **双版本提示词**
   - `seedance25` / `seedance20` 已进 shot schema；生成时按 `model` 选择对应字段。
   - 若用户只填了通用 `prompt`，编译器自动生成两版。
5. **负面词**
   - 增加 `capabilities.negativePrompt`；ARK 支持则传 `negative_prompt`，不支持则不传（不要把负面词拼进正向，避免反向诱导）。
6. **时长/比例/分辨率**
   - 按 capability 校验；Seedance 的时长/比例上限以 ARK 文档为准，代码里不写死。
7. **幂等**
   - 用 `shotId + model + promptHash + referenceHash` 作为幂等键，重试不重复计费。
8. **轮询/取消**
   - 复用现有 `pollTaskStatus` / `cancelTask`；远程网关也要支持 `GET /jobs/:id` 和 `POST /jobs/:id/cancel`。
9. **配置占位**

```bash
VIDEO_BACKEND=seedance-remote
VIDEO_BACKEND_CHAIN=seedance-remote,comfyui,mock

# 直连 ARK
SEEDANCE_API_KEY=
SEEDANCE_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
SEEDANCE_MODEL=doubao-seedance-2-0-260128   # 以 ARK 控制台模型 ID 为准；2.5 用对应 2.5 模型 ID

# 远程网关
SEEDANCE_REMOTE_URL=
SEEDANCE_REMOTE_TOKEN=
SEEDANCE_REMOTE_MODEL=doubao-seedance-2-0-260128

# 参考图可达性
REMOTE_MEDIA_BASE_URL=
REMOTE_MEDIA_SIGNING_SECRET=
SEEDANCE_REFERENCE_MODE=base64   # base64（默认，无公网域名）| url | upload
SEEDANCE_INLINE_MAX_MB=5          # Base64 前单图压到 5MB 以内
SEEDANCE_REFERENCE_MAX_COUNT=8    # 按模型能力裁剪
```

#### 4.4.4 前端呈现

- 集页/分镜页增加"视频后端"选择：`远程 Seedance` / `ComfyUI 成片服务` / `直连 ComfyUI`。
- 选择后按 capability 动态显示：参考图上限、是否支持负面词、比例、最大时长、预计时间/成本。
- 分镜行的"生成"按钮显示当前后端；批量生成前确认后端、镜数、预计时长/费用。
- 后端不可用时禁用并提示缺哪个 env（不把 token 暴露到前端）。

### 4.5 首帧与连续性

- 每镜可选生成 `shotNN_frame.png`（首帧）：
  - 图片 provider 支持参考图 → 用角色阶段图/场景图生成；
  - 不支持 → 直接用 primary 阶段图作为首帧；
  - 都没有 → 纯文本首帧（现状）。
- 连续性：
  - `continuity.carryLastFrame=true` 时，取上一镜尾帧作为本镜首帧（项目级已实现 `extractLastFrame`，小说域复用）。
  - 默认关闭，动作戏/长镜头可开。

### 4.6 成片

- 已有 `composeEpisode` 支持按 `shotNN.mp4` 拼接、按 `shot.duration` 裁剪/循环、加旁白。
- 需要补：
  - 竖屏输出（当前 `SHOT_W=1920/SHOT_H=1080` 硬编码，`episodeComposeService.js:25-26`）；改为按 `videoSpec.aspectRatio`。
  - 字幕/台词气泡（可选，第一版可只做旁白音轨）。
  - 失败分镜的占位策略（黑帧/上一镜冻结/跳过），并在成片报告里列出。
  - 部分完成也允许出片，但 UI 明确标注缺失镜号。

### 4.7 成本与配额

- 生成前按镜数 × 时长 × provider 单价估算，写入响应/任务。
- 批量生成走 `quotaService`，超限返回 429/403。
- 失败重试最多 N 次；provider 回退链只在提交阶段切换（复用 `getVideoProviderChainForProject`）。

---

## 5. 前端设计：分镜工作台

### 5.1 信息架构

路由建议：`/novel/:id/episodes/:eid/storyboard`（保留 `/shots` 作为 alias）。

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 面包屑：小说 / 季 / 第 N 集          画幅 9:16  目标 90s  分镜 12  总时长 90s │
│ 质量条：镜数✓  时长✓  参考图 3 缺失  角色形象 1 缺失  提示词 2 未编译          │
│ 主操作：校验并修复 | 解析本集参考图 | 编译提示词 | 生成缺失分镜 | 全部生成     │
├───────────────────────────────────────────────┬──────────────────────────────┤
│ 分镜表格（主区）                               │ 检查器（右侧抽屉 480px）      │
│ ☐ 镜号 时间 时长 景别 运镜 画面 人物 台词 图 状态 │ 内容 | 人物/参考 | 提示词 | 生成 │
│ 01 0-6  6   近景 推    …   女主 …   2  ✓       │ 字段编辑 + 预览 + 版本        │
│ 02 6-12 6   中景 摇    …   女主 …   2  待生成   │                              │
│ …                                             │                              │
├───────────────────────────────────────────────┴──────────────────────────────┤
│ 批量条：已选 3 镜 | 生成 | 锁定 | 删除 | 拆分 | 合并 | 导出清单              │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 5.2 表格列

| 列 | 宽度 | 交互 |
|---|---|---|
| ☐ | 32 | 多选 |
| 镜号 | 56 | 拖拽排序；双击定位 |
| 时间 | 80 | 只读派生（`0-6s`） |
| 时长 | 64 | 数字输入，6–12 校验 |
| 景别 | 88 | 下拉 |
| 运镜 | 88 | 下拉 |
| 画面内容 | 320+ | 行内 textarea/展开编辑 |
| 人物 | 140 | 角色 chips，点开选择器 |
| 台词 | 180 | 行内编辑 |
| 参考图 | 96 | 缩略图堆叠 + 数量；点开参考图抽屉 |
| 提示词 | 96 | `2.5 ✓ / 2.0 ✓ / 负面 ✓`，点开检查器提示词页 |
| 状态 | 96 | 草稿/待生成/生成中/完成/失败 |
| 操作 | 120 | 生成/重生成/更多 |

> 提示词正文太长，不作为表格列；表格只显示完整性状态，正文在检查器里编辑/预览。

### 5.3 检查器（右侧抽屉）

Tabs：

1. **内容**
   - 画面内容（textarea）
   - 景别 / 运镜 / 时长
   - 地点 / 时间 / 情绪 / 道具 / 动作节拍
   - 台词 / 旁白 / 备注
2. **人物与参考**
   - 人物列表：名称、角色（前景/背景/配音）、本集形象摘要、阶段图状态（有图/无图/缺失）
   - 参考图：本集阶段图置顶、场景图、道具图；可拖拽排序、设为主图、移除
   - 缺失提示：角色 X 本集无阶段图 → "生成本集阶段图"
3. **提示词**
   - Tabs：Seedance 2.5 / Seedance 2.0 / 通用负面
   - 自动编译 vs 手动覆盖（切换开关）
   - 复制、重编译、与自动版本 diff、字符数
   - 显示编译输入摘要（风格、形象、参考图）
4. **生成**
   - 当前视频预览、版本列表、切换版本
   - 生成/重新生成、provider/model、比例、时长
   - 最近一次生成信息（prompt、refs、耗时、错误）
   - 连续性开关（用上一镜尾帧）

### 5.4 关键交互

- **行内编辑 + 防抖保存**：内容/台词/时长/景别/运镜，700ms 防抖；保存状态在顶栏（保存中/已保存/失败）。
- **拖拽排序**：更新 `index` 和时间轴；批量重排。
- **拆分**：在当前镜按光标/时长中点拆成两镜，时长各半，提示词重新编译。
- **合并**：与下一镜合并，内容拼接，时长相加（超 12s 提示）。
- **新增**：在当前镜后插入空白镜，默认 7.5s。
- **参考图选择器**：
  - 默认"本集可用"过滤：`episodeNo == 当前集` 或 `episodeNo <= 当前集` 的最近阶段图；
  - 静态全书图折叠在"全书设定"分组；
  - 每张图显示 `第N集 / 全书` 徽标；
  - 选中后显示角色/场景标签。
- **一键解析参考图**：对全部分镜执行解析，返回 `touched/added/missing`，缺失列出角色名。
- **一键编译提示词**：只编译 `source=auto` 的镜头；手动覆盖不覆盖。
- **生成缺失分镜**：只生成 `status != completed` 且未锁定的镜头。
- **批量生成**：确认框显示镜数、总时长、预估费用。
- **失败重试**：单镜重试 + 全部失败重试。
- **锁定**：锁定镜头不参与批量重生成/重编译。

### 5.5 质量条

实时计算：

- 镜数：8–15（90s）
- 单镜：6–12s
- 总时长：85–95s
- 参考图：每个有人物的镜头至少有 1 张角色阶段图
- 角色形象：本集出场角色都有 state
- 提示词：每条都有 2.5/2.0/负面
- 生成：完成/失败/待生成数量

点击任一指标 → 过滤表格到问题镜头。

### 5.6 空/加载/错误/成功态

- **无剧本**：空状态，按钮"生成剧本"。
- **加载**：表格骨架屏 + 质量条骨架。
- **错误**：保留上次数据，顶部错误条 + 重试；不整页白屏。
- **生成中**：行内进度/状态，允许继续编辑其他镜头。
- **部分完成**：成片按钮可用，标注"缺 2 镜"。
- **成功**：成片预览 + 下载 + 回写资产。

### 5.7 响应式与可访问性

- ≥1440：表格 + 右侧检查器并排。
- 1024–1440：表格 + 抽屉覆盖。
- 768–1024：表格隐藏次要列（时间/备注），检查器全屏抽屉。
- <768：卡片列表（镜号/时长/景别/状态/缩略图），点开全屏编辑。
- 表格用 `<table>` 语义；行可键盘聚焦；`Enter` 打开检查器；`Cmd/Ctrl+S` 保存；`G` 生成；`Esc` 关闭。
- 所有图标按钮有 `aria-label`；状态不只靠颜色；对比度满足 WCAG AA。

### 5.8 组件拆分

```
web/src/features/novel/storyboard/
├─ StoryboardPage.tsx           // 页面壳、查询、批量操作
├─ StoryboardHeader.tsx         // 面包屑、画幅、主操作
├─ StoryboardQualityBar.tsx     // 质量条
├─ StoryboardTable.tsx          // 桌面表格
├─ StoryboardCardList.tsx       // 移动卡片
├─ StoryboardRow.tsx            // 行/卡片
├─ ShotInspector.tsx            // 抽屉
├─ tabs/ContentTab.tsx
├─ tabs/CharactersRefsTab.tsx
├─ tabs/PromptsTab.tsx
├─ tabs/GenerateTab.tsx
├─ ReferencePicker.tsx
├─ CharacterPicker.tsx
├─ PromptDiff.tsx
├─ ShotVersionList.tsx
├─ useShotDraft.ts              // 本地草稿/防抖保存
└─ storyboard.css
```

复用现有 `dr-card / dr-btn / dr-chip / dr-input / Modal / AuthImage / AuthVideo`，不引入第二套设计系统。

### 5.8.1 首帧生成方式选择位置

首帧生成方式放在**分镜工作台顶栏**，与「视频后端」并列：

```
[校验并修复] [解析本集参考图] [编译提示词] [新增镜头]
[视频后端 ▼] [首帧生成 ▼] [生成缺失首帧] [生成缺失分镜]
```

- 下拉选项来自 `GET /api/video/keyframe-backends`，只显示 `configured=true` 的：
  - `ARK Seedream/SeedEdit（云端多参考）`
  - `ComfyUI SDXL + IPAdapter（本地/内网）`
  - `参考图直出（不生成）`
- 选择写入集级 `episode.keyframeProvider`；镜头检查器「生成」Tab 也有单镜「生成首帧」按钮。
- 首帧生成成功后写回 `shot.keyframeUrl/keyframeProvider/keyframePrompt/keyframeAt`，胶片式视频生成优先使用它。
- 未生成首帧时，film-service 会拒绝生成并提示先生成首帧。

### 5.9 两阶段生成的前端呈现

如果使用 8189 film service，前端要显式呈现两阶段，而不是一个"生成"按钮：

```
镜头行状态：待首帧 → 首帧质检 → 排队 → 生成中 → 后期 → 完成 / 质检警告
```

- **首帧列**：显示每镜首帧缩略图；没有则"生成首帧"；FAIL/WARN 徽标。
- **take 展开**：一个 6–12s 镜头下挂 2–3 个 take（2–5s），每个 take 有独立首帧/帧数/状态。
- **任务队列面板**：当前 film job（2–6 镜）、排队位置、预计时间、取消。
- **时间/成本提示**：`standard` 约 12 min/2 镜；12 镜约 40–70 min；`high` 约 16–18 min/2 镜。
- **质检面板**：`qa_ok`、jitter、冻结/闪烁、切点；`qa_ok=false` 仍可下载，但标黄。
- **接缝处理**：多 job 拼接时展示接缝时间点；可手动裁剪 fade。

---

## 6. 接口设计

### 6.1 读

```http
GET /api/video/backends
→ 200 {
  success: true,
  data: [
    { id: 'seedance-remote', name: '远程 Seedance', capabilities: {...}, configured: true },
    { id: 'film-service', name: 'ComfyUI 成片服务', capabilities: {...}, configured: true },
    { id: 'comfyui', name: '直连 ComfyUI', capabilities: {...}, configured: true },
    { id: 'mock', name: 'Mock', capabilities: {...}, configured: true }
  ]
}

GET /api/novels/:id/episodes/:eid/shots
→ 200 {
  success: true,
  data: {
    episode: { id, episodeNo, title, targetSeconds, videoSpec, videoBackend },
    shots: NovelShot[],
    quality: {
      shotCount, totalSeconds, durationOk, countOk,
      missingStates: [{ characterId, name }],
      missingRefs: [{ shotId, index, names }],
      promptIncomplete: number,
      generated: number, failed: number
    },
    assets: NovelAsset[]  // 可选：本集可用参考图
  }
}
```

### 6.2 写

```http
PATCH  /api/novels/:id/episodes/:eid/shots/:shotId
       body: Partial<Pick<NovelShot, 'description'|'dialogue'|'narration'|'duration'|'shotType'|'cameraMovement'|'characters'|'note'|'location'|'timeOfDay'|'emotion'|'props'|'actionBeat'>>
POST   /api/novels/:id/episodes/:eid/shots            // 新增
DELETE /api/novels/:id/episodes/:eid/shots/:shotId    // 删除
PUT    /api/novels/:id/episodes/:eid/shots/order      // { shotIds: string[] }
POST   /api/novels/:id/episodes/:eid/shots/:shotId/split  // { atSeconds?: number }
POST   /api/novels/:id/episodes/:eid/shots/:shotId/merge  // { withShotId }
PUT    /api/novels/:id/episodes/:eid/video-backend      // { backend, model?, fallback? }
PUT    /api/novels/:id/episodes/:eid/shots/:shotId/prompts // { seedance25?, seedance20?, motion?, keyframe?, negative?, source }
POST   /api/novels/:id/episodes/:eid/shots/compile-prompts // { shotIds?, force? }
POST   /api/novels/:id/episodes/:eid/shots/resolve-refs     // { shotIds?, fallback? }
POST   /api/novels/:id/episodes/:eid/shots/validate         // { repair?: boolean }
POST   /api/novels/:id/episodes/:eid/shots/:shotId/generate // { backend?, model?, aspectRatio?, resolution?, usePrevFrame?, idempotencyKey? }
POST   /api/novels/:id/episodes/:eid/shots/generate-batch   // { backend?, shotIds?, onlyMissing?, concurrency? }
GET    /api/novels/:id/episodes/:eid/shots/:shotId/versions
PUT    /api/novels/:id/episodes/:eid/shots/:shotId/version  // { versionIndex }
```

### 6.3 契约与错误

- 新字段进 `src/contracts/novels.js` 的 zod schema；同步 `docs/api/v1.md`。
- 默认鉴权，公开接口显式加白名单。
- 错误码：
  - `422` 字段非法/时长越界。
  - `409` 镜头锁定/正在生成。
  - `429` 配额不足。
  - `502` provider 失败（返回 provider/model）。
- 旧响应字段保留一个发布周期。

---

## 7. 分阶段实施

### Phase 1：契约与数据模型（1–1.5 天）

- 扩展 `NovelShot` DTO、zod、TS 类型。
- 回填脚本：`scripts/backfill-novel-shot-fields.js`（只读旧 JSON → 补 id/prompts/references/videoSpec）。
- 新增 `videoSpec`（默认 9:16）。
- 不改生成行为，只让读写兼容。

**验收**：旧 EP1/EP2 读出新字段；`npm run check` 绿；旧字段不变。

### Phase 2：提示词编译器 + 参考图解析（1.5–2 天）

- `src/services/shotPromptCompiler.js`
- `src/services/shotReferenceResolver.js`
- 单测：风格/形象/双版本/负面/缺失参考图/阶段图优先。
- 只做"编译/解析"接口，不改生成。

**验收**：EP1 编译出 2.5/2.0/负面；参考图优先 `血瞳·第1集` 而不是终态图；缺失列表正确。

### Phase 3：分镜校验与修复（0.5–1 天）

- `validateAndRepairScreenplay`：8–15 镜、6–12s、85–95s。
- 生成剧本后自动调用；新增 `POST /shots/validate`。
- 删除 `episodeScriptService.js:201-203` 死代码。

**验收**：4×22.5s 输入修复为 ≥8 镜且单镜 ≤12s；9 镜合法输入不变。

### Phase 4：分镜工作台前端（2–3 天）

- 表格 + 检查器 + 质量条 + 批量操作。
- 行内编辑、拖拽、拆分/合并、参考图选择、提示词 Tab。
- 响应式/键盘/a11y。

**验收**：375/768/1024/1440 可用；编辑保存/撤销/错误提示；`test:web` 新增用例。

### Phase 5：逐镜原生视频（2–3 天）

- `video_jobs` 扩展 novel scope + 迁移 016。
- worker 逐镜生成、回写、版本、取消、恢复。
- 前端生成 Tab + 批量生成。

**验收**：EP1 生成 8–12 段 `shotNN.mp4`；compose 拼接为 90s 竖屏；失败分镜可重试。

### Phase 6：成片与发布（1 天）

- compose 支持 9:16/16:9、字幕/旁白、失败占位。
- 成片报告。
- 开关 `NOVEL_SHOT_VIDEO_ENABLED` 灰度；默认关闭，验证后开。

---

## 8. 风险与回滚

| 风险 | 缓解 |
|---|---|
| Provider 只吃 1 张参考图 | primary 策略 + 首帧合成；多图 provider 可选 |
| Seedance 时长/比例/负面参数限制 | capabilities 校验；不支持的参数降级 |
| 逐镜生成成本高 | 预估 + 配额 + 只生成缺失 + 锁定 |
| 旧分镜手动编辑丢失 | 稳定 shot id + 回填 + 保留旧字段 |
| 逐镜任务与项目任务互相影响 | scope 隔离 + 独立并发/租约 |
| 竖屏/横屏混用 | videoSpec 项目级默认 + 集级覆盖 + UI 明示 |
| 回滚 | `NOVEL_SHOT_VIDEO_ENABLED=false` 回到现有外部交接/单段预览；旧字段兼容 |

---

## 9. 需要确认的产品决策

1. 默认画幅：**9:16 竖屏**（推荐）还是 16:9？是否按项目设置？
2. 90s 目标镜数：**9–12**（推荐）还是按戏型分档（对话 8–10 / 动作 12–15）？
3. 每镜参考图上限：1 张主图（兼容大多数 provider）还是 3 张（仅部分 provider）？
4. 本集阶段图缺失：自动付费生成，还是只提示 + 一键手动生成？
5. 原生逐镜视频是否作为默认路径？外部交接保留为兜底还是并行能力？
6. 提示词语言：中文（当前）还是中英双语？
7. Seedance 2.5 与 2.0 是否同时保留两套提示词，还是按模型只显示对应一套？
8. 生产视频后端选哪条：**直连 ComfyUI 8188**、**远程 film service 8189**，还是两者并存（8189 出成片、8188 出单镜调试）？
9. 6–12s 分镜是否接受拆成 2–5s 的生成 take（推荐），还是要求远程服务扩展到 6–8s？
10. 首帧由谁生成：云端 Seedream/SeedEdit（推荐多参考）、本地 SDXL+IPAdapter、还是人工上传？
11. 多 job 接缝的 fade in/out：请求远程服务支持 `ramp_segments`，还是 DreamReel 侧拼接时裁剪？
12. 台词/旁白是否接受"视频先出、音频后混"的两步交付？
13. 远程 Seedance 是**直连 ARK**、**走另一台机器的网关**，还是两者都保留（推荐：保留 `seedance` + `seedance-remote` 两个 backend id）？
14. 参考图给 ARK 的可达方式：**base64（当前无公网域名，推荐）**、TOS 预签名 URL（后续大图/视频）、还是网关上传换 URL？
15. Seedance 与 film service 的优先级：默认用哪个？失败时是否允许跨后端回退？

---

## 10. 附：当前代码证据索引

| 主题 | 位置 |
|---|---|
| 单集剧本 LLM schema（仅 4 字段） | `src/services/episodeScriptService.js:73` |
| 分镜时长归一/死校验 | `src/services/episodeScriptService.js:39-49,191,201-203` |
| 原生视频 prompt 只取前 4 镜 | `src/services/episodeAssetService.js:78-88` |
| 原生视频不传参考图、固定 5s | `src/services/episodeAssetService.js:282-289` |
| 参考图自动匹配逻辑 | `src/services/shotHandoffService.js:214-270` |
| 阶段图命名/sourceId | `src/services/novelAssetService.js:256-270` |
| 分镜列表字段缺失 | `src/services/shotHandoffService.js:284-300` |
| 小说链路硬编码 16:9 | `src/services/episodeHandoffService.js:38,68`、`src/services/shotHandoffService.js:61,149`、`src/services/episodeAssetService.js:224,287` |
| 成片拼接/循环兜底 | `src/services/episodeComposeService.js:34-110` |
| 项目级逐镜视频（可复用） | `src/services/videoService.js:40-140,570-700` |
| 视频任务 worker（项目域） | `src/workers/videoJobWorker.js` |
| ComfyUI provider（T2V/I2V/多图/负面/9:16） | `src/providers/comfyuiVideoProvider.js`、`src/providers/comfyuiWorkflow.js` |
| ComfyUI 默认工作流（1 个 LoadImage） | `src/config/comfyuiWorkflows/wan22_ti2v.json` |
| ComfyUI 配置 | `.env.example:47-65`、`src/config/index.js:98-116` |
| ComfyUI 真机验证 | `scripts/verify-comfyui.js`、`tests/comfyuiVideoProvider.test.js` |
| 远程 film service 交接 | `ai/项目交接说明.md` |
| 远程四阶段（首帧→质检→视频→后期） | `ai/剧本到成片.md` |
| 远程客户端用法/参数/错误表 | `remote_client/使用手册.md` |
| 远程 HTTP 客户端（端点/轮询/下载） | `remote_client/film_client.py` |
| 剧本→project/keyframe_jobs 编译器 | `remote_client/script_to_project.py` |
| project→job 转换/校验 | `remote_client/project_to_job.py` |
| 首帧质检规则 | `remote_client/check_keyframes.py` |
| 首帧合成（抠图+场景） | `remote_client/compose_keyframe.py` |
| Job 示例 | `remote_client/投递模板/job.example.json` |
| 项目包示例 | `remote_client/投递模板/project.example.json` |
| 剧本示例 | `remote_client/投递模板/script.example.json` |
| Seedance 直连 provider | `src/providers/seedanceVideoProvider.js` |
| Seedance 配置 | `.env.example:24-26`、`src/config/index.js:78-80` |
| 视频 provider 工厂/目录 | `src/providers/videoProviderFactory.js` |
| Provider 四级回退 | `src/providers/providerResolver.js` |
| 远程媒体可达性（待补） | 新增 `resolveRemoteMediaUrl()`，`SEEDANCE_REFERENCE_MODE` |
| 外部交接契约 | `ai/docs/external-video-handoff-spec.md` |
| 集级分镜页现状 | `web/src/pages/ShotsPage.tsx` |
| 现有分镜参数 | `src/routes/novels.js:1097-1140` |
