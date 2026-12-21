import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { compileShotPrompts } from '../src/services/shotPromptCompiler.js'

function baseInput(overrides = {}) {
  const input = {
    style: {
      name: '日系彩色漫剧',
      visual: '低饱和柔和色调',
      rendering: '平涂上色',
      line: '干净勾线',
      negativePreset: '畸形五官，多手指，模糊，水印',
      cameraLanguage: 'soft cinematic light',
    },
    videoSpec: { aspectRatio: '9:16', resolution: '1080p' },
    episode: { no: 1, title: '开端' },
    shot: {
      index: 1,
      duration: 6,
      shotType: '近景',
      cameraMovement: '推',
      description: '女主坐在书桌前，指尖反复摩挲手机屏幕',
      characters: [{ name: '血瞳', role: 'foreground' }],
      dialogue: '今天应该会早点回来吧。',
      location: '书房',
      timeOfDay: '夜晚',
      emotion: '期待不安',
      note: '开场情绪铺垫',
    },
    appearanceDirective: '- 血瞳（第1集）：外观：黑发红衣；装备：短刀',
    references: [{ url: '/ref.png', role: 'character', name: '血瞳·第1集', primary: true }],
    provider: 'seedance-2.5',
    model: 'doubao-seedance-2-5-260101',
    ...overrides,
  }
  return input
}

describe('shotPromptCompiler.compileShotPrompts', () => {
  it('五份提示词全部非空', () => {
    const prompts = compileShotPrompts(baseInput())
    for (const key of ['seedance25', 'seedance20', 'negative', 'motion', 'keyframe']) {
      assert.ok(typeof prompts[key] === 'string' && prompts[key].length > 0, `${key} 应为非空字符串`)
    }
  })

  it('风格注入：风格名/视觉/画幅进入两份正向', () => {
    const prompts = compileShotPrompts(baseInput())
    assert.ok(prompts.seedance25.includes('日系彩色漫剧'))
    assert.ok(prompts.seedance25.includes('低饱和柔和色调'))
    assert.ok(prompts.seedance25.includes('竖屏9:16'))
    assert.ok(prompts.seedance20.includes('日系彩色漫剧'))
    assert.ok(prompts.seedance20.includes('9:16竖屏'))
  })

  it('形象注入：本集形象指令进入正向（含关键片段）', () => {
    const prompts = compileShotPrompts(baseInput())
    assert.ok(prompts.seedance25.includes('黑发红衣'), prompts.seedance25)
    assert.ok(prompts.seedance25.includes('血瞳（第1集）') || prompts.seedance25.includes('血瞳'))
  })

  it('负面词 = 风格预设 + 镜头级追加，且不拼进正向', () => {
    const input = baseInput()
    input.shot.negativeHints = ['多余杂物']
    input.shot.characters = [{ name: '血瞳', role: 'foreground' }, { name: '林月', role: 'background' }]
    const prompts = compileShotPrompts(input)
    assert.ok(prompts.negative.includes('畸形五官'))
    assert.ok(prompts.negative.includes('多余杂物'))
    assert.ok(prompts.negative.includes('多人物畸变'))
    for (const token of ['畸形五官', '多手指', '多余杂物', '多人物畸变']) {
      assert.ok(!prompts.seedance25.includes(token), `正向不应包含负面词「${token}」`)
      assert.ok(!prompts.seedance20.includes(token), `正向不应包含负面词「${token}」`)
    }
  })

  it('motion 为英文、一动作+一句镜头运动；keyframe 为英文静态（无运动动词）', () => {
    const prompts = compileShotPrompts(baseInput())
    assert.ok(/[A-Za-z]{3}/.test(prompts.motion), prompts.motion)
    assert.ok(prompts.motion.includes('push-in') || prompts.motion.includes('push'), prompts.motion)
    assert.ok(prompts.motion.endsWith('no camera shake.'), prompts.motion)
    assert.ok(/[A-Za-z]{3}/.test(prompts.keyframe), prompts.keyframe)
    assert.ok(prompts.keyframe.includes('Medium close-up'), prompts.keyframe)
    assert.ok(prompts.keyframe.includes('No motion'), prompts.keyframe)
    for (const verb of ['push-in', 'pan.', 'orbit', 'crane']) {
      assert.ok(!prompts.keyframe.toLowerCase().includes(verb), `keyframe 不应含运动「${verb}」`)
    }
  })

  it('手动覆盖：source=manual 保留旧值，未覆盖字段仍编译', () => {
    const input = baseInput({
      shot: {
        ...baseInput().shot,
        prompts: {
          source: 'manual',
          seedance25: '手动2.5提示词',
          seedance20: '手动2.0提示词',
          negative: '手动负面词',
        },
        promptOverrides: { keyframe: 'CUSTOM KEYFRAME static pose' },
      },
    })
    const prompts = compileShotPrompts(input)
    assert.equal(prompts.seedance25, '手动2.5提示词')
    assert.equal(prompts.seedance20, '手动2.0提示词')
    assert.equal(prompts.negative, '手动负面词')
    assert.equal(prompts.keyframe, 'CUSTOM KEYFRAME static pose')
    assert.ok(prompts.motion.length > 0 && prompts.motion.endsWith('no camera shake.'))
  })

  it('字符上限：2.0 不超过 180 字；2.5 不超过 300 字', () => {
    const long = '在'.repeat(80) + '一个很长很长的画面描述' + '风'.repeat(80)
    const input = baseInput({ shot: { ...baseInput().shot, description: long } })
    const p25 = compileShotPrompts(input)
    assert.ok(p25.seedance25.length <= 300)
    const p20 = compileShotPrompts({ ...input, provider: 'seedance-2-0-fast', model: 'doubao-seedance-2-0-260128' })
    assert.ok(p20.seedance20.length <= 180)
  })

  it('不可变：不修改传入的 shot / style / references', () => {
    const input = baseInput()
    const snapshot = JSON.parse(JSON.stringify(input))
    compileShotPrompts(input)
    assert.deepEqual(input, snapshot)
  })
})


describe('shotPromptCompiler 英文隔离与 source', () => {
  it('中文 actionBeat/description 不进入 motion/keyframe；英文覆盖优先', () => {
    const input = baseInput({
      shot: {
        ...baseInput().shot,
        description: '少女坐在书桌前，指尖摩挲手机',
        actionBeat: '她缓缓抬头，眼神坚定',
        promptOverrides: { motion: 'She slowly lifts her head. Slow push-in.' },
      },
    })
    const prompts = compileShotPrompts(input)
    assert.ok(prompts.motion.includes('She slowly lifts her head.'), prompts.motion)
    assert.ok(!prompts.motion.includes('她缓缓'), prompts.motion)
    assert.ok(!prompts.keyframe.includes('少女坐在'), prompts.keyframe)
    assert.ok(!prompts.keyframe.includes('，'), 'keyframe 不应出现中文逗号')
    assert.ok(prompts.keyframe.includes('Static keyframe'), prompts.keyframe)
    assert.equal(prompts.source, 'manual')
    assert.ok(prompts.compiledAt)
  })

  it('无手动覆盖时 source=auto，且 motion 使用英文模板', () => {
    const prompts = compileShotPrompts(baseInput({
      shot: { ...baseInput().shot, actionBeat: '她抬头' },
      provider: 'seedance-2.5',
      model: 'seedance-2.5',
    }))
    assert.equal(prompts.source, 'auto')
    assert.ok(!prompts.motion.includes('她'), prompts.motion)
    assert.ok(/[A-Za-z]{3}/.test(prompts.motion), prompts.motion)
  })
})
