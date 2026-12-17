import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveShotReferences, resolveShotReferenceSet, extractSpeakers } from '../src/services/shotReferenceResolver.js'

const characters = [
  { id: 'c1', name: '血瞳', aliases: ['一号实验体'], createdAt: '2026-01-01T00:00:00Z' },
  { id: 'c2', name: '林月', aliases: [], createdAt: '2026-01-01T00:00:00Z' },
  { id: 'c3', name: '王五', aliases: [], createdAt: '2026-01-01T00:00:00Z' },
]

const entities = [
  { id: 'e1', name: '书房', aliases: ['书房场景'], type: 'location' },
  { id: 'e2', name: '锈剑', aliases: [], type: 'item' },
  { id: 'e3', name: '旧城区', aliases: [], type: 'location' },
]

const assets = [
  // 血瞳：静态终态图（应被阶段图压制）+ 两集阶段图 + 旧格式 sourceId 阶段图
  { id: 'a-c1-static', name: '血瞳', category: 'character', sourceId: 'c1', imageUrl: '/static-c1.png', createdAt: '2026-01-01T00:00:00Z' },
  { id: 'a-c1-ep1', name: '血瞳·第1集', category: 'character', sourceId: 'c1:ep1', characterId: 'c1', episodeNo: 1, imageUrl: '/ep1-c1.png', createdAt: '2026-01-02T00:00:00Z' },
  { id: 'a-c1-ep2', name: '血瞳·第2集', category: 'character', characterId: 'c1', episodeNo: 2, imageUrl: '/ep2-c1.png', createdAt: '2026-01-03T00:00:00Z' },
  { id: 'a-c1-ep3-legacy', name: '血瞳·第3集', category: 'character', sourceId: 'c1:ep3', imageUrl: '/ep3-c1.png', createdAt: '2026-01-04T00:00:00Z' },
  // 林月：仅静态图
  { id: 'a-c2-static', name: '林月', category: 'character', sourceId: 'c2', imageUrl: '/static-c2.png', createdAt: '2026-01-01T00:00:00Z' },
  // 场景/道具：按实体 sourceId 关联 + 无实体关联的裸名场景
  { id: 'a-e1', name: '场景·书房', category: 'scene', sourceId: 'e1', imageUrl: '/scene-study.png', createdAt: '2026-01-01T00:00:00Z' },
  { id: 'a-e2', name: '锈剑', category: 'prop', sourceId: 'e2', imageUrl: '/prop-sword.png', createdAt: '2026-01-01T00:00:00Z' },
  { id: 'a-bare', name: '场景·长街', category: 'scene', sourceId: null, imageUrl: '/scene-street.png', createdAt: '2026-01-01T00:00:00Z' },
  // 有图但与当前文本无关（不可被误挂）
  { id: 'a-unrelated', name: '路人', category: 'character', sourceId: 'c9', imageUrl: '/unrelated.png', createdAt: '2026-01-01T00:00:00Z' },
]

function ctx(overrides = {}) {
  return { assets, characters, entities, episodeNo: 2, ...overrides }
}

const urlOf = (refs) => refs.map((r) => r.url)

describe('shotReferenceResolver.resolveShotReferenceSet', () => {
  it('阶段图优先：最近阶段图（episodeNo ≤ 当前集）而不是静态终态图', () => {
    const { references } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '血瞳站在废墟上', dialogue: '' } })
    assert.equal(references[0].url, '/ep2-c1.png')
    assert.equal(references[0].characterId, 'c1')
    assert.equal(references[0].episodeNo, 2)
    assert.equal(references[0].primary, true)
    assert.ok(!urlOf(references).includes('/static-c1.png'))
  })

  it('episodeNo 最近：当前第 1 集时只取第 1 集阶段图', () => {
    const { references } = resolveShotReferenceSet({ ...ctx({ episodeNo: 1 }), shot: { index: 1, description: '血瞳走在路上', dialogue: '' } })
    assert.equal(references[0].url, '/ep1-c1.png')
    assert.equal(references[0].episodeNo, 1)
  })

  it('旧格式阶段图 sourceId=cid:epN 也能解析（无 characterId 字段）', () => {
    const { references } = resolveShotReferenceSet({ ...ctx({ episodeNo: 3 }), shot: { index: 1, description: '血瞳决战', dialogue: '' } })
    assert.equal(references[0].url, '/ep3-c1.png')
    assert.equal(references[0].characterId, 'c1')
    assert.equal(references[0].episodeNo, 3)
  })

  it('无阶段图时回退静态角色图（episodeNo 为 null）', () => {
    const { references } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '林月转身离开', dialogue: '' } })
    assert.equal(references[0].url, '/static-c2.png')
    assert.equal(references[0].episodeNo, null)
  })

  it('完全没有图 → 标记 missing，且不塞主导图', () => {
    const { references, missing } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '王五独自走过旧城区', dialogue: '' } })
    assert.equal(references.length, 0)
    assert.ok(missing.some((m) => m.kind === 'character' && m.name === '王五'))
  })

  it('名称别名匹配人物；台词说话人识别人物', () => {
    const { references: byAlias } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '一号实验体抬头', dialogue: '' } })
    assert.ok(urlOf(byAlias).includes('/ep2-c1.png'))
    const { references: bySpeaker } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '', dialogue: '血瞳：站住！' } })
    assert.ok(urlOf(bySpeaker).includes('/ep2-c1.png'))
  })

  it('场景/道具按 sourceId + 裸名匹配；不误挂无关图', () => {
    const { references } = resolveShotReferenceSet({
      ...ctx(),
      shot: { index: 1, description: '血瞳在书房里拔出锈剑，随后走到长街', dialogue: '' },
    })
    const urls = urlOf(references)
    assert.ok(urls.includes('/scene-study.png'))
    assert.ok(urls.includes('/prop-sword.png'))
    assert.ok(urls.includes('/scene-street.png'))
    assert.ok(!urls.includes('/unrelated.png'))
    const scene = references.find((r) => r.url === '/scene-study.png')
    const prop = references.find((r) => r.url === '/prop-sword.png')
    assert.equal(scene.role, 'scene')
    assert.equal(scene.sourceId, 'e1')
    assert.equal(prop.role, 'prop')
    assert.equal(prop.sourceId, 'e2')
  })

  it('引用结构字段齐全（url/assetId/role/name/characterId/episodeNo/sourceId/primary）', () => {
    const { references } = resolveShotReferenceSet({ ...ctx(), shot: { index: 1, description: '血瞳在书房', dialogue: '' } })
    assert.ok(references.length > 0)
    for (const ref of references) {
      for (const key of ['url', 'assetId', 'role', 'name', 'characterId', 'episodeNo', 'sourceId', 'primary']) {
        assert.ok(key in ref, `缺少字段 ${key}`)
      }
    }
    assert.equal(references.filter((r) => r.primary).length, 1)
  })
})

describe('shotReferenceResolver.resolveShotReferences（批量 + 兼容写回）', () => {
  it('批量解析并写回 referenceImages / references', () => {
    const shots = [
      { index: 1, description: '血瞳在书房', dialogue: '' },
      { index: 2, description: '林月走过长街', dialogue: '' },
    ]
    const out = resolveShotReferences({ ...ctx(), shots })
    assert.equal(out.results.length, 2)
    assert.equal(shots[0].referenceImages[0], '/ep2-c1.png')
    assert.deepEqual(shots[0].references.map((r) => r.url), shots[0].referenceImages)
    assert.ok(shots[1].referenceImages.includes('/static-c2.png'))
    assert.ok(shots[1].referenceImages.includes('/scene-street.png'))
  })

  it('默认不做主导图兜底；dominantFallback=true 才兜底', () => {
    const mk = () => [
      { index: 1, description: '血瞳在书房', dialogue: '' },
      { index: 2, description: '无人提及的镜头', dialogue: '' },
    ]
    const shotsOff = mk()
    const off = resolveShotReferences({ ...ctx(), shots: shotsOff })
    assert.equal(off.results[1].references.length, 0)
    assert.deepEqual(shotsOff[1].referenceImages, [])

    const shots = mk()
    const on = resolveShotReferences({ ...ctx(), shots, options: { dominantFallback: true } })
    assert.ok(on.results[1].references.length > 0)
    assert.equal(shots[1].referenceImages[0], '/ep2-c1.png')
  })

  it('maxPerShot 限制每镜参考图数量', () => {
    const shots = [{ index: 1, description: '血瞳在书房拔出锈剑走到长街', dialogue: '' }]
    const out = resolveShotReferences({ ...ctx(), shots, options: { maxPerShot: 2 } })
    assert.equal(out.results[0].references.length, 2)
  })

  it('missing 汇总包含人物与实体缺失', () => {
    const shots = [{ index: 1, description: '王五独自走过旧城区', dialogue: '' }]
    const out = resolveShotReferences({ ...ctx(), shots })
    assert.ok(out.missing.some((m) => m.kind === 'character' && m.name === '王五'))
    assert.ok(out.missing.some((m) => m.kind === 'entity' && m.name === '旧城区'))
  })
})

describe('shotReferenceResolver.extractSpeakers', () => {
  it('识别「姓名：台词」形式的说话人', () => {
    const aliasIndex = new Map([['血瞳', characters[0]]])
    const speakers = extractSpeakers('血瞳：站住！\n林月：别追了。', aliasIndex)
    assert.deepEqual(speakers.map((s) => s.name), ['血瞳'])
  })
})


describe('shotReferenceResolver manual/auto 合并', () => {
  it('保留 manual 参考图，自动结果按 url 去重合并', () => {
    const shots = [
      {
        index: 1,
        description: '血瞳在书房',
        dialogue: '',
        references: [
          { url: '/manual-hero.png', role: 'character', name: '手动血瞳', primary: true, source: 'manual' },
        ],
        referenceImages: ['/manual-hero.png'],
      },
    ]
    const out = resolveShotReferences({ ...ctx(), shots })
    const urls = shots[0].referenceImages
    assert.ok(urls.includes('/manual-hero.png'), 'manual 图必须保留')
    assert.ok(urls.includes('/ep2-c1.png'), 'auto 阶段图应合并进来')
    assert.equal(shots[0].references.find((r) => r.url === '/manual-hero.png').source, 'manual')
    assert.equal(shots[0].references.find((r) => r.url === '/ep2-c1.png').source, 'auto')
    assert.equal(shots[0].references.filter((r) => r.primary).length, 1)
    assert.equal(out.results[0].references.filter((r) => r.primary)[0].url, '/manual-hero.png')
  })

  it('没有 manual 时 auto 仍正常标记 primary，且 source=auto', () => {
    const shots = [{ index: 1, description: '血瞳在书房', dialogue: '' }]
    resolveShotReferences({ ...ctx(), shots })
    const refs = shots[0].references
    assert.equal(refs.filter((r) => r.primary).length, 1)
    for (const r of refs) assert.equal(r.source, 'auto')
  })
})
