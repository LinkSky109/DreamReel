# 小说剧场 · 角色/分镜/视频链路审计（2026-10-23）

> 范围：小说剧场「角色卡 → 本集形象 → 设定图 → 分镜参考图 → 视频生成 → 成片」全链路。
> 状态：**只读审计，未改业务代码**。
> 基线：`main` @ `8bee577`；`npm run check` 通过（后端 946 / 前端 162；覆盖率 50.87/46.88/35.97/52.13）；迁移 `001`–`015` 无 pending。
> 结论：链路不是"少一个按钮"，而是**本集形象、设定图、分镜参考图、视频生成四段没有按同一套 episode 上下文串起来**。当前 EP1 可直接复现三类问题。

---

## 0. 结论摘要

| # | 问题 | 严重度 | 一句话根因 |
|---|---|---|---|
| 1 | 分镜参考图与本集形象无关 | **P0** | 自动匹配只按"设定图名称/别名"命中，且优先命中整书静态角色图；本集阶段图（`角色·第N集`）never matched |
| 2 | 参考图没有进入原生视频生成 | **P0** | `generateEpisodeAssets` 只用文本 prompt，调用 `generateVideo` 时未传 `referenceImages`；且只取前 4 镜、固定 5s |
| 3 | 第一集只有 4 个分镜 | **P0** | LLM 返回几镜就收几镜；`normalizeTotal` 把总时长硬拉到 90s，4 镜被拉成 19.69–25.31s/镜，违反 6–12s 规则 |
| 4 | 分镜模块能力缺口 | **P1** | 集级分镜页只能配参考图 + 外部交接；不能编辑镜头、增删拆分、单镜生成、预览最终 prompt |
| 5 | 阶段设定图没有真正产出 | **P1** | 441 个角色阶段图资产中 0 张有图；全库 1621 个资产仅 52 张有图（3.2%） |
| 6 | 重建后状态/资产不同步 | **P1** | 当前仅 4 条角色状态（3 个角色，最高第 2 集），但仍有 441 个阶段图资产，属旧时间线残留 |
| 7 | 两套"分镜"概念并存 | **P2** | 小说级「分镜板」（标记→项目镜头）与集级「分镜」（screenplay.shots）互不相通，入口文案还称"旧版制作台" |

---

## 1. 现状链路（代码事实）

```
小说角色卡 (novel_characters.payload.card)
  └─ 本集形象 generateEpisodeStates → novel_character_states(appearance/equipment/injuries/abilities)
       └─ 设定图候选 suggestAssets → novel_asset_images(characterId, episodeNo, name="角色·第N集")
            └─ 出图 generateAssetImage → imageUrl
                 └─ 分镜参考图 autoAttachReferences → screenplay.shots[].referenceImages (URL 数组)
                      └─ 视频生成 generateEpisodeAssets → buildVideoPrompt(纯文本) → generateVideo(...)
```

关键事实：

- 形象状态确实按集落库：EP1 `血瞳` = 「少年，破旧粗布衣，满脸砂尘，口鼻缠破布只露双眼」；EP2 = 「破旧防沙外袍、缠布手套、磨尖的钢筋刀」。数据正确。
- 阶段设定图按 `characterId + episodeNo` 命名：`${c.name}·第${st.episodeNo}集`，`sourceId=${c.id}:ep${n}`（`src/services/novelAssetService.js:256`）。
- 但分镜参考图只认"名称出现在分镜文案里"（`src/services/shotHandoffService.js:225-227`）。

---

## 2. P0-1：参考图命中了整书终态图，而不是本集阶段图

### 证据 A：代码

| 位置 | 行为 |
|---|---|
| `src/services/shotHandoffService.js:221-223` | 别名表只按角色/实体 **id** 建索引 |
| `src/services/shotHandoffService.js:225-227` | `names = [asset.name, ...aliasById.get(asset.sourceId)]` |
| `src/services/novelAssetService.js:267` | 阶段图 `sourceId = ${c.id}:ep${n}`，不是角色 id |
| `src/services/shotHandoffService.js:237-243` | 分镜文案 `includes(name)` 才算命中 |

结果：

- 阶段图名称是 `血瞳·第1集`，分镜文案只写 `血瞳` → **不命中**。
- 整书静态图名称是 `血瞳`，`sourceId` 是角色 id → **命中**。
- 静态图若存在，永远优先于阶段图，且没有"episode 最近优先"逻辑。

### 证据 B：真实数据（小说 `47dd19996161517b` /《殖装》）

EP1 四个分镜全部引用同一个静态资产：

```
#1 22.5s  refs: ddd0b7a217882b01
#2 22.5s  refs: ddd0b7a217882b01
#3 25.31s refs: ddd0b7a217882b01
#4 19.69s refs: ddd0b7a217882b01
```

该资产：

```
name=血瞳  category=character  sourceId=4384d3b0fdbe5fdb（角色 id，无 episodeNo）
prompt=「…背生巨大黑色翅膀…身覆黑色甲壳装甲…双肩如椎状突起…肉体力量等同恒星级」
```

而 EP1 本集状态是「少年，破旧粗布衣，满脸砂尘」。**参考图与分镜描述直接冲突。**

同一集存在阶段图资产 `血瞳·第1集`（id `1ffc6c9bb71a0c7e`），但 `imageUrl=null`，无法被引用。

### 影响

- 出图/出片看到的角色是终态形态，不是本集形态。
- 后续即使修复视频传参，传进去的仍是错误参考图，等于把错误放大到成片。

---

## 3. P0-2：参考图根本没有进入原生视频生成

### 证据 A：代码

`src/services/episodeAssetService.js:78-88`：

```js
async function buildVideoPrompt(project, episode, novelId = null) {
  const shots = (episode.screenplay?.shots || []).slice(0, 4).map((s) => s.description)...
  // 只拼文本：style + title + 前 4 镜描述 + appearanceDirective
}
```

`src/services/episodeAssetService.js:282-289`：

```js
const prompt = await buildVideoPrompt(project, episode, novelId)
const { taskId } = await videoProvider.generateVideo({
  prompt,
  duration: opts.duration || 5,
  resolution: ...,
  aspectRatio: ...,
})
// 没有 referenceImages 参数
```

对比：

- `src/providers/seedanceVideoProvider.js:41-43` 支持 `params.referenceImages[0]`。
- `src/providers/minimaxVideoProvider.js:37-39`、`pika`、`wan`、`runway` 也都支持参考图入参。
- 项目级视频链路 `src/services/videoService.js:583-591` 会 `collectReferenceImages(shot, project)` 并传入；**小说集级链路绕过了这套能力**。

### 证据 B：行为后果

1. `shot.referenceImages` 只被 `exportShotHandoff` 写进外部 `manifest.json/refs/`，原生生成完全不用。
2. `buildVideoPrompt` 固定 `slice(0, 4)`：EP2 有 9 镜，只有前 4 镜影响视频。
3. 原生视频固定 5s（`duration: opts.duration || 5`），而单集目标 90s。`composeEpisode` 会把这段 5s 循环铺满 90s（`src/services/episodeComposeService.js:104-107`），不是逐镜生成。
4. 首帧图也用同一个纯文本 prompt（`episodeAssetService.js:219`），没有角色参考图输入。

### 影响

用户说的"没有有效提供到视频生成阶段"是**代码层面成立**，不是操作问题。当前只有"外部交接"能带参考图，原生生成不能。

### Provider 限制（必须一起设计）

多数视频 provider 只接受 **1 张** 参考图：

| Provider | 参考图行为 |
|---|---|
| Seedance | 只取 `referenceImages[0]` 作为 `image_url` |
| Minimax | 只取 `[0]` 作为 `first_frame_image` |
| Pika | 只取 `[0]` 作为 `image` |
| Wan | 只取 `[0]` 作为 `img_url` |
| Runway | 首帧 `[0]` + 尾帧 `[1]` |
| ComfyUI | 支持多图（取决于 workflow） |

因此不能简单"把 3 张参考图塞进去"。需要先定义**每镜的主参考图（first-frame）**，再决定是否用支持多图的 provider。

---

## 4. P0-3：第一集 4 个分镜，单镜 19.69–25.31s

### 证据 A：真实数据

| 集 | 分镜数 | 单镜时长 | 总时长 |
|---|---:|---|---:|
| EP1 | **4** | 22.5 / 22.5 / 25.31 / 19.69 | 90.0 |
| EP2 | 9 | 8.29–11.84 | 89.99 |

EP2 是符合 6–12s 规则的正例；EP1 是反例。

### 证据 B：代码

`src/services/episodeScriptService.js:21-23`：

```js
const SHOT_SECONDS = 7.5
const shotCount = Math.max(4, Math.round(target / SHOT_SECONDS))
```

启发式路径会给 12 镜，但 LLM 路径（EP1 实际走的是 `scriptProvider=llm`）没有任何镜数下限校验：

```js
if (data && Array.isArray(data.shots) && data.shots.length) {
  screenplay = { shots: data.shots.map(...), totalSeconds: 0 }
  screenplay = normalizeTotal(screenplay, target)   // 191 行：直接按比例拉满
  provider = 'llm'
}
```

`normalizeTotal`（`episodeScriptService.js:39-49`）只做等比缩放，不检查单镜是否超过 12s。

`episodeScriptService.js:201-203` 的"时长约束"是死代码：

```js
if (screenplay.totalSeconds < MIN_TOTAL || screenplay.totalSeconds > MAX_TOTAL) {
  screenplay = normalizeTotal(screenplay, target)
}
```

因为 `normalizeTotal` 已经把 `totalSeconds` 设成 `target`（90），条件永远为 false。

### 证据 C：测试没有兜住

`tests/novelSeries.test.js:194` 只断言：

```js
assert.ok(res.body.data.screenplay.shots.length >= 4)
```

没有断言单镜 6–12s、没有断言镜数区间，所以 EP1 的 4×22s 能通过测试。

### 产品判断

90s 单集、单镜 6–12s 的硬约束下，合理镜数是 **8–15 镜**（按 7.5s 均值约 12 镜）。4 镜不成立。建议产品目标：

- 硬下限：`ceil(85 / 12) = 8` 镜
- 硬上限：`floor(95 / 6) = 15` 镜
- 推荐区间：9–12 镜（7.5–10s/镜）

---

## 5. P1：分镜模块现状与缺口

### 现状

集级分镜页 `/novel/:id/shots/:eid`（`web/src/pages/ShotsPage.tsx`）只有：

| 能力 | 现状 |
|---|---|
| 查看分镜 | 有（index/description/dialogue/duration） |
| 配参考图 | 有（自动匹配 + 手动选择） |
| 本集角色形象 | 有（查看/编辑/生成状态） |
| 导出外部交接 | 有 |
| 导入回传视频 | 有 |
| 编辑镜头文本/台词/时长/景别/运镜 | **无** |
| 新增/删除/拆分/合并/排序镜头 | **无** |
| 单镜重新生成 | **无** |
| 最终 prompt 预览 | **无** |
| 参考图来源/集号标识 | **无** |
| 缺失形象/缺失参考图告警 | **无** |
| 一键生成本集缺失阶段图 | **无** |

### 代码证据

- `src/services/shotHandoffService.js:284-300` 的 `listShots` 只返回 `index/description/dialogue/duration/referenceImages/videoUrl`，丢了 `shotType/cameraMovement/narration`。
- `src/routes/novels.js:1097-1140` 只有 GET shots、auto-refs、PUT refs、handoff、import，没有 `PATCH shots/:index` / `POST shots/:index/generate` / 增删排序。
- `web/src/pages/ShotsPage.tsx:203-212` 顶部只有"自动匹配参考图 / 导出清单 / 导入视频"。
- `web/src/pages/ShotsPage.tsx:153-160` 参考图选择器只按名称/类别过滤，不显示 `episodeNo`，也不优先本集阶段图 → 用户容易再次选到终态图。
- `web/src/features/novel/EpisodeTab.tsx:467` 自己都写着"会打开旧版制作台的分镜详情"。

### 数据/资产缺口

```
角色阶段图资产：441 个，0 张有图
角色资产总计：1006 个，39 张有图（全部是静态角色图）
全部资产：1621 个，52 张有图（3.2%）
当前角色状态：4 条（3 个角色，最高第 2 集）
```

说明：

1. 阶段图资产只建了"壳"，没有真正出图。
2. 当前状态只覆盖 EP1/EP2，但阶段图资产编号到第 205 集 → 大量旧时间线残留。
3. 集级链路没有"先确保本集阶段图存在"的步骤，所以即使匹配逻辑修好，EP1 也可能无图可用。

---

## 6. P2：两套"分镜"概念并存

| 入口 | 数据 | 用途 | 问题 |
|---|---|---|---|
| 小说详情「分镜板」`StoryboardTab` | `novel.storyboard` → 项目 `project.shots` | 把章节标记段落导入项目制作台 | 不走角色状态/设定图/集级参考图 |
| 单集「分镜」`ShotsPage` | `episode.screenplay.shots` | 配参考图、外部交接、本集成片 | 不能编辑镜头，入口文案称"旧版" |

两条链路都能产出视频，但数据模型、参考图、角色状态完全不通。用户说"分镜模块还需要优化"时，需要先确认优化的是哪一条，或是否合并。

---

## 7. 建议的优化方案（待确认后实施）

### Phase A（P0，1–2 天）：让参考图"对得上、传得进"

1. 新增 `resolveShotReferences(novelId, episodeId)`：
   - 从分镜文案 + 台词说话人识别人物/实体（名称 + 别名）。
   - 角色优先取 `characterId` 匹配、`episodeNo <= 当前集` 且**有图**的最近阶段图。
   - 没有阶段图时，才回退静态角色图；仍没有则标记缺失，不静默塞"主导图"。
   - 场景/道具按实体 `sourceId` 匹配。
   - 返回 `{url, assetId, role, sourceId, episodeNo}`，同时保留 `referenceImages: string[]` 兼容旧契约。
2. 去掉/收紧 `dominant` 兜底（`shotHandoffService.js:253-263`）：默认不把同一张图塞给所有分镜；需要兜底时显式开关。
3. 原生视频生成：
   - `buildVideoPrompt` 改为"每镜一个 prompt"。
   - `generateVideo` 传入该镜的主参考图（first-frame），其余参考图按 provider 能力丢弃或走多图 provider。
   - 增加 `POST /novels/:id/episodes/:eid/shots/:index/generate`，逐镜生成并写回 `shot.videoUrl`；`composeEpisode` 已有拼接能力。
4. 首帧图生成同步带参考图（若 image provider 支持），否则至少用本集 appearance 文本。

**验收：**

- EP1 重新匹配后，4 个分镜不再引用终态 `ddd0b7a217882b01`；优先引用 `血瞳·第1集` 阶段图。
- 原生视频请求日志包含 `referenceImages`，且为当前镜主参考图。
- 单镜生成 N 段 → compose 拼接 N 段，而不是单段 5s 循环。

### Phase B（P0，0.5–1 天）：分镜时长/镜数校验

新增 `validateAndRepairScreenplay(shots, target)`：

- 镜数区间：`ceil(85/12)..floor(95/6)`（8–15）。
- 单镜 6–12s；越界自动拆分/合并。
- 总时长 85–95s。
- LLM 输出不足时优先拆分最长镜，而不是把 4 镜拉成 22s。
- 删除 `episodeScriptService.js:201-203` 的死校验。
- 补测试：4×22.5s 必须被修复为 ≥8 镜、每镜 ≤12s；9 镜合法输入保持不变。

**验收：** EP1 重生成后 8–15 镜，单镜 6–12s，total ∈ [85,95]；`npm test` 新增用例通过。

### Phase C（P1，2–3 天）：分镜模块

等用户补充设计方案后实施，建议至少包含：

- 单镜编辑：description / dialogue / narration / duration / shotType / cameraMovement。
- 增删、拆分、合并、排序；重生成整集时保留手动编辑和参考图（按稳定 shot id 或内容 hash 对齐）。
- 每镜详情：最终 prompt 预览、参考图来源（角色/集号/资产 id）、本集形象摘要、单镜生成按钮。
- 集级质量面板：镜数、时长分布、缺失形象角色、缺失参考图、阶段图缺失。
- "一键生成本集缺失阶段图"：只为本集出场角色生成 `characterId + 当前集` 的阶段图，避免全库批量烧钱。
- 参考图选择器按 `episodeNo` 排序/标记，本集阶段图置顶，终态静态图降权。

### Phase D（P2）：概念与资产生命周期

- 明确小说级「分镜板」和集级「分镜」的边界，或合并入口。
- `series:rebuild` 后同步清理/重建阶段图资产，避免 205 集的旧资产残留。
- 资产出图覆盖率纳入集级健康检查。

---

## 8. 需要用户确认的产品问题

1. 90s 单集的目标镜数：**9–12 镜**，还是按节奏分类型（对话戏 8–10、动作戏 12–15）？
2. 每镜允许几个角色/几张参考图？原生 provider 多数只吃 1 张，是否接受"每镜一张主参考图 + 其余仅进 prompt"？
3. 本集阶段图缺失时：自动生成（付费）还是只提示、由用户手动触发？
4. 原生视频生成是否要做"逐镜生成 + 拼接"，还是继续保留"整集 5s 代表片段"作为低成本预览？
5. 分镜模块优化以哪套为主：集级 `screenplay.shots`，还是小说级 `novel.storyboard`？是否合并？

---

## 9. 本轮未做

- 未改任何业务代码、未改数据、未提交。
- 未生成/删除任何资产图。
- 等用户补充分镜模块设计方案后，再按 Phase A → B → C 开层分支实施。
