import { getEpisode, updateEpisode } from './novelEpisodeStore.js'
import { assertEditable } from './novelProjectService.js'
import { getNovelProjectAsync, listAssetsAsync, listCharactersAsync, listEntitiesAsync } from './novelAsyncReadService.js'
import { buildAppearanceDirective } from './characterGrowthService.js'
import { compileShotPrompts } from './shotPromptCompiler.js'
import { resolveShotReferences } from './shotReferenceResolver.js'
import { validateScreenplay, validateAndRepairScreenplay } from './shotValidator.js'
import { getVideoBackend } from '../providers/videoProviderFactory.js'
import { quotaService } from './quotaService.js'
import { getVideoJobRepository } from '../repositories/videoJobRepository.js'
import { resolveVideoSpec } from './videoSpec.js'

/**
 * 小说集级分镜编辑与生成编排（Phase 4/5 路由层服务）。
 *
 * 只读写 PostgreSQL episode.screenplay.shots；不碰项目域 project.shots。
 */

const SHOT_TYPES = new Set(['大远景', '远景', '全景', '中景', '近景', '特写'])
const CAMERA_MOVEMENTS = new Set(['固定', '推', '拉', '摇', '移', '跟', '环绕', '升降'])

function editableShotFields(patch = {}) {
  const out = {}
  for (const key of [
    'description',
    'dialogue',
    'narration',
    'duration',
    'shotType',
    'cameraMovement',
    'characters',
    'note',
    'location',
    'timeOfDay',
    'emotion',
    'props',
    'actionBeat',
    'locked',
  ]) {
    if (patch[key] !== undefined) out[key] = patch[key]
  }
  if (out.duration !== undefined) {
    const d = Number(out.duration)
    if (!Number.isFinite(d) || d < 6 || d > 12) throw new Error(`分镜时长必须在 6–12s，收到 ${out.duration}`)
    out.duration = d
  }
  if (out.shotType !== undefined) out.shotType = SHOT_TYPES.has(out.shotType) ? out.shotType : '中景'
  if (out.cameraMovement !== undefined) {
    out.cameraMovement = CAMERA_MOVEMENTS.has(out.cameraMovement) ? out.cameraMovement : '固定'
  }
  return out
}

function reindexShots(shots) {
  const seen = new Set()
  let cursor = 0
  return shots.map((shot, position) => {
    const base = shot.id || `s${position + 1}`
    let id = base
    let n = 2
    while (seen.has(id)) id = `${base}-${n++}`
    seen.add(id)
    const duration = Number(shot.duration) || 7.5
    const startSeconds = cursor
    cursor += duration
    return { ...shot, id, index: position + 1, startSeconds, endSeconds: cursor, duration }
  })
}

function findShot(shots, ref) {
  const byId = shots.find((shot) => String(shot.id) === String(ref))
  if (byId) return byId
  const index = Number(ref)
  return Number.isFinite(index) ? shots.find((shot) => Number(shot.index) === index) || null : null
}

async function loadEpisode(novelId, episodeId, stage = 'episodes') {
  const project = await getNovelProjectAsync(novelId)
  assertEditable(project, stage)
  const episode = await getEpisode(novelId, episodeId)
  if (!episode || episode.novelId !== novelId) throw new Error(`episode not found: ${episodeId}`)
  return { project, episode }
}

async function saveShots(novelId, episode, shots) {
  const screenplay = { ...(episode.screenplay || {}), shots: reindexShots(shots) }
  episode.screenplay = screenplay
  await updateEpisode(novelId, episode)
  return screenplay
}

export async function updateShot(novelId, episodeId, shotRef, patch) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const index = shots.findIndex((shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef))
  if (index < 0) throw new Error(`shot not found: ${shotRef}`)
  shots[index] = { ...shots[index], ...editableShotFields(patch) }
  await saveShots(novelId, episode, shots)
  return shots[index]
}

export async function addShot(novelId, episodeId, body = {}) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const at = body.index !== undefined ? Math.max(0, Math.min(shots.length, Number(body.index) - 1)) : shots.length
  const shot = {
    id: `${episodeId}-s${Date.now().toString(36)}`,
    index: at + 1,
    description: body.description || '',
    dialogue: body.dialogue || '',
    narration: body.narration || '',
    duration: Number(body.duration) || 7.5,
    shotType: SHOT_TYPES.has(body.shotType) ? body.shotType : '中景',
    cameraMovement: CAMERA_MOVEMENTS.has(body.cameraMovement) ? body.cameraMovement : '固定',
    characters: Array.isArray(body.characters) ? body.characters : [],
    location: body.location || '',
    timeOfDay: body.timeOfDay || '',
    emotion: body.emotion || '',
    props: Array.isArray(body.props) ? body.props : [],
    actionBeat: body.actionBeat || '',
    note: body.note || '',
    status: 'draft',
    references: [],
    referenceImages: [],
    versions: [],
  }
  shots.splice(at, 0, shot)
  await saveShots(novelId, episode, shots)
  return shots[at]
}

export async function deleteShot(novelId, episodeId, shotRef) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = (episode.screenplay?.shots || []).filter(
    (shot) => String(shot.id) !== String(shotRef) && Number(shot.index) !== Number(shotRef)
  )
  if (shots.length === (episode.screenplay?.shots || []).length) throw new Error(`shot not found: ${shotRef}`)
  await saveShots(novelId, episode, shots)
  return { deleted: true, shotId: shotRef }
}

export async function reorderShots(novelId, episodeId, shotIds = []) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = episode.screenplay?.shots || []
  if (shotIds.length !== shots.length) throw new Error('shotIds 必须覆盖当前全部分镜')
  const byId = new Map(shots.map((shot) => [String(shot.id), shot]))
  const ordered = shotIds.map((id) => byId.get(String(id))).filter(Boolean)
  if (ordered.length !== shots.length) throw new Error('shotIds 含未知分镜')
  await saveShots(novelId, episode, ordered)
  return { shotIds: ordered.map((shot) => shot.id) }
}

export async function splitShot(novelId, episodeId, shotRef, atSeconds) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const index = shots.findIndex((shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef))
  if (index < 0) throw new Error(`shot not found: ${shotRef}`)
  const shot = shots[index]
  const duration = Number(shot.duration) || 7.5
  const at = Number(atSeconds) || duration / 2
  if (!(at > 0 && at < duration)) throw new Error(`atSeconds 必须在 0–${duration}s 之间`)
  const first = { ...shot, id: `${shot.id}-p1`, duration: Number(at.toFixed(2)), description: `${shot.description || ''}（分段 1/2）`.trim() }
  const second = { ...shot, id: `${shot.id}-p2`, duration: Number((duration - at).toFixed(2)), description: `${shot.description || ''}（分段 2/2）`.trim() }
  if (first.duration < 6 || second.duration < 6) throw new Error('拆分后单镜不能小于 6s')
  shots.splice(index, 1, first, second)
  await saveShots(novelId, episode, shots)
  return first
}

export async function mergeShots(novelId, episodeId, shotRef, withShotId) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const index = shots.findIndex((shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef))
  const nextIndex = shots.findIndex((shot) => String(shot.id) === String(withShotId) || Number(shot.index) === Number(withShotId))
  if (index < 0 || nextIndex < 0) throw new Error('shot not found')
  const a = shots[Math.min(index, nextIndex)]
  const b = shots[Math.max(index, nextIndex)]
  const duration = Number(((Number(a.duration) || 0) + (Number(b.duration) || 0)).toFixed(2))
  if (duration > 12) throw new Error(`合并后 ${duration}s 超过 12s，请先拆分`)
  const merged = {
    ...a,
    description: [a.description, b.description].filter(Boolean).join(' '),
    dialogue: [a.dialogue, b.dialogue].filter(Boolean).join(' '),
    narration: [a.narration, b.narration].filter(Boolean).join(' '),
    duration,
  }
  const drop = Math.max(index, nextIndex)
  const keep = Math.min(index, nextIndex)
  shots.splice(drop, 1)
  shots[keep] = merged
  await saveShots(novelId, episode, shots)
  return merged
}

export async function updateShotPrompts(novelId, episodeId, shotRef, body = {}) {
  const { project, episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const index = shots.findIndex((shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef))
  if (index < 0) throw new Error(`shot not found: ${shotRef}`)
  const shot = shots[index]
  const compiled = compileShotPrompts({
    style: project.style || {},
    videoSpec: project.videoSpec || {},
    episode: { no: episode.episodeNo, title: episode.title },
    shot,
    references: shot.references || [],
  })
  const next = {
    ...compiled,
    ...(shot.prompts || {}),
    ...body,
    source: body.source === 'auto' ? 'auto' : 'manual',
    compiledAt: new Date().toISOString(),
  }
  shots[index] = { ...shot, prompts: next }
  await saveShots(novelId, episode, shots)
  return shots[index]
}

export async function compilePrompts(novelId, episodeId, { shotIds = null, force = false } = {}) {
  const { project, episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const targets = new Set(Array.isArray(shotIds) && shotIds.length ? shotIds.map(String) : [])
  const characters = await listCharactersAsync(novelId)
  const episodeNo = Number(episode.episodeNo || 1)
  let compiled = 0
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i]
    if (targets.size && !targets.has(String(shot.id)) && !targets.has(String(shot.index))) continue
    if (!force && shot.prompts?.source === 'manual') continue
    const names = [
      ...(Array.isArray(shot.characters) ? shot.characters.map((c) => c.name).filter(Boolean) : []),
      ...characters.filter((c) => c.name && String(shot.description || '').includes(c.name)).map((c) => c.name),
    ]
    let appearanceDirective = ''
    try {
      appearanceDirective = await buildAppearanceDirective(novelId, episodeNo, [...new Set(names)])
    } catch {
      appearanceDirective = ''
    }
    const prompts = compileShotPrompts({
      style: project.style || {},
      videoSpec: project.videoSpec || {},
      episode: { no: episodeNo, title: episode.title },
      shot,
      appearanceDirective,
      references: shot.references || [],
    })
    shots[i] = { ...shot, prompts: { ...prompts, source: 'auto' } }
    compiled += 1
  }
  await saveShots(novelId, episode, shots)
  return { compiled, shots }
}

export async function resolveRefs(novelId, episodeId, { shotIds = null, fallback = false } = {}) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const [assets, characters, entities] = await Promise.all([
    listAssetsAsync(novelId),
    listCharactersAsync(novelId),
    listEntitiesAsync(novelId),
  ])
  const shots = [...(episode.screenplay?.shots || [])]
  const targets = new Set(Array.isArray(shotIds) && shotIds.length ? shotIds.map(String) : [])
  const selected = targets.size
    ? shots.filter((shot) => targets.has(String(shot.id)) || targets.has(String(shot.index)))
    : shots
  const result = resolveShotReferences({
    shots: selected,
    assets,
    characters,
    entities,
    episodeNo: Number(episode.episodeNo || 1),
    options: { maxPerShot: 6, dominantFallback: fallback === true },
  })
  await saveShots(novelId, episode, shots)
  return {
    touched: result.touched,
    added: selected.reduce((sum, shot) => sum + (shot.referenceImages || []).length, 0),
    missing: result.missing,
    shotIds: selected.map((shot) => shot.id),
  }
}

export async function validateShots(novelId, episodeId, { repair = false } = {}) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = episode.screenplay?.shots || []
  const target = Number(episode.targetSeconds) || 90
  const issues = validateScreenplay(shots, target)
  if (repair && issues.length) {
    const repaired = validateAndRepairScreenplay(shots, target)
    await saveShots(novelId, episode, repaired.shots)
    return {
      valid: validateScreenplay(repaired.shots, target).length === 0,
      shotCount: repaired.shots.length,
      totalSeconds: repaired.totalSeconds,
      durationOk: repaired.shots.every((s) => Number(s.duration) >= 6 && Number(s.duration) <= 12),
      repaired: true,
      issues,
      repairs: repaired.repairs,
    }
  }
  return {
    valid: issues.length === 0,
    shotCount: shots.length,
    totalSeconds: Number(shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0).toFixed(2)),
    durationOk: shots.every((s) => Number(s.duration) >= 6 && Number(s.duration) <= 12),
    repaired: false,
    issues,
  }
}

export async function listShotVersions(novelId, episodeId, shotRef) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shot = findShot(episode.screenplay?.shots || [], shotRef)
  if (!shot) throw new Error(`shot not found: ${shotRef}`)
  return { shotId: shot.id, versions: shot.versions || [] }
}

export async function switchShotVersion(novelId, episodeId, shotRef, versionIndex) {
  const { episode } = await loadEpisode(novelId, episodeId)
  const shots = [...(episode.screenplay?.shots || [])]
  const index = shots.findIndex((shot) => String(shot.id) === String(shotRef) || Number(shot.index) === Number(shotRef))
  if (index < 0) throw new Error(`shot not found: ${shotRef}`)
  const shot = shots[index]
  const version = (shot.versions || [])[Number(versionIndex)]
  if (!version) throw new Error(`version not found: ${versionIndex}`)
  shots[index] = { ...shot, videoUrl: version.videoUrl, lastGeneration: shot.lastGeneration }
  await saveShots(novelId, episode, shots)
  return shots[index]
}

export async function setEpisodeVideoBackend(novelId, episodeId, body = {}) {
  const { episode } = await loadEpisode(novelId, episodeId)
  episode.videoBackend = body.backend
  if (body.model) episode.videoBackendModel = body.model
  if (body.fallback) episode.videoBackendFallback = body.fallback
  await updateEpisode(novelId, episode)
  return { backend: episode.videoBackend, model: episode.videoBackendModel || null, fallback: episode.videoBackendFallback || null }
}

export async function generateShot(novelId, episodeId, shotRef, body = {}) {
  const { project, episode } = await loadEpisode(novelId, episodeId, 'assets')
  const shot = findShot(episode.screenplay?.shots || [], shotRef)
  if (!shot) throw new Error(`shot not found: ${shotRef}`)
  if (shot.locked) throw new Error('shot locked')
  const backendId = body.backend || episode.videoBackend || undefined
  if (backendId) {
    const backend = getVideoBackend(backendId)
    if (backend.capabilities().kind === 'multi-shot-film') {
      throw new Error('film-service 单镜任务至少需要 2 个 take，请使用批量生成或选择 seedance 后端')
    }
  }
  return enqueueShotJob({ project, episode, shots: [shot], backendId, body })
}

export async function generateShotBatch(novelId, episodeId, body = {}) {
  const { project, episode } = await loadEpisode(novelId, episodeId, 'assets')
  const shots = episode.screenplay?.shots || []
  const wanted = new Set((body.shotIds || []).map(String))
  const selected = shots.filter((shot) => {
    if (wanted.size && !wanted.has(String(shot.id)) && !wanted.has(String(shot.index))) return false
    if (body.onlyMissing && shot.status === 'completed') return false
    return !shot.locked
  })
  if (!selected.length) throw new Error('没有可生成的分镜')
  const backendId = body.backend || episode.videoBackend || undefined
  if (backendId) {
    const backend = getVideoBackend(backendId)
    if (backend.capabilities().kind === 'multi-shot-film' && selected.length < 2) {
      throw new Error('film-service 至少需要 2 个 take，请多选镜头或选择 seedance 后端')
    }
  }
  return enqueueShotJob({ project, episode, shots: selected, backendId, body })
}

/**
 * 把逐镜生成落成可追踪的持久任务（video_jobs，scope='novel'）。
 *
 * 不再 setImmediate fire-and-forget：worker 领取后按 task 执行，
 * 前端用返回的 jobId 轮询 /api/video/jobs/:jobId。
 * 旧字段 status:'generating' 保留一个发布周期，供未升级的客户端兼容。
 */
async function enqueueShotJob({ project, episode, shots, backendId, body = {} }) {
  // 归属用户：请求身份优先（routes/novels.js 注入 req.userId），其次集/小说上记录的所有者
  const userId = body.userId || episode.ownerId || project.ownerId || null
  if (!userId) throw new Error('缺少生成任务归属用户')

  const quota = quotaService.checkVideoQuota(userId)
  if (!quota.allowed) {
    const error = new Error(quota.reason || '今日视频生成额度已用完')
    error.status = 429
    throw error
  }

  const repo = getVideoJobRepository()
  const idempotencyKey = body.idempotencyKey || null
  if (idempotencyKey) {
    const existing = await repo.findByIdempotencyKey(userId, 'novel_shots', idempotencyKey)
    if (existing) {
      return {
        jobId: existing.id,
        status: 'queued',
        generating: true,
        shotIds: existing.shotIds,
        backend: existing.provider || backendId || 'default',
        replayed: true,
      }
    }
  }

  const spec = resolveVideoSpec({ project, episode, shot: shots[0] })
  const aspectRatio = body.aspectRatio || spec.aspectRatio
  const resolution = body.resolution || spec.resolution
  const provider = backendId || 'default'
  const videoSpec = {
    aspectRatio,
    resolution,
    fps: spec.fps,
    orientation: spec.orientation,
    width: spec.width,
    height: spec.height,
  }

  for (let i = 0; i < shots.length; i += 1) quotaService.consumeVideoQuota(userId)

  try {
    const job = await repo.create({
      userId,
      projectId: null,
      scope: 'novel',
      novelId: episode.novelId,
      episodeId: episode.id,
      type: 'novel_shots',
      shotIds: shots.map((shot) => shot.id),
      idempotencyKey,
      total: shots.length,
      aspectRatio,
      resolution,
      provider,
      model: body.model || episode.videoBackendModel || null,
      payload: {
        backendId: backendId || null,
        usePrevFrame: Boolean(body.usePrevFrame),
        videoSpec,
      },
    })
    return {
      jobId: job.id,
      // 兼容旧客户端：一个发布周期内仍返回 generating
      status: 'queued',
      generating: true,
      shotIds: job.shotIds,
      backend: provider,
    }
  } catch (error) {
    if (error.code === '23505' && idempotencyKey) {
      const existing = await repo.findByIdempotencyKey(userId, 'novel_shots', idempotencyKey)
      if (existing) {
        return {
          jobId: existing.id,
          status: 'queued',
          generating: true,
          shotIds: existing.shotIds,
          backend: existing.provider || provider,
          replayed: true,
        }
      }
    }
    throw error
  }
}
