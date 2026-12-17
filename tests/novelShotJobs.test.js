import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import request from 'supertest'

/**
 * task-4：逐镜生成 → 持久任务（scope='novel'）→ worker 执行 → 回写镜头。
 *
 * 需要 PostgreSQL（DATABASE_URL 指向 *_test 库）。覆盖：
 *  - POST generate 派发后落 scope='novel' 行，且同 idempotencyKey 幂等；
 *  - worker.tick + 假 backend 完成后 shot.videoUrl 指向 shots/<eid>/shotNN.mp4 且文件存在；
 *  - 取消 → canceled，且不产生新产物；
 *  - 租约过期 → 重排后再次执行。
 */

const testStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-shot-jobs-'))
process.env.NODE_ENV = 'test'
process.env.REQUIRE_AUTH = 'true'
process.env.STORAGE_PATH = testStorage
process.env.VIDEO_JOB_WORKER_ENABLED = 'false'
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-for-dreamreel-testing-only-32chars'

const { default: app } = await import('../src/server.js')
await import('./helpers/pg-teardown.js')
const { authService } = await import('../src/services/authService.js')
const { storageService } = await import('../src/services/storageService.js')
const { createNovelProject, deleteNovelProject } = await import('../src/services/novelProjectService.js')
const { getEpisode } = await import('../src/services/novelEpisodeStore.js')
const { getVideoJobRepository } = await import('../src/repositories/videoJobRepository.js')
const { createVideoJobWorker } = await import('../src/workers/videoJobWorker.js')
const { createNovelShotVideoService } = await import('../src/services/novelShotVideoService.js')
const { getNovelWriteRepositories } = await import('../src/repositories/unitOfWork.js')
const { getPool } = await import('../src/db/client.js')
const config = (await import('../src/config/index.js')).default

const pool = getPool()
const repo = getVideoJobRepository()

function register(prefix) {
  return authService.register({
    username: `${prefix}${Date.now()}${Math.random().toString(16).slice(2, 5)}`,
    email: `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 5)}@example.com`,
    password: 'secret-123',
  })
}

function makeShot(index) {
  return {
    id: `shot-${index}`,
    index,
    description: `镜 ${index}`,
    duration: 5,
    status: 'draft',
    references: [],
    referenceImages: [],
    versions: [],
    prompts: { motion: `motion ${index}`, seedance25: `prompt ${index}` },
  }
}

async function makeEpisode(novelId, shots) {
  const episodeId = `ep-${novelId}`
  await getNovelWriteRepositories().episodes.upsertMany(
    novelId,
    [
      {
        id: episodeId,
        episodeNo: 1,
        title: '第一集',
        logicalKey: 'e1',
        status: 'screenplay',
        screenplay: { shots },
      },
    ],
    { orgId: config.novels.orgId }
  )
  return episodeId
}

function fakeBackend(calls, over = {}) {
  return {
    id: 'fake-single',
    isConfigured: () => true,
    capabilities: () => ({ kind: 'single-shot', maxShotsPerJob: 1, referenceImages: 8, frameRule: 'any' }),
    submit: async (req) => {
      calls.push({ type: 'submit', shots: req.shots.length })
      return { remoteId: 'remote-1', state: 'queued' }
    },
    poll: async () => ({ state: 'completed', videoUrl: null }),
    fetch: async (_id, { outputPath } = {}) => {
      calls.push({ type: 'fetch', outputPath })
      fs.mkdirSync(path.dirname(outputPath), { recursive: true })
      fs.writeFileSync(outputPath, 'VIDEO')
      return { filePath: outputPath }
    },
    cancel: async () => {
      calls.push({ type: 'cancel' })
    },
    ...over,
  }
}

/** 用假 backend 包一层真实服务，保留真实分组/路径/回写逻辑。 */
function shotServiceWith(calls, over) {
  return createNovelShotVideoService({
    backendResolver: () => fakeBackend(calls, over),
    storagePath: testStorage,
    sleep: async () => {},
  })
}

let owner
let other
let novel
let episodeId

before(async () => {
  owner = register('shotjobowner')
  other = register('shotjobother')
  novel = await createNovelProject({ title: '逐镜任务测试', ownerId: owner.user.id })
})

beforeEach(async () => {
  // 同一进程内其他套件也会消耗当日视频配额：每个用例前重置，避免测试互相影响
  for (const user of [owner, other]) storageService.data.usage[user.user.id] = {}
  await pool.query('DELETE FROM video_jobs WHERE novel_id = $1', [novel.id])
  episodeId = await makeEpisode(novel.id, [makeShot(1), makeShot(2)])
})

after(async () => {
  await pool.query('DELETE FROM video_jobs WHERE novel_id = $1', [novel.id]).catch(() => {})
  if (novel) await deleteNovelProject(novel.id).catch(() => {})
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(testStorage, { recursive: true, force: true })
})

describe('novel shot jobs', () => {
  it('POST generate 落 scope=novel 行，且同一 idempotencyKey 幂等', async () => {
    const body = { shotIds: undefined, idempotencyKey: 'shot-idem-1' }
    const first = await request(app)
      .post(`/api/novels/${novel.id}/episodes/${episodeId}/shots/shot-1/generate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send(body)
    assert.equal(first.status, 202, JSON.stringify(first.body))
    const jobId = first.body.data.jobId
    assert.ok(jobId, '必须返回 jobId')
    // 兼容旧客户端：一个发布周期内仍带 generating
    assert.equal(first.body.data.generating, true)

    const replay = await request(app)
      .post(`/api/novels/${novel.id}/episodes/${episodeId}/shots/shot-1/generate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send(body)
    assert.equal(replay.status, 202)
    assert.equal(replay.body.data.jobId, jobId)
    assert.equal(replay.body.data.replayed, true)

    const { rows } = await pool.query('SELECT * FROM video_jobs WHERE novel_id = $1', [novel.id])
    assert.equal(rows.length, 1, '幂等键只能有一行')
    assert.equal(rows[0].scope, 'novel')
    assert.equal(rows[0].project_id, null)
    assert.equal(rows[0].episode_id, episodeId)
    assert.equal(rows[0].type, 'novel_shots')
    assert.equal(rows[0].status, 'queued')

    // 任务详情：小说 owner 可读，其他用户 403
    const detail = await request(app)
      .get(`/api/video/jobs/${jobId}`)
      .set('Authorization', `Bearer ${owner.token}`)
    assert.equal(detail.status, 200)
    const forbidden = await request(app)
      .get(`/api/video/jobs/${jobId}`)
      .set('Authorization', `Bearer ${other.token}`)
    assert.equal(forbidden.status, 403)
  })

  it('worker.tick：假 backend 完成后 shot.videoUrl 指向 shots/<eid>/shotNN.mp4 且文件存在', async () => {
    const calls = []
    const worker = createVideoJobWorker({
      repo,
      createShotVideoService: () => shotServiceWith(calls),
    })

    const res = await request(app)
      .post(`/api/novels/${novel.id}/episodes/${episodeId}/shots/generate-batch`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ shotIds: ['shot-1', 'shot-2'] })
    assert.equal(res.status, 202, JSON.stringify(res.body))
    const jobId = res.body.data.jobId

    assert.equal(await worker.tick(), jobId)

    const job = await repo.findById(jobId)
    assert.equal(job.status, 'succeeded', JSON.stringify({ errorCode: job.errorCode, errorMessage: job.errorMessage, message: job.message }))
    assert.equal(job.completed, 2)

    const episode = await getEpisode(novel.id, episodeId)
    for (const index of [1, 2]) {
      const shot = episode.screenplay.shots.find((s) => s.index === index)
      const nn = String(index).padStart(2, '0')
      assert.equal(
        shot.videoUrl,
        `/storage/videos/novels/${novel.id}/shots/${episodeId}/shot${nn}.mp4`
      )
      assert.equal(shot.status, 'completed')
      assert.ok(shot.versions.length >= 1, '必须追加版本记录')
      assert.ok(shot.lastGeneration?.at, '必须记录 lastGeneration')
      const abs = path.join(testStorage, 'videos', 'novels', novel.id, 'shots', episodeId, `shot${nn}.mp4`)
      assert.ok(fs.existsSync(abs), `产物必须存在：${abs}`)
    }
  })

  it('取消：worker 收口为 canceled 且不产生新产物', async () => {
    const calls = []
    const worker = createVideoJobWorker({
      repo,
      createShotVideoService: () => shotServiceWith(calls),
    })
    const res = await request(app)
      .post(`/api/novels/${novel.id}/episodes/${episodeId}/shots/shot-1/generate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
    const jobId = res.body.data.jobId
    await repo.requestCancel(jobId)

    await worker.tick()

    const job = await repo.findById(jobId)
    assert.equal(job.status, 'canceled')
    const episode = await getEpisode(novel.id, episodeId)
    assert.equal(episode.screenplay.shots.find((s) => s.index === 1).videoUrl ?? null, null)
    assert.equal(calls.filter((c) => c.type === 'fetch').length, 0, '取消后不得下载新产物')
  })

  it('租约过期：recoverExpired 重排后由 worker 再次执行成功', async () => {
    const calls = []
    const worker = createVideoJobWorker({
      repo,
      createShotVideoService: () => shotServiceWith(calls),
    })
    const res = await request(app)
      .post(`/api/novels/${novel.id}/episodes/${episodeId}/shots/shot-1/generate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
    const jobId = res.body.data.jobId

    // 模拟一个 worker 领了任务后挂掉：running + 过期租约 + 未达 maxAttempts
    await pool.query(
      `UPDATE video_jobs
       SET status = 'running', worker_id = 'dead-worker',
           lease_expires_at = now() - interval '1 minute', attempt = 1
       WHERE id = $1`,
      [jobId]
    )

    assert.equal(await worker.tick(), jobId)
    const job = await repo.findById(jobId)
    assert.equal(job.status, 'succeeded')
    assert.equal(job.attempt, 2)
    const episode = await getEpisode(novel.id, episodeId)
    assert.ok(episode.screenplay.shots.find((s) => s.index === 1).videoUrl)
  })
})
