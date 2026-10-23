/**
 * 分镜参考图解析器（设计稿 Phase 2 / §3；审计 P0-1 修复）
 *
 * 从分镜文本 + 台词说话人识别人物/实体（名称 + 别名），再按
 * 「角色阶段图优先 → 静态角色图回退 → 场景/道具按 sourceId/名称/别名」挂参考图。
 *
 * 关键规则：
 *  - 阶段图按 characterId 匹配 + episodeNo <= 当前集，取最近一集（有图优先）；
 *  - 兼容旧数据：阶段图 sourceId = `${characterId}:ep${n}` 时自动解析出 characterId/episodeNo；
 *  - 无阶段图才回退静态角色图（sourceId === characterId）；
 *  - 仍无图 → 标记 missing，绝不静默塞「主导图」（dominantFallback 显式开启才允许）；
 *  - 返回 references[{ url, assetId, role, name, characterId, episodeNo, sourceId, primary }]，
 *    并兼容写回 shot.referenceImages（url 数组）。
 *
 * 纯计算层：无存储/网络依赖，输入全由调用方提供，可独立单测。
 *
 * TODO(contract): 返回的 ShotReference 结构（url/assetId/role/name/characterId/episodeNo/sourceId/primary）
 * 需在契约分支同步 NovelShot.references 类型与 API 文档。
 */

import { isGenericName } from '../utils/nameFilters.js'

const CATEGORY_TO_ROLE = {
  character: 'character',
  clothing: 'clothing',
  equipment: 'equipment',
  architecture: 'scene',
  scene: 'scene',
  prop: 'prop',
  other: 'other',
}

/** 参考图排序权重：前景角色 → 场景 → 装备/道具 → 其他 */
const ROLE_RANK = {
  character: 0,
  scene: 1,
  equipment: 2,
  prop: 2,
  clothing: 2,
  other: 3,
}

const ROLE_PRIORITY = { foreground: 0, background: 1, voice: 1, crowd: 2 }

const norm = (x) => String(x || '').toLowerCase()

function byCreatedDesc(a, b) {
  const da = Date.parse(a && a.createdAt) || 0
  const db = Date.parse(b && b.createdAt) || 0
  if (da !== db) return db - da
  return String(a && a.id).localeCompare(String(b && b.id))
}

function usableAssets(assets = []) {
  return (Array.isArray(assets) ? assets : []).filter(
    (a) => a && a.imageUrl && a.name && !isGenericName(a.name)
  )
}

function indexCharacters(characters = []) {
  const byId = new Map()
  const byAlias = new Map()
  for (const c of Array.isArray(characters) ? characters : []) {
    if (!c || !c.id || isGenericName(c.name)) continue
    byId.set(c.id, c)
    for (const name of [c.name, ...(c.aliases || [])]) {
      if (name && String(name).length >= 2) {
        const key = norm(name)
        if (!byAlias.has(key)) byAlias.set(key, c)
      }
    }
  }
  return { byId, byAlias }
}

function indexEntities(entities = []) {
  const byId = new Map()
  const byAlias = new Map()
  for (const e of Array.isArray(entities) ? entities : []) {
    if (!e || !e.id || isGenericName(e.name)) continue
    byId.set(e.id, e)
    for (const name of [e.name, ...(e.aliases || [])]) {
      if (name && String(name).length >= 2) {
        const key = norm(name)
        if (!byAlias.has(key)) byAlias.set(key, e)
      }
    }
  }
  return { byId, byAlias }
}

/** 阶段图 sourceId 旧格式 `cid:epN` 解析（修复审计 P0-1：阶段图 sourceId 不在别名表） */
function parseLegacyStageSource(sourceId) {
  const m = /^(.+):ep(\d+)$/.exec(String(sourceId || ''))
  if (!m) return null
  const episodeNo = Number(m[2])
  return Number.isFinite(episodeNo) ? { characterId: m[1], episodeNo } : null
}

/**
 * 构建解析索引（批量解析时复用一次）。
 * 返回 { chars, entities, stageByCharacter, staticByCharacter, entityAssets, scenePropAssets }
 */
export function buildReferenceIndex({ assets, characters, entities } = {}) {
  const chars = indexCharacters(characters)
  const ents = indexEntities(entities)
  const stageByCharacter = new Map()
  const staticByCharacter = new Map()
  const entityAssets = []
  const scenePropAssets = []

  for (const a of usableAssets(assets)) {
    let characterId = a.characterId || null
    let episodeNo = Number.isFinite(Number(a.episodeNo)) ? Number(a.episodeNo) : null
    // 静态角色图常用 sourceId === 角色 id（无 characterId 字段）；先直接归属，再试旧格式阶段图 sourceId
    if (!characterId && a.sourceId && chars.byId.has(a.sourceId)) characterId = a.sourceId
    const legacy = !characterId && a.sourceId ? parseLegacyStageSource(a.sourceId) : null
    if (legacy && chars.byId.has(legacy.characterId)) {
      characterId = legacy.characterId
      if (episodeNo === null) episodeNo = legacy.episodeNo
    }
    if (characterId && chars.byId.has(characterId)) {
      const bucket = episodeNo !== null ? stageByCharacter : staticByCharacter
      const list = bucket.get(characterId) || []
      list.push({ asset: a, episodeNo })
      bucket.set(characterId, list)
      continue
    }
    if (a.sourceId && ents.byId.has(a.sourceId)) {
      entityAssets.push(a)
      continue
    }
    if (['scene', 'prop', 'architecture'].includes(a.category)) {
      scenePropAssets.push(a)
    }
  }
  for (const list of stageByCharacter.values()) {
    list.sort((x, y) => (y.episodeNo ?? 0) - (x.episodeNo ?? 0) || byCreatedDesc(x.asset, y.asset))
  }
  for (const list of staticByCharacter.values()) list.sort((x, y) => byCreatedDesc(x.asset, y.asset))
  entityAssets.sort(byCreatedDesc)
  scenePropAssets.sort(byCreatedDesc)

  return { chars, entities: ents, stageByCharacter, staticByCharacter, entityAssets, scenePropAssets }
}

/** 从台词中提取「说话人」（形如 `血瞳：…`），匹配到角色则视为出场 */
export function extractSpeakers(dialogue, aliasIndex) {
  const found = new Map()
  const segments = String(dialogue || '').split(/[\n。；;！？!?]/)
  for (const raw of segments) {
    const seg = String(raw).trim()
    const m = /^[（(]?([^：:，,。；;\s]{1,12})[）)]?\s*[：:]/.exec(seg)
    if (!m) continue
    const ch = aliasIndex.get(norm(m[1]))
    if (ch) found.set(ch.id, ch)
  }
  return [...found.values()]
}

/** 收集本镜出场角色（shot.characters → 文本/别名 → 台词说话人），按前景优先排序 */
function collectPresentCharacters(shot, index, text) {
  const found = new Map()
  const push = (c, priority) => {
    if (!c) return
    const cur = found.get(c.id)
    if (cur && cur.priority <= priority) return
    found.set(c.id, { character: c, priority })
  }
  for (const sc of Array.isArray(shot.characters) ? shot.characters : []) {
    if (!sc || typeof sc !== 'object') continue
    let c = null
    if (sc.characterId && index.chars.byId.has(sc.characterId)) c = index.chars.byId.get(sc.characterId)
    else if (sc.name) c = index.chars.byAlias.get(norm(sc.name)) || null
    if (c) push(c, ROLE_PRIORITY[sc.role] ?? 2)
  }
  for (const c of index.chars.byId.values()) {
    const names = [c.name, ...(c.aliases || [])].filter((n) => n && String(n).length >= 2)
    if (names.some((n) => text.includes(n))) push(c, 10)
  }
  for (const c of extractSpeakers(shot.dialogue, index.chars.byAlias)) push(c, 1)
  return [...found.values()].sort((x, y) => x.priority - y.priority).map((x) => x.character)
}

/** 收集本镜提及的实体（地点/道具/装备等） */
function collectPresentEntities(index, text) {
  return [...index.entities.byId.values()].filter((e) =>
    [e.name, ...(e.aliases || [])].some((n) => n && String(n).length >= 2 && text.includes(n))
  )
}

function toReference(asset, extra = {}) {
  return {
    url: asset.imageUrl,
    assetId: asset.id || null,
    role: CATEGORY_TO_ROLE[asset.category] || 'other',
    name: asset.name,
    characterId: extra.characterId || null,
    episodeNo: extra.episodeNo ?? null,
    sourceId: asset.sourceId || null,
    primary: false,
    source: extra.source || 'auto',
  }
}

/**
 * 合并人工参考图与自动解析结果。
 * 规则：manual 优先、按 url 去重、只保留一个 primary。
 */
function mergeManualAndAuto(manualRefs = [], autoRefs = []) {
  const seen = new Set()
  const merged = []
  for (const ref of [...manualRefs, ...autoRefs]) {
    if (!ref || !ref.url || seen.has(ref.url)) continue
    seen.add(ref.url)
    merged.push({ ...ref, primary: false })
  }
  const manualPrimary = manualRefs.find((r) => r && r.primary) || manualRefs.find((r) => r && r.url)
  const autoPrimary =
    autoRefs.find((r) => r.role === 'character' && r.episodeNo !== null) ||
    autoRefs.find((r) => r.role === 'character') ||
    autoRefs.find((r) => r.role === 'scene') ||
    autoRefs[0]
  const primaryUrl = manualPrimary?.url || autoPrimary?.url
  if (primaryUrl) {
    const target = merged.find((r) => r.url === primaryUrl)
    if (target) target.primary = true
  }
  return merged
}

function pickStage(index, characterId, episodeNo) {
  const candidates = (index.stageByCharacter.get(characterId) || []).filter(
    (x) => x.episodeNo === null || x.episodeNo <= Number(episodeNo)
  )
  return candidates[0] || null
}

function pickStatic(index, characterId) {
  return (index.staticByCharacter.get(characterId) || [])[0] || null
}

function pickEntityAsset(index, entityId) {
  return index.entityAssets.find((a) => a.sourceId === entityId) || null
}

/** 场景/道具的名称匹配：完整名 或 归一化后的裸名（`场景·书房` → `书房`），以及来源实体别名 */
function scenePropHit(asset, index, text) {
  const candidates = [asset.name]
  const bare = String(asset.name).replace(/^[^·]+·/, '')
  if (bare && bare !== asset.name) candidates.push(bare)
  if (asset.sourceId) {
    const e = index.entities.byId.get(asset.sourceId)
    if (e) candidates.push(e.name, ...(e.aliases || []))
  }
  return candidates.some((n) => n && String(n).length >= 2 && text.includes(n))
}

function orderAndMarkPrimary(refs) {
  const seen = new Set()
  const ordered = refs.filter((ref) => {
    if (seen.has(ref.url)) return false
    seen.add(ref.url)
    return true
  })
  // 稳定排序：角色（rank 0）在前，同 rank 保持出场顺序
  ordered.sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role])
  const primary =
    ordered.find((r) => r.role === 'character' && r.episodeNo !== null) ||
    ordered.find((r) => r.role === 'character') ||
    ordered.find((r) => r.role === 'scene') ||
    ordered[0] ||
    null
  if (primary) primary.primary = true
  return ordered
}

/**
 * 解析单个分镜的参考图（纯函数，不修改 shot）。
 * @param {object} input { shot, assets, characters, entities, episodeNo, options }
 * @returns {{ references: Array, missing: Array }}
 */
export function resolveShotReferenceSet(input = {}) {
  const { shot = {}, episodeNo = 0, options = {} } = input
  const index = input.index || buildReferenceIndex(input)
  const maxPerShot = Number(options.maxPerShot) > 0 ? Number(options.maxPerShot) : 6
  const currentEpisode = Number(episodeNo)
  const text = `${shot.description || ''} ${shot.dialogue || ''} ${shot.narration || ''}`

  const refs = []
  const missing = []

  for (const c of collectPresentCharacters(shot, index, text)) {
    const stage = pickStage(index, c.id, currentEpisode)
    const fallback = stage ? null : pickStatic(index, c.id)
    const picked = stage || fallback
    if (picked) {
      refs.push(
        toReference(picked.asset, {
          characterId: c.id,
          episodeNo: stage ? picked.episodeNo : null,
        })
      )
    } else {
      missing.push({ kind: 'character', name: c.name, characterId: c.id })
    }
  }

  for (const e of collectPresentEntities(index, text)) {
    const asset = pickEntityAsset(index, e.id)
    if (asset) refs.push(toReference(asset, {}))
    else missing.push({ kind: 'entity', name: e.name, entityId: e.id })
  }

  for (const asset of index.scenePropAssets) {
    if (refs.some((r) => r.url === asset.imageUrl)) continue
    if (scenePropHit(asset, index, text)) refs.push(toReference(asset, {}))
  }

  // 顺序：角色（前景优先）→ 场景 → 装备/道具；角色内部保持出场顺序
  const references = orderAndMarkPrimary(refs).slice(0, Math.max(0, maxPerShot))
  return { references, missing }
}

/**
 * 批量解析并兼容写回（shot.references + shot.referenceImages）。
 * @param {object} input { shots, assets, characters, entities, episodeNo, options }
 * @returns {{ results: Array<{index, references, missing}>, missing: Array, touched: number }}
 */
export function resolveShotReferences(input = {}) {
  const shots = Array.isArray(input.shots) ? input.shots : []
  const episodeNo = Number(input.episodeNo)
  const options = input.options || {}
  const index = buildReferenceIndex(input)
  const results = []
  const missing = []
  let touched = 0

  for (const shot of shots) {
    const prev = new Set(shot.referenceImages || [])
    const manualRefs = (Array.isArray(shot.references) ? shot.references : []).filter(
      (r) => r && r.url && r.source === 'manual'
    )
    const { references: autoRefs, missing: shotMissing } = resolveShotReferenceSet({
      ...input,
      shot,
      episodeNo,
      options,
      index,
    })
    const references = mergeManualAndAuto(manualRefs, autoRefs).slice(
      0,
      Math.max(0, Number(options.maxPerShot) > 0 ? Number(options.maxPerShot) : 6)
    )
    shot.references = references
    shot.referenceImages = references.map((r) => r.url)
    const next = new Set(shot.referenceImages)
    if (prev.size !== next.size || [...next].some((u) => !prev.has(u))) touched += 1
    results.push({ index: shot.index, references, missing: shotMissing })
    missing.push(...shotMissing)
  }

  // 显式开启才允许「主导图兜底」（审计 P0-1：默认关闭，不把同一张图塞给所有分镜）
  if (options.dominantFallback === true) {
    const counts = new Map()
    for (const r of results) {
      for (const ref of r.references) counts.set(ref.url, (counts.get(ref.url) || 0) + 1)
    }
    const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    if (dominant) {
      const template = results.flatMap((r) => r.references).find((ref) => ref.url === dominant)
      for (let i = 0; i < shots.length; i += 1) {
        const shot = shots[i]
        if ((shot.references || []).length) continue
        const clone = template
          ? { ...template, primary: true, source: 'auto' }
          : { url: dominant, assetId: null, role: 'other', name: '', characterId: null, episodeNo: null, sourceId: null, primary: true, source: 'auto' }
        shot.references = [clone]
        shot.referenceImages = [dominant]
        results[i].references = shot.references
        touched += 1
      }
    }
  }

  return { results, missing, touched, index }
}

export default { buildReferenceIndex, extractSpeakers, resolveShotReferenceSet, resolveShotReferences }
