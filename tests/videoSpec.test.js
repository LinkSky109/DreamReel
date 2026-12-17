import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveVideoSpec,
  dimensionsFor,
  orientationFor,
  DEFAULT_VIDEO_SPEC,
  LEGACY_VIDEO_SPEC,
} from '../src/services/videoSpec.js'

describe('resolveVideoSpec 优先级', () => {
  it('无任何配置时用默认 9:16 / 1080p / 24fps', () => {
    assert.deepEqual(resolveVideoSpec(), {
      aspectRatio: '9:16',
      resolution: '1080p',
      fps: 24,
      orientation: 'portrait',
      width: 1080,
      height: 1920,
    })
  })

  it('项目级 → 集级 → 镜头级逐层覆盖', () => {
    const project = { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 30 } }
    const episode = { payload: { videoSpec: { aspectRatio: '9:16' } } }
    const shot = { videoSpec: { resolution: '1080p' } }
    const spec = resolveVideoSpec({ project, episode, shot })
    assert.equal(spec.aspectRatio, '9:16') // 集级覆盖项目级
    assert.equal(spec.resolution, '1080p') // 镜头级覆盖
    assert.equal(spec.fps, 30) // 未覆盖字段继续向下继承
    assert.equal(spec.orientation, 'portrait')
    assert.deepEqual([spec.width, spec.height], [1080, 1920])
  })

  it('集级 payload.videoSpec 优先于 episode.videoSpec', () => {
    const episode = { videoSpec: { aspectRatio: '16:9' }, payload: { videoSpec: { aspectRatio: '9:16' } } }
    assert.equal(resolveVideoSpec({ episode }).aspectRatio, '9:16')
  })

  it('镜头上的扁平 aspectRatio/resolution 也作为镜头级覆盖', () => {
    const shot = { aspectRatio: '16:9', resolution: '720p' }
    const spec = resolveVideoSpec({ shot })
    assert.equal(spec.aspectRatio, '16:9')
    assert.equal(spec.resolution, '720p')
    assert.equal(spec.orientation, 'landscape')
  })

  it('fallback 仅在全部层级都缺失时生效', () => {
    assert.equal(resolveVideoSpec({ fallback: { aspectRatio: '16:9' } }).aspectRatio, '16:9')
    assert.equal(
      resolveVideoSpec({ project: { videoSpec: { aspectRatio: '9:16' } }, fallback: { aspectRatio: '16:9' } })
        .aspectRatio,
      '9:16'
    )
  })
})

describe('resolveVideoSpec 旧数据兼容', () => {
  it('集已有 assets.video 且无 videoSpec → 16:9 / 1080p / 24fps', () => {
    const spec = resolveVideoSpec({ episode: { assets: { video: '/storage/old.mp4' } } })
    assert.equal(spec.aspectRatio, LEGACY_VIDEO_SPEC.aspectRatio)
    assert.equal(spec.resolution, LEGACY_VIDEO_SPEC.resolution)
    assert.equal(spec.fps, LEGACY_VIDEO_SPEC.fps)
    assert.equal(spec.orientation, 'landscape')
    assert.deepEqual([spec.width, spec.height], [1920, 1080])
  })

  it('集已有 composition 且无 videoSpec → 16:9', () => {
    assert.equal(resolveVideoSpec({ episode: { composition: { outputPath: 'x.mp4' } } }).aspectRatio, '16:9')
  })

  it('旧数据只要链上有 videoSpec 就按配置解析，不再套旧默认', () => {
    const episode = { composition: { outputPath: 'x.mp4' } }
    const project = { videoSpec: { aspectRatio: '9:16' } }
    assert.equal(resolveVideoSpec({ project, episode }).aspectRatio, '9:16')
  })
})

describe('resolveVideoSpec 非法比例', () => {
  it('非 9:16 / 16:9 一律拒绝', () => {
    // 空串视为未配置（回退默认），非空但不支持的比例才拒绝
    for (const aspectRatio of ['1:1', '4:3', '21:9', 'nine16']) {
      assert.throws(
        () => resolveVideoSpec({ project: { videoSpec: { aspectRatio } } }),
        /不支持的画幅比例/
      )
    }
    for (const aspectRatio of ['']) {
      // 空串视为未配置，回退默认而不是抛错
      assert.equal(resolveVideoSpec({ project: { videoSpec: { aspectRatio } } }).aspectRatio, '9:16')
    }
  })

  it('orientationFor 同样拒绝非法比例', () => {
    assert.equal(orientationFor('9:16'), 'portrait')
    assert.equal(orientationFor('16:9'), 'landscape')
    assert.throws(() => orientationFor('2:1'), /不支持的画幅比例/)
  })
})

describe('尺寸换算', () => {
  it('720p 竖横换算', () => {
    assert.deepEqual(dimensionsFor('9:16', '720p'), { width: 720, height: 1280 })
    assert.deepEqual(dimensionsFor('16:9', '720p'), { width: 1280, height: 720 })
  })

  it('1080p 竖横换算', () => {
    assert.deepEqual(dimensionsFor('9:16', '1080p'), { width: 1080, height: 1920 })
    assert.deepEqual(dimensionsFor('16:9', '1080p'), { width: 1920, height: 1080 })
  })

  it('未知分辨率回退 1080 短边', () => {
    assert.deepEqual(dimensionsFor('9:16', 'unknown'), { width: 1080, height: 1920 })
  })

  it('默认常量保持 9:16 / 1080p / 24fps，旧数据默认 16:9', () => {
    assert.deepEqual({ ...DEFAULT_VIDEO_SPEC }, { aspectRatio: '9:16', resolution: '1080p', fps: 24 })
    assert.equal(LEGACY_VIDEO_SPEC.aspectRatio, '16:9')
  })
})
