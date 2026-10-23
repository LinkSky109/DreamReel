import path from 'path'
import fs from 'fs'
import config from '../config/index.js'
import {
  VIDEO_JOB_STATES,
  VideoBackendError,
  isTerminalVideoJobState,
  durationToFrames,
} from '../providers/videoBackend.js'
import { getVideoBackend } from '../providers/videoProviderFactory.js'

/**
 * 小说逐镜视频编排服务（Phase 5 骨架）。
 *
 * 职责：
 *   1. 把 episode.screenplay.shots 按后端能力分组：
 *      - single-shot（seedance / seedance-remote）：逐镜一个任务
 *      - multi-shot-film（film service）：先拆生成 take，再以 2–6 take/任务分组
 *   2. 把分组编译成归一化请求（buildFilmJobRequest）
 *   3. 编排 提交 → 轮询 → 下载/取消，回写 storage/videos/novels/<novelId>/films/
 *
 * 本服务不接 routes，后端通过 backendResolver 注入（默认走 videoProviderFactory 注册表），
 * 便于单测用假后端替换。
 *
 * film service 单拍上限 121 帧（≈5.04s）：6–12s 叙事镜头先用 splitShotIntoTakes 拆成
 * 2–3 个 2–5s take（保留 shotId + takeIndex），再按 take 组成 2–6 项/任务。
 */

/**
 * 把 take 列表拆成 2–6 项/任务的 film job 段（保序、每段都满足 [min, max]）。
 * @param {Array} shots
 * @param {number} maxShots
 * @param {number} minShots
 * @returns {Array<Array>}
 */
export function splitIntoFilmJobs(shots, maxShots = 6, minShots = 2) {
  const list = Array.isArray(shots) ? shots : []
  if (!list.length) return []
  if (list.length < minShots) {
    throw new VideoBackendError(
      'invalid_shot_count',
      `film service 至少 ${minShots} 个 take/任务，当前只有 ${list.length} 个（长镜头需拆 take）`
    )
  }
  if (list.length <= maxShots) return [list]
  const groupCount = Math.ceil(list.length / maxShots)
  const base = Math.floor(list.length / groupCount)
  const remainder = list.length % groupCount
  const groups = []
  let cursor = 0
  for (let g = 0; g < groupCount; g++) {
    const size = base + (g < remainder ? 1 : 0)
    groups.push(list.slice(cursor, cursor + size))
    cursor += size
  }
  return groups
}

/**
 * 把一个 6–12s 叙事镜头拆成 2–5s 的生成 take（film service 用）。
 *
 * - take 时长按镜头时长均分，最后一段吸收舍入误差 → 总时长严格守恒
 * - 每段 frames = 最近 4n+1；再按总帧数目标做 ±4 微调，使总帧误差 ≤2
 * - 保留原 shotId，并补 takeIndex（1-based）与唯一 id
 * - 可选 shot.takeKeyframes[i] 覆盖该 take 的首帧（用于上一 take 尾帧续接）
 *
 * @param {Object} shot
 * @param {{maxSeconds?:number, fps?:number, minFrames?:number, maxFrames?:number}} [opts]
 * @returns {Array<Object>}
 */
export function splitShotIntoTakes(
  shot = {},
  { maxSeconds = 5, fps = 24, minFrames = 9, maxFrames = 121 } = {}
) {
  const totalDuration = Math.max(0, Number(shot.duration) || 0)
  const count = totalDuration > maxSeconds ? Math.ceil(totalDuration / maxSeconds) : 1
  const base = totalDuration / count
  const durations = []
  let used = 0
  for (let i = 0; i < count; i++) {
    const d =
      i === count - 1
        ? Math.max(0, Math.round((totalDuration - used) * 1000) / 1000)
        : Math.round(base * 1000) / 1000
    durations.push(d)
    used += d
  }

  const sourceId = shot.shotId || shot.id || null
  const takes = durations.map((duration, i) => ({
    ...shot,
    id: `${sourceId || 'shot'}-take${i + 1}`,
    shotId: sourceId,
    takeIndex: i + 1,
    duration,
    frames: durationToFrames(duration, { fps, min: minFrames }),
    keyframeUrl:
      (Array.isArray(shot.takeKeyframes) && shot.takeKeyframes[i]) || shot.keyframeUrl || null,
    seed: shot.seed === undefined ? undefined : Number(shot.seed) + i,
  }))

  // 总帧数尽量守恒：每段都是 4n+1，因此只能以 4 的倍数调整，残差 ≤2
  const targetFrames = Math.round(totalDuration * fps)
  let total = takes.reduce((sum, t) => sum + t.frames, 0)
  const adjust = (delta, canAdjust) => {
    for (const take of [...takes].reverse()) {
      if (canAdjust(take)) {
        take.frames += delta
        total += delta
        return true
      }
    }
    return false
  }
  while (total - targetFrames > 2) {
    if (!adjust(-4, (t) => t.frames - 4 >= minFrames)) break
  }
  while (targetFrames - total > 2) {
    if (!adjust(4, (t) => t.frames + 4 <= maxFrames)) break
  }
  return takes
}

/**
 * 按后端能力分组分镜。
 * @param {Array} shots
 * @param {import('../providers/videoBackend.js').VideoBackendCapabilities} capabilities
 * @returns {Array<{shots: Array}>}
 */
export function groupShots(shots, capabilities = {}) {
  const list = Array.isArray(shots) ? shots : []
  if (!list.length) return []
  if (capabilities.kind === 'multi-shot-film') {
    // 先拆 take，再按 2–6 项/任务分组（一个 film job 的 shots[] 实际是 take 列表）
    const takes = list.flatMap((shot) => (shot.takeIndex ? [shot] : splitShotIntoTakes(shot)))
    const groups = splitIntoFilmJobs(takes, capabilities.maxShotsPerJob || 6, 2)
    return groups.map((g) => ({ shots: g }))
  }
  // single-shot：逐镜一个任务
  return list.map((shot) => ({ shots: [shot] }))
}

function normalizeReference(ref) {
  if (typeof ref === 'string') return { url: ref, role: 'other', primary: false }
  return { url: ref?.url || null, role: ref?.role || 'other', primary: !!ref?.primary }
}

/**
 * 把一组分镜 + 集上下文编译成归一化请求（后端无关；film service 消费其 keyframe/frames/motion）。
 *
 * @param {Object} episode { id, novelId, episodeNo, payload?.videoSpec?, screenplay.shots }
 * @param {Array} shots
 * @param {import('../providers/videoBackend.js').VideoBackend} backend
 * @param {number} partIndex 1-based
 * @returns {import('../providers/videoBackend.js').NormalizedVideoRequest}
 */
export function buildFilmJobRequest(episode, shots, backend, partIndex) {
  const caps = backend.capabilities()
  const videoSpec = episode.payload?.videoSpec || episode.videoSpec || {}
  const isFilm = caps.kind === 'multi-shot-film'
  // film-service 以 take 为单位；直接调用方可能传未拆分的叙事镜头
  const sourceShots = isFilm
    ? (Array.isArray(shots) ? shots : []).flatMap((shot) =>
        shot.takeIndex ? [shot] : splitShotIntoTakes(shot)
      )
    : Array.isArray(shots)
      ? shots
      : []
  const req = {
    backend: backend.id,
    model: videoSpec.backendModel || videoSpec.model || episode.videoBackendModel || null,
    episode: { novelId: episode.novelId, episodeId: episode.id, episodeNo: episode.episodeNo },
    metadata: { name: `ep${episode.episodeNo}-part${partIndex}`, userId: episode.userId || null },
    shots: sourceShots.map((shot, i) => {
      const refs = (shot.referenceImages || shot.references || []).map(normalizeReference)
      const primary = refs.find((r) => r.primary) || refs[0] || null
      const prompts = shot.prompts || {}
      const motion = String(prompts.motion || '').trim()
      // film service 只吃英文运动提示词；绝不回退中文画面描述
      if (isFilm && !motion) {
        throw new VideoBackendError(
          'missing_motion_prompt',
          `镜头 ${shot.shotId || shot.index || i + 1} 缺英文 motion prompt（film service 不接受中文 description 回退）`
        )
      }
      return {
        shotId: shot.shotId || shot.id || `${episode.id}-s${shot.index ?? i + 1}`,
        takeIndex: shot.takeIndex,
        index: shot.index ?? i + 1,
        duration: shot.duration ?? 5,
        frames:
          shot.frames ??
          (caps.frameRule === '4n+1' ? durationToFrames(shot.duration ?? 5) : undefined),
        keyframeUrl: shot.keyframeUrl || primary?.url || null,
        referenceImages: refs,
        prompts: {
          seedance25: prompts.seedance25 || (isFilm ? null : shot.description) || '',
          seedance20: prompts.seedance20 || (isFilm ? null : shot.description) || '',
          motion: motion || (isFilm ? '' : shot.description || ''),
          keyframe: prompts.keyframe || null,
          negative: prompts.negative || null,
        },
        aspectRatio: shot.aspectRatio || videoSpec.aspectRatio || '9:16',
        resolution: shot.resolution || videoSpec.resolution || '720p',
        seed: shot.seed,
      }
    }),
    orientation: videoSpec.orientation || undefined,
    quality: videoSpec.quality || 'standard',
    deliverHeight: videoSpec.deliverHeight || undefined,
  }
  return req
}

/**
 * 创建小说逐镜视频服务。
 *
 * @param {{
 *   backendResolver?: (id:string)=>import('../providers/videoBackend.js').VideoBackend,
 *   defaultBackendId?: ()=>string,
 *   storagePath?: string,
 *   sleep?: (ms:number)=>Promise<void>,
 * }} [deps] 全部可注入，便于单测
 */
export function createNovelShotVideoService({
  backendResolver = getVideoBackend,
  defaultBackendId = () => config.video.backend || 'seedance-remote',
  storagePath = config.storage.path,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  function resolveBackend(backendId) {
    const backend = backendResolver(backendId)
    if (!backend) {
      throw new VideoBackendError('unknown_backend', `视频后端不可用: ${backendId}`)
    }
    return backend
  }

  /**
   * 运行一整集的逐镜生成：分组 → 逐组提交 → 轮询 → 下载（或取消）。
   *
   * @param {Object} episode
   * @param {{
   *   backendId?: string,
   *   isCancelled?: ()=>boolean,
   *   onProgress?: (event:{part:number, remoteId:string|null, state:string, shots:number})=>void,
   *   onError?: (error:Error, entry:Object)=>void,
   *   pollIntervalMs?: number,
   *   outputPathFor?: (part:number)=>string,
   * }} [opts]
   * @returns {Promise<{backendId:string, groups:Array, succeeded:number, failed:number, total:number}>}
   */
  async function runEpisode(episode, opts = {}) {
    const backendId =
      opts.backendId || episode.payload?.videoBackend || episode.videoBackend || defaultBackendId()
    const backend = resolveBackend(backendId)
    const caps = backend.capabilities()
    const shots = Array.isArray(episode.screenplay?.shots) ? episode.screenplay.shots : []
    const groups = groupShots(shots, caps)
    const outputBase = path.join(storagePath, 'videos', 'novels', episode.novelId, 'films')

    const results = []
    let succeeded = 0
    for (let g = 0; g < groups.length; g++) {
      const entry = {
        part: g + 1,
        backend: backendId,
        shots: groups[g].shots.map((s) => s.id || s.index),
        remoteId: null,
        state: VIDEO_JOB_STATES.QUEUED,
        outputPath: null,
        error: null,
      }
      try {
        if (opts.isCancelled?.()) {
          entry.state = VIDEO_JOB_STATES.CANCELLED
          results.push(entry)
          continue
        }
        const req = buildFilmJobRequest(episode, groups[g].shots, backend, g + 1)
        const { remoteId } = await backend.submit(req)
        entry.remoteId = remoteId

        let status = { state: VIDEO_JOB_STATES.QUEUED, error: null }
        for (;;) {
          if (opts.isCancelled?.()) {
            await backend.cancel(remoteId).catch(() => {})
            entry.state = VIDEO_JOB_STATES.CANCELLED
            break
          }
          status = await backend.poll(remoteId)
          entry.state = status.state
          opts.onProgress?.({
            part: g + 1,
            remoteId,
            state: status.state,
            shots: groups[g].shots.length,
          })
          if (isTerminalVideoJobState(status.state)) break
          await sleep(opts.pollIntervalMs ?? 5000)
        }

        if (
          entry.state === VIDEO_JOB_STATES.COMPLETED ||
          entry.state === VIDEO_JOB_STATES.COMPLETED_WITH_WARNING
        ) {
          const outputPath =
            opts.outputPathFor?.(g + 1) ||
            path.join(outputBase, `ep${episode.episodeNo}-part${g + 1}.mp4`)
          fs.mkdirSync(path.dirname(outputPath), { recursive: true })
          const fetched = await backend.fetch(remoteId, { outputPath })
          entry.outputPath = fetched.filePath
          succeeded += 1
        } else if (entry.state === VIDEO_JOB_STATES.FAILED) {
          entry.error = status.error || '后端任务失败'
        }
      } catch (error) {
        entry.state = VIDEO_JOB_STATES.FAILED
        entry.error = error.message
        opts.onError?.(error, entry)
      }
      results.push(entry)
    }

    return {
      backendId,
      groups: results,
      succeeded,
      failed: results.length - succeeded,
      total: results.length,
    }
  }

  return { runEpisode, groupShots, splitIntoFilmJobs, buildFilmJobRequest }
}

export default createNovelShotVideoService
