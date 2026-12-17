import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyShotVideo,
  MAX_SHOT_VERSIONS,
} from '../src/services/novelShotWriteback.js'

/**
 * task-4：分镜视频回写（纯函数部分，不依赖数据库）。
 *
 * 覆盖 versions 追加与上限、videoUrl/status/lastGeneration、
 * 失败态、以及只改目标镜头的最小合并语义。
 */

function makeEpisode(shots) {
  return {
    id: 'ep-1',
    novelId: 'novel-1',
    episodeNo: 1,
    status: 'screenplay',
    screenplay: { shots },
  }
}

function makeShot(index, over = {}) {
  return {
    id: `ep-1-s${index}`,
    index,
    description: `镜${index}`,
    duration: 7.5,
    status: 'draft',
    versions: [],
    ...over,
  }
}

describe('novelShotWriteback.applyShotVideo', () => {
  it('成功结果：追加 version、设 videoUrl/status/lastGeneration', () => {
    const episode = makeEpisode([makeShot(1), makeShot(2)])
    const { episode: next, shot, changed } = applyShotVideo(episode, 'ep-1-s1', {
      videoUrl: '/storage/videos/novels/novel-1/shots/ep-1/shot01.mp4',
      state: 'completed',
      provider: 'film-service',
      model: 'v1',
      partPath: 'ep1-part1.mp4',
      jobId: 'job-1',
      at: '2026-01-01T00:00:00.000Z',
    })

    assert.equal(changed, true)
    assert.equal(shot.status, 'completed')
    assert.equal(shot.videoUrl, '/storage/videos/novels/novel-1/shots/ep-1/shot01.mp4')
    assert.equal(shot.versions.length, 1)
    assert.equal(shot.versions[0].provider, 'film-service')
    assert.equal(shot.versions[0].jobId, 'job-1')
    assert.equal(shot.lastGeneration.model, 'v1')
    assert.equal(shot.lastGeneration.at, '2026-01-01T00:00:00.000Z')
    // 其它镜头原样保留，且不改原对象（纯函数）
    assert.deepEqual(next.screenplay.shots[1], episode.screenplay.shots[1])
    assert.equal(episode.screenplay.shots[0].versions.length, 0)
  })

  it('versions 上限 100：超出丢最旧的，保留最新', () => {
    const versions = Array.from({ length: MAX_SHOT_VERSIONS }, (_, i) => ({ at: `old-${i}` }))
    const episode = makeEpisode([makeShot(1, { versions })])
    const { shot } = applyShotVideo(episode, 1, { state: 'completed', videoUrl: '/x.mp4' })

    assert.equal(shot.versions.length, MAX_SHOT_VERSIONS)
    assert.equal(shot.versions.at(-1).videoUrl, '/x.mp4')
    assert.equal(shot.versions[0].at, 'old-1')
  })

  it('失败态：status=failed、记录错误、不写 videoUrl', () => {
    const episode = makeEpisode([
      makeShot(1, { videoUrl: '/old.mp4', status: 'completed' }),
    ])
    const { shot } = applyShotVideo(episode, 'ep-1-s1', {
      state: 'failed',
      error: '后端任务失败',
      jobId: 'job-2',
    })

    assert.equal(shot.status, 'failed')
    assert.equal(shot.videoUrl, '/old.mp4')
    assert.equal(shot.lastGeneration.error, '后端任务失败')
    assert.equal(shot.versions.length, 1)
  })

  it('取消态：状态回到 pending，不新增 videoUrl', () => {
    const episode = makeEpisode([makeShot(1)])
    const { shot } = applyShotVideo(episode, 1, { state: 'cancelled' })
    assert.equal(shot.status, 'pending')
    assert.equal(shot.videoUrl, null)
  })

  it('找不到镜头时不改动 episode', () => {
    const episode = makeEpisode([makeShot(1)])
    const result = applyShotVideo(episode, 'nope', { state: 'completed' })
    assert.equal(result.changed, false)
    assert.equal(result.episode, episode)
  })
})
