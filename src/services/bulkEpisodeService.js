/**
 * 季批量生成（按季、分批、可续跑）。
 * 一季可达 200+ 集，单次同步请求跑完不现实：
 * - 创建或复用基于 video_jobs 的持久任务（payload.items = 本批待处理集）；
 * - worker 按项执行，进程重启/租约过期后可继续；
 * - 前端轮询任务状态或继续调用本接口直到 remaining=0。
 */
import { listEpisodes } from './novelEpisodeStore.js'
import { clampInt } from '../utils/coerce.js'
import { getNovelProjectAsync } from './novelAsyncReadService.js'
import { videoJobService, NOVEL_JOB_TYPES, novelBulkIdempotencyKey } from './videoJobService.js'

const hasScript = (e) => !!(e.screenplay && (e.screenplay.shots || []).length)
const hasAssets = (e) => !!(e.assets && e.assets.image && e.assets.image.url)

/** 计算本季待处理集（按集号升序，最多 limit 集）。 */
export async function planBulkEpisodes(novelId, seasonId, opts = {}) {
  const task = opts.task === 'assets' ? 'assets' : 'script'
  const limit = clampInt(opts.limit, 8, 1, 50)
  const onlyMissing = opts.onlyMissing !== false
  const all = (await listEpisodes(novelId, seasonId)).sort((a, b) => a.episodeNo - b.episodeNo)
  const isDone = task === 'assets' ? hasAssets : hasScript
  const candidates = onlyMissing ? all.filter((e) => !isDone(e)) : all
  const todo = candidates.slice(0, limit)
  return { task, all, todo, isDone, remaining: all.filter((e) => !isDone(e)).length }
}

export async function bulkGenerate(novelId, seasonId, opts = {}) {
  const { task, all, todo, remaining } = await planBulkEpisodes(novelId, seasonId, opts)
  const project = await getNovelProjectAsync(novelId)
  const base = {
    task,
    seasonId,
    total: all.length,
    done: all.length - remaining,
    remaining,
    projectStatus: project.status,
  }
  if (!todo.length) return { ...base, processed: 0, enqueued: 0, ok: 0, failed: 0, jobId: null, status: 'idle' }

  const idempotencyKey =
    opts.idempotencyKey || novelBulkIdempotencyKey(`season-${task}`, novelId, { seasonId, batchId: opts.batchId })
  const { job, replayed } = await videoJobService.createNovelJob({
    type: NOVEL_JOB_TYPES.seasonEpisodes,
    userId: opts.userId,
    novelId,
    items: todo.map((e) => ({
      novelId,
      episodeId: e.id,
      episodeNo: e.episodeNo,
      task,
      provider: opts.provider,
      userId: opts.userId,
    })),
    payload: { seasonId, task },
    idempotencyKey,
  })

  return {
    ...base,
    processed: todo.length,
    enqueued: todo.length,
    ok: 0,
    failed: 0,
    jobId: job.id,
    status: job.status,
    replayed,
  }
}

export default bulkGenerate
