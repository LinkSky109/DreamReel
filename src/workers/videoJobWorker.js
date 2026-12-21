import { hostname } from 'node:os'
import config from '../config/index.js'
import { getVideoJobRepository } from '../repositories/videoJobRepository.js'
import { projectService } from '../services/projectService.js'
import { videoService } from '../services/videoService.js'
import { styleService } from '../services/styleService.js'
import { SHOT_STATUS } from '../models/shot.js'
import { generateId } from '../utils/idGenerator.js'
import logger from '../utils/logger.js'
import { getEpisode } from '../services/novelEpisodeStore.js'
import { createNovelShotVideoService } from '../services/novelShotVideoService.js'
import { writebackShotVideo } from '../services/novelShotWriteback.js'
import { VIDEO_JOB_STATES } from '../providers/videoBackend.js'
import path from 'node:path'

/** 本地存储绝对路径 → /storage/... 静态 URL（前端 AuthVideo 可直接播放）。 */
function toStorageUrl(filePath) {
  if (!filePath) return null
  if (String(filePath).startsWith('/storage/')) return filePath
  const root = path.resolve(config.storage.path)
  const abs = path.resolve(filePath)
  const rel = path.relative(root, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return filePath
  return `/storage/${rel.split(path.sep).join('/')}`
}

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
  getNovelEpisode = (novelId, episodeId) => getEpisode(novelId, episodeId),
  createShotVideoService = createNovelShotVideoService,
  writebackShot = writebackShotVideo,
} = {}) {
  const shotVideoService = createShotVideoService()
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

  /**
   * 小说域任务（scope='novel'）：按 id 读集 → 跑逐镜视频服务 → 最小合并回写 → 终态。
   *
   * 回写前先重读 episode（用户可能刚改过分镜），applyShotVideo 只改目标镜头；
   * part/镜边界 heartbeat 续租；isCancelled 接 repo.isCancelRequested。
   */
  async function runNovelJob(job) {
    const episode = await getNovelEpisode(job.novelId, job.episodeId)
    if (!episode) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'EPISODE_NOT_FOUND',
        errorMessage: 'job 引用的剧集不存在',
      })
      return
    }

    const wanted = new Set((job.shotIds || []).map(String))
    const allShots = episode.screenplay?.shots || []
    const shots = wanted.size
      ? allShots.filter((shot) => wanted.has(String(shot.id)) || wanted.has(String(shot.index)))
      : allShots
    if (!shots.length) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'SHOTS_NOT_FOUND',
        errorMessage: 'job 引用的分镜不存在',
      })
      return
    }

    let completed = 0
    let total = shots.length
    let canceled = false

    const summary = await shotVideoService.runEpisode(
      { ...episode, screenplay: { ...(episode.screenplay || {}), shots } },
      {
        backendId: job.payload?.backendId || job.provider || undefined,
        usePrevFrame: Boolean(job.payload?.usePrevFrame),
        videoSpec: job.payload?.videoSpec,
        aspectRatio: job.aspectRatio,
        resolution: job.resolution,
        // part/镜边界续租；租约丢了说明任务被回收，尽快退出
        isCancelled: async () => {
          if (canceled) return true
          canceled = await repo.isCancelRequested(job.id)
          return canceled
        },
        onProgress: async ({ part, state }) => {
          await repo.heartbeat(job.id, workerId, leaseMs)
          await repo.updateProgress(job.id, {
            completed,
            total,
            message: `part ${part} · ${state}`,
          })
        },
        onShotComplete: async (entry) => {
          await repo.heartbeat(job.id, workerId, leaseMs)
          const entries = Array.isArray(entry.shots) && entry.shots.length
            ? entry.shots
            : (job.shotIds || []).map((shotId) => ({ shotId, partPath: entry.outputPath }))
          for (const item of entries) {
            if (!item.shotId) continue
            const done =
              entry.state === VIDEO_JOB_STATES.COMPLETED ||
              entry.state === VIDEO_JOB_STATES.COMPLETED_WITH_WARNING
            const videoUrl = done && item.partPath ? toStorageUrl(item.partPath) : undefined
            // 重读 + 最小合并由 writebackShot 完成，不用任务开始时的旧快照
            await writebackShot(job.novelId, job.episodeId, item.shotId, {
              videoUrl: done ? videoUrl : undefined,
              state: entry.state,
              status: done ? 'completed' : entry.state === VIDEO_JOB_STATES.FAILED ? 'failed' : undefined,
              provider: job.provider,
              model: job.model,
              backendId: job.payload?.backendId || null,
              partPath: item.partPath || null,
              duration: item.duration ?? null,
              error: entry.error || null,
              jobId: job.id,
            })
            if (done) completed += 1
          }
          await repo.updateProgress(job.id, {
            completed,
            total,
            message: `已完成 ${completed}/${total}`,
          })
        },
      }
    )
    total = summary.total || total

    if (await repo.isCancelRequested(job.id)) {
      await repo.finish(job.id, 'canceled', { workerId, message: '已取消' })
      return
    }
    if (summary.failed > 0 && summary.succeeded === 0) {
      await repo.finish(job.id, 'failed', {
        workerId,
        errorCode: 'SHOT_FAILED',
        errorMessage: '全部分镜生成失败',
        message: `完成 ${summary.succeeded}/${summary.total}`,
      })
      return
    }
    await repo.finish(job.id, 'succeeded', {
      workerId,
      message: `完成 ${summary.succeeded}/${summary.total}`,
    })
  }

  async function tick() {
    if (busy) return null
    busy = true
    try {
      await repo.recoverExpired()
      // 项目域与小说域各领各的：先按 project 领，空了再按 novel 领
      const job = (await repo.claimNext(workerId, leaseMs, { scope: 'project' })) ||
        (await repo.claimNext(workerId, leaseMs, { scope: 'novel' }))
      if (!job) return null
      logger.info(`Video job claimed: ${job.id} by ${workerId} (attempt ${job.attempt})`)
      try {
        if (job.scope === 'novel') await runNovelJob(job)
        else await runJob(job)
      } catch (error) {
        logger.error(`Video job failed unexpectedly: ${job.id}: ${error.message}`)
        await repo.finish(job.id, 'failed', {
          workerId,
          errorCode: 'WORKER_ERROR',
          errorMessage: error.message,
        })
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

  return {
    tick,
    start,
    stop,
    workerId,
    isBusy: () => busy,
    // 测试用：直接驱动单次小说域任务，不经过领取/租约
    runNovelJobForTest: runNovelJob,
  }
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

let singleton = null

export function getVideoJobWorker() {
  if (!singleton) singleton = createVideoJobWorker()
  return singleton
}

export default getVideoJobWorker
