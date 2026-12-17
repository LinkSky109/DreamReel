import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import pg from 'pg'
import request from 'supertest'

/**
 * 017 迁移 + video_jobs 双域仓储最小 PG 测试。
 *
 * 依赖：已迁移到最新（含 017）的 PostgreSQL 测试库。
 * - 独立运行：先 node -e "import('./scripts/lib/test-postgres.js').then(m=>m.prepareTestDatabase())"，
 *   再 DATABASE_URL=<_test 库> node --test tests/videoJobNovelScope.test.js；
 * - 整套运行：npm test 已准备并迁移测试库。
 *
 * 所有读写都在一个事务里（仓储通过 pool 兼容的 { query } 注入），结束后回滚，
 * 不留数据；与并发运行的其它测试文件互不可见。
 * 领取类断言只校验 scope，因为 queue 里可能有其它测试文件的任务。
 */
process.env.NODE_ENV = 'test'
// 路由层用例需要登录态且不能让后台 worker 抢任务；必须在 import config 之前设置。
const apiStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-jobs-api-'))
process.env.STORAGE_PATH = apiStorage
process.env.REQUIRE_AUTH = 'true'
process.env.VIDEO_JOB_WORKER_ENABLED = 'false'
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-for-dreamreel-testing-only-32chars'

const { databaseUrl } = await import('../src/db/config.js')
const { createVideoJobRepository } = await import('../src/repositories/videoJobRepository.js')

const client = new pg.Client({ connectionString: databaseUrl() })
// 仓储只调用 pool.query；把事务内单连接包装成 pool 形态。
const txPool = { query: (...args) => client.query(...args) }
const repo = createVideoJobRepository(txPool)

/** 预期失败的写入：用 savepoint 隔离，避免中止整个测试事务。 */
async function expectReject(sql, params, pattern) {
  await client.query('SAVEPOINT expected_error')
  await assert.rejects(client.query(sql, params), pattern)
  await client.query('ROLLBACK TO SAVEPOINT expected_error')
  await client.query('RELEASE SAVEPOINT expected_error')
}

const USER = 'novel-scope-test-user'
const NOVEL = 'novel-scope-test-novel'
const EPISODE_1 = 'novel-scope-test-ep-1'
const EPISODE_2 = 'novel-scope-test-ep-2'

before(async () => {
  await client.connect()
  const { rows } = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_name = 'video_jobs' AND column_name = 'scope'`
  )
  assert.equal(rows.length, 1, 'video_jobs 缺少 017 的 scope 列：请先迁移测试库')
  await client.query('BEGIN')
  await client.query(
    `INSERT INTO novels (id, org_id, title) VALUES ($1, 'default', 'novel scope test')
     ON CONFLICT (id) DO NOTHING`,
    [NOVEL]
  )
  for (const [id, no] of [
    [EPISODE_1, 1],
    [EPISODE_2, 2],
  ]) {
    await client.query(
      `INSERT INTO episodes (id, org_id, novel_id, episode_no, title)
       VALUES ($1, 'default', $2, $3, '')
       ON CONFLICT (id) DO NOTHING`,
      [id, NOVEL, no]
    )
  }
})

// ---- 路由层：GET /api/video/novel-jobs 校验与鉴权 ----
// 单独用隔离存储 + 应用实例，必须在导入 app 前设置 env。

const { default: app } = await import('../src/server.js')
const { authService } = await import('../src/services/authService.js')
const { storageService } = await import('../src/services/storageService.js')
const { getPool } = await import('../src/db/client.js')
const { createVideoJobRepository: createApiRepo } = await import('../src/repositories/videoJobRepository.js')
const { createNovelShotVideoService, buildFilmJobRequest } = await import(
  '../src/services/novelShotVideoService.js'
)
const apiPool = getPool()
const apiRepo = createApiRepo(apiPool)

const API_NOVEL_OWNED = 'novel-list-api-owned'
const API_NOVEL_OTHER = 'novel-list-api-other'
const API_EPISODE = 'novel-list-api-ep-1'

function registerApiUser(prefix) {
  return authService.register({
    username: `${prefix}${Date.now()}${Math.random().toString(16).slice(2, 5)}`,
    email: `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 5)}@example.com`,
    password: 'secret-123',
  })
}

async function seedApiNovels(ownerId, otherId) {
  for (const [id, owner] of [
    [API_NOVEL_OWNED, ownerId],
    [API_NOVEL_OTHER, otherId],
  ]) {
    await apiPool.query(
      `INSERT INTO novels (id, org_id, owner_id, title) VALUES ($1, 'default', $2, 'list api')
       ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id`,
      [id, owner]
    )
  }
  await apiPool.query(
    `INSERT INTO episodes (id, org_id, novel_id, episode_no, title)
     VALUES ($1, 'default', $2, 1, '')
     ON CONFLICT (id) DO NOTHING`,
    [API_EPISODE, API_NOVEL_OWNED]
  )
}

after(async () => {
  await apiPool.query('DELETE FROM video_jobs WHERE novel_id = ANY($1)', [[API_NOVEL_OWNED, API_NOVEL_OTHER]]).catch(() => {})
  await apiPool.query('DELETE FROM episodes WHERE novel_id = ANY($1)', [[API_NOVEL_OWNED, API_NOVEL_OTHER]]).catch(() => {})
  await apiPool.query('DELETE FROM novels WHERE id = ANY($1)', [[API_NOVEL_OWNED, API_NOVEL_OTHER]]).catch(() => {})
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(apiStorage, { recursive: true, force: true })
})

describe('GET /api/video/novel-jobs：鉴权与参数校验', () => {
  it('未登录 401', async () => {
    const res = await request(app).get(`/api/video/novel-jobs?novelId=${API_NOVEL_OWNED}`)
    assert.equal(res.status, 401)
  })

  it('非 owner 403，且列表只返回本人任务', async () => {
    const owner = registerApiUser('listowner')
    const other = registerApiUser('listother')
    await seedApiNovels(owner.user.id, other.user.id)
    await apiRepo.create({
      userId: owner.user.id,
      projectId: null,
      scope: 'novel',
      novelId: API_NOVEL_OWNED,
      episodeId: API_EPISODE,
      type: 'novel_shots',
      shotIds: ['api-shot-1'],
      total: 1,
    })
    await apiRepo.create({
      userId: other.user.id,
      projectId: null,
      scope: 'novel',
      novelId: API_NOVEL_OTHER,
      type: 'novel_shots',
      shotIds: ['api-shot-2'],
      total: 1,
    })

    const forbidden = await request(app)
      .get(`/api/video/novel-jobs?novelId=${API_NOVEL_OWNED}`)
      .set('Authorization', `Bearer ${other.token}`)
    assert.equal(forbidden.status, 403)

    const mine = await request(app)
      .get(`/api/video/novel-jobs?novelId=${API_NOVEL_OWNED}`)
      .set('Authorization', `Bearer ${owner.token}`)
    assert.equal(mine.status, 200, JSON.stringify(mine.body))
    assert.ok(mine.body.items.length >= 1)
    assert.ok(mine.body.items.every((item) => item.userId === owner.user.id))
    assert.ok(mine.body.items.every((item) => item.novelId === API_NOVEL_OWNED))
  })

  it('非法参数 422（VALIDATION_ERROR）', async () => {
    const owner = registerApiUser('listinvalid')
    await seedApiNovels(owner.user.id, owner.user.id)
    const missing = await request(app)
      .get('/api/video/novel-jobs')
      .set('Authorization', `Bearer ${owner.token}`)
    assert.equal(missing.status, 422)
    assert.equal(missing.body.error?.code, 'VALIDATION_ERROR')

    const badLimit = await request(app)
      .get(`/api/video/novel-jobs?novelId=${API_NOVEL_OWNED}&limit=1000`)
      .set('Authorization', `Bearer ${owner.token}`)
    assert.equal(badLimit.status, 422)
    assert.equal(badLimit.body.error?.code, 'VALIDATION_ERROR')
  })
})

after(async () => {
  await client.query('ROLLBACK').catch(() => {})
  await client.end().catch(() => {})
})

function projectJob(overrides = {}) {
  return {
    userId: USER,
    projectId: 'project-legacy-1',
    type: 'video_batch',
    shotIds: ['p-shot-1', 'p-shot-2'],
    total: 2,
    ...overrides,
  }
}

function novelJob(overrides = {}) {
  return {
    userId: USER,
    projectId: null,
    scope: 'novel',
    novelId: NOVEL,
    episodeId: EPISODE_1,
    aspectRatio: '9:16',
    resolution: '1080p',
    provider: 'seedance',
    model: 'seedance-1-0-lite',
    type: 'novel_shots',
    shotIds: ['n-shot-1'],
    total: 1,
    ...overrides,
  }
}

describe('017 迁移：video_jobs 双域结构与约束', () => {
  it('scope 默认 project，project_id 可为空，小说列已存在', async () => {
    const { rows } = await client.query(
      `SELECT column_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_name = 'video_jobs' AND column_name IN
         ('scope', 'novel_id', 'episode_id', 'aspect_ratio', 'resolution', 'provider', 'model', 'project_id')
       ORDER BY column_name`
    )
    const byName = Object.fromEntries(rows.map((r) => [r.column_name, r]))
    assert.equal(byName.scope.is_nullable, 'NO')
    assert.match(byName.scope.column_default, /'project'/)
    assert.equal(byName.project_id.is_nullable, 'YES')
    for (const name of ['novel_id', 'episode_id', 'aspect_ratio', 'resolution', 'provider', 'model']) {
      assert.ok(byName[name], `缺少列 ${name}`)
      assert.equal(byName[name].is_nullable, 'YES')
    }
  })

  it('拒绝非法 scope、缺归属键与项目域带 episode_id', async () => {
    await expectReject(
      `INSERT INTO video_jobs (id, user_id, project_id, scope, type) VALUES ('bad-1', $1, 'p', 'bogus', 'video_batch')`,
      [USER],
      /video_jobs_scope_check/
    )
    await expectReject(
      `INSERT INTO video_jobs (id, user_id, scope, type) VALUES ('bad-2', $1, 'novel', 'novel_shots')`,
      [USER],
      /video_jobs_scope_ref_check/
    )
    await expectReject(
      `INSERT INTO video_jobs (id, user_id, project_id, scope, episode_id, type)
       VALUES ('bad-3', $1, 'p', 'project', $2, 'video_batch')`,
      [USER, EPISODE_1],
      /video_jobs_episode_scope_check/
    )
  })

  it('小说外键失效时拒绝写入', async () => {
    await expectReject(
      `INSERT INTO video_jobs (id, user_id, scope, novel_id, type)
       VALUES ('bad-4', $1, 'novel', 'no-such-novel', 'novel_shots')`,
      [USER],
      /video_jobs_novel_fk/
    )
  })

  it('旧行只读默认值归入项目域，不被重写', async () => {
    await client.query(
      `INSERT INTO video_jobs (id, user_id, project_id, type, shot_ids)
       VALUES ('legacy-row', $1, 'p-legacy', 'video_batch', '["s1"]'::jsonb)`,
      [USER]
    )
    const job = await repo.findById('legacy-row')
    assert.equal(job.scope, 'project')
    assert.equal(job.projectId, 'p-legacy')
    assert.equal(job.novelId, null)
    assert.equal(job.episodeId, null)
    assert.equal(job.aspectRatio, null)
  })
})

describe('仓储：项目域行为不变', () => {
  it('create 默认 scope=project，查询/列表/幂等与旧逻辑一致', async () => {
    const job = await repo.create(projectJob({ idempotencyKey: 'idem-project-1' }))
    assert.equal(job.scope, 'project')
    assert.equal(job.projectId, 'project-legacy-1')
    assert.equal(job.novelId, null)
    assert.equal(job.episodeId, null)
    assert.deepEqual(job.shotIds, ['p-shot-1', 'p-shot-2'])

    const replay = await repo.findByIdempotencyKey(USER, 'video_batch', 'idem-project-1')
    assert.equal(replay.id, job.id)

    const listed = await repo.listByProject('project-legacy-1')
    assert.deepEqual(
      listed.map((item) => item.id),
      [job.id]
    )
  })

  it('按 scope=project 领取只拿项目域任务', async () => {
    const job = await repo.create(projectJob({ projectId: 'project-claim-0' }))
    const claimed = await repo.claimNext('w-project', 60_000, { scope: 'project' })
    assert.ok(claimed, '队列中应有项目域任务')
    assert.equal(claimed.scope, 'project')
    assert.equal(claimed.status, 'running')
    // 至少我们刚建的任务在队列里；不强制它就是被领到的那个（可能有并发测试文件的任务）。
    assert.ok(job.id)
  })

  it('项目域任务不写 novel 列，listByNovel 不返回项目任务', async () => {
    const job = await repo.create(projectJob({ projectId: 'project-other' }))
    const novelList = await repo.listByNovel(NOVEL)
    assert.ok(!novelList.some((item) => item.id === job.id))
    const projectList = await repo.listByProject('project-other')
    assert.equal(projectList.length, 1)
    assert.equal(projectList[0].novelId, null)
    assert.equal(projectList[0].scope, 'project')
  })

  it('缺少 projectId 的项目域任务被拒绝', async () => {
    await assert.rejects(repo.create(projectJob({ projectId: null })), /projectId/)
  })
})

describe('仓储：小说域 scope 与 novel 字段', () => {
  it('create 写入并回读 scope/novel 字段', async () => {
    const job = await repo.create(novelJob({ idempotencyKey: 'idem-novel-1' }))
    assert.equal(job.scope, 'novel')
    assert.equal(job.projectId, null)
    assert.equal(job.novelId, NOVEL)
    assert.equal(job.episodeId, EPISODE_1)
    assert.equal(job.aspectRatio, '9:16')
    assert.equal(job.resolution, '1080p')
    assert.equal(job.provider, 'seedance')
    assert.equal(job.model, 'seedance-1-0-lite')
    assert.equal(job.type, 'novel_shots')

    const replay = await repo.findByIdempotencyKey(USER, 'novel_shots', 'idem-novel-1')
    assert.equal(replay.id, job.id)
    assert.equal(replay.scope, 'novel')
    assert.equal(replay.episodeId, EPISODE_1)
  })

  it('缺少 novelId 的小说域任务被拒绝', async () => {
    await assert.rejects(repo.create(novelJob({ novelId: null })), /novelId/)
  })

  it('listByNovel 只列本小说任务，可按集过滤', async () => {
    const ep1 = await repo.create(novelJob({ idempotencyKey: 'list-ep1' }))
    const ep2 = await repo.create(novelJob({ episodeId: EPISODE_2, idempotencyKey: 'list-ep2' }))
    const all = await repo.listByNovel(NOVEL)
    const ids = all.map((item) => item.id)
    assert.ok(ids.includes(ep1.id) && ids.includes(ep2.id))
    assert.ok(all.every((item) => item.scope === 'novel' && item.novelId === NOVEL))

    const onlyEp2 = await repo.listByNovel(NOVEL, { episodeId: EPISODE_2 })
    assert.deepEqual(
      onlyEp2.map((item) => item.id),
      [ep2.id]
    )
    assert.equal((await repo.listByNovel('other-novel')).length, 0)
  })

  it('claimNext 按 scope 过滤，小说任务不会被项目域领取', async () => {
    await repo.create(projectJob({ projectId: 'project-claim-1' }))
    await repo.create(novelJob({ idempotencyKey: 'claim-novel' }))

    const claimedNovel = await repo.claimNext('w-novel', 60_000, { scope: 'novel' })
    assert.ok(claimedNovel, '队列中应有小说域任务')
    assert.equal(claimedNovel.scope, 'novel')
    assert.equal(claimedNovel.status, 'running')
    assert.equal(claimedNovel.novelId !== null, true)

    const claimedProject = await repo.claimNext('w-project-2', 60_000, { scope: 'project' })
    assert.ok(claimedProject)
    assert.equal(claimedProject.scope, 'project')

    // 不带 scope 的旧调用仍可领取任意域的 queued 任务。
    const claimedAny = await repo.claimNext('w-any', 60_000)
    assert.ok(claimedAny)
    assert.ok(['project', 'novel'].includes(claimedAny.scope))
  })

  it('取消与租约恢复沿用同一套机制', async () => {
    await repo.create(novelJob({ idempotencyKey: 'cancel-novel' }))
    const claimed = await repo.claimNext('w-cancel', -1000, { scope: 'novel' })
    assert.ok(claimed)
    assert.equal(claimed.scope, 'novel')
    assert.equal(await repo.heartbeat(claimed.id, 'w-cancel', 60_000), true)

    const canceled = await repo.requestCancel(claimed.id)
    assert.equal(canceled.cancelRequested, true)
    assert.equal(await repo.isCancelRequested(claimed.id), true)
    await repo.finish(claimed.id, 'canceled', { workerId: 'w-cancel' })
    const done = await repo.findById(claimed.id)
    assert.equal(done.status, 'canceled')

    await repo.create(novelJob({ idempotencyKey: 'expire-novel' }))
    const lease = await repo.claimNext('w-expire', -1000, { scope: 'novel' })
    assert.ok(lease)
    const recovered = await repo.recoverExpired()
    assert.ok(recovered.failed.includes(lease.id) || recovered.requeued.includes(lease.id))
  })
})

describe('buildFilmJobRequest / runEpisode：任务画幅参数', () => {
  const filmBackend = {
    id: 'film-service',
    isConfigured: () => true,
    capabilities: () => ({ kind: 'multi-shot-film', maxShotsPerJob: 6, referenceImages: 0, frameRule: '4n+1' }),
    submit: async () => ({ remoteId: 'r-1', state: 'queued' }),
    poll: async () => ({ state: 'completed', videoUrl: null }),
    fetch: async (_id, { outputPath } = {}) => {
      if (outputPath) fs.writeFileSync(outputPath, 'FILM')
      return { filePath: outputPath || '/tmp/x.mp4' }
    },
    cancel: async () => {},
  }

  function filmEpisode(videoSpec) {
    const shots = [
      { id: 'fs-1', index: 1, duration: 5, prompts: { motion: 'push in' } },
      { id: 'fs-2', index: 2, duration: 5, prompts: { motion: 'pan left' } },
    ]
    return {
      id: 'ep-film',
      novelId: 'novel-film',
      episodeNo: 1,
      screenplay: { shots },
      payload: videoSpec ? { videoSpec } : {},
    }
  }

  it('episode 无 videoSpec 时使用任务上的画幅/分辨率', () => {
    const req = buildFilmJobRequest(filmEpisode(null), filmEpisode(null).screenplay.shots, filmBackend, 1, {
      aspectRatio: '16:9',
      resolution: '720p',
    })
    assert.equal(req.orientation, 'landscape')
    assert.equal(req.shots[0].aspectRatio, '16:9')
    assert.equal(req.shots[0].resolution, '720p')
  })

  it('episode 级 videoSpec 优先于任务画幅', () => {
    const episode = filmEpisode({ aspectRatio: '9:16', resolution: '1080p' })
    const req = buildFilmJobRequest(episode, episode.screenplay.shots, filmBackend, 1, {
      aspectRatio: '16:9',
      resolution: '720p',
    })
    assert.equal(req.orientation, 'portrait')
    assert.equal(req.shots[0].aspectRatio, '9:16')
    assert.equal(req.shots[0].resolution, '1080p')
  })

  it('runEpisode 把 opts.aspectRatio/resolution 传给请求', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-spec-'))
    try {
      const submitted = []
      const backend = { ...filmBackend, submit: async (req) => (submitted.push(req), { remoteId: 'r-1', state: 'queued' }) }
      const svc = createNovelShotVideoService({
        backendResolver: () => backend,
        storagePath: tmp,
        sleep: async () => {},
      })
      await svc.runEpisode(filmEpisode(null), {
        backendId: 'film-service',
        aspectRatio: '16:9',
        resolution: '720p',
      })
      assert.equal(submitted.length, 1)
      assert.equal(submitted[0].shots[0].aspectRatio, '16:9')
      assert.equal(submitted[0].shots[0].resolution, '720p')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
