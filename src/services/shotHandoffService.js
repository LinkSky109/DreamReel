import fs from 'fs'
import path from 'path'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import { storageService } from './storageService.js'
import { getEpisode, updateEpisode } from './novelEpisodeStore.js'
import { novelDir } from './novelProjectService.js'
import { generateEpisodeScript } from './episodeScriptService.js'
import { ASSET_CATEGORY_LABELS } from '../models/NovelAssetImage.js'
import { buildAppearanceDirective } from './characterGrowthService.js'
import { getNovelProjectAsync, listAssetsAsync, listCharactersAsync, listEntitiesAsync } from './novelAsyncReadService.js'
import { resolveShotReferences } from './shotReferenceResolver.js'
import { resolveVideoSpec } from './videoSpec.js'

/**
 * 分镜级「外部生成」交接（Sprint 29）
 * 契约见 ai/docs/external-video-handoff-spec.md：
 * - 导出：storage/novels/<novelId>/handoff/<episodeId>/
 *     manifest.json + storyboard.md + refs/ + prompt.txt + TOOL_GUIDE.md
 * - 回传：storage/videos/novels/<novelId>/shots/<episodeId>/shotNN.mp4
 * - 导入：扫描回传目录，写回 shot.videoUrl
 */

const GUIDE_SRC = path.resolve(process.cwd(), 'ai/docs/external-video-handoff-spec.md')

function urlToAbs(url) {
  if (!url || !url.startsWith('/storage/')) return null
  return path.join(config.storage.path, url.replace(/^\/storage\//, ''))
}

export function shotUploadDir(novelId, episodeId) {
  return path.join(config.storage.path, 'videos', 'novels', novelId, 'shots', episodeId)
}

export function handoffDir(novelId, episodeId) {
  return path.join(novelDir(novelId), 'handoff', episodeId)
}

function sanitize(name) {
  return String(name || 'asset').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
}

async function getEpisodeOrThrow(novelId, episodeId) {
  const ep = await getEpisode(novelId, episodeId)
  if (!ep || ep.novelId !== novelId) throw new Error(`episode not found: ${episodeId}`)
  return ep
}

function buildShotPrompt(project, shot, appearanceText = '') {
  const style = project.style || {}
  const styleText = [style.name, style.visual, style.description].filter((x) => typeof x === 'string' && x).join('，')
  return [shot.description, styleText ? `风格：${styleText}` : '', appearanceText ? `本集角色状态：${appearanceText}` : '']
    .filter(Boolean)
    .join('，')
    .slice(0, 1200)
}

function buildStoryboard(project, episode, shots, spec) {
  const lines = [
    `# 分镜表 · ${project.title || ''} · 第 ${episode.episodeNo} 集 ${episode.title || ''}`,
    ``,
    `目标时长 ${episode.targetSeconds || 90}s ｜ 比例 ${spec.aspectRatio} ｜ 分辨率 ${spec.resolution} ｜ ${spec.fps}fps ｜ ${shots.length} 个分镜`,
    ``,
    `| 分镜 | 时长(s) | 提示词 | 台词 | 参考图 | 输出文件 |`,
    `|---|---|---|---|---|---|`,
  ]
  for (const s of shots) {
    const refs = s.referenceImages.map((r) => `${r.file}`).join('<br>') || '-'
    lines.push(`| ${s.index} | ${s.duration} | ${(s.prompt || '').replace(/\|/g, '／')} | ${(s.dialogue || '').replace(/\|/g, '／') || '-'} | ${refs} | ${s.outputFile} |`)
  }
  return lines.join('\n') + '\n'
}

function copyToolGuide(dir) {
  try {
    if (fs.existsSync(GUIDE_SRC)) fs.copyFileSync(GUIDE_SRC, path.join(dir, 'TOOL_GUIDE.md'))
  } catch (error) {
    logger.warn(`复制 TOOL_GUIDE 失败：${error.message}`)
  }
}

/**
 * 导出分镜清单（给外部工具）。返回 { dir, shotCount, refCount, withRefs }
 */
export async function exportShotHandoff(novelId, episodeId, opts = {}) {
  const project = await getNovelProjectAsync(novelId)
  let episode = await getEpisodeOrThrow(novelId, episodeId)
  if (!episode.screenplay) {
    episode = await generateEpisodeScript(novelId, episodeId, { provider: opts.scriptProvider })
  }
  // 画幅/分辨率单一来源：镜头 → 集级 → 项目级 → 默认（旧数据 16:9）；opts.resolution 仍可覆盖
  const spec = resolveVideoSpec({
    project,
    episode,
    fallback: opts.resolution ? { resolution: opts.resolution } : undefined,
  })

  const dir = handoffDir(novelId, episodeId)
  const refsDir = path.join(dir, 'refs')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(refsDir, { recursive: true })

  const byUrl = new Map((await listAssetsAsync(novelId)).filter((a) => a.imageUrl).map((a) => [a.imageUrl, a]))
  const used = new Map()

  // 本集角色形象（按剧情时间点），附到每个分镜提示词，避免终态装备出现在早期集
  const episodeNo = Number(episode.episodeNo ?? (episode.chapterIndex ?? 0) + 1)
  const shotText = (episode.screenplay.shots || []).map((s) => String(s.description || '')).join(' ')
  const appearNames = (await listCharactersAsync(novelId))
    .filter((c) => c.name && shotText.includes(c.name))
    .map((c) => c.name)
  const appearanceText = (await buildAppearanceDirective(novelId, episodeNo, appearNames.length ? appearNames : null)).replace(/\n/g, '；')

  const shots = (episode.screenplay.shots || []).map((s) => {
    const nn = String(s.index).padStart(2, '0')
    const referenceImages = []
    for (const url of s.referenceImages || []) {
      const a = byUrl.get(url)
      if (!a) continue
      const srcAbs = urlToAbs(a.imageUrl)
      if (!srcAbs || !fs.existsSync(srcAbs)) continue
      const ext = path.extname(srcAbs) || '.png'
      const base = `shot${nn}_${ASSET_CATEGORY_LABELS[a.category] || a.category}_${sanitize(a.name)}`
      let fname = `${base}${ext}`
      if (used.has(fname)) {
        const n = used.get(fname) + 1
        used.set(fname, n)
        fname = `${base}_${n}${ext}`
      } else {
        used.set(fname, 1)
      }
      fs.copyFileSync(srcAbs, path.join(refsDir, fname))
      referenceImages.push({ role: a.category, name: a.name, file: `refs/${fname}`, url })
    }
    return {
      index: s.index,
      duration: s.duration,
      prompt: buildShotPrompt(project, s, appearanceText),
      dialogue: s.dialogue || '',
      narration: s.narration || '',
      shotType: s.shotType || '',
      cameraMovement: s.cameraMovement || '',
      referenceImages,
      outputFile: `shot${nn}.mp4`,
    }
  })

  const manifest = {
    schemaVersion: 1,
    novelId,
    novelTitle: project.title || '',
    episodeId,
    episodeNo: episode.episodeNo,
    episodeTitle: episode.title || '',
    targetSeconds: episode.targetSeconds || 90,
    ratio: spec.aspectRatio,
    resolution: spec.resolution,
    fps: spec.fps,
    width: spec.width,
    height: spec.height,
    orientation: spec.orientation,
    style: project.style || {},
    shots,
    generatedAt: new Date().toISOString(),
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  fs.writeFileSync(path.join(dir, 'storyboard.md'), buildStoryboard(project, episode, shots, spec))
  fs.writeFileSync(
    path.join(dir, 'prompt.txt'),
    [`【小说剧场·分镜生成】`, `${project.title || ''} · 第 ${episode.episodeNo} 集 ${episode.title || ''}`, `分镜数 ${shots.length}，详见 manifest.json / storyboard.md`].join('\n')
  )
  copyToolGuide(dir)

  return {
    dir,
    episodeId,
    shotCount: shots.length,
    refCount: shots.reduce((n, s) => n + s.referenceImages.length, 0),
    withRefs: shots.filter((s) => s.referenceImages.length).length,
  }
}

/**
 * 导入回传视频（扫描回传目录 → 写回 shot.videoUrl）。返回 { imported, missing }
 */
export async function importShotVideos(novelId, episodeId, opts = {}) {
  const episode = await getEpisodeOrThrow(novelId, episodeId)
  const shots = episode.screenplay?.shots || []
  const dir = opts.dir || shotUploadDir(novelId, episodeId)
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  const imported = []
  const missing = []
  for (const s of shots) {
    const nn = String(s.index).padStart(2, '0')
    const exact = `shot${nn}.mp4`
    let hit = files.includes(exact) ? exact : null
    if (!hit) {
      // 宽容匹配：文件名含 shot0*NN
      hit = files.find((f) => /\.mp4$/i.test(f) && new RegExp(`shot0*${s.index}(\\D|$)`, 'i').test(f)) || null
    }
    if (hit) {
      s.videoUrl = `/storage/videos/novels/${novelId}/shots/${episodeId}/${hit}`
      imported.push({ index: s.index, file: hit })
    } else {
      missing.push(s.index)
    }
  }
  if (imported.length) {
    episode.status = 'shot-videos'
    await updateEpisode(novelId, episode)
  }
  return { dir, imported, missing, total: shots.length }
}

/**
 * 按分镜文本自动匹配设定图（参考图）。
 *
 * 改为调用 shotReferenceResolver（设计稿 Phase 2 / §3；修复审计 P0-1）：
 *  - 人物/实体识别（名称 + 别名 + 台词说话人）；
 *  - 角色优先 characterId 匹配、episodeNo <= 当前集且最近的阶段图；
 *  - 无阶段图回退静态角色图；仍无则标记 missing，不塞主导图（opts.fallback === true 才启用主导图兜底）；
 *  - 场景/道具按 sourceId/名称/别名匹配；
 *  - 结果写回 shot.references + shot.referenceImages（保留旧契约字段）。
 *
 * TODO(contract): shot.references（含 characterId/episodeNo/primary 结构化参考图）需在
 * src/contracts/novels.js + docs/api/v1.md 同步 NovelShot 契约（契约分支负责）。
 */
export async function autoAttachReferences(novelId, episodeId, opts = {}) {
  const episode = await getEpisodeOrThrow(novelId, episodeId)
  const shots = episode.screenplay?.shots || []
  const maxPerShot = Number(opts.maxPerShot) > 0 ? Number(opts.maxPerShot) : 6
  const [assets, characters, entities] = await Promise.all([
    listAssetsAsync(novelId),
    listCharactersAsync(novelId),
    listEntitiesAsync(novelId),
  ])
  const episodeNo = Number(episode.episodeNo ?? (episode.chapterIndex ?? 0) + 1)

  const before = new Map(shots.map((s) => [s, new Set(s.referenceImages || [])]))
  const resolution = resolveShotReferences({
    shots,
    assets,
    characters,
    entities,
    episodeNo,
    options: { maxPerShot, dominantFallback: opts.fallback === true },
  })

  let shotsTouched = 0
  let refsAdded = 0
  for (const s of shots) {
    const prev = before.get(s) || new Set()
    const now = new Set(s.referenceImages || [])
    if (prev.size !== now.size || [...now].some((u) => !prev.has(u))) shotsTouched += 1
    for (const u of now) if (!prev.has(u)) refsAdded += 1
  }

  await updateEpisode(novelId, episode)
  storageService._flush() // 批量操作后立即落盘（save 为 debounce，避免调用方退出丢数据）
  return { episodeId, shots: shots.length, shotsTouched, refsAdded, maxPerShot, missing: resolution.missing }
}

/** 设置某分镜的参考图；兼容 :index / :shotId，支持 URL 数组或结构化 reference 对象 */
export async function setShotReferences(novelId, episodeId, shotRef, referenceImages = [], source = 'manual') {
  const episode = await getEpisodeOrThrow(novelId, episodeId)
  const shots = episode.screenplay?.shots || []
  const shot = shots.find((s) => String(s.id) === String(shotRef) || Number(s.index) === Number(shotRef))
  if (!shot) throw new Error(`shot not found: ${shotRef}`)
  const list = Array.isArray(referenceImages) ? referenceImages.filter(Boolean) : []
  const references = list.map((item) => {
    if (typeof item === 'string') {
      return {
        url: item,
        role: 'other',
        name: item.split('/').pop() || item,
        primary: false,
        source,
      }
    }
    return { ...item, source: item.source || source }
  })
  const primary = references.find((r) => r.primary) || references[0]
  if (primary) primary.primary = true
  references.forEach((r) => { if (r !== primary) r.primary = false })
  shot.references = references
  shot.referenceImages = references.map((r) => r.url)
  await updateEpisode(novelId, episode)
  return shot
}

/** 分镜列表（含参考图与是否已有回传视频） */
export async function listShots(novelId, episodeId) {
  const episode = await getEpisodeOrThrow(novelId, episodeId)
  const dir = shotUploadDir(novelId, episodeId)
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  return (episode.screenplay?.shots || []).map((s) => {
    const nn = String(s.index).padStart(2, '0')
    const hit = files.find((f) => f === `shot${nn}.mp4`) || null
    return {
      id: s.id,
      index: s.index,
      description: s.description || '',
      dialogue: s.dialogue || '',
      // TODO(contract): narration/shotType/cameraMovement 为 NovelShot 扩展字段，随契约分支同步。
      narration: s.narration || '',
      duration: s.duration,
      shotType: s.shotType || '',
      cameraMovement: s.cameraMovement || '',
      references: s.references || [],
      referenceImages: s.referenceImages || [],
      videoUrl: hit ? `/storage/videos/novels/${novelId}/shots/${episodeId}/${hit}` : s.videoUrl || null,
    }
  })
}
