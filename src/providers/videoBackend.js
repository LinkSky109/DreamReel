/**
 * 视频后端抽象层（Phase 5）。
 *
 * 小说逐镜链路不再写死某一个 provider。后端按粒度分两类：
 *   - single-shot（Seedance / 直连 ComfyUI）：一次任务一个镜头，产物是单段 clip。
 *   - multi-shot-film（8189 film service）：一次任务 2–6 镜，产物是带调色/放大/质检的成片。
 *
 * 本文件定义：
 *   1. VideoBackend 接口（JSDoc，项目是 ESM JS，无运行时类型约束）
 *   2. 归一化请求/状态类型（JSDoc typedef）
 *   3. 共享工具：状态映射、4n+1 帧规则、参考图排序/裁剪、统一错误类型
 */

/**
 * @typedef {'single-shot'|'multi-shot-film'} VideoBackendKind
 */

/**
 * 后端能力元数据（前端/编排层据此裁剪参数、分组镜头）。
 *
 * @typedef {Object} VideoBackendCapabilities
 * @property {VideoBackendKind} kind            单镜后端 或 2–6 镜成片后端
 * @property {number} referenceImages          参考图上限（0 / 1 / N）
 * @property {boolean} negativePrompt          是否支持负面提示词参数
 * @property {string[]} aspectRatios           支持的画面比例（'16:9' / '9:16' ...）
 * @property {{min:number,max:number}} duration 时长上下限（秒）
 * @property {'any'|'4n+1'} [frameRule]        帧数规则（film service 要求 4n+1）
 * @property {number} maxShotsPerJob           单个任务最多镜头数（single-shot=1）
 * @property {boolean} audio                   是否支持音频注入
 * @property {'clip'|'film'} output            产物形态：单段片段 或 整段成片
 * @property {boolean} async                   是否异步任务（提交→轮询→取产物）
 */

/**
 * @typedef {Object} NormalizedShotReference
 * @property {string} url
 * @property {'character'|'clothing'|'equipment'|'scene'|'prop'|'other'} role
 * @property {boolean} [primary]
 */

/**
 * @typedef {Object} NormalizedShotRequest
 * @property {string} shotId
 * @property {number} index
 * @property {number} duration               秒（6–12s 叙事单位；film service 会拆 2–5s take）
 * @property {number} [frames]               film service：4n+1
 * @property {string|null} [keyframeUrl]     首帧（film service 必填；/storage/、本地路径或 data URL）
 * @property {Array<NormalizedShotReference|string>} referenceImages
 * @property {Object} prompts
 * @property {string} [prompts.seedance25]
 * @property {string} [prompts.seedance20]
 * @property {string} [prompts.motion]       英文运动提示词（film service / ComfyUI）
 * @property {string} [prompts.keyframe]     英文首帧提示词
 * @property {string} [prompts.negative]
 * @property {string} aspectRatio
 * @property {string} resolution             '480p' | '720p' | '1080p'
 * @property {number} [seed]
 */

/**
 * @typedef {Object} NormalizedVideoRequest
 * @property {string} backend                 VideoBackendId
 * @property {string|null} [model]
 * @property {{novelId:string, episodeId:string, episodeNo:number}} episode
 * @property {NormalizedShotRequest[]} shots
 * @property {{userId?:string, projectId?:string, name?:string}} [metadata]
 * @property {string} [orientation]          film service：'landscape' | 'portrait'
 * @property {string} [quality]              film service：'standard' | 'high'
 * @property {number} [deliverHeight]        film service：720 | 1080
 */

/**
 * 归一化任务状态（所有后端统一输出）。
 *
 * @typedef {Object} VideoJobStatus
 * @property {string} state  queued | generating | postprocessing | completed | completed_with_warning | failed | cancelled
 * @property {string|null} [stage]
 * @property {string|null} [videoUrl]
 * @property {string|null} [error]
 * @property {Object} [raw]  后端原始状态，便于排障
 */

/**
 * 视频后端接口（每个 provider 以「能力 + 提交/轮询/取产物/取消」四件套接入）。
 *
 * @typedef {Object} VideoBackend
 * @property {string} id
 * @property {function(): VideoBackendCapabilities} capabilities
 * @property {function(NormalizedVideoRequest): Promise<{remoteId:string, state:string}>} submit
 * @property {function(string): Promise<VideoJobStatus>} poll
 * @property {function(string, {outputPath?:string}?): Promise<{filePath:string}>} fetch
 * @property {function(string): Promise<void>} cancel
 * @property {function(): boolean} isConfigured
 */

export const VIDEO_JOB_STATES = {
  QUEUED: 'queued',
  GENERATING: 'generating',
  POSTPROCESSING: 'postprocessing',
  COMPLETED: 'completed',
  COMPLETED_WITH_WARNING: 'completed_with_warning',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
}

const TERMINAL_STATES = new Set([
  VIDEO_JOB_STATES.COMPLETED,
  VIDEO_JOB_STATES.COMPLETED_WITH_WARNING,
  VIDEO_JOB_STATES.FAILED,
  VIDEO_JOB_STATES.CANCELLED,
])

export function isTerminalVideoJobState(state) {
  return TERMINAL_STATES.has(state)
}

/**
 * 统一后端错误：`code` 给调用方机器判断，`message` 给人看。
 */
export class VideoBackendError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'VideoBackendError'
    this.code = code
    this.details = details
  }
}

/**
 * 8189 film service 状态 → 内部归一化状态。
 *
 * | Film state/stage          | 内部状态                   |
 * |---------------------------|---------------------------|
 * | running/starting、preflight、ramps | queued           |
 * | running/generating        | generating                |
 * | running/finishing、qa     | postprocessing            |
 * | done + qa_ok=true         | completed                 |
 * | done + qa_ok=false        | completed_with_warning    |
 * | failed / cancelled        | failed / cancelled        |
 *
 * @param {{state?:string, stage?:string, qa_ok?:boolean, error?:string|null}} raw
 * @returns {VideoJobStatus}
 */
export function normalizeVideoJobState(raw = {}) {
  const { state, stage, qa_ok: qaOk, error = null, videoUrl = null } = raw
  let normalized = VIDEO_JOB_STATES.QUEUED
  if (state === 'done') {
    normalized = qaOk === false ? VIDEO_JOB_STATES.COMPLETED_WITH_WARNING : VIDEO_JOB_STATES.COMPLETED
  } else if (state === 'failed') {
    normalized = VIDEO_JOB_STATES.FAILED
  } else if (state === 'cancelled' || state === 'canceled') {
    normalized = VIDEO_JOB_STATES.CANCELLED
  } else if (state === 'running') {
    if (stage === 'generating') normalized = VIDEO_JOB_STATES.GENERATING
    else if (stage === 'finishing' || stage === 'qa') normalized = VIDEO_JOB_STATES.POSTPROCESSING
    else normalized = VIDEO_JOB_STATES.QUEUED
  } else if (state === 'queued' || state === 'pending') {
    normalized = VIDEO_JOB_STATES.QUEUED
  } else if (state === 'succeeded' || state === 'success') {
    normalized = VIDEO_JOB_STATES.COMPLETED
  } else if (state === 'generating' || state === 'running_generating') {
    normalized = VIDEO_JOB_STATES.GENERATING
  }
  return { state: normalized, stage: stage ?? null, videoUrl, error, raw }
}

/**
 * film service 帧数规则：4n+1（33 / 49 / 81 / 121 …）。
 */
export function isFrames4n1(frames) {
  return Number.isInteger(frames) && frames >= 5 && (frames - 1) % 4 === 0
}

/**
 * 时长 → 帧数（@fps），圆整到最近的 4n+1 并夹在 [min, max]。
 * @param {number} duration 秒
 * @param {{fps?:number, min?:number, max?:number}} [opts] max 缺省不封顶（让调用方显式校验/拆 take）
 * @returns {number}
 */
export function durationToFrames(duration, { fps = 24, min = 9, max = Number.POSITIVE_INFINITY } = {}) {
  const seconds = Math.max(0, Number(duration) || 0)
  const raw = Math.round(seconds * fps)
  const aligned = 4 * Math.round((raw - 1) / 4) + 1
  return Math.min(max, Math.max(min, aligned))
}

const ROLE_ORDER = { character: 0, scene: 1, prop: 2 }

/**
 * 参考图排序：角色阶段图 → 场景 → 道具；同角色内 primary 优先。
 * 返回元素保持原类型（字符串原样，对象补 role/primary 默认值）。
 * @param {Array<NormalizedShotReference|string>} refs
 * @returns {Array<NormalizedShotReference|string>}
 */
export function orderReferenceImages(refs) {
  const list = (Array.isArray(refs) ? refs : []).map((ref, i) => {
    if (typeof ref === 'string') {
      return { item: ref, roleScore: 3, primaryScore: 0, i }
    }
    const item = { ...ref, role: ref?.role || 'other', primary: !!ref?.primary }
    return { item, roleScore: ROLE_ORDER[item.role] ?? 3, primaryScore: item.primary ? 1 : 0, i }
  })
  list.sort((a, b) => a.roleScore - b.roleScore || b.primaryScore - a.primaryScore || a.i - b.i)
  return list.map((x) => x.item)
}

/**
 * 按能力上限裁剪参考图。
 * @param {Array<NormalizedShotReference|string>} refs
 * @param {number} max
 * @returns {Array<NormalizedShotReference|string>}
 */
export function clipReferenceImages(refs, max) {
  const list = Array.isArray(refs) ? refs : []
  if (!Number.isFinite(max) || max <= 0) return list
  return list.slice(0, Math.max(1, Math.floor(max)))
}

export default {
  VIDEO_JOB_STATES,
  VideoBackendError,
  normalizeVideoJobState,
  isTerminalVideoJobState,
  isFrames4n1,
  durationToFrames,
  orderReferenceImages,
  clipReferenceImages,
}
