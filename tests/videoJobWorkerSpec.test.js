import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

/**
 * task-8：worker 把任务行上的画幅参数交给逐镜服务，且 episode 级配置优先。
 *
 * 链路：video_jobs.aspect_ratio/resolution + payload.videoSpec
 *   → videoJobWorker.runNovelJob（opts.videoSpec/aspectRatio/resolution）
 *   → novelShotVideoService.runEpisode（jobSpec）
 *   → buildFilmJobRequest（resolveVideoSpec：episode → fallback）。
 *
 * 用假 repo / 假集 / 假服务隔离数据库与后端，只验证参数传递与优先级。
 */

const { createVideoJobWorker } = await import('../src/workers/videoJobWorker.js')

function fakeRepo() {
  const calls = { finish: [] }
  return {
    calls,
    isCancelRequested: async () => false,
    heartbeat: async () => true,
    updateProgress: async () => {},
    finish: async (id, status, extra = {}) => {
      calls.finish.push({ id, status, ...extra })
      return { id, status }
    },
  }
}

const JOB = {
  id: 'job-spec-1',
  scope: 'novel',
  novelId: 'novel-spec',
  episodeId: 'ep-spec',
  shotIds: [],
  aspectRatio: '16:9',
  resolution: '720p',
  provider: 'seedance',
  payload: { backendId: 'seedance', videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 30 } },
}

function episodeWith(videoSpec) {
  return {
    id: 'ep-spec',
    novelId: 'novel-spec',
    episodeNo: 1,
    payload: videoSpec ? { videoSpec } : {},
    screenplay: {
      shots: [
        { id: 's1', index: 1, duration: 5, prompts: { motion: 'push in' } },
        { id: 's2', index: 2, duration: 5, prompts: { motion: 'pan left' } },
      ],
    },
  }
}

/** 捕获 runEpisode 收到的 opts，并按真实 buildFilmJobRequest 解析首个请求。 */
function captureService(captured) {
  return () => ({
    runEpisode: async (episode, opts) => {
      captured.episode = episode
      captured.opts = opts
      const { buildFilmJobRequest } = await import('../src/services/novelShotVideoService.js')
      const backend = {
        id: 'film-service',
        capabilities: () => ({ kind: 'multi-shot-film', maxShotsPerJob: 6, frameRule: '4n+1' }),
      }
      const jobSpec = {
        ...(opts.videoSpec && typeof opts.videoSpec === 'object' ? opts.videoSpec : {}),
        ...(opts.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}),
        ...(opts.resolution ? { resolution: opts.resolution } : {}),
      }
      captured.request = buildFilmJobRequest(episode, episode.screenplay.shots, backend, 1, jobSpec)
      return { backendId: 'film-service', groups: [], succeeded: 0, failed: 0, total: 0 }
    },
  })
}

async function runWorker(episode) {
  const captured = {}
  const repo = fakeRepo()
  const worker = createVideoJobWorker({
    repo,
    getNovelEpisode: async () => episode,
    createShotVideoService: captureService(captured),
    writebackShot: async () => {},
  })
  await worker.runNovelJobForTest(JOB)
  return { captured, repo }
}

describe('worker 画幅参数消费', () => {
  it('任务行参数传入 runEpisode（aspectRatio/resolution/videoSpec）', async () => {
    const { captured, repo } = await runWorker(episodeWith(null))
    assert.equal(captured.opts.aspectRatio, '16:9')
    assert.equal(captured.opts.resolution, '720p')
    assert.deepEqual(captured.opts.videoSpec, { aspectRatio: '16:9', resolution: '720p', fps: 30 })
    assert.equal(repo.calls.finish.at(-1).status, 'succeeded')
  })

  it('episode 无覆盖：使用任务级画幅兜底', async () => {
    const { captured } = await runWorker(episodeWith(null))
    assert.equal(captured.request.shots[0].aspectRatio, '16:9')
    assert.equal(captured.request.shots[0].resolution, '720p')
    assert.equal(captured.request.orientation, 'landscape')
  })

  it('episode 级 videoSpec 优先于任务级，未覆盖字段回退任务级', async () => {
    const { captured } = await runWorker(episodeWith({ aspectRatio: '9:16' }))
    assert.equal(captured.request.shots[0].aspectRatio, '9:16', '集级比例优先')
    assert.equal(captured.request.shots[0].resolution, '720p', '集未设分辨率时用任务级')
    assert.equal(captured.request.orientation, 'portrait')
  })
})
