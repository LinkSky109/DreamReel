import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import request from 'supertest'
import app from '../src/server.js'
import { createNovelProject, deleteNovelProject, novelDir } from '../src/services/novelProjectService.js'
import { ingestNovel } from '../src/services/novelChunkService.js'
import { getPool } from '../src/db/client.js'
import { createVideoJobRepository } from '../src/repositories/videoJobRepository.js'
import { createVideoJobWorker } from '../src/workers/videoJobWorker.js'
import { storageService } from '../src/services/storageService.js'
import { authService } from '../src/services/authService.js'
import { videoJobService, NOVEL_JOB_TYPES } from '../src/services/videoJobService.js'
import './helpers/pg-teardown.js'

/**
 * 小说域写接口契约回归（R2-T2.1）。
 *
 * - 非法 body/query → 422 + 统一 error envelope；
 * - 合法 body 能穿过校验进入 service/handler（用真实项目 + mock provider 验证）；
 * - 需要 PostgreSQL 测试库（TEST_DATABASE_URL 以 _test 结尾），由测试运行器提供。
 */

const SAMPLE = `第1章 起点
张三走在路上，张三看见李四。
李四说：张三你好。
第2章 转折
王五出现，王五和张三对望。
`

function assertValidationError(res, field) {
  assert.equal(res.status, 422, `expected 422, got ${res.status}: ${JSON.stringify(res.body)}`)
  assert.equal(res.body.success, false)
  assert.equal(res.body.error.code, 'VALIDATION_ERROR')
  assert.ok(Array.isArray(res.body.error.details), 'details should be an array')
  if (field) {
    assert.ok(
      res.body.error.details.some((d) => d.path === field || d.path.startsWith(`${field}.`)),
      `details should mention ${field}: ${JSON.stringify(res.body.error.details)}`
    )
  }
}

describe('小说域写接口契约校验', () => {
  let id
  let seasonId
  let episodeId
  const pool = getPool()
  const repo = createVideoJobRepository(pool)

  // video_jobs 自带幂等唯一索引；每个用例前清空，避免跨用例残留导致复用旧任务。
  beforeEach(async () => {
    await pool.query('DELETE FROM video_jobs')
  })

  before(async () => {
    const project = await createNovelProject({ title: '契约校验测试' })
    id = project.id
    await ingestNovel(id, { sourceType: 'text', text: SAMPLE })

    const plan = await request(app)
      .post(`/api/novels/${id}/series/plan`)
      .send({ episodesPerSeason: 1, useLLM: false })
    assert.equal(plan.status, 200, JSON.stringify(plan.body))

    const seasons = await request(app).get(`/api/novels/${id}/seasons`)
    assert.equal(seasons.status, 200)
    seasonId = seasons.body.data[0].id

    const episodes = await request(app).get(`/api/novels/${id}/episodes`)
    assert.equal(episodes.status, 200)
    episodeId = episodes.body.data[0].id
  })

  after(async () => {
    await pool.query('DELETE FROM video_jobs').catch(() => {})
    if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
    try {
      await deleteNovelProject(id)
    } catch {
      /* 测试失败时项目可能未落库，忽略清理错误 */
    }
    try {
      fs.rmSync(novelDir(id), { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('series/plan：非法数值 → 422', async () => {
    const res = await request(app)
      .post(`/api/novels/${id}/series/plan`)
      .send({ episodesPerSeason: 'abc' })
    assertValidationError(res, 'episodesPerSeason')

    const zero = await request(app)
      .post(`/api/novels/${id}/series/plan`)
      .send({ episodeSeconds: 0 })
    assertValidationError(zero, 'episodeSeconds')
  })

  it('series/plan：合法 body 进入 service', async () => {
    const res = await request(app)
      .post(`/api/novels/${id}/series/plan`)
      .send({
        episodesPerSeason: 1,
        episodeSeconds: 90,
        charsPerSecond: 4.5,
        tolerance: 30,
        maxChapters: 2,
        useLLM: false,
        provider: 'heuristic',
        force: false,
      })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.success, true)
    assert.ok(res.body.data.episodes >= 2)
    assert.ok(res.body.data.seasons >= 1)
  })

  it('outline GET：非法 query → 422，合法 query 进入 service', async () => {
    const bad = await request(app).get(`/api/novels/${id}/episodes/${episodeId}/outline?force=maybe`)
    assertValidationError(bad, 'force')

    const ok = await request(app).get(`/api/novels/${id}/episodes/${episodeId}/outline?force=1`)
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.data.provider, 'heuristic')
  })

  it('outline POST/PUT：非法 body → 422，合法 body 进入 service', async () => {
    const bad = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/outline`)
      .send({ force: 'nope' })
    assertValidationError(bad, 'force')

    const badPut = await request(app)
      .put(`/api/novels/${id}/episodes/${episodeId}/outline`)
      .send({ provider: 123 })
    assertValidationError(badPut, 'provider')

    const ok = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/outline`)
      .send({ force: true, useLLM: false })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.data.provider, 'heuristic')

    const okPut = await request(app)
      .put(`/api/novels/${id}/episodes/${episodeId}/outline`)
      .send({ force: false })
    assert.equal(okPut.status, 200, JSON.stringify(okPut.body))
  })

  it('compose：非法 seconds → 422，合法 body 进入 service', async () => {
    const bad = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/compose`)
      .send({ seconds: 0 })
    assertValidationError(bad, 'seconds')

    // 未生成素材时 service 会抛业务错误（400），证明请求已穿过校验层。
    const ok = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/compose`)
      .send({ seconds: 5 })
    assert.equal(ok.status, 400, JSON.stringify(ok.body))
    assert.equal(ok.body.success, false)
    assert.match(ok.body.error, /素材/)
  })

  it('script：非法 provider → 422，合法 body 进入 service', async () => {
    const bad = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/script`)
      .send({ provider: 123 })
    assertValidationError(bad, 'provider')

    const ok = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/script`)
      .send({ provider: 'heuristic' })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.ok(ok.body.data.screenplay.shots.length >= 1)
  })

  it('assets：非法布尔 → 422，合法 body 进入 service', async () => {
    const bad = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: 'yes' })
    assertValidationError(bad, 'image')

    const ok = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.success, true)
  })

  it('assets：shotCount 边界（1/200 合法，0/201/小数 422）', async () => {
    for (const shotCount of [0, 201, 1.5, 'abc']) {
      const bad = await request(app)
        .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
        .send({ image: false, audio: false, video: false, shotCount })
      assertValidationError(bad, 'shotCount')
    }

    for (const shotCount of [1, 200]) {
      const ok = await request(app)
        .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
        .send({ image: false, audio: false, video: false, shotCount })
      assert.equal(ok.status, 200, `shotCount=${shotCount}: ${JSON.stringify(ok.body)}`)
      assert.equal(ok.body.success, true)
    }
  })

  it('assets：无参数等价空对象（默认行为），非法时长 422', async () => {
    const empty = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false })
    assert.equal(empty.status, 200, JSON.stringify(empty.body))
    assert.equal(empty.body.success, true)

    for (const duration of [0, -1, 3601]) {
      const bad = await request(app)
        .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
        .send({ image: false, audio: false, video: false, duration })
      assertValidationError(bad, 'duration')
    }
  })

  it('assets：未知画幅与 resolution 穿过校验（provider 层决定支持度），空串 422', async () => {
    const unknown = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, aspectRatio: '4:3', resolution: '480p' })
    assert.equal(unknown.status, 200, JSON.stringify(unknown.body))
    assert.equal(unknown.body.success, true)

    const bad = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, aspectRatio: '' })
    assertValidationError(bad, 'aspectRatio')
  })

  it('assets：referenceImages 上限 20 与非法元素', async () => {
    const atLimit = Array.from({ length: 20 }, (_, i) => `/storage/images/novels/ref-${i}.png`)
    const ok = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, referenceImages: atLimit })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))

    const overLimit = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, referenceImages: [...atLimit, '/storage/extra.png'] })
    assertValidationError(overLimit, 'referenceImages')

    const badElement = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, referenceImages: ['/storage/ok.png', 42] })
    assertValidationError(badElement, 'referenceImages')

    const blankElement = await request(app)
      .post(`/api/novels/${id}/episodes/${episodeId}/assets`)
      .send({ image: false, audio: false, video: false, referenceImages: ['   '] })
    assertValidationError(blankElement, 'referenceImages')
  })

  it('seasons bulk：非法 task/limit → 422，合法 body 进入 service', async () => {
    const badTask = await request(app)
      .post(`/api/novels/${id}/seasons/${seasonId}/bulk`)
      .send({ task: 'unknown' })
    assertValidationError(badTask, 'task')

    const badLimit = await request(app)
      .post(`/api/novels/${id}/seasons/${seasonId}/bulk`)
      .send({ limit: 0 })
    assertValidationError(badLimit, 'limit')

    const ok = await request(app)
      .post(`/api/novels/${id}/seasons/${seasonId}/bulk`)
      .send({ task: 'script', limit: 1, concurrency: 1, onlyMissing: true })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.success, true)
    // 上一用例已生成剧本 → onlyMissing 无待处理集：返回 idle 且不建任务（不得凭空入队）
    const noWork = ok.body.data.remaining === 0
    if (noWork) {
      assert.equal(ok.body.data.jobId, null)
      assert.equal(ok.body.data.status, 'idle')
      assert.equal(ok.body.data.enqueued, 0)
    } else {
      assert.ok(ok.body.data.jobId, '批量任务应返回 jobId')
      assert.equal(ok.body.data.ok, 0)
      assert.equal(ok.body.data.failed, 0)
      const job = await repo.findById(ok.body.data.jobId)
      assert.equal(job.type, 'season_episode_batch')
      assert.ok(job.payload.items.length >= 1)
      assert.equal(job.payload.items[0].task, 'script')
    }
  })

  it('seasons assets bulk-generate：非法 concurrency → 422，合法 body 进入 service', async () => {
    const bad = await request(app)
      .post(`/api/novels/${id}/seasons/${seasonId}/assets/bulk-generate`)
      .send({ concurrency: 99 })
    assertValidationError(bad, 'concurrency')

    const ok = await request(app)
      .post(`/api/novels/${id}/seasons/${seasonId}/assets/bulk-generate`)
      .send({ limit: 1, concurrency: 1 })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.success, true)
  })

  it('批量入队：幂等键重复提交复用同一任务，不重复扣额度', async () => {
    const key = `contracts-idem-${Date.now()}`
    // 用真实登录用户：匿名身份按设计不扣额度，无法验证「只扣一次」。
    const suffix = `${Date.now()}${Math.random().toString(16).slice(2, 6)}`
    const { token, user } = authService.register({
      username: `contracts${suffix}`,
      email: `contracts-${suffix}@example.com`,
      password: 'secret-123',
    })
    const submit = () =>
      request(app)
        .post(`/api/novels/${id}/assets/bulk-generate`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ limit: 1, concurrency: 1 })
    // 先造 2 张待出图设定图，否则批量接口因无待处理项直接返回 idle。
    for (const name of ['张三', '李四']) {
      const created = await request(app).post(`/api/novels/${id}/assets`).send({ category: 'character', name, prompt: '测试' })
      assert.equal(created.status, 201, JSON.stringify(created.body))
    }
    const usageBefore = storageService.getUsage(user.id).daily.imageGenerations || 0

    const first = await submit()
    assert.equal(first.status, 200, JSON.stringify(first.body))
    const second = await submit()
    assert.equal(second.status, 200, JSON.stringify(second.body))
    // 第二次命中同一幂等键：复用同一任务（replayed=true），不再产生新任务。
    assert.ok(first.body.data.jobId, '第一次应创建任务')
    assert.equal(first.body.data.replayed, false)
    assert.equal(second.body.data.replayed, true)
    assert.equal(second.body.data.jobId, first.body.data.jobId)
    assert.equal(second.body.data.enqueued, first.body.data.enqueued)

    const { rows } = await pool.query('SELECT count(*)::int AS n FROM video_jobs WHERE idempotency_key = $1', [key])
    assert.equal(rows[0].n, 1, '同幂等键只落一行任务')
    const usageAfter = storageService.getUsage(user.id).daily.imageGenerations || 0
    assert.equal(usageAfter - usageBefore, 1, '只按第一份入队项扣一次额度')
  })

  it('租约接管：过期 running 任务由另一 worker 重新领取并完成', async () => {
    const { job } = await videoJobService.createNovelJob({
      type: NOVEL_JOB_TYPES.assets,
      userId: 'contracts-lease-user',
      novelId: id,
      items: [{ novelId: id, assetId: 'lease-1' }],
      idempotencyKey: `contracts-lease-${Date.now()}`,
    })
    const claimed = await repo.claimNextByTypes('w-crash', -1000, [NOVEL_JOB_TYPES.assets])
    assert.equal(claimed.id, job.id)
    assert.equal(claimed.status, 'running')

    const handled = []
    const worker = createVideoJobWorker({
      repo,
      workerId: 'w-rescue',
      leaseMs: 60_000,
      novelHandlers: { [NOVEL_JOB_TYPES.assets]: async ({ item }) => { handled.push(item.assetId) } },
    })
    assert.equal(await worker.tick(), job.id)
    assert.deepEqual(handled, ['lease-1'])
    const done = await repo.findById(job.id)
    assert.equal(done.status, 'succeeded')
    assert.equal(done.attempt, 2)
  })

})
