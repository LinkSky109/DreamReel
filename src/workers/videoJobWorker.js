import { hostname } from 'node:os'
import config from '../config/index.js'
import { getVideoJobRepository } from '../repositories/videoJobRepository.js'
import { projectService } from '../services/projectService.js'
import { videoService } from '../services/videoService.js'
import { styleService } from '../services/styleService.js'
import { SHOT_STATUS } from '../models/shot.js'
import { generateId } from '../utils/idGenerator.js'
import logger from '../utils/logger.js'

/**
 * 视频长任务 worker（R3-T3.5）。
 * 单实例内置轮询；多实例通过数据库租约互斥。
 */
export function createVideoJobWorker({
  repo = getVideoJobRepository(),
  intervalMs = config.videoJobs.intervalMs,
  leaseMs = config.videoJobs.leaseMs,
  workerId = `${hostname()}:${process.pid}:${generateId().slice(0, 8)}`,
  executeShot = defaultExecuteShot,
  getProject = (id) => projectService.getProject(id),
  updateProject = (id, patch) => projectService.updateProject(id, patch),
  novelHandlers = null,
} = {}) {
  let timer = null
  let busy = false

  async function updateShot(projectId, shotId, patch) {
    const project = await getProject(projectId)
    const shot = project.shots.find((item) => item.id === shotId)
    if (!shot) return
    Object.assign(shot, patch, { updatedAt: new Date().toISOString() })
    await updateProject(projectId, { shots: project.shots })
  }

  async function runJob(job) {
    if (job.scope === 'novel' || NOVEL_TYPES.has(job.type)) {
      return runNovelJob(job)
    }
    const project = await getProject(job.projectId)
    const shots = job.shotIds
      .map((id) => project.shots.find((shot) => shot.id === id))
      .filter(Boolean)

    if (!shots.length) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'SHOTS_NOT_FOUND',
        errorMessage: 'job 引用的镜头不存在',
      })
      return
    }

    let completed = 0
    let failure = null

    for (const shot of shots) {
      if (await repo.isCancelRequested(job.id)) {
        await repo.finish(job.id, 'canceled', { workerId, message: '已取消' })
        return
      }

      await repo.heartbeat(job.id, workerId, leaseMs)
      await updateShot(job.projectId, shot.id, { status: SHOT_STATUS.GENERATING })

      try {
        const result = await executeShot({ job, project, shot })
        completed++
        await updateShot(job.projectId, shot.id, {
          status: SHOT_STATUS.COMPLETED,
          videoUrl: result?.videoUrl,
          consistencyScore: result?.consistencyScore,
        })
      } catch (error) {
        if (!failure) failure = error
        await updateShot(job.projectId, shot.id, {
          status: SHOT_STATUS.FAILED,
          errorMessage: error.message,
        })
      }

      await repo.updateProgress(job.id, {
        completed,
        total: shots.length,
        message: `已完成 ${completed}/${shots.length}`,
      })
      await repo.heartbeat(job.id, workerId, leaseMs)
    }

    const canceled = await repo.isCancelRequested(job.id)
    if (canceled) {
      await repo.finish(job.id, 'canceled', { workerId, message: '已取消' })
      return
    }

    if (failure) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'SHOT_FAILED',
        errorMessage: failure.message,
        message: `完成 ${completed}/${shots.length}，存在失败镜头`,
      })
      return
    }

    await repo.finish(job.id, 'succeeded', {
      workerId,
      message: `完成 ${completed}/${shots.length}`,
    })
  }

  async function runNovelJob(job) {
    const handlers = novelHandlers || (await defaultNovelHandlers())
    const handler = handlers[job.type]
    if (!handler) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'UNKNOWN_JOB_TYPE',
        errorMessage: `未知的小说批量任务类型：${job.type}`,
      })
      return
    }

    const items = Array.isArray(job.payload?.items) ? job.payload.items : []
    const total = items.length
    let completed = 0
    let failure = null

    await repo.updateProgress(job.id, { completed, total, message: `开始处理 ${total} 项` })

    for (const item of items) {
      if (await repo.isCancelRequested(job.id)) {
        await repo.finish(job.id, 'canceled', { workerId, message: '已取消' })
        return
      }

      const renewed = await repo.heartbeat(job.id, workerId, leaseMs)
      if (!renewed) {
        logger.warn(`Video job lease lost, stop processing: ${job.id}`)
        return
      }

      try {
        await handler({ job, item, workerId })
        completed++
      } catch (error) {
        if (!failure) failure = error
        logger.warn(`Novel bulk item failed: job=${job.id} item=${JSON.stringify(item)}: ${error.message}`)
      }

      await repo.updateProgress(job.id, {
        completed,
        total,
        message: `已完成 ${completed}/${total}`,
      })
    }

    if (await repo.isCancelRequested(job.id)) {
      await repo.finish(job.id, 'canceled', { workerId, message: '已取消' })
      return
    }

    const done = await repo.heartbeat(job.id, workerId, leaseMs)
    if (!done) return

    if (failure) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'ITEM_FAILED',
        errorMessage: failure.message,
        message: `完成 ${completed}/${total}，存在失败项`,
      })
      return
    }

    await repo.finish(job.id, 'succeeded', {
      workerId,
      message: `完成 ${completed}/${total}`,
    })
  }

  async function tick() {
    if (busy) return null
    busy = true
    try {
      await repo.recoverExpired()
      const job =
        typeof repo.claimNextByTypes === 'function'
          ? await repo.claimNextByTypes(workerId, leaseMs, [...NOVEL_TYPES, 'video_batch'])
          : await repo.claimNext(workerId, leaseMs)
      if (!job) return null
      logger.info(`Video job claimed: ${job.id} by ${workerId} (attempt ${job.attempt})`)
      try {
        await runJob(job)
      } catch (error) {
        logger.error(`Video job failed unexpectedly: ${job.id}: ${error.message}`)
        await repo
          .finish(job.id, 'failed', {
            workerId,
            errorCode: 'WORKER_ERROR',
            errorMessage: error.message,
          })
          .catch((finishError) => logger.error(`Video job finish failed: ${job.id}: ${finishError.message}`))
      }
      return job.id
    } finally {
      busy = false
    }
  }

  function start() {
    if (timer) return
    timer = setInterval(() => {
      tick().catch((error) => logger.error(`Video job worker tick failed: ${error.message}`))
    }, intervalMs)
    if (typeof timer.unref === 'function') timer.unref()
    logger.info(`Video job worker started: ${workerId} interval=${intervalMs}ms`)
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { tick, start, stop, workerId, isBusy: () => busy }
}

export function defaultExecuteShot({ job, project, shot }) {
  const styleId = job.styleId || project.style || 'none'
  const prompt = styleService.applyStyleToPrompt(shot.description || '', styleId)
  return videoService.generateShot({
    projectId: project.id,
    shotId: shot.id,
    prompt,
    originalPrompt: shot.description,
    styleId: styleId !== 'none' ? styleId : null,
    referenceImages: videoService.collectReferenceImages(shot, project),
    duration: shot.duration || 5,
    aspectRatio: project.platform === 'portrait' ? '9:16' : '16:9',
    project,
  })
}

const NOVEL_TYPES = new Set(['novel_asset_batch', 'season_asset_batch', 'season_episode_batch'])

/** 小说域批量任务处理器：按 payload.items 逐项执行（懒加载业务服务，避免循环依赖）。 */
async function defaultNovelHandlers() {
  return {
    async novel_asset_batch({ item }) {
      const { generateAssetImage } = await import('../services/novelAssetService.js')
      const r = await generateAssetImage(item.novelId, item.assetId, { userId: item.userId })
      if (!r || !r.imageUrl) throw new Error(`设定图生成未产出图片：${item.assetId}`)
      return r
    },
    async season_asset_batch({ item }) {
      const { generateAssetImage } = await import('../services/novelAssetService.js')
      const r = await generateAssetImage(item.novelId, item.assetId, { userId: item.userId })
      if (!r || !r.imageUrl) throw new Error(`设定图生成未产出图片：${item.assetId}`)
      return r
    },
    async season_episode_batch({ item }) {
      if (item.task === 'assets') {
        const { generateEpisodeAssets } = await import('../services/episodeAssetService.js')
        return generateEpisodeAssets(item.novelId, item.episodeId, { userId: item.userId })
      }
      const { generateEpisodeScript } = await import('../services/episodeScriptService.js')
      return generateEpisodeScript(item.novelId, item.episodeId, { userId: item.userId, provider: item.provider })
    },
  }
}

let singleton = null

export function getVideoJobWorker() {
  if (!singleton) singleton = createVideoJobWorker()
  return singleton
}

export default getVideoJobWorker
