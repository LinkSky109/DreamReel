import { getEpisode, updateEpisode } from './novelEpisodeStore.js'

/**
 * 分镜视频回写（P0 管线正确性 task-4）。
 *
 * 单镜生成、film 多镜生成与外部回传导入都汇到这里：
 *   - 追加 shot.versions（上限 100，超出丢最旧的）
 *   - 设 shot.videoUrl / shot.status / shot.lastGeneration
 *   - 只改目标镜头，其余镜头字段原样保留（最小合并）
 *
 * worker 的回写路径必须先用 getEpisode 重读最新集再调用 applyShotVideo，
 * 避免用任务开始时的旧快照覆盖用户期间的编辑。
 */

export const MAX_SHOT_VERSIONS = 100

const STATUS_BY_OUTCOME = {
  completed: 'completed',
  completed_with_warning: 'completed',
  failed: 'failed',
  cancelled: 'pending',
  canceled: 'pending',
}

function findIndex(shots, shotRef) {
  return shots.findIndex(
    (shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef)
  )
}

function trimVersions(versions) {
  const list = Array.isArray(versions) ? versions : []
  return list.length > MAX_SHOT_VERSIONS ? list.slice(list.length - MAX_SHOT_VERSIONS) : list
}

/**
 * 把一个生成结果合并进 episode 的某个镜头（纯函数，不写库）。
 *
 * @param {Object} episode 最新的 episode 快照
 * @param {string|number} shotRef 镜头 id 或 index
 * @param {{
 *   videoUrl?: string|null,
 *   status?: string,
 *   state?: string,
 *   provider?: string,
 *   model?: string,
 *   backendId?: string,
 *   partPath?: string|null,
 *   duration?: number,
 *   error?: string|null,
 *   jobId?: string|null,
 *   at?: string,
 *   version?: Object,
 * }} [result]
 * @returns {{episode: Object, shot: Object|null, changed: boolean}}
 */
export function applyShotVideo(episode, shotRef, result = {}) {
  if (!episode || !episode.screenplay) {
    return { episode, shot: null, changed: false }
  }
  const shots = Array.isArray(episode.screenplay.shots) ? episode.screenplay.shots : []
  const index = findIndex(shots, shotRef)
  if (index < 0) return { episode, shot: null, changed: false }

  const shot = shots[index]
  const at = result.at || new Date().toISOString()
  const state = result.state || null
  const status = result.status || (state ? STATUS_BY_OUTCOME[state] || shot.status : shot.status)
  const videoUrl = result.videoUrl !== undefined ? result.videoUrl : shot.videoUrl || null

  const versionEntry = result.version || {
    videoUrl,
    provider: result.provider || shot.lastGeneration?.provider || null,
    model: result.model || shot.lastGeneration?.model || null,
    backendId: result.backendId || null,
    partPath: result.partPath || null,
    duration: result.duration ?? shot.duration ?? null,
    jobId: result.jobId || null,
    state,
    status,
    at,
  }

  const nextShot = {
    ...shot,
    status,
    videoUrl,
    versions: trimVersions([...(shot.versions || []), versionEntry]),
    lastGeneration: {
      ...(shot.lastGeneration || {}),
      provider: versionEntry.provider ?? shot.lastGeneration?.provider ?? null,
      model: versionEntry.model ?? shot.lastGeneration?.model ?? null,
      at,
      jobId: result.jobId || shot.lastGeneration?.jobId || null,
      referenceUrls: Array.isArray(shot.referenceImages) ? shot.referenceImages : [],
      error: result.error || null,
    },
  }
  if (result.error) nextShot.errorMessage = result.error

  const nextShots = [...shots]
  nextShots[index] = nextShot
  return {
    episode: { ...episode, screenplay: { ...episode.screenplay, shots: nextShots } },
    shot: nextShot,
    changed: true,
  }
}

/**
 * 重读最新集 → 最小合并 → 写库。worker 与导入路径共用。
 *
 * @returns {Promise<{shot: Object|null, changed: boolean, episode: Object|null}>}
 */
export async function writebackShotVideo(novelId, episodeId, shotRef, result = {}) {
  const latest = await getEpisode(novelId, episodeId)
  if (!latest) throw new Error(`episode not found: ${episodeId}`)
  const merged = applyShotVideo(latest, shotRef, result)
  if (!merged.changed) return { shot: null, changed: false, episode: latest }
  const saved = await updateEpisode(novelId, merged.episode)
  return { shot: merged.shot, changed: true, episode: saved || merged.episode }
}

export default { applyShotVideo, writebackShotVideo, MAX_SHOT_VERSIONS }
