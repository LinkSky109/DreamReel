import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import request from 'supertest'

/**
 * task-8：3 个新增接口的后端测试（需 PostgreSQL *_test 库，npm test 已准备）。
 *
 *  - PUT /api/novels/:id/video-spec                    项目级画幅/分辨率/帧率
 *  - PUT /api/novels/:id/episodes/:eid/video-spec       集级覆盖；{ videoSpec: null } 清除回退项目级
 *  - GET /api/video/novel-jobs                          鉴权（401 / 403 / 404）、仅本人、参数校验
 *
 * 说明：本分支的 createNovelProject 尚不写 ownerId（owner 隔离在
 * fix/dreamreel-security-hardening 的 85745fa），因此这里创建后直接 UPDATE novels.owner_id，
 * 以便覆盖 novel-jobs 的 owner/403 分支。
 */

const testStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-video-spec-routes-'))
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

const owner = register('specowner')
const other = register('specother')

let novel
let otherNovel
let episodeId

before(async () => {
  novel = await createNovelProject({ title: '画幅规格路由测试', ownerId: owner.user.id })
  otherNovel = await createNovelProject({ title: '画幅规格路由测试（他人）', ownerId: other.user.id })
  await pool.query('UPDATE novels SET owner_id = $2 WHERE id = $1', [novel.id, owner.user.id])
  await pool.query('UPDATE novels SET owner_id = $2 WHERE id = $1', [otherNovel.id, other.user.id])

  // 全局唯一：其它测试文件并发时也会写 episodes，固定 id 会在整套运行时撞主键
  episodeId = `ep-video-spec-${novel.id}`
  await getNovelWriteRepositories().episodes.upsertMany(
    novel.id,
    [
      {
        id: episodeId,
        episodeNo: 1,
        title: '第一集',
        logicalKey: 'e1',
        status: 'screenplay',
        screenplay: {
          shots: [
            { id: 'shot-1', index: 1, description: '镜 1', duration: 5, prompts: { motion: 'push in' } },
            { id: 'shot-2', index: 2, description: '镜 2', duration: 5, prompts: { motion: 'pan left' } },
          ],
        },
      },
    ],
    { orgId: config.novels.orgId }
  )
})

after(async () => {
  await pool
    .query('DELETE FROM video_jobs WHERE novel_id = ANY($1)', [[novel?.id, otherNovel?.id].filter(Boolean)])
    .catch(() => {})
  if (novel) await deleteNovelProject(novel.id).catch(() => {})
  if (otherNovel) await deleteNovelProject(otherNovel.id).catch(() => {})
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(testStorage, { recursive: true, force: true })
})

function auth(token) {
  return { Authorization: `Bearer ${token}` }
}

describe('PUT /api/novels/:id/video-spec（项目级）', () => {
  it('未登录 401', async () => {
    const res = await request(app).put(`/api/novels/${novel.id}/video-spec`).send({ aspectRatio: '16:9' })
    assert.equal(res.status, 401, JSON.stringify(res.body))
  })

  it('owner 设置比例后返回解析结果', async () => {
    const res = await request(app)
      .put(`/api/novels/${novel.id}/video-spec`)
      .set(auth(owner.token))
      .send({ aspectRatio: '16:9', resolution: '720p', fps: 30 })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.success, true)
    assert.deepEqual(
      {
        aspectRatio: res.body.data.aspectRatio,
        resolution: res.body.data.resolution,
        fps: res.body.data.fps,
        orientation: res.body.data.orientation,
        width: res.body.data.width,
        height: res.body.data.height,
      },
      { aspectRatio: '16:9', resolution: '720p', fps: 30, orientation: 'landscape', width: 1280, height: 720 }
    )
  })

  it('只传比例时保留已有分辨率/帧率', async () => {
    const res = await request(app)
      .put(`/api/novels/${novel.id}/video-spec`)
      .set(auth(owner.token))
      .send({ aspectRatio: '9:16' })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.data.aspectRatio, '9:16')
    assert.equal(res.body.data.resolution, '720p')
    assert.equal(res.body.data.fps, 30)
    assert.equal(res.body.data.orientation, 'portrait')
  })

  it('非法比例 422 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .put(`/api/novels/${novel.id}/video-spec`)
      .set(auth(owner.token))
      .send({ aspectRatio: '4:3' })
    assert.equal(res.status, 422, JSON.stringify(res.body))
    assert.equal(res.body.error.code, 'VALIDATION_ERROR')
  })
})

describe('PUT /api/novels/:id/episodes/:eid/video-spec（集级覆盖）', () => {
  async function putEpisodeSpec(token, body, eid = episodeId) {
    return request(app)
      .put(`/api/novels/${novel.id}/episodes/${eid}/video-spec`)
      .set(auth(token))
      .send(body)
  }

  it('未登录 401', async () => {
    const res = await request(app)
      .put(`/api/novels/${novel.id}/episodes/${episodeId}/video-spec`)
      .send({ aspectRatio: '16:9' })
    assert.equal(res.status, 401, JSON.stringify(res.body))
  })

  it('集级覆盖优先于项目级，并按字段合并', async () => {
    // 项目级此时是 9:16 / 720p / 30
    const res = await putEpisodeSpec(owner.token, { aspectRatio: '16:9' })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.data.aspectRatio, '16:9')
    assert.equal(res.body.data.resolution, '720p')
    assert.equal(res.body.data.fps, 30)
    assert.equal(res.body.data.orientation, 'landscape')

    const nested = await putEpisodeSpec(owner.token, { videoSpec: { aspectRatio: '9:16', resolution: '480p' } })
    assert.equal(nested.status, 200, JSON.stringify(nested.body))
    assert.equal(nested.body.data.aspectRatio, '9:16')
    assert.equal(nested.body.data.resolution, '480p')

    const episode = await getEpisode(novel.id, episodeId)
    assert.equal(episode.payload.videoSpec.aspectRatio, '9:16')
    assert.equal(episode.payload.videoSpec.resolution, '480p')
  })

  it('{ videoSpec: null } 清除集级覆盖并回退项目级', async () => {
    const res = await putEpisodeSpec(owner.token, { videoSpec: null })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.data.aspectRatio, '9:16')
    assert.equal(res.body.data.resolution, '720p')
    assert.equal(res.body.data.fps, 30)
    assert.equal(res.body.data.orientation, 'portrait')

    const episode = await getEpisode(novel.id, episodeId)
    assert.equal(episode.payload.videoSpec, undefined)
    assert.equal(episode.videoSpec, undefined)
  })

  it('非法比例 422', async () => {
    const res = await putEpisodeSpec(owner.token, { aspectRatio: '21:9' })
    assert.equal(res.status, 422, JSON.stringify(res.body))
    assert.equal(res.body.error.code, 'VALIDATION_ERROR')
  })

  it('不存在的集 404', async () => {
    const res = await putEpisodeSpec(owner.token, { aspectRatio: '16:9' }, 'no-such-episode')
    assert.equal(res.status, 404, JSON.stringify(res.body))
  })
})

describe('GET /api/video/novel-jobs（鉴权与参数校验）', () => {
  it('未登录 401', async () => {
    const res = await request(app).get(`/api/video/novel-jobs?novelId=${novel.id}`)
    assert.equal(res.status, 401, JSON.stringify(res.body))
  })

  it('非 owner 403，owner 只看到本小说的任务', async () => {
    await repo.create({
      userId: owner.user.id,
      projectId: null,
      scope: 'novel',
      novelId: novel.id,
      episodeId,
      type: 'novel_shots',
      shotIds: ['shot-1'],
      total: 1,
    })
    await repo.create({
      userId: other.user.id,
      projectId: null,
      scope: 'novel',
      novelId: otherNovel.id,
      type: 'novel_shots',
      shotIds: ['other-shot'],
      total: 1,
    })

    const forbidden = await request(app)
      .get(`/api/video/novel-jobs?novelId=${novel.id}`)
      .set(auth(other.token))
    assert.equal(forbidden.status, 403, JSON.stringify(forbidden.body))

    const mine = await request(app)
      .get(`/api/video/novel-jobs?novelId=${novel.id}`)
      .set(auth(owner.token))
    assert.equal(mine.status, 200, JSON.stringify(mine.body))
    assert.ok(mine.body.items.length >= 1)
    assert.ok(mine.body.items.every((item) => item.userId === owner.user.id))
    assert.ok(mine.body.items.every((item) => item.novelId === novel.id))
    assert.ok(mine.body.items.every((item) => item.scope === 'novel'))
  })

  it('不存在的 novelId 404', async () => {
    const res = await request(app)
      .get('/api/video/novel-jobs?novelId=no-such-novel')
      .set(auth(owner.token))
    assert.equal(res.status, 404, JSON.stringify(res.body))
  })

  it('按 episodeId 过滤', async () => {
    const res = await request(app)
      .get(`/api/video/novel-jobs?novelId=${novel.id}&episodeId=${episodeId}`)
      .set(auth(owner.token))
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.ok(res.body.items.length >= 1)
    assert.ok(res.body.items.every((item) => item.episodeId === episodeId))
  })

  it('非法参数 422（缺 novelId / limit 越界 / episodeId 超长）', async () => {
    const missing = await request(app).get('/api/video/novel-jobs').set(auth(owner.token))
    assert.equal(missing.status, 422, JSON.stringify(missing.body))
    assert.equal(missing.body.error.code, 'VALIDATION_ERROR')

    for (const query of ['limit=0', 'limit=101', 'limit=abc', `episodeId=${'x'.repeat(129)}`]) {
      const res = await request(app)
        .get(`/api/video/novel-jobs?novelId=${novel.id}&${query}`)
        .set(auth(owner.token))
      assert.equal(res.status, 422, `${query}: ${JSON.stringify(res.body)}`)
      assert.equal(res.body.error.code, 'VALIDATION_ERROR')
    }
  })
})
