import { z } from 'zod'

/**
 * 小说域写接口契约（/api/novels）。
 *
 * 约定：
 * - 请求体/查询参数在这里集中定义，路由用 validateBody / validateQuery 接入；
 * - 数值字段使用 `z.coerce.*`，兼容 query string 与表单里的数字字符串；
 * - 布尔字段接受 JSON 布尔与 'true'/'false'/'1'/'0'，避免 `z.coerce.boolean()`
 *   把字符串 'false' 误判为 true；
 * - 未知字段默认被 zod 剥离，但路由会与原始 req.body 合并后再交给 service，
 *   因此不会破坏现有调用方附带的额外字段。
 */

const providerName = z.string().trim().min(1).max(64)
const modelName = z.string().trim().min(1).max(128)
const boolToken = z.union([
  z.boolean(),
  z.literal(0),
  z.literal(1),
  z.enum(['0', '1', 'true', 'false']),
])
const boolish = boolToken.transform((value) => value === true || value === 1 || value === '1' || value === 'true')

const NOVEL_STAGES = ['source', 'characters', 'world', 'series', 'episodes', 'assets', 'compose']

/** 分季分集规划：POST /api/novels/:id/series/plan */
export const seriesPlanSchema = z.object({
  episodeSeconds: z.coerce.number().positive().max(3600).optional(),
  episodesPerSeason: z.coerce.number().int().positive().max(1000).optional(),
  charsPerSecond: z.coerce.number().positive().max(20).optional(),
  tolerance: z.coerce.number().min(0).max(120).optional(),
  maxChapters: z.coerce.number().int().positive().max(100000).optional(),
  useLLM: boolish.optional(),
  provider: providerName.optional(),
  model: modelName.optional(),
  force: boolish.optional(),
  forceSeasons: boolish.optional(),
  advanceTo: z.enum(NOVEL_STAGES).optional(),
})

/** 分集大纲读取：GET /api/novels/:id/episodes/:eid/outline */
export const episodeOutlineQuerySchema = z.object({
  force: boolish.optional(),
  useLLM: boolish.optional(),
  provider: providerName.optional(),
  model: modelName.optional(),
})

/** 分集大纲生成/重算：POST|PUT /api/novels/:id/episodes/:eid/outline */
export const episodeOutlineBodySchema = episodeOutlineQuerySchema

/** 单集成片：POST /api/novels/:id/episodes/:eid/compose */
export const episodeComposeSchema = z.object({
  seconds: z.coerce.number().positive().max(3600).optional(),
})

/** 单集剧本：POST /api/novels/:id/episodes/:eid/script */
export const episodeScriptSchema = z.object({
  provider: providerName.optional(),
  outlineProvider: providerName.optional(),
  stateProvider: providerName.optional(),
})

/** 单集资产（图/音/视频）：POST /api/novels/:id/episodes/:eid/assets */
export const episodeAssetsSchema = z.object({
  image: boolish.optional(),
  audio: boolish.optional(),
  video: boolish.optional(),
  voice: z.string().trim().min(1).max(128).optional(),
  duration: z.coerce.number().positive().max(3600).optional(),
  resolution: z.string().trim().min(1).max(32).optional(),
  aspectRatio: z.string().trim().min(1).max(16).optional(),
  videoTimeoutMs: z.coerce.number().int().positive().max(3600000).optional(),
  scriptProvider: providerName.optional(),
})

/** 按季批量生成：POST /api/novels/:id/seasons/:sid/bulk */
export const seasonBulkSchema = z.object({
  task: z.enum(['script', 'assets']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  concurrency: z.coerce.number().int().min(1).max(8).optional(),
  onlyMissing: boolish.optional(),
})

/** 按季批量出设定图：POST /api/novels/:id/seasons/:sid/assets/bulk-generate */
export const seasonAssetsBulkSchema = z.object({
  limit: z.coerce.number().int().min(1).max(12).optional(),
  concurrency: z.coerce.number().int().min(1).max(4).optional(),
})

/** 创建小说项目：POST /api/novels */
export const novelCreateSchema = z.object({
  title: z.string().trim().min(1, 'title 不能为空').max(200),
  author: z.string().trim().max(100).optional(),
  category: z.string().trim().max(64).optional(),
  sourceType: z.enum(['text', 'qishuxia-txt', 'qishuxia-chapters']).optional(),
  sourceRef: z.string().max(2048).optional(),
  style: z
    .object({
      scope: z.string().max(32).optional(),
      name: z.string().max(100).optional(),
      description: z.string().max(2000).optional(),
    })
    .optional(),
})

/** 设置全书风格：PUT /api/novels/:id/style */
export const novelStyleSchema = z.object({
  style: z
    .object({
      scope: z.string().max(32).optional(),
      name: z.string().max(100).optional(),
      description: z.string().max(2000).optional(),
    })
    .optional(),
  name: z.string().trim().max(100).optional(),
  description: z.string().max(2000).optional(),
})

// ===== 分镜与视频生成契约（设计文档 docs/plans/2026-10-23-storyboard-video-generation-design.md） =====
// Phase 1 只落契约与数据模型，不改生成行为；后端实现与路由接入由 feat/backend 负责。

/** 分镜质量边界（§5.5 质量条与 Phase 3 校验共用同一常量，避免数值漂移） */
export const NOVEL_SHOT_DURATION = { min: 6, max: 12 }
export const NOVEL_SCREENPLAY_SHOT_COUNT = { min: 8, max: 15 }
export const NOVEL_SCREENPLAY_TOTAL_SECONDS = { min: 85, max: 95 }

export const NOVEL_SHOT_TYPES = ['大远景', '远景', '全景', '中景', '近景', '特写']
export const NOVEL_CAMERA_MOVEMENTS = ['固定', '推', '拉', '摇', '移', '跟', '环绕', '升降']
export const NOVEL_SHOT_STATUSES = ['draft', 'ready', 'generating', 'completed', 'failed']
export const NOVEL_SHOT_REFERENCE_ROLES = ['character', 'clothing', 'equipment', 'scene', 'prop', 'other']
export const NOVEL_VIDEO_BACKENDS = ['mock', 'comfyui', 'film-service', 'seedance', 'seedance-remote']
export const NOVEL_VIDEO_ASPECT_RATIOS = ['9:16', '16:9']
export const KEYFRAME_PROVIDERS = ['auto', 'ark-seedream', 'comfyui', 'reference']

const resourceId = z.string().trim().min(1).max(128)
/**
 * 参考图 URL：兼容 /storage/... 相对路径、http(s) URL 与 base64 data URL。
 * base64 模式建议单张 ≤5MB（长边 ≤2048），上限只做防御性截断。
 */
const referenceUrl = z.string().trim().min(1).max(10_000_000)

/**
 * 视频规格：小说级 novels.payload.videoSpec，单集可覆盖 episode.payload.videoSpec（新项目默认 9:16）。
 * 解析优先级与尺寸换算统一走 src/services/videoSpec.js。
 */
export const videoSpecSchema = z.object({
  aspectRatio: z.enum(NOVEL_VIDEO_ASPECT_RATIOS).default('9:16'),
  resolution: z.string().trim().min(1).max(32).default('1080p'),
  fps: z.coerce.number().int().min(1).max(120).default(24),
})

/** PUT /api/novels/:id/video-spec：项目级画幅/分辨率（整体替换） */
export const novelVideoSpecSchema = z.object({
  aspectRatio: z.enum(NOVEL_VIDEO_ASPECT_RATIOS),
  resolution: z.string().trim().min(1).max(32).optional(),
  fps: z.coerce.number().int().min(1).max(120).optional(),
})

/**
 * PUT /api/novels/:id/episodes/:eid/video-spec：集级覆盖。
 * 显式传 `{ videoSpec: null }` 清除集级覆盖，回退到项目级。
 */
export const episodeVideoSpecSchema = z.object({
  aspectRatio: z.enum(NOVEL_VIDEO_ASPECT_RATIOS).optional(),
  resolution: z.string().trim().min(1).max(32).optional(),
  fps: z.coerce.number().int().min(1).max(120).optional(),
  videoSpec: z
    .union([
      z.object({
        aspectRatio: z.enum(NOVEL_VIDEO_ASPECT_RATIOS),
        resolution: z.string().trim().min(1).max(32).optional(),
        fps: z.coerce.number().int().min(1).max(120).optional(),
      }),
      z.null(),
    ])
    .optional(),
})

/** 分镜出场人物 */
export const shotCharacterSchema = z.object({
  characterId: z.string().trim().max(128).optional(),
  name: z.string().trim().min(1).max(200),
  role: z.enum(['foreground', 'background', 'voice', 'crowd']).optional(),
  appearanceNote: z.string().max(2000).optional(),
})

const shotReferenceFields = {
  url: referenceUrl,
  assetId: z.string().trim().max(128).optional(),
  role: z.enum(NOVEL_SHOT_REFERENCE_ROLES),
  name: z.string().trim().min(1).max(200),
  characterId: z.string().trim().max(128).optional(),
  episodeNo: z.coerce.number().int().positive().max(100000).optional(),
  sourceId: z.string().trim().max(256).optional(),
  primary: boolish.optional(),
  weight: z.coerce.number().min(0).max(10).optional(),
}

/** 结构化参考图（旧契约 referenceImages: string[] 保留一个发布周期） */
export const shotReferenceSchema = z.object({
  ...shotReferenceFields,
  source: z.enum(['auto', 'manual']).default('auto'),
})

const shotReferenceInputSchema = z.object({
  ...shotReferenceFields,
  source: z.enum(['auto', 'manual']).optional(),
})

/** 提示词四件套 + 英文运动/首帧提示词；source 决定重编译是否覆盖 */
export const shotPromptsSchema = z.object({
  seedance25: z.string().min(1).max(2000),
  seedance20: z.string().min(1).max(2000),
  negative: z.string().min(1).max(2000),
  motion: z.string().max(2000).optional(),
  keyframe: z.string().max(2000).optional(),
  compiledAt: z.string().max(64).optional(),
  source: z.enum(['auto', 'manual']).default('auto'),
})

/** 镜头级提示词覆盖；编译优先级高于 source=manual 的自动字段 */
export const shotPromptOverridesSchema = z.object({
  seedance25: z.string().min(1).max(2000).optional(),
  seedance20: z.string().min(1).max(2000).optional(),
  negative: z.string().min(1).max(2000).optional(),
  motion: z.string().max(2000).optional(),
  keyframe: z.string().max(2000).optional(),
})

export const shotAudioSchema = z.object({
  voice: z.string().max(2048).optional(),
  music: z.string().max(2048).optional(),
  sfx: z.string().max(2048).optional(),
})

export const shotContinuitySchema = z.object({
  prevShotId: z.string().trim().max(128).optional(),
  carryLastFrame: boolish.optional(),
  carryAppearance: boolish.optional(),
})

/** 单镜生成版本（形状对齐项目域 ShotVersion，补齐 provider/负面词/比例） */
export const shotVersionSchema = z.object({
  videoUrl: referenceUrl,
  versionIndex: z.coerce.number().int().min(0).max(1000).optional(),
  provider: z.string().trim().max(64).optional(),
  model: z.string().trim().max(128).optional(),
  prompt: z.string().max(5000).optional(),
  negativePrompt: z.string().max(2000).optional(),
  referenceUrls: z.array(referenceUrl).max(20).optional(),
  aspectRatio: z.string().trim().max(16).optional(),
  duration: z.coerce.number().positive().max(3600).optional(),
  status: z.enum(NOVEL_SHOT_STATUSES).optional(),
  createdAt: z.string().max(64).optional(),
  error: z.string().max(2000).optional(),
})

/** 最近一次生成信息（§1.1 lastGeneration） */
export const shotLastGenerationSchema = z.object({
  provider: z.string().trim().min(1).max(64),
  model: z.string().trim().min(1).max(128),
  prompt: z.string().min(1).max(5000),
  negativePrompt: z.string().max(2000).optional(),
  referenceUrls: z.array(referenceUrl).max(20).default([]),
  aspectRatio: z.string().trim().min(1).max(16),
  at: z.string().min(1).max(64),
  error: z.string().max(2000).optional(),
})

/** 分镜字段基础形状（宽松版：全部可选，用于旧数据读取/回填） */
const shotFieldShape = {
  id: resourceId.optional(),
  index: z.coerce.number().int().min(1).max(1000).optional(),
  startSeconds: z.coerce.number().min(0).optional(),
  endSeconds: z.coerce.number().min(0).optional(),
  duration: z.coerce.number().positive().max(3600).optional(),
  shotType: z.enum(NOVEL_SHOT_TYPES).optional(),
  cameraMovement: z.enum(NOVEL_CAMERA_MOVEMENTS).optional(),
  description: z.string().max(10000).optional(),
  characters: z.array(shotCharacterSchema).max(50).optional(),
  dialogue: z.string().max(10000).optional(),
  narration: z.string().max(10000).optional(),
  location: z.string().max(200).optional(),
  timeOfDay: z.string().max(64).optional(),
  emotion: z.string().max(200).optional(),
  props: z.array(z.string().max(200)).max(100).optional(),
  actionBeat: z.string().max(2000).optional(),
  note: z.string().max(5000).optional(),
  prompts: shotPromptsSchema.optional(),
  promptOverrides: shotPromptOverridesSchema.optional(),
  negativeHints: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  references: z.array(shotReferenceSchema).max(50).optional(),
  referenceImages: z.array(referenceUrl).max(50).optional(),
  audio: shotAudioSchema.optional(),
  transitionIn: z.string().max(64).optional(),
  transitionOut: z.string().max(64).optional(),
  continuity: shotContinuitySchema.optional(),
  status: z.enum(NOVEL_SHOT_STATUSES).optional(),
  locked: boolish.optional(),
  videoUrl: referenceUrl.nullable().optional(),
  keyframeUrl: referenceUrl.nullable().optional(),
  keyframeProvider: z.enum(KEYFRAME_PROVIDERS).optional(),
  keyframePrompt: z.string().max(5000).optional(),
  keyframeAt: z.string().max(64).optional(),
  versions: z.array(shotVersionSchema).max(100).optional(),
  lastGeneration: shotLastGenerationSchema.optional(),
}

/**
 * 旧数据兼容读取：字段全部可选、时长不设 6–12s 上限、未知字段保留。
 * 旧数据回填前（EP1 4×22s）也能通过，API 新旧字段并存一个发布周期。
 */
export const novelShotCompatSchema = z.object(shotFieldShape).passthrough()

/** 规范 NovelShot DTO（写接口）：index/description/duration 必填，单镜 6–12s */
export const novelShotSchema = z.object({
  ...shotFieldShape,
  index: z.coerce.number().int().min(1).max(1000),
  description: z.string().min(1).max(10000),
  duration: z.coerce.number().min(NOVEL_SHOT_DURATION.min).max(NOVEL_SHOT_DURATION.max),
})

/** 分镜集合边界：8–15 镜（Phase 3 validate 与前端质量条共用） */
export const novelShotListSchema = z
  .array(novelShotSchema)
  .min(NOVEL_SCREENPLAY_SHOT_COUNT.min)
  .max(NOVEL_SCREENPLAY_SHOT_COUNT.max)

/** GET /api/novels/:id/episodes/:eid/shots 路径参数（路由中 :id 为小说 id） */
export const episodeShotsParamsSchema = z.object({
  id: resourceId,
  eid: resourceId,
})

/** /api/novels/:id/episodes/:eid/shots/:shotId 路径参数 */
export const shotPathParamsSchema = z.object({
  id: resourceId,
  eid: resourceId,
  shotId: resourceId,
})

/** PUT /shots/:shotId/refs；既支持新 shotId，也兼容既有 :index 路由 */
export const shotReferencePathParamsSchema = z
  .object({
    id: resourceId,
    eid: resourceId,
    shotId: resourceId.optional(),
    index: z.coerce.number().int().min(1).max(1000).optional(),
  })
  .refine((value) => value.shotId !== undefined || value.index !== undefined, {
    message: 'shotId 或 index 至少提供一个',
    path: ['shotId'],
  })

/** PATCH /api/novels/:id/episodes/:eid/shots/:shotId：单镜内容编辑（§6.2） */
export const shotUpdateSchema = z.object({
  description: z.string().max(10000).optional(),
  dialogue: z.string().max(10000).optional(),
  narration: z.string().max(10000).optional(),
  duration: z.coerce.number().min(NOVEL_SHOT_DURATION.min).max(NOVEL_SHOT_DURATION.max).optional(),
  shotType: z.enum(NOVEL_SHOT_TYPES).optional(),
  cameraMovement: z.enum(NOVEL_CAMERA_MOVEMENTS).optional(),
  characters: z.array(shotCharacterSchema).max(50).optional(),
  note: z.string().max(5000).optional(),
  location: z.string().max(200).optional(),
  timeOfDay: z.string().max(64).optional(),
  emotion: z.string().max(200).optional(),
  props: z.array(z.string().max(200)).max(100).optional(),
  actionBeat: z.string().max(2000).optional(),
  locked: boolish.optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots：新增分镜（index 缺省追加到末尾，duration 缺省由 service 兜底 7.5s） */
export const shotCreateSchema = z.object({
  index: z.coerce.number().int().min(1).max(1000).optional(),
  duration: z.coerce.number().min(NOVEL_SHOT_DURATION.min).max(NOVEL_SHOT_DURATION.max).optional(),
  description: z.string().max(10000).optional(),
  dialogue: z.string().max(10000).optional(),
  narration: z.string().max(10000).optional(),
  shotType: z.enum(NOVEL_SHOT_TYPES).optional(),
  cameraMovement: z.enum(NOVEL_CAMERA_MOVEMENTS).optional(),
  characters: z.array(shotCharacterSchema).max(50).optional(),
  location: z.string().max(200).optional(),
  timeOfDay: z.string().max(64).optional(),
  emotion: z.string().max(200).optional(),
  props: z.array(z.string().max(200)).max(100).optional(),
  actionBeat: z.string().max(2000).optional(),
  note: z.string().max(5000).optional(),
})

/** PUT /api/novels/:id/episodes/:eid/shots/order：拖拽排序 */
export const shotOrderSchema = z.object({
  shotIds: z.array(resourceId).min(1).max(200),
})

/** POST /api/novels/:id/episodes/:eid/shots/:shotId/split：拆分（缺省中点拆分，由 service 兜底） */
export const shotSplitSchema = z.object({
  atSeconds: z.coerce.number().min(0.5).max(NOVEL_SHOT_DURATION.max).optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots/:shotId/merge：与下一镜合并 */
export const shotMergeSchema = z.object({
  withShotId: resourceId,
})

/** PUT /api/novels/:id/episodes/:eid/video-backend：集级视频后端选择 */
export const videoBackendUpdateSchema = z.object({
  backend: z.enum(NOVEL_VIDEO_BACKENDS),
  model: z.string().trim().min(1).max(128).optional(),
  fallback: z.enum(NOVEL_VIDEO_BACKENDS).optional(),
})

/** PUT /api/novels/:id/episodes/:eid/keyframe-provider：集级首帧生成方式 */
export const episodeKeyframeProviderSchema = z.object({
  provider: z.enum(KEYFRAME_PROVIDERS),
})

/** POST /api/novels/:id/episodes/:eid/shots/keyframes：批量生成缺失首帧 */
export const keyframeGenerateSchema = z.object({
  shotIds: z.array(resourceId).min(1).max(200).optional(),
  provider: z.enum(KEYFRAME_PROVIDERS).optional(),
  onlyMissing: boolish.optional(),
})

/** PUT /api/novels/:id/episodes/:eid/shots/:shotId/prompts：手动覆盖提示词 */
export const shotPromptsUpdateSchema = z.object({
  seedance25: z.string().min(1).max(2000).optional(),
  seedance20: z.string().min(1).max(2000).optional(),
  motion: z.string().max(2000).optional(),
  keyframe: z.string().max(2000).optional(),
  negative: z.string().min(1).max(2000).optional(),
  source: z.enum(['auto', 'manual']),
})

/** PUT /api/novels/:id/episodes/:eid/shots/:shotId/refs：手动/自动参考图更新 */
export const shotReferencesUpdateSchema = z
  .object({
    references: z.array(shotReferenceInputSchema).max(50).optional(),
    referenceImages: z.array(referenceUrl).max(50).optional(),
    source: z.enum(['auto', 'manual']).default('manual'),
  })
  .transform((value) => ({
    ...value,
    references: value.references?.map((reference) => ({
      ...reference,
      source: reference.source ?? value.source,
    })),
  }))

/** POST /api/novels/:id/episodes/:eid/shots/compile-prompts：批量重编译（只覆盖 source=auto） */
export const shotCompilePromptsSchema = z.object({
  shotIds: z.array(resourceId).min(1).max(200).optional(),
  force: boolish.optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots/resolve-refs：一键解析本集参考图 */
export const shotResolveRefsSchema = z.object({
  shotIds: z.array(resourceId).min(1).max(200).optional(),
  fallback: boolish.optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots/validate：校验（可选修复） */
export const shotValidateSchema = z.object({
  repair: boolish.optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots/:shotId/generate：单镜生成 */
export const shotGenerateSchema = z.object({
  backend: z.enum(NOVEL_VIDEO_BACKENDS).optional(),
  model: z.string().trim().min(1).max(128).optional(),
  aspectRatio: z.enum(NOVEL_VIDEO_ASPECT_RATIOS).optional(),
  resolution: z.string().trim().min(1).max(32).optional(),
  usePrevFrame: boolish.optional(),
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
})

/** POST /api/novels/:id/episodes/:eid/shots/generate-batch：批量生成 */
export const shotGenerateBatchSchema = z.object({
  backend: z.enum(NOVEL_VIDEO_BACKENDS).optional(),
  shotIds: z.array(resourceId).min(1).max(200).optional(),
  onlyMissing: boolish.optional(),
  concurrency: z.coerce.number().int().min(1).max(8).optional(),
})

/** GET /api/novels/:id/episodes/:eid/shots/:shotId/versions：无查询参数 */
export const shotVersionsQuerySchema = z.object({})

/** PUT /api/novels/:id/episodes/:eid/shots/:shotId/version：切换版本 */
export const shotVersionSelectSchema = z.object({
  versionIndex: z.coerce.number().int().min(0).max(1000),
})
