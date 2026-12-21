import { describe, it, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// 离线可跑：先隔离环境，再动态导入服务（config 在导入时读取 STORAGE_PATH）。
process.env.JWT_SECRET ||= 'test-jwt-secret-for-dreamreel-testing-only-32chars'
process.env.NODE_ENV = 'test'
process.env.DB_DRIVER ||= 'json'
const TEST_STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamreel-episode-params-'))
process.env.STORAGE_PATH = TEST_STORAGE

const {
  buildEpisodeVideoRequest,
  buildVideoPrompt,
  resolveEpisodeVideoParams,
  selectPromptShots,
} = await import('../src/services/episodeAssetService.js')

after(() => {
  fs.rmSync(TEST_STORAGE, { recursive: true, force: true })
})

const EMPTY_ENV = {}
const makeEpisode = (n) => ({
  id: 'ep1',
  title: '第一集',
  episodeNo: 1,
  screenplay: {
    shots: Array.from({ length: n }, (_, i) => ({ index: i + 1, description: `镜${i + 1}` })),
  },
})

describe('resolveEpisodeVideoParams', () => {
  it('缺省时保持旧行为：前 4 镜 / 5s / 480p / 16:9', () => {
    assert.deepStrictEqual(resolveEpisodeVideoParams({}, EMPTY_ENV), {
      shotCount: 4,
      duration: 5,
      resolution: '480p',
      aspectRatio: '16:9',
      referenceImages: [],
      videoTimeoutMs: 1800000,
    })
  })

  it('未显式给分辨率时沿用 VIDEO_RESOLUTION 环境默认', () => {
    const params = resolveEpisodeVideoParams({}, { VIDEO_RESOLUTION: '1080p' })
    assert.strictEqual(params.resolution, '1080p')
    assert.strictEqual(resolveEpisodeVideoParams({ resolution: '720p' }, { VIDEO_RESOLUTION: '1080p' }).resolution, '720p')
  })

  it('显式参数原样映射：镜头数、时长、参考图、画幅、超时', () => {
    const params = resolveEpisodeVideoParams({
      shotCount: '12',
      duration: '8',
      resolution: '720p',
      aspectRatio: '9:16',
      referenceImages: [' /storage/images/a.png ', 'https://cdn.example.com/b.png'],
      videoTimeoutMs: 60000,
    }, EMPTY_ENV)
    assert.deepStrictEqual(params, {
      shotCount: 12,
      duration: 8,
      resolution: '720p',
      aspectRatio: '9:16',
      referenceImages: ['/storage/images/a.png', 'https://cdn.example.com/b.png'],
      videoTimeoutMs: 60000,
    })
  })

  it('非法/空白值回退默认，参考图过滤空项', () => {
    const params = resolveEpisodeVideoParams({
      shotCount: 0,
      duration: -1,
      resolution: '   ',
      aspectRatio: '',
      referenceImages: ['', '  ', null, '/storage/ok.png'],
      videoTimeoutMs: 'abc',
    }, EMPTY_ENV)
    assert.strictEqual(params.shotCount, 4)
    assert.strictEqual(params.duration, 5)
    assert.strictEqual(params.resolution, '480p')
    assert.strictEqual(params.aspectRatio, '16:9')
    assert.deepStrictEqual(params.referenceImages, ['/storage/ok.png'])
    assert.strictEqual(params.videoTimeoutMs, 1800000)
  })

  it('参考图非数组时视为空', () => {
    assert.deepStrictEqual(resolveEpisodeVideoParams({ referenceImages: 'x' }, EMPTY_ENV).referenceImages, [])
  })
})

describe('selectPromptShots', () => {
  const shots = makeEpisode(7).screenplay.shots

  it('缺省取前 4 镜（旧行为）', () => {
    assert.deepStrictEqual(selectPromptShots(shots).map((s) => s.index), [1, 2, 3, 4])
    assert.deepStrictEqual(selectPromptShots(shots, undefined).map((s) => s.index), [1, 2, 3, 4])
  })

  it('显式镜头数按值截取；超过总数时全取', () => {
    assert.deepStrictEqual(selectPromptShots(shots, 7).map((s) => s.index), [1, 2, 3, 4, 5, 6, 7])
    assert.deepStrictEqual(selectPromptShots(shots, 2).map((s) => s.index), [1, 2])
    assert.strictEqual(selectPromptShots(shots, 200).length, 7)
  })

  it('空镜头列表安全', () => {
    assert.deepStrictEqual(selectPromptShots(undefined, 3), [])
    assert.deepStrictEqual(selectPromptShots([], 3), [])
  })
})

describe('buildEpisodeVideoRequest', () => {
  it('缺省只带旧字段，且不下发 referenceImages', () => {
    const req = buildEpisodeVideoRequest('提示词', {}, EMPTY_ENV)
    assert.deepStrictEqual(req, {
      prompt: '提示词',
      duration: 5,
      resolution: '480p',
      aspectRatio: '16:9',
    })
    assert.ok(!('referenceImages' in req))
  })

  it('显式参数进入 provider 请求', () => {
    const req = buildEpisodeVideoRequest('提示词', {
      shotCount: 9,
      duration: 10,
      resolution: '1080p',
      aspectRatio: '9:16',
      referenceImages: ['/storage/ref1.png', '/storage/ref2.png'],
    }, EMPTY_ENV)
    assert.deepStrictEqual(req, {
      prompt: '提示词',
      duration: 10,
      resolution: '1080p',
      aspectRatio: '9:16',
      referenceImages: ['/storage/ref1.png', '/storage/ref2.png'],
    })
  })
})

describe('buildVideoPrompt 镜头数参数化', () => {
  const project = { style: { name: '水墨', visual: '冷色' } }

  it('缺省仍只拼前 4 镜', async () => {
    const prompt = await buildVideoPrompt(project, makeEpisode(7))
    assert.ok(prompt.includes('镜4'))
    assert.ok(!prompt.includes('镜5'))
  })

  it('显式镜头数决定拼接范围', async () => {
    const prompt = await buildVideoPrompt(project, makeEpisode(7), null, 7)
    assert.ok(prompt.includes('镜7'))
    assert.strictEqual((prompt.match(/镜\d+/g) || []).length, 7)
  })
})
