import { Router } from 'express'
import { requireProjectAccess } from '../middleware/projectAccess.js'
import { validateBody, validateQuery } from '../middleware/validate.js'
import {
  videoJobCreateSchema,
  videoJobListQuerySchema,
  videoJobNovelListQuerySchema,
} from '../contracts/video.js'
import { videoJobService } from '../services/videoJobService.js'
import { getNovelProjectAsync } from '../services/novelAsyncReadService.js'
import { getVideoJobRepository } from '../repositories/videoJobRepository.js'

/**
 * 视频长任务 API（R3-T3.5），挂载于 /api/video。
 * 契约见 docs/adr/0005-video-job-persistence.md
 */
const router = Router()

/**
 * 小说域任务归属校验（D5：不复用项目域 access）。
 *
 * 默认要求登录：未登录直接 401。小说按 `novel.ownerId` 判定归属，
 * 跨用户返回 403，小说不存在返回 404。当前没有需要匿名的调用方，
 * 因此不设白名单；若将来确实要匿名访问，必须在 authGate 的 PUBLIC_RULES
 * 里显式加入并在此注释理由，不能默默放开。
 */
async function requireNovelAccess(req, res, novelId, { fallbackOwnerId = null } = {}) {
  if (!req.userId) {
    res.status(401).json({ error: '未登录，请先登录' })
    return null
  }
  if (!novelId) {
    res.status(400).json({ error: '缺少小说 ID' })
    return null
  }
  let novel
  try {
    novel = await getNovelProjectAsync(novelId)
  } catch (error) {
    res.status(404).json({ error: error.message })
    return null
  }
  if (!novel) {
    res.status(404).json({ error: `小说不存在: ${novelId}` })
    return null
  }
  // 小说未记录所有者时（历史数据），用任务行的 user_id 兜底判定归属
  const ownerId = novel.ownerId || fallbackOwnerId
  if (ownerId && ownerId !== req.userId) {
    res.status(403).json({ error: '无权操作该小说' })
    return null
  }
  return { novel, userId: req.userId }
}

// 创建任务（幂等：Idempotency-Key 头）
router.post('/jobs', validateBody(videoJobCreateSchema), async (req, res, next) => {
  try {
    const { projectId, shotIds, styleId } = req.validated.body
    const guard = await requireProjectAccess(req, res, projectId)
    if (!guard) return

    const idempotencyKey = req.get('Idempotency-Key') || null
    const { job, replayed } = await videoJobService.createJob({
      userId: req.userId,
      project: guard.project,
      shotIds,
      styleId,
      idempotencyKey,
    })
    res.status(replayed ? 200 : 202).json({
      jobId: job.id,
      status: job.status,
      total: job.total,
      replayed,
    })
  } catch (error) {
    next(error)
  }
})

// 任务列表
router.get('/jobs', validateQuery(videoJobListQuerySchema), async (req, res, next) => {
  try {
    const { projectId, limit } = req.validated.query
    const guard = await requireProjectAccess(req, res, projectId)
    if (!guard) return
    const items = await videoJobService.listJobs(projectId, { limit })
    res.json({ total: items.length, items })
  } catch (error) {
    next(error)
  }
})

// 任务详情
router.get('/jobs/:jobId', async (req, res, next) => {
  try {
    const job = await videoJobService.getJob(req.params.jobId)
    if (job.scope === 'novel') {
      const guard = await requireNovelAccess(req, res, job.novelId, { fallbackOwnerId: job.userId })
      if (!guard) return
    } else {
      const guard = await requireProjectAccess(req, res, job.projectId)
      if (!guard) return
    }
    res.json(job)
  } catch (error) {
    next(error)
  }
})

// 取消任务
router.post('/jobs/:jobId/cancel', async (req, res, next) => {
  try {
    const job = await videoJobService.getJob(req.params.jobId)
    if (job.scope === 'novel') {
      const guard = await requireNovelAccess(req, res, job.novelId, { fallbackOwnerId: job.userId })
      if (!guard) return
    } else {
      const guard = await requireProjectAccess(req, res, job.projectId)
      if (!guard) return
    }
    const updated = await videoJobService.cancelJob(job.id)
    res.json(updated)
  } catch (error) {
    next(error)
  }
})

// 小说域任务列表（按集过滤）
router.get('/novel-jobs', validateQuery(videoJobNovelListQuerySchema), async (req, res, next) => {
  try {
    const { novelId, episodeId, limit } = req.validated.query
    const guard = await requireNovelAccess(req, res, novelId)
    if (!guard) return
    const items = await getVideoJobRepository().listByNovel(novelId, {
      episodeId: episodeId || null,
      limit: limit || 20,
    })
    res.json({ total: items.length, items })
  } catch (error) {
    next(error)
  }
})

export default router
