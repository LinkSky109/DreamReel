import { describe, it, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * G3：小说批量资产异步化（复用 video_jobs 队列/租约 + 幂等）。
 *
 * 覆盖：任务落库可续跑、租约过期可被其他 worker 接管、同幂等键不重复扣配额。
 * 需要 PostgreSQL 测试库（DATABASE_URL 或 TEST_DATABASE_URL，库名以 _test 结尾）。
 */
const testStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-bulk-'))
process.env.NODE_ENV = 'test'
process.env.STORAGE_PATH = testStorage

const { getPool } = await import('../src/db/client.js')
const { createVideoJobRepository } = await import('../src/repositories/videoJobRepository.js')
const { createVideoJobWorker } = await import('../src/workers/videoJobWorker.js')
const { videoJobService, NOVEL_JOB_TYPES } = await import('../src/services/videoJobService.js')
const { quotaService } = await import('../src/services/quotaService.js')
const { storageService } = await import('../src/services/storageService.js')
const { createNovelProject, deleteNovelProject } = await import('../src/services/novelProjectService.js')
const { beginPersistentRun, cancelPersistentRun, isCancelledPersistent, finishPersistentRun, getPersistentRunStatus } =
  await import('../src/services/bulkControl.js')
await import('./helpers/pg-teardown.js')

const pool = getPool()
const repo = createVideoJobRepository(pool)
const USER = 'bulk-test-user'

beforeEach(async () => {
  await pool.query('DELETE FROM video_jobs')
})

after(async () => {
  await pool.query('DELETE FROM video_jobs').catch(() => {})
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(testStorage, { recursive: true, force: true })
})

async function makeNovel(title) {
  const project = await createNovelProject({ title })
  return project.id
}

function workerWith(handlers, id = 'w-test') {
  return createVideoJobWorker({ repo, workerId: id, leaseMs: 60_000, novelHandlers: handlers })
}

describe('小说批量任务：持久化与续跑', () => {
  it('任务落库；worker 中断后租约过期由另一个 worker 接管并完成', async () => {
    const novelId = await makeNovel('批量续跑')
    try {
      const { job } = await videoJobService.createNovelJob({
        type: NOVEL_JOB_TYPES.assets,
        userId: USER,
        novelId,
        items: [
          { novelId, assetId: 'a1' },
          { novelId, assetId: 'a2' },
        ],
        idempotencyKey: `resume-${novelId}`,
      })
      assert.equal(job.status, 'queued')
      const persisted = await repo.findById(job.id)
      assert.equal(persisted.total, 2)
      assert.deepEqual(persisted.payload.items.map((i) => i.assetId), ['a1', 'a2'])

      // 直接模拟「第一个 worker 崩溃」：领取后不 finish，等租约过期
      const claimed = await repo.claimNextByTypes('w-crash', -1000, ['novel_asset_batch'])
      assert.equal(claimed.id, job.id)

      // 第二个 worker：recoverExpired → 重新排队 → 接管并全部完成
      const resumed = []
      const healthy = workerWith(
        {
          novel_asset_batch: async ({ item }) => {
            resumed.push(item.assetId)
          },
        },
        'w-healthy'
      )
      const did = await healthy.tick()
      assert.equal(did, job.id)
      assert.deepEqual(resumed, ['a1', 'a2'])

      const done = await repo.findById(job.id)
      assert.equal(done.status, 'succeeded')
      assert.equal(done.completed, 2)
      assert.equal(done.attempt, 2)
    } finally {
      await deleteNovelProject(novelId)
    }
  })

  it('同一幂等键重复提交只建一个任务、只扣一次配额', async () => {
    const novelId = await makeNovel('批量幂等')
    try {
      const key = `idem-${novelId}`
      const before = storageService.getUsage(USER).daily.imageGenerations || 0
      const first = await videoJobService.createNovelJob({
        type: NOVEL_JOB_TYPES.assets,
        userId: USER,
        novelId,
        items: [{ novelId, assetId: 'x1' }, { novelId, assetId: 'x2' }],
        idempotencyKey: key,
      })
      const second = await videoJobService.createNovelJob({
        type: NOVEL_JOB_TYPES.assets,
        userId: USER,
        novelId,
        items: [{ novelId, assetId: 'x1' }, { novelId, assetId: 'x2' }],
        idempotencyKey: key,
      })
      assert.equal(second.replayed, true)
      assert.equal(second.job.id, first.job.id)

      const after = storageService.getUsage(USER).daily.imageGenerations || 0
      assert.equal(after - before, 2)

      const { rows } = await pool.query('SELECT count(*)::int AS n FROM video_jobs WHERE novel_id = $1', [novelId])
      assert.equal(rows[0].n, 1)
    } finally {
      await deleteNovelProject(novelId)
    }
  })

  it('并发提交（并发 4）同一幂等键只落一个任务', async () => {
    const novelId = await makeNovel('批量并发幂等')
    try {
      const key = `race-${novelId}`
      const before = storageService.getUsage(USER).daily.imageGenerations || 0
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          videoJobService.createNovelJob({
            type: NOVEL_JOB_TYPES.assets,
            userId: USER,
            novelId,
            items: [{ novelId, assetId: 'r1' }],
            idempotencyKey: key,
          })
        )
      )
      const ids = new Set(results.map((r) => r.job.id))
      assert.equal(ids.size, 1)
      const after = storageService.getUsage(USER).daily.imageGenerations || 0
      assert.equal(after - before, 1)
    } finally {
      await deleteNovelProject(novelId)
    }
  })
})

describe('小说批量控制：跨进程可见', () => {
  it('begin → isCancelled → cancel → finish 由数据库承载', async () => {
    const novelId = await makeNovel('批量控制')
    try {
      const run = await beginPersistentRun(novelId, { userId: USER })
      assert.equal(run.running, true)
      assert.equal(await isCancelledPersistent(novelId), false)

      const status = await getPersistentRunStatus(novelId)
      assert.equal(status.running, true)
      assert.equal(status.jobId, run.jobId)

      const cancelled = await cancelPersistentRun(novelId)
      assert.equal(cancelled.cancelled, true)
      assert.equal(await isCancelledPersistent(novelId), true)

      const finished = await finishPersistentRun(novelId, { ok: 1, failed: 0 })
      assert.equal(finished.ok, 1)
      assert.ok(finished.jobId)
    } finally {
      await deleteNovelProject(novelId)
    }
  })

  it('未开始的 run 不视为取消', async () => {
    assert.equal(await isCancelledPersistent('never-started-novel'), false)
    const quota = quotaService.checkImageQuota(USER, 0)
    assert.equal(typeof quota.allowed, 'boolean')
  })
})
