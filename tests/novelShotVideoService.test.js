import { describe, it } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createNovelShotVideoService,
  groupShots,
  splitIntoFilmJobs,
  splitShotIntoTakes,
  buildFilmJobRequest,
} from '../src/services/novelShotVideoService.js'
import {
  normalizeVideoJobState,
  isFrames4n1,
  VIDEO_JOB_STATES,
} from '../src/providers/videoBackend.js'
import { listVideoBackends } from '../src/providers/videoProviderFactory.js'
import { LegacyVideoBackendAdapter } from '../src/providers/legacyVideoBackendAdapter.js'

function fakeBackend(id, { capabilities, submit, poll, fetch, cancel }) {
  return {
    id,
    isConfigured: () => true,
    capabilities,
    submit: submit ?? (async () => ({ remoteId: 'remote-1', state: 'queued' })),
    poll: poll ?? (async () => ({ state: 'completed', videoUrl: null })),
    fetch: fetch ?? (async (_id, { outputPath } = {}) => {
      if (outputPath) fs.writeFileSync(outputPath, 'DATA')
      return { filePath: outputPath || '/tmp/x.mp4' }
    }),
    cancel: cancel ?? (async () => {}),
  }
}

const SINGLE_CAPS = {
  kind: 'single-shot',
  maxShotsPerJob: 1,
  referenceImages: 8,
  frameRule: 'any',
}
const FILM_CAPS = {
  kind: 'multi-shot-film',
  maxShotsPerJob: 6,
  referenceImages: 0,
  frameRule: '4n+1',
}

function makeShot(index, over = {}) {
  return {
    id: `shot-${index}`,
    index,
    duration: over.duration ?? 5,
    description: `镜${index}`,
    referenceImages: [],
    prompts: { motion: `motion ${index}` },
    ...over,
  }
}

function makeEpisode(shotCount) {
  return {
    id: 'ep1',
    novelId: 'novel1',
    episodeNo: 2,
    screenplay: { shots: Array.from({ length: shotCount }, (_, i) => makeShot(i + 1)) },
    payload: { videoSpec: { aspectRatio: '9:16', resolution: '720p' } },
  }
}

describe('novelShotVideoService', () => {
  it('groupShots：单镜后端逐镜分组', () => {
    const groups = groupShots(makeEpisode(5).screenplay.shots, SINGLE_CAPS)
    assert.strictEqual(groups.length, 5)
    assert.ok(groups.every((g) => g.shots.length === 1))
  })

  it('groupShots：film 后端 2–6 镜/任务（7→4+3，12→6+6）', () => {
    assert.deepStrictEqual(
      groupShots(makeEpisode(7).screenplay.shots, FILM_CAPS).map((g) => g.shots.length),
      [4, 3]
    )
    assert.deepStrictEqual(
      groupShots(makeEpisode(12).screenplay.shots, FILM_CAPS).map((g) => g.shots.length),
      [6, 6]
    )
    assert.deepStrictEqual(
      groupShots(makeEpisode(2).screenplay.shots, FILM_CAPS).map((g) => g.shots.length),
      [2]
    )
  })

  it('groupShots：film 后端少于 2 镜直接报错', () => {
    assert.throws(() => groupShots(makeEpisode(1).screenplay.shots, FILM_CAPS), /至少 2/)
  })

  it('splitIntoFilmJobs 保持每段 2–6 且保序', () => {
    const jobs = splitIntoFilmJobs(makeEpisode(11).screenplay.shots, 6, 2)
    assert.deepStrictEqual(jobs.map((g) => g.length), [6, 5])
    const flattened = jobs.flat().map((s) => s.index)
    assert.deepStrictEqual(flattened, Array.from({ length: 11 }, (_, i) => i + 1))
  })

  it('splitShotIntoTakes：8s→2 段、12s→3 段，总时长守恒且每段 4n+1', () => {
    const eight = splitShotIntoTakes({
      id: 'shot-8',
      index: 1,
      duration: 8,
      description: '中文',
      prompts: { motion: 'slow push-in' },
    })
    assert.strictEqual(eight.length, 2)
    assert.deepStrictEqual(eight.map((t) => t.takeIndex), [1, 2])
    assert.ok(eight.every((t) => t.shotId === 'shot-8'))
    assert.ok(eight.every((t) => t.duration >= 2 && t.duration <= 5))
    assert.ok(eight.every((t) => isFrames4n1(t.frames)))
    assert.ok(Math.abs(eight.reduce((s, t) => s + t.duration, 0) - 8) < 1e-9)
    const eightFrames = eight.reduce((s, t) => s + t.frames, 0)
    assert.ok(Math.abs(eightFrames - 8 * 24) <= 2)

    const twelve = splitShotIntoTakes({
      id: 'shot-12',
      index: 2,
      duration: 12,
      prompts: { motion: 'slow push-in' },
    })
    assert.strictEqual(twelve.length, 3)
    assert.deepStrictEqual(twelve.map((t) => t.takeIndex), [1, 2, 3])
    assert.ok(twelve.every((t) => t.duration >= 2 && t.duration <= 5))
    assert.ok(twelve.every((t) => isFrames4n1(t.frames)))
    assert.ok(Math.abs(twelve.reduce((s, t) => s + t.duration, 0) - 12) < 1e-9)
    const twelveFrames = twelve.reduce((s, t) => s + t.frames, 0)
    assert.ok(Math.abs(twelveFrames - 12 * 24) <= 2)

    const continued = splitShotIntoTakes({
      id: 'shot-c',
      duration: 8,
      seed: 100,
      keyframeUrl: 'kf-0.png',
      takeKeyframes: ['kf-1.png', 'kf-2.png'],
    })
    assert.deepStrictEqual(continued.map((t) => t.keyframeUrl), ['kf-1.png', 'kf-2.png'])
    assert.deepStrictEqual(continued.map((t) => t.seed), [100, 101])
  })

  it('groupShots：film 先拆 take 再分组，保留 shotId/takeIndex', () => {
    const shots = [
      makeShot(1, { duration: 8 }),
      makeShot(2, { duration: 5 }),
    ]
    const groups = groupShots(shots, FILM_CAPS)
    assert.strictEqual(groups.length, 1)
    const takes = groups[0].shots
    assert.deepStrictEqual(
      takes.map((t) => [t.shotId, t.takeIndex]),
      [
        ['shot-1', 1],
        ['shot-1', 2],
        ['shot-2', 1],
      ]
    )
  })

  it('buildFilmJobRequest：name/orientation/frames/keyframe 回退', () => {
    const episode = {
      id: 'ep1',
      novelId: 'novel1',
      episodeNo: 3,
      payload: { videoSpec: { aspectRatio: '9:16', resolution: '720p' } },
    }
    const shots = [
      makeShot(1, {
        keyframeUrl: '/storage/kf/a.png',
        referenceImages: [{ url: 'x.png', role: 'character', primary: true }],
      }),
      makeShot(2, { referenceImages: [{ url: 'y.png', role: 'scene', primary: true }] }),
    ]
    const req = buildFilmJobRequest(episode, shots, fakeBackend('film-service', { capabilities: () => FILM_CAPS }), 1)
    assert.strictEqual(req.backend, 'film-service')
    assert.strictEqual(req.metadata.name, 'ep3-part1')
    assert.strictEqual(req.episode.novelId, 'novel1')
    assert.strictEqual(req.shots[0].keyframeUrl, '/storage/kf/a.png')
    assert.strictEqual(req.shots[1].keyframeUrl, 'y.png') // primary 参考图回退
    assert.strictEqual(req.shots[0].frames, 121) // 5s @24 → 4n+1=121
    assert.strictEqual(req.shots[0].aspectRatio, '9:16')
    assert.strictEqual(req.shots[0].resolution, '720p')
  })

  it('buildFilmJobRequest：film 缺英文 motion prompt 报错，不回退中文 description', () => {
    const episode = {
      id: 'ep1',
      novelId: 'novel1',
      episodeNo: 3,
      payload: { videoSpec: { aspectRatio: '9:16' } },
    }
    const shots = [
      makeShot(1, { description: '少女抬头', prompts: { seedance25: '少女抬头' } }),
      makeShot(2),
    ]
    assert.throws(
      () => buildFilmJobRequest(episode, shots, fakeBackend('film-service', { capabilities: () => FILM_CAPS }), 1),
      (err) => {
        assert.strictEqual(err.code, 'missing_motion_prompt')
        return true
      }
    )
  })

  it('listVideoBackends 暴露 seedance/film-service/comfyui/mock 能力', () => {
    const list = listVideoBackends()
    const byId = new Map(list.map((b) => [b.id, b]))
    for (const id of ['seedance', 'seedance-remote', 'film-service', 'comfyui', 'mock']) {
      assert.ok(byId.has(id), `缺少后端 ${id}`)
      assert.strictEqual(typeof byId.get(id).configured, 'boolean')
      assert.ok(byId.get(id).capabilities?.kind)
    }
    assert.strictEqual(byId.get('comfyui').capabilities.kind, 'single-shot')
    assert.ok(byId.get('comfyui').capabilities.referenceImages >= 1)
    assert.strictEqual(byId.get('mock').capabilities.negativePrompt, false)
  })

  it('LegacyVideoBackendAdapter：submit/poll/fetch/cancel 映射到旧 provider 接口', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-legacy-'))
    try {
      const captured = {}
      const legacy = {
        name: 'comfyui',
        isConfigured: () => true,
        capabilities: () => ({
          ...SINGLE_CAPS,
          referenceImages: 1,
          negativePrompt: true,
        }),
        defaults: { fps: 16 },
        generateVideo: async (params) => {
          Object.assign(captured, params)
          return { taskId: 't1', status: 'generating' }
        },
        getTaskStatus: async () => ({ status: 'completed', videoUrl: '/storage/videos/t1.webm' }),
        cancelTask: async () => {
          captured.cancelled = true
        },
      }
      fs.mkdirSync(path.join(tmp, 'videos'), { recursive: true })
      fs.writeFileSync(path.join(tmp, 'videos', 't1.webm'), 'WEBM')
      const adapter = new LegacyVideoBackendAdapter(legacy, { storagePath: tmp })

      const submitted = await adapter.submit({
        backend: 'comfyui',
        metadata: {},
        shots: [
          {
            shotId: 's1',
            duration: 3,
            aspectRatio: '9:16',
            resolution: '720p',
            referenceImages: [{ url: '/storage/a.png', role: 'character' }],
            prompts: { motion: 'slow push-in', negative: 'blur' },
          },
        ],
      })
      assert.deepStrictEqual(submitted, { remoteId: 't1', state: 'queued' })
      assert.strictEqual(captured.length, 48) // 3s × 16fps
      assert.strictEqual(captured.fps, 16)
      assert.deepStrictEqual(captured.referenceImages, ['/storage/a.png'])
      assert.strictEqual(captured.negativePrompt, 'blur')

      const status = await adapter.poll('t1')
      assert.strictEqual(status.state, 'completed')
      const out = path.join(tmp, 'out.mp4')
      const fetched = await adapter.fetch('t1', { outputPath: out })
      assert.strictEqual(fetched.filePath, out)
      assert.strictEqual(fs.readFileSync(out, 'utf-8'), 'WEBM')

      await adapter.cancel('t1')
      assert.strictEqual(captured.cancelled, true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('runEpisode：分组提交 → 轮询 → 下载，写回输出路径', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-'))
    try {
      const calls = []
      const backend = fakeBackend('film-service', {
        capabilities: () => FILM_CAPS,
        submit: async (req) => {
          calls.push({ type: 'submit', name: req.metadata.name, shots: req.shots.length })
          return { remoteId: `r-${calls.length}`, state: 'queued' }
        },
        poll: async () => ({ state: 'completed', videoUrl: null }),
        fetch: async (_id, { outputPath } = {}) => {
          calls.push({ type: 'fetch', outputPath })
          fs.writeFileSync(outputPath, 'FILM')
          return { filePath: outputPath }
        },
      })
      const svc = createNovelShotVideoService({
        backendResolver: () => backend,
        storagePath: tmp,
        sleep: async () => {},
      })
      const progress = []
      const summary = await svc.runEpisode(makeEpisode(4), {
        backendId: 'film-service',
        onProgress: (e) => progress.push(e),
      })
      assert.strictEqual(summary.groups.length, 1)
      assert.strictEqual(summary.succeeded, 1)
      assert.strictEqual(calls.filter((c) => c.type === 'submit').length, 1)
      assert.strictEqual(calls.filter((c) => c.type === 'fetch').length, 1)
      assert.strictEqual(calls[0].name, 'ep2-part1')
      assert.ok(fs.existsSync(calls.find((c) => c.type === 'fetch').outputPath))
      assert.ok(progress.length > 0)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('runEpisode：7 镜拆 2 个 film job，completed_with_warning 也回写产物', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-'))
    try {
      const submits = []
      const backend = fakeBackend('film-service', {
        capabilities: () => FILM_CAPS,
        submit: async (req) => {
          submits.push(req.metadata.name)
          return { remoteId: submits.join('-'), state: 'queued' }
        },
        poll: async () => ({ state: 'completed_with_warning', videoUrl: null }),
      })
      const svc = createNovelShotVideoService({
        backendResolver: () => backend,
        storagePath: tmp,
        sleep: async () => {},
      })
      const summary = await svc.runEpisode(makeEpisode(7), { backendId: 'film-service' })
      assert.deepStrictEqual(submits, ['ep2-part1', 'ep2-part2'])
      assert.strictEqual(summary.succeeded, 2)
      assert.strictEqual(summary.groups[0].state, 'completed_with_warning')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('runEpisode：轮询中取消 → 调 backend.cancel，不下载', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-'))
    try {
      let polled = 0
      let cancelled = 0
      const backend = fakeBackend('film-service', {
        capabilities: () => FILM_CAPS,
        poll: async () => {
          polled += 1
          return { state: polled >= 2 ? 'generating' : 'generating' }
        },
        cancel: async () => {
          cancelled += 1
        },
      })
      const svc = createNovelShotVideoService({
        backendResolver: () => backend,
        storagePath: tmp,
        sleep: async () => {},
      })
      const summary = await svc.runEpisode(makeEpisode(3), {
        backendId: 'film-service',
        isCancelled: () => polled >= 1,
      })
      assert.strictEqual(cancelled, 1)
      assert.strictEqual(summary.groups[0].state, 'cancelled')
      assert.strictEqual(summary.succeeded, 0)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('normalizeVideoJobState 状态映射（8189 → 内部）', () => {
    assert.strictEqual(normalizeVideoJobState({ state: 'running', stage: 'starting' }).state, VIDEO_JOB_STATES.QUEUED)
    assert.strictEqual(normalizeVideoJobState({ state: 'running', stage: 'ramps' }).state, VIDEO_JOB_STATES.QUEUED)
    assert.strictEqual(normalizeVideoJobState({ state: 'running', stage: 'generating' }).state, VIDEO_JOB_STATES.GENERATING)
    assert.strictEqual(normalizeVideoJobState({ state: 'running', stage: 'finishing' }).state, VIDEO_JOB_STATES.POSTPROCESSING)
    assert.strictEqual(normalizeVideoJobState({ state: 'running', stage: 'qa' }).state, VIDEO_JOB_STATES.POSTPROCESSING)
    assert.strictEqual(normalizeVideoJobState({ state: 'done', qa_ok: true }).state, VIDEO_JOB_STATES.COMPLETED)
    assert.strictEqual(normalizeVideoJobState({ state: 'done', qa_ok: false }).state, VIDEO_JOB_STATES.COMPLETED_WITH_WARNING)
    assert.strictEqual(normalizeVideoJobState({ state: 'failed', error: 'OOM' }).state, VIDEO_JOB_STATES.FAILED)
    assert.strictEqual(normalizeVideoJobState({ state: 'cancelled' }).state, VIDEO_JOB_STATES.CANCELLED)
  })
})
