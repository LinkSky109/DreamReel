/**
 * 分季「设定图子集」：一季真正用得到的设定图（而不是全书 573 张）。
 *
 * 子集来源（并集）：
 *   (a) 本季各集分镜里**已引用**的参考图；
 *   (b) 本季**章节正文里出现过的角色/世界观实体**对应的设定图（按 sourceId 关联）。
 * 这样每季只关心自己相关的设定图，出图/参考图匹配都在子集内进行，流程更聚焦。
 */
import { getSeason, listEpisodes } from './novelEpisodeStore.js'
import { listChunksAsync, listCharactersAsync, listEntitiesAsync, listAssetsAsync } from './novelAsyncReadService.js'
import { clampInt } from '../utils/coerce.js'
import { isGenericName } from '../utils/nameFilters.js'
import { videoJobService, NOVEL_JOB_TYPES, novelBulkIdempotencyKey } from './videoJobService.js'

export async function seasonAssetSubset(novelId, seasonId) {
  const season = await getSeason(novelId, seasonId)
  if (!season || season.novelId !== novelId) throw new Error(`season not found: ${seasonId}`)
  const eps = await listEpisodes(novelId, seasonId)

  // (a) 分镜里已引用的图
  const refUrls = new Set()
  for (const e of eps) {
    for (const s of e.screenplay?.shots || []) for (const u of s.referenceImages || []) refUrls.add(u)
  }

  // (b) 本季章节正文里出现过的角色/实体 → 名称（按名称关联，避免 id 因重抽而失效）
  const start = season.chapterStart ?? 0
  const end = season.chapterEnd ?? Number.MAX_SAFE_INTEGER
  const chunks = (await listChunksAsync(novelId)).filter((c) => c.index >= start && c.index < end)
  const text = chunks.map((c) => c.text || '').join('\n')
  const mentionedNames = new Set()
  if (text) {
    for (const c of await listCharactersAsync(novelId)) {
      if (c.name && !isGenericName(c.name) && text.includes(c.name)) mentionedNames.add(c.name)
      for (const al of c.aliases || []) if (al && al.length >= 2 && text.includes(al)) mentionedNames.add(c.name)
    }
    for (const e of await listEntitiesAsync(novelId)) {
      if (e.name && !isGenericName(e.name) && text.includes(e.name)) mentionedNames.add(e.name)
      for (const al of e.aliases || []) if (al && al.length >= 2 && text.includes(al)) mentionedNames.add(e.name)
    }
  }

  const assets = await listAssetsAsync(novelId)
  const subset = assets.filter((a) => (a.imageUrl && refUrls.has(a.imageUrl)) || (a.name && mentionedNames.has(a.name)))
  const items = subset.map((a) => ({
    id: a.id,
    name: a.name,
    category: a.category,
    imageUrl: a.imageUrl,
    source: a.source,
    sourceId: a.sourceId,
  }))
  return {
    seasonId,
    seasonTitle: season.title,
    chapters: `${start}-${end}`,
    episodes: eps.length,
    totalAssets: assets.length,
    subsetCount: subset.length,
    withImages: subset.filter((a) => a.imageUrl).length,
    remaining: subset.filter((a) => !a.imageUrl).length,
    assets: items,
  }
}

/**
 * 只为本季「涉及的」设定图批量出图：创建或复用持久批量任务。
 * 返回本批入队数量与任务 id；进度通过任务状态或再次调用本接口（remaining）查看。
 */
export async function bulkGenerateSeasonAssets(novelId, seasonId, opts = {}) {
  const limit = clampInt(opts.limit, 3, 1, 12)
  const sub = await seasonAssetSubset(novelId, seasonId)
  const todo = sub.assets.filter((a) => !a.imageUrl).map((a) => a.id).slice(0, limit)
  const base = { subsetCount: sub.subsetCount, withImages: sub.withImages, remaining: sub.remaining }
  if (!todo.length) return { ...base, processed: 0, enqueued: 0, ok: 0, failed: 0, jobId: null, status: 'idle' }

  const idempotencyKey =
    opts.idempotencyKey || novelBulkIdempotencyKey('season-assets', novelId, { seasonId, batchId: opts.batchId })
  const { job, replayed } = await videoJobService.createNovelJob({
    type: NOVEL_JOB_TYPES.seasonAssets,
    userId: opts.userId,
    novelId,
    items: todo.map((assetId) => ({ novelId, assetId, userId: opts.userId })),
    payload: { seasonId },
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

export default { seasonAssetSubset, bulkGenerateSeasonAssets }
