import { getVideoJobRepository, isTerminalStatus } from '../repositories/videoJobRepository.js'
import { quotaService } from './quotaService.js'
import { AppError } from '../utils/appError.js'
import logger from '../utils/logger.js'
import { getPool } from '../db/client.js'
import { ANONYMOUS_USER_ID } from '../middleware/identity.js'
import { NOVEL_BULK_TYPES } from './bulkControl.js'

/**
 * 长任务（video jobs）应用服务（R3-T3.5）。
 * 规则见 docs/adr/0005-video-job-persistence.md
 */

const JOB_TYPE = 'video_batch'

/**
 * 小说域批量任务（G3）：复用 video_jobs 队列与租约。
 * 任务行 = 一批待处理项（payload.items），重启后由 worker 继续处理。
 */
export const NOVEL_JOB_TYPES = {
  assets: 'novel_asset_batch',
  seasonAssets: 'season_asset_batch',
  seasonEpisodes: 'season_episode_batch',
}

const NOVEL_JOB_META = {
  novel_asset_batch: { quota: 'image' },
  season_asset_batch: { quota: 'image' },
  season_episode_batch: { quota: 'llm' },
}

const ACTIVE_STATUSES = ['queued', 'running']

/** 稳定的幂等键：同一种发起（kind + novel + 批次维度）重复提交只建一个任务。 */
export function novelBulkIdempotencyKey(kind, novelId, extra = {}) {
  const parts = [kind, novelId, extra.seasonId, extra.task, extra.batchId].filter(
    (p) => p !== undefined && p !== null && p !== ''
  )
  return parts.length ? parts.join(':').slice(0, 250) : null
}

/**
 * 创建（或重放）一个小说批量任务。
 * 额度在创建时一次性扣减；命中幂等/已有排队任务时直接返回旧任务，不重复扣。
 */
async function createNovelBulkJob({ type, userId, novelId, items = [], payload = {}, idempotencyKey = null, maxAttempts, repo }) {
  const meta = NOVEL_JOB_META[type]
  if (!meta) throw AppError.badRequest(`未知的批量任务类型：${type}`)
  if (!userId) throw AppError.unauthorized('批量任务需要登录')
  const list = Array.isArray(items) ? items : []
  if (!list.length) throw AppError.badRequest('没有可处理的项')

  if (idempotencyKey) {
    const existing = await repo.findByIdempotencyKey(userId, type, idempotencyKey)
    if (existing) return { job: existing, replayed: true }
  }

  // 同一小说已有排队/运行中的同类任务时复用，避免重复扣额度
  const { rows: activeRows } = await getPool().query(
    `SELECT * FROM video_jobs
      WHERE novel_id = $1 AND type = $2 AND status = ANY($3::text[])
        AND COALESCE(payload->>'kind', '') <> 'control'
      ORDER BY created_at DESC
      LIMIT 1`,
    [novelId, type, ACTIVE_STATUSES]
  )
  if (activeRows[0]) return { job: activeRows[0], replayed: true }

  try {
    const job = await repo.create({
      userId,
      scope: 'novel',
      novelId,
      type,
      shotIds: [],
      idempotencyKey,
      total: list.length,
      maxAttempts,
      payload: { novelId, items: list, ...payload },
    })
    // 只在任务真正落库后扣额度：并发提交同一幂等键时，输家因唯一约束失败而不扣。
    const charged = userId === ANONYMOUS_USER_ID ? 0 : list.length
    for (let i = 0; i < charged; i++) {
      if (meta.quota === 'image') quotaService.consumeImageQuota(userId, 1)
      else quotaService.consumeLlmQuota(userId)
    }
    return { job, replayed: false }
  } catch (error) {
    if (error.code === '23505' && idempotencyKey) {
      const existing = await repo.findByIdempotencyKey(userId, type, idempotencyKey)
      if (existing) return { job: existing, replayed: true }
    }
    throw error
  }
}

export async function listNovelBulkJobs(novelId, { limit = 20 } = {}) {
  const { rows } = await getPool().query(
    `SELECT id, type, status, total, completed, message, error_code, error_message, cancel_requested,
            created_at, updated_at, started_at, finished_at
       FROM video_jobs
      WHERE novel_id = $1 AND type = ANY($2::text[])
      ORDER BY created_at DESC
      LIMIT $3`,
    [novelId, NOVEL_BULK_TYPES, Math.max(1, Math.min(100, limit))]
  )
  return rows
}

/** 取消某小说所有排队/运行中的批量任务。 */
export async function cancelNovelBulkJobs(novelId) {
  const { rows } = await getPool().query(
    `UPDATE video_jobs
        SET cancel_requested = true,
            status = CASE WHEN status = 'queued' THEN 'canceled' ELSE status END,
            finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END,
            updated_at = now()
      WHERE scope = 'novel' AND novel_id = $1 AND type = ANY($2::text[]) AND status IN ('queued', 'running')
      RETURNING id`,
    [novelId, NOVEL_BULK_TYPES]
  )
  return rows.map((r) => r.id)
}

function selectPendingShots(project, shotIds) {
  const shots = Array.isArray(project.shots) ? project.shots : []
  if (Array.isArray(shotIds) && shotIds.length) {
    const wanted = new Set(shotIds)
    return shots.filter((shot) => wanted.has(shot.id))
  }
  return shots.filter((shot) => shot.status !== 'completed' && !shot.locked)
}

export function createVideoJobService({ repo = getVideoJobRepository() } = {}) {
  async function createJob({ userId, project, shotIds, styleId, idempotencyKey }) {
    if (idempotencyKey) {
      const existing = await repo.findByIdempotencyKey(userId, JOB_TYPE, idempotencyKey)
      if (existing) return { job: existing, replayed: true }
    }

    const targets = selectPendingShots(project, shotIds)
    if (!targets.length) {
      throw AppError.badRequest('没有可生成的镜头', { details: { projectId: project.id } })
    }

    const quota = quotaService.checkVideoQuota(userId)
    if (quota.remaining < targets.length) {
      throw new AppError(429, 'QUOTA_EXCEEDED', quota.reason || '今日视频生成额度不足', {
        details: { used: quota.used, limit: quota.limit, remaining: quota.remaining, requested: targets.length },
      })
    }

    if (idempotencyKey) {
      const raced = await repo.findByIdempotencyKey(userId, JOB_TYPE, idempotencyKey)
      if (raced) return { job: raced, replayed: true }
    }

    for (let i = 0; i < targets.length; i++) quotaService.consumeVideoQuota(userId)

    try {
      const job = await repo.create({
        userId,
        projectId: project.id,
        type: JOB_TYPE,
        shotIds: targets.map((shot) => shot.id),
        styleId: styleId || null,
        idempotencyKey: idempotencyKey || null,
        total: targets.length,
        payload: { styleId: styleId || null },
      })
      logger.info(`Video job created: ${job.id} (${job.total} shots, user=${userId})`)
      return { job, replayed: false }
    } catch (error) {
      if (error.code === '23505' && idempotencyKey) {
        const existing = await repo.findByIdempotencyKey(userId, JOB_TYPE, idempotencyKey)
        if (existing) return { job: existing, replayed: true }
      }
      throw error
    }
  }

  async function getJob(jobId) {
    const job = await repo.findById(jobId)
    if (!job) throw AppError.notFound('任务不存在')
    return job
  }

  async function listJobs(projectId, { limit = 20 } = {}) {
    return repo.listByProject(projectId, { limit })
  }

  async function cancelJob(jobId) {
    const job = await repo.findById(jobId)
    if (!job) throw AppError.notFound('任务不存在')
    if (isTerminalStatus(job.status)) {
      throw AppError.conflict(`任务已结束（${job.status}），无法取消`)
    }
    const updated = await repo.requestCancel(jobId)
    logger.info(`Video job cancel requested: ${jobId}`)
    return updated
  }

  async function createNovelJob(params) {
    return createNovelBulkJob({ ...params, repo })
  }

  async function listNovelJobs(novelId, opts) {
    return listNovelBulkJobs(novelId, opts)
  }

  return { createJob, getJob, listJobs, cancelJob, createNovelJob, listNovelJobs }
}

let singleton = null

export function getVideoJobService() {
  if (!singleton) singleton = createVideoJobService()
  return singleton
}

export const videoJobService = {
  createJob: (...args) => getVideoJobService().createJob(...args),
  getJob: (...args) => getVideoJobService().getJob(...args),
  listJobs: (...args) => getVideoJobService().listJobs(...args),
  cancelJob: (...args) => getVideoJobService().cancelJob(...args),
  createNovelJob: (...args) => getVideoJobService().createNovelJob(...args),
  listNovelJobs: (...args) => getVideoJobService().listNovelJobs(...args),
}

export default videoJobService
