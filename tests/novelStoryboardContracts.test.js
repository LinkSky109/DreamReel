import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  NOVEL_SHOT_DURATION,
  NOVEL_SCREENPLAY_SHOT_COUNT,
  NOVEL_SCREENPLAY_TOTAL_SECONDS,
  KEYFRAME_PROVIDERS,
  episodeKeyframeProviderSchema,
  keyframeGenerateSchema,
  novelShotSchema,
  novelShotCompatSchema,
  novelShotListSchema,
  videoSpecSchema,
  shotReferenceSchema,
  shotReferencePathParamsSchema,
  shotReferencesUpdateSchema,
  shotUpdateSchema,
  shotCreateSchema,
  shotOrderSchema,
  shotSplitSchema,
  shotMergeSchema,
  videoBackendUpdateSchema,
  shotPromptsUpdateSchema,
  shotCompilePromptsSchema,
  shotResolveRefsSchema,
  shotValidateSchema,
  shotGenerateSchema,
  shotGenerateBatchSchema,
  shotVersionSelectSchema,
} from '../src/contracts/novels.js'

/**
 * 分镜/视频生成契约单元测试（Phase 1）。
 * 纯 zod 校验，不依赖共享测试库、不连数据库、不调用任何服务。
 */

const BASE64_REF =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function validShot(overrides = {}) {
  return {
    id: 'ep1-s1',
    index: 1,
    startSeconds: 0,
    endSeconds: 6,
    duration: 6,
    shotType: '近景',
    cameraMovement: '推',
    description: '女主坐在书桌前，指尖反复摩挲手机屏幕',
    characters: [{ characterId: 'c1', name: '女主', role: 'foreground' }],
    dialogue: '（内心OS）今天应该会早点回来吧。',
    narration: '',
    location: '卧室',
    timeOfDay: '夜',
    emotion: '期待不安',
    props: ['手机'],
    actionBeat: '指尖摩挲手机',
    note: '开场情绪铺垫',
    prompts: {
      seedance25: '竖屏9:16，日系彩色漫剧，近景，清秀黑长直少女，暖黄色台灯，缓慢推镜',
      seedance20: '9:16竖屏，日系漫剧，近景，黑长直少女，摸手机，暖光台灯',
      negative: '畸形五官，扭曲肢体，多手指，崩坏人脸，模糊，低分辨率，水印',
      motion: 'The figure slowly lifts its head toward the camera. Extremely slow push-in.',
      keyframe: 'A girl at a desk, warm lamp light, close-up, anime style',
      compiledAt: '2026-10-23T08:00:00.000Z',
      source: 'auto',
    },
    promptOverrides: {
      seedance25: '固定人物外观，严格按照参考图生成',
      negative: '不要出现第二个人',
    },
    negativeHints: ['不要字幕', '避免人物变形'],
    references: [
      {
        url: BASE64_REF,
        assetId: 'a1',
        role: 'character',
        name: '女主·第1集',
        characterId: 'c1',
        episodeNo: 1,
        sourceId: 'c1:ep1',
        primary: true,
        weight: 1,
      },
    ],
    referenceImages: [BASE64_REF],
    audio: { voice: '/storage/audio/voice1.mp3' },
    transitionIn: '',
    transitionOut: '',
    continuity: { prevShotId: 'ep1-s0', carryLastFrame: false, carryAppearance: true },
    status: 'draft',
    locked: false,
    videoUrl: null,
    versions: [
      {
        videoUrl: '/storage/videos/novels/n1/shots/ep1/shot01.mp4',
        versionIndex: 0,
        provider: 'mock',
        model: 'mock-1',
        createdAt: '2026-10-23T08:05:00.000Z',
      },
    ],
    lastGeneration: {
      provider: 'mock',
      model: 'mock-1',
      prompt: '竖屏9:16，近景，缓慢推镜',
      referenceUrls: [BASE64_REF],
      aspectRatio: '9:16',
      at: '2026-10-23T08:05:00.000Z',
    },
    ...overrides,
  }
}

describe('novelShotSchema（规范 DTO）', () => {
  it('合法 DTO 通过，数字字符串被 coerce，未知字段被剥离', () => {
    const parsed = novelShotSchema.parse(validShot({ duration: '6', extraLegacy: 'x' }))
    assert.equal(parsed.duration, 6)
    assert.equal(parsed.index, 1)
    assert.equal(parsed.prompts.source, 'auto')
    assert.equal(parsed.references[0].source, 'auto')
    assert.equal(parsed.references[0].role, 'character')
    assert.ok(!('extraLegacy' in parsed))
  })

  it('缺 id / 新字段均可省略（回填前兼容）', () => {
    const parsed = novelShotSchema.parse({
      index: 1,
      description: '画面',
      duration: 8,
    })
    assert.equal(parsed.description, '画面')
    assert.equal(parsed.id, undefined)
    assert.equal(parsed.promptOverrides, undefined)
    assert.equal(parsed.negativeHints, undefined)
  })

  it('时长边界：6 与 12 通过，5.9 与 12.1 拒绝', () => {
    assert.equal(novelShotSchema.parse(validShot({ duration: 6 })).duration, 6)
    assert.equal(novelShotSchema.parse(validShot({ duration: 12 })).duration, 12)
    assert.equal(novelShotSchema.safeParse(validShot({ duration: 5.9 })).success, false)
    assert.equal(novelShotSchema.safeParse(validShot({ duration: 12.1 })).success, false)
  })

  it('非法 shotType / cameraMovement / status / 人物 role 拒绝', () => {
    assert.equal(novelShotSchema.safeParse(validShot({ shotType: '大特写' })).success, false)
    assert.equal(novelShotSchema.safeParse(validShot({ cameraMovement: '甩' })).success, false)
    assert.equal(novelShotSchema.safeParse(validShot({ status: 'paused' })).success, false)
    assert.equal(
      novelShotSchema.safeParse(validShot({ characters: [{ name: '女主', role: 'extra' }] })).success,
      false
    )
  })

  it('prompts 完整性：缺 seedance20 / 空 negative / 非法 source 拒绝', () => {
    const no20 = validShot()
    delete no20.prompts.seedance20
    assert.equal(novelShotSchema.safeParse(no20).success, false)

    const emptyNegative = validShot({ prompts: { ...validShot().prompts, negative: '' } })
    assert.equal(novelShotSchema.safeParse(emptyNegative).success, false)

    const manual = novelShotSchema.parse(validShot({ prompts: { ...validShot().prompts, source: 'manual' } }))
    assert.equal(manual.prompts.source, 'manual')
    assert.equal(
      novelShotSchema.safeParse(validShot({ prompts: { ...validShot().prompts, source: 'x' } })).success,
      false
    )
  })

  it('promptOverrides / negativeHints：支持编译优先级字段并校验内容', () => {
    const parsed = novelShotSchema.parse(validShot())
    assert.equal(parsed.promptOverrides.seedance25, '固定人物外观，严格按照参考图生成')
    assert.deepEqual(parsed.negativeHints, ['不要字幕', '避免人物变形'])
    assert.equal(
      novelShotSchema.safeParse(validShot({ promptOverrides: { seedance20: '' } })).success,
      false
    )
    assert.equal(novelShotSchema.safeParse(validShot({ negativeHints: [''] })).success, false)
    assert.equal(novelShotSchema.safeParse(validShot({ negativeHints: '不要字幕' })).success, false)
  })
})

describe('参考图（references / referenceImages）', () => {
  it('base64 data URL 通过；source 默认 auto；缺少 role 或 name 拒绝', () => {
    const ref = shotReferenceSchema.parse({ url: BASE64_REF, role: 'scene', name: '场景' })
    assert.equal(ref.url, BASE64_REF)
    assert.equal(ref.source, 'auto')
    assert.equal(
      shotReferenceSchema.parse({ url: BASE64_REF, role: 'scene', name: '场景', source: 'manual' }).source,
      'manual'
    )
    assert.equal(
      shotReferenceSchema.safeParse({ url: BASE64_REF, role: 'scene', name: '场景', source: 'x' }).success,
      false
    )
    assert.equal(shotReferenceSchema.safeParse({ url: BASE64_REF, name: '场景' }).success, false)
    assert.equal(shotReferenceSchema.safeParse({ url: BASE64_REF, role: 'scene' }).success, false)
  })

  it('非法 role 拒绝', () => {
    assert.equal(
      shotReferenceSchema.safeParse({ url: BASE64_REF, role: 'actor', name: 'x' }).success,
      false
    )
  })

  it('手动 refs 更新体：source 默认 manual，兼容旧 referenceImages', () => {
    const manual = shotReferencesUpdateSchema.parse({
      references: [{ url: BASE64_REF, role: 'character', name: '女主' }],
    })
    assert.equal(manual.source, 'manual')
    assert.equal(manual.references[0].source, 'manual')

    const legacy = shotReferencesUpdateSchema.parse({ referenceImages: ['/storage/images/a1.png'] })
    assert.equal(legacy.source, 'manual')
    assert.deepEqual(legacy.referenceImages, ['/storage/images/a1.png'])

    const explicit = shotReferencesUpdateSchema.parse({
      referenceImages: [],
      source: 'auto',
    })
    assert.equal(explicit.source, 'auto')
  })

  it('手动 refs 路径参数兼容 shotId 与既有 index', () => {
    assert.equal(
      shotReferencePathParamsSchema.parse({ id: 'n1', eid: 'ep1', shotId: 'ep1-s2' }).shotId,
      'ep1-s2'
    )
    assert.equal(shotReferencePathParamsSchema.parse({ id: 'n1', eid: 'ep1', index: '2' }).index, 2)
    assert.equal(shotReferencePathParamsSchema.safeParse({ id: 'n1', eid: 'ep1' }).success, false)
  })
})

describe('videoSpecSchema', () => {
  it('默认值 9:16 / 1080p / 24', () => {
    const spec = videoSpecSchema.parse({})
    assert.deepEqual(spec, { aspectRatio: '9:16', resolution: '1080p', fps: 24 })
  })

  it('9:16 与 16:9 通过，4:3 拒绝；fps 0 拒绝', () => {
    assert.equal(videoSpecSchema.parse({ aspectRatio: '9:16' }).aspectRatio, '9:16')
    assert.equal(videoSpecSchema.parse({ aspectRatio: '16:9', fps: 30 }).fps, 30)
    assert.equal(videoSpecSchema.safeParse({ aspectRatio: '4:3' }).success, false)
    assert.equal(videoSpecSchema.safeParse({ fps: 0 }).success, false)
  })
})

describe('旧字段兼容', () => {
  const legacy = {
    index: 1,
    description: '旧分镜描述',
    duration: 22.5,
    dialogue: '',
    referenceImages: ['/storage/images/a1.png'],
    videoUrl: null,
    legacyCustom: '保留',
  }

  it('novelShotCompatSchema 接受越界时长并保留未知旧字段', () => {
    const parsed = novelShotCompatSchema.parse(legacy)
    assert.equal(parsed.duration, 22.5)
    assert.deepEqual(parsed.referenceImages, ['/storage/images/a1.png'])
    assert.equal(parsed.legacyCustom, '保留')
  })

  it('新字段 + 旧字段混合也能通过 compat；严格 DTO 拒绝越界时长', () => {
    const mixed = { ...legacy, id: 'ep1-s1', prompts: validShot().prompts, references: [{ url: '/storage/images/a1.png', role: 'character', name: '女主' }] }
    assert.equal(novelShotCompatSchema.safeParse(mixed).success, true)
    assert.equal(novelShotSchema.safeParse(legacy).success, false)
  })
})

describe('分镜集合边界（8–15 镜）', () => {
  const shots = (n) => Array.from({ length: n }, (_, i) => validShot({ id: `ep1-s${i + 1}`, index: i + 1, duration: 6 }))

  it('7 镜拒绝，8 镜与 15 镜通过，16 镜拒绝', () => {
    assert.equal(novelShotListSchema.safeParse(shots(7)).success, false)
    assert.equal(novelShotListSchema.safeParse(shots(8)).success, true)
    assert.equal(novelShotListSchema.safeParse(shots(15)).success, true)
    assert.equal(novelShotListSchema.safeParse(shots(16)).success, false)
  })

  it('边界常量与设计一致（6–12s / 8–15 镜 / 85–95s）', () => {
    assert.deepEqual(NOVEL_SHOT_DURATION, { min: 6, max: 12 })
    assert.deepEqual(NOVEL_SCREENPLAY_SHOT_COUNT, { min: 8, max: 15 })
    assert.deepEqual(NOVEL_SCREENPLAY_TOTAL_SECONDS, { min: 85, max: 95 })
  })
})

describe('§6.2 写端点请求体', () => {
  it('PATCH shots/:shotId：合法字段通过，未知字段剥离，越界时长拒绝', () => {
    const parsed = shotUpdateSchema.parse({ description: '新画面', duration: '9', prompts: '不可改' })
    assert.equal(parsed.description, '新画面')
    assert.equal(parsed.duration, 9)
    assert.ok(!('prompts' in parsed))
    assert.equal(shotUpdateSchema.safeParse({ duration: 13 }).success, false)
  })

  it('POST shots：最小新增体通过', () => {
    const parsed = shotCreateSchema.parse({ duration: 7.5, shotType: '全景' })
    assert.equal(parsed.duration, 7.5)
  })

  it('PUT shots/order：非空 id 数组，非法项拒绝', () => {
    assert.deepEqual(shotOrderSchema.parse({ shotIds: ['a', 'b'] }).shotIds, ['a', 'b'])
    assert.equal(shotOrderSchema.safeParse({ shotIds: [] }).success, false)
    assert.equal(shotOrderSchema.safeParse({ shotIds: [123] }).success, false)
  })

  it('POST shots/:shotId/split：atSeconds ∈ [0.5, 12]', () => {
    assert.equal(shotSplitSchema.parse({ atSeconds: 6 }).atSeconds, 6)
    assert.equal(shotSplitSchema.safeParse({}).success, true)
    assert.equal(shotSplitSchema.safeParse({ atSeconds: 0.1 }).success, false)
    assert.equal(shotSplitSchema.safeParse({ atSeconds: 13 }).success, false)
  })

  it('POST shots/:shotId/merge：withShotId 必填', () => {
    assert.equal(shotMergeSchema.parse({ withShotId: 'ep1-s2' }).withShotId, 'ep1-s2')
    assert.equal(shotMergeSchema.safeParse({}).success, false)
  })

  it('PUT video-backend：合法后端通过，未知后端拒绝', () => {
    assert.equal(videoBackendUpdateSchema.parse({ backend: 'film-service' }).backend, 'film-service')
    assert.equal(videoBackendUpdateSchema.parse({ backend: 'seedance-remote', model: 'm' }).model, 'm')
    assert.equal(videoBackendUpdateSchema.safeParse({ backend: 'unknown' }).success, false)
  })

  it('PUT shots/:shotId/prompts：source 必填，手动覆盖体通过', () => {
    const parsed = shotPromptsUpdateSchema.parse({ seedance25: '手动', negative: '无', source: 'manual' })
    assert.equal(parsed.source, 'manual')
    assert.equal(shotPromptsUpdateSchema.safeParse({ seedance25: '手动' }).success, false)
  })

  it('compile-prompts / resolve-refs / validate：boolish 转换', () => {
    assert.equal(shotCompilePromptsSchema.parse({ force: '1' }).force, true)
    assert.equal(shotCompilePromptsSchema.parse({ shotIds: ['a'], force: false }).force, false)
    assert.equal(shotResolveRefsSchema.parse({ fallback: 'true' }).fallback, true)
    assert.equal(shotValidateSchema.parse({ repair: 1 }).repair, true)
  })

  it('POST shots/:shotId/generate：参数齐全，非法 backend 拒绝', () => {
    const parsed = shotGenerateSchema.parse({
      backend: 'seedance',
      model: 'doubao-seedance-2-5',
      aspectRatio: '9:16',
      resolution: '1080p',
      usePrevFrame: 'true',
      idempotencyKey: 'k1',
    })
    assert.equal(parsed.usePrevFrame, true)
    assert.equal(shotGenerateSchema.safeParse({ backend: 'x' }).success, false)
  })

  it('POST shots/generate-batch：concurrency 1–8', () => {
    assert.equal(shotGenerateBatchSchema.parse({ concurrency: '3', onlyMissing: 1 }).concurrency, 3)
    assert.equal(shotGenerateBatchSchema.safeParse({ concurrency: 9 }).success, false)
  })

  it('PUT shots/:shotId/version：versionIndex 非负', () => {
    assert.equal(shotVersionSelectSchema.parse({ versionIndex: 0 }).versionIndex, 0)
    assert.equal(shotVersionSelectSchema.safeParse({ versionIndex: -1 }).success, false)
  })
})


describe('首帧生成契约', () => {
  it('KEYFRAME_PROVIDERS 枚举', () => {
    assert.deepStrictEqual(KEYFRAME_PROVIDERS, ['auto', 'ark-seedream', 'comfyui', 'reference'])
  })

  it('集级首帧 provider：合法/非法', () => {
    assert.strictEqual(episodeKeyframeProviderSchema.parse({ provider: 'ark-seedream' }).provider, 'ark-seedream')
    assert.strictEqual(episodeKeyframeProviderSchema.safeParse({ provider: 'gpt-image' }).success, false)
  })

  it('批量首帧请求：shotIds/provider/onlyMissing', () => {
    const parsed = keyframeGenerateSchema.parse({ shotIds: ['s1'], provider: 'comfyui', onlyMissing: true })
    assert.deepStrictEqual(parsed.shotIds, ['s1'])
    assert.strictEqual(parsed.provider, 'comfyui')
    assert.strictEqual(parsed.onlyMissing, true)
    assert.strictEqual(keyframeGenerateSchema.safeParse({ provider: 'bad' }).success, false)
  })

  it('NovelShot 接受 keyframeUrl/provider/prompt/at', () => {
    const shot = novelShotSchema.parse({
      index: 1,
      description: '画面',
      duration: 6,
      keyframeUrl: '/storage/images/novels/n/shots/e/shot01.png',
      keyframeProvider: 'ark-seedream',
      keyframePrompt: 'A girl at a desk',
      keyframeAt: '2026-10-23T00:00:00.000Z',
    })
    assert.strictEqual(shot.keyframeProvider, 'ark-seedream')
    assert.ok(shot.keyframeUrl)
  })
})
