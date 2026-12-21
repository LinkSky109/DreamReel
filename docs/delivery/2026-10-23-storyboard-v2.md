# 分镜 v2 与视频后端抽象 · 交付报告（2026-10-23）

> 设计：`docs/plans/2026-10-23-storyboard-video-generation-design.md`
> 审计：`docs/delivery/2026-10-23-novel-theater-pipeline-audit.md`
> 状态：**第一批已合入 main，`npm run check` 通过；进入联调与补全**

## 1. 结论

本轮把小说剧场从「分镜只有 4 个字段、参考图挂错、视频只出 5s 单段」推进到：

- 分镜 v2 契约与数据模型（17 个端点、`references/prompts/videoSpec/videoBackend`）；
- 提示词编译器（Seedance 2.5/2.0/负面 + 英文 motion/keyframe）；
- 本集参考图解析（阶段图优先、manual/auto 合并、不再默认塞主导图）；
- 8–15 镜 / 6–12s / 85–95s 校验与修复；
- 分镜工作台前端（表格 + 检查器 + 质量条 + 批量操作）；
- 视频后端抽象（Seedance 直连/远程网关、8189 film service、ComfyUI/Mock 适配）；
- 分镜编辑/编译/解析/校验/生成路由接入。

## 2. 分层合并

| 层 | 分支 | 合并提交 | 核心文件 |
|---|---|---|---|
| 契约 | `feat/contracts-storyboard-v2` | `3ad7194` | `src/contracts/novels.js`、`web/src/domain/types.ts`、`scripts/backfill-novel-shot-fields.js` |
| LLM/管线 | `feat/llm-storyboard-pipeline` | `c6de864` | `shotPromptCompiler.js`、`shotReferenceResolver.js`、`shotValidator.js` |
| 视频后端 | `feat/backend-video-backends` | `d9d1310` | `videoBackend.js`、`filmServiceProvider.js`、`seedanceVideoProvider.js`、`novelShotVideoService.js` |
| 前端 | `feat/frontend-storyboard-workspace` | `c03d79d` | `web/src/features/novel/storyboard/*` |
| 路由 | main 直接接入 | 见 HEAD | `src/services/novelShotService.js`、`src/routes/novels.js`、`src/routes/video.js` |

## 3. 关键设计落点

### 3.1 分镜 DTO

- `id/index/startSeconds/endSeconds/duration(6–12)`；
- `shotType/cameraMovement/description/characters/dialogue/narration/location/timeOfDay/emotion/props/actionBeat/note`；
- `prompts{seedance25,seedance20,negative,motion?,keyframe?,source,compiledAt}` + `promptOverrides` + `negativeHints`；
- `references[{url,role,name,characterId,episodeNo,sourceId,primary,source}]`，`referenceImages` 保留一个发布周期；
- `videoSpec{aspectRatio,resolution,fps}` 与 `videoBackend`。

### 3.2 参考图解析

- 角色优先 `characterId + episodeNo <= 当前集` 的最近阶段图；
- 兼容旧 `sourceId=cid:epN`；
- 无阶段图回退静态角色图；仍无则 `missing`；
- `manual` 参考图保留，`auto` 与 `manual` 按 URL 合并；
- `dominantFallback` 默认关闭。

### 3.3 提示词编译

- Seedance 2.5：中文自然语言长句；
- Seedance 2.0：中文关键词短句；
- 负面：风格预设 + 镜头级追加，不进正向；
- motion/keyframe：英文；中文 `actionBeat` 不再拼进英文；
- 手动覆盖优先级：`promptOverrides > prompts(source=manual) > 自动编译`。

### 3.4 分镜校验

- `minCount=ceil(85/12)=8`，`maxCount=floor(95/6)=15`；
- 单镜 6–12s，总时长 85–95s；
- 超长拆镜、不足拆最长、过多合并最短；拆分后 shot id 唯一。

### 3.5 视频后端

| 后端 | 粒度 | 关键能力 |
|---|---|---|
| `seedance` | 单镜 | base64 参考图、多图、负面词、6–30s（2.5）/≤15s（2.0） |
| `seedance-remote` | 单镜 | 网关持有 ARK key，统一出网/计费 |
| `film-service` | 2–6 take/任务 | 首帧 + 英文 motion + 4n+1；6–12s 先拆 2–5s take；返回带调色/放大/质检成片 |
| `comfyui` / `mock` | 单镜 | 旧 provider 适配统一能力接口 |

## 4. 验证证据

| 命令 | 结果 |
|---|---|
| `npm run check` | exit 0；后端 **1050**（1048 pass / 2 skip）；前端 **169** |
| 覆盖率 | statements 51.13 / branches 47.08 / functions 37.42 / lines 52.39 |
| `npm run check:api` | 后端 361 端点；前端死链 **0** |
| `npm run check:docs` | 文档缺失 0 |
| 分支目标测试 | 契约 27、管线 36、视频后端 41、前端全量 169 |
| `npm run build:web` | exit 0；`check:web-build` OK（4 个 hashed 资源，入口唯一） |
| `npm run test:e2e` | 1 passed（登录 → 新建项目 → 编辑器保存重开 → 小说详情） |
| `git diff --check` | 通过 |

## 5. 未完成 / 风险

1. **关键帧生成未接**：film service 需要每镜首帧；当前只有参考图列表，没有「角色阶段图 + 场景 → 首帧」合成。建议接 ARK Seedream/SeedEdit 或本地 SDXL+IPAdapter。
2. **逐镜生成未持久化**：`generateShot/generateBatch` 目前 `setImmediate` 后台跑，服务重启丢失；需落 `video_jobs`（scope=novel）并加 worker。
3. **真机联调未做**：Seedance base64、8189 film service 的 token/白名单/超时/下载尚未在真实网络验证。
4. **回填未 apply**：`backfill-novel-shot-fields.js` 仅 dry-run；需先备份再对《殖装》执行。
5. **前端新 API 依赖后端**：`/video/backends` 等已接入，但真实数据/错误态仍需联调。
6. **E2E 未覆盖新工作台**：需要补 新建/编辑/解析参考图/编译/生成 的 Playwright 流程。

## 6. 回滚

- 代码：按合并逆序 revert `c03d79d`、`d9d1310`、`c6de864`、`3ad7194`。
- 数据：本轮无迁移、无 schema 变更；回填脚本只增字段，回滚可恢复 `episodes.screenplay` 备份。
- 开关：`VIDEO_BACKEND`/`VIDEO_BACKEND_CHAIN` 可回退到 `mock` 或原 provider；前端路由 `/novel/:id/shots/:eid` 仍保留。

## 7. 下一步

1. 关键帧生成服务（ARK Seedream / 本地 IPAdapter / 合成）。
2. `video_jobs` novel scope + worker + 重试/取消/恢复。
3. ARK base64 / 8189 film service 真机联调。
4. 回填 apply + 《殖装》EP1/EP2 验收。
5. Playwright 覆盖分镜工作台核心闭环。
