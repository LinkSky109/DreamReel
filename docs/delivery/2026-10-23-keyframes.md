# 首帧生成（Keyframe）交付报告（2026-10-23）

> 设计：`docs/plans/2026-10-23-storyboard-video-generation-design.md` §5.8.1
> 状态：**已合入 main，`npm run check` / build / E2E 通过**

## 1. 结论

分镜 v2 现在具备「每镜首帧」能力，film-service 不再缺输入：

- **ARK Seedream/SeedEdit**：云端多参考图融合（1–14 张），base64 直传，无公网域名可用。
- **ComfyUI SDXL + IPAdapter**：本地/内网 8188，上传参考图 → API workflow → 下载首帧。
- **参考图直出**：不生成，复制该镜主参考图，离线/兜底。
- **选择位置**：分镜工作台顶栏「首帧生成」下拉框；镜头检查器「生成」Tab 有单镜「生成首帧」。

## 2. 后端

| 文件 | 作用 |
|---|---|
| `src/providers/arkSeedreamProvider.js` | ARK `POST /images/generations`，多图 base64、b64_json 下载 |
| `src/providers/comfyuiImageProvider.js` | ComfyUI `/upload/image` → `/prompt` → `/history` → `/view`；注入提示词/尺寸/IPAdapter |
| `src/providers/referenceKeyframeProvider.js` | 主参考图复制为首帧 |
| `src/providers/keyframeProviderFactory.js` | 注册/解析/默认 provider |
| `src/services/keyframeService.js` | 批量/单镜生成、参考图解析、首帧尺寸/画幅校验、写回 shot |
| `src/utils/imageSize.js` | PNG/JPEG/WebP 尺寸读取（无第三方依赖） |
| `src/config/comfyuiWorkflows/sdxl_ipadapter_keyframe.json` | SDXL + IPAdapter 默认 API workflow |

接口：

- `GET /api/video/keyframe-backends`
- `PUT /api/novels/:id/episodes/:eid/keyframe-provider`
- `POST /api/novels/:id/episodes/:eid/shots/keyframes`
- `POST /api/novels/:id/episodes/:eid/shots/:shotId/keyframe`

配置：

```bash
KEYFRAME_PROVIDER=auto            # auto | ark-seedream | comfyui | reference
ARK_API_KEY=                      # 未填回退 SEEDANCE_API_KEY
ARK_IMAGE_MODEL=doubao-seedream-4-0-250828
COMFYUI_KEYFRAME_BASE_URL=        # 未填回退 COMFYUI_BASE_URL
COMFYUI_KEYFRAME_WORKFLOW=src/config/comfyuiWorkflows/sdxl_ipadapter_keyframe.json
COMFYUI_KEYFRAME_CHECKPOINT=sd_xl_base_1.0.safetensors
```

## 3. 前端

- `StoryboardHeader` 新增「首帧生成」下拉框 + 「生成缺失首帧」按钮，与「视频后端」并列。
- `GenerateTab` 新增首帧预览、provider 显示、单镜「生成首帧」。
- 首帧字段进入 `NovelShot`：`keyframeUrl/keyframeProvider/keyframePrompt/keyframeAt`。
- 选择写入集级 `episode.keyframeProvider`，刷新后保持。

## 4. 验证

| 命令 | 结果 |
|---|---|
| `node --test tests/keyframeProviders.test.js tests/keyframeValidation.test.js tests/novelStoryboardContracts.test.js` | 39 passed |
| `npm run check` | exit 0；后端 **1062**（1060 pass / 2 skip）；前端 **170** |
| 覆盖率 | 51.29 / 47.1 / 37.75 / 52.52 |
| `check:api` | 前端死链 0；后端 365 端点 |
| `npm run build:web` + `check:web-build` | 通过 |
| `npm run test:e2e` | 1 passed |

## 5. 已知限制

1. **未真机联调**：ARK 与 ComfyUI 只用假 HTTP 服务验证；需要配置真实 key/内网后跑一条。
2. **ComfyUI 模板可能需要适配**：默认 workflow 依赖 `ComfyUI_IPAdapter_plus` 节点版本与 checkpoint 名称；如节点 schema 不同，替换 `COMFYUI_KEYFRAME_WORKFLOW` 为推理机已验证的 `keyframe_sdxl_ipadapter_API.json`。
3. **SeedEdit 3.0 独立签名接口未接**：当前用 Seedream 的 `image[]` 完成单图/多图编辑；若必须走 `visual.volcengineapi.com` 的 SeedEdit 3.0，需要 Volc AK/SK 签名。
4. **首帧生成是同步 HTTP**：单张约 10–60s；批量会串行，长任务建议后续并入 job。
5. **QA 只查尺寸/画幅/文件大小**：黑边、模糊柱、重复帧、文字检测尚未移植。
6. **ARK 参考图未压缩**：只做 10MB 上限校验，大图需先压缩。

## 6. 下一步

1. 逐镜 job 持久化（keyframe + video 都入队）。
2. ARK / 8189 / ComfyUI 真机联调。
3. 移植 `check_keyframes.py` 的黑边/模糊柱/aHash 检查。
4. 回填 apply + 《殖装》EP1/EP2 验收。
5. Playwright 覆盖「解析参考图 → 生成首帧 → 逐镜生成 → 成片」。
