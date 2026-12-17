import fs from 'fs'
import path from 'path'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import { getEpisode, updateEpisode } from './novelEpisodeStore.js'
import { assertEditable } from './novelProjectService.js'
import { getNovelProjectAsync, listAssetsAsync, listCharactersAsync, listEntitiesAsync } from './novelAsyncReadService.js'
import { buildAppearanceDirective } from './characterGrowthService.js'
import { compileShotPrompts } from './shotPromptCompiler.js'
import { resolveShotReferences } from './shotReferenceResolver.js'
import { readImageSize, aspectMatches } from '../utils/imageSize.js'
import { getKeyframeProvider, listKeyframeProviders, resolveDefaultKeyframeProviderId } from '../providers/keyframeProviderFactory.js'

const MIN_BYTES = 1024

function shotOutputPath(novelId, episodeId, shot) {
  const nn = String(shot.index).padStart(2, '0')
  return path.join(config.storage.path, 'images', 'novels', novelId, 'shots', episodeId, `shot${nn}.png`)
}

function shotOutputUrl(novelId, episodeId, shot) {
  const nn = String(shot.index).padStart(2, '0')
  return `/storage/images/novels/${novelId}/shots/${episodeId}/shot${nn}.png`
}

export function validateKeyframeFile(outputPath, aspectRatio) {
  if (!fs.existsSync(outputPath)) return { ok: false, error: '首帧文件未生成' }
  const size = fs.statSync(outputPath).size
  if (size < MIN_BYTES) return { ok: false, error: `首帧文件过小（${size} bytes）` }
  const buffer = fs.readFileSync(outputPath)
  const dims = readImageSize(buffer)
  if (!dims) return { ok: false, error: '无法读取首帧尺寸（仅支持 PNG/JPEG/WebP）' }
  const portrait = aspectRatio === '9:16'
  const minWidth = portrait ? 480 : 832
  const minHeight = portrait ? 832 : 480
  if (dims.width < minWidth || dims.height < minHeight) {
    return { ok: false, error: `首帧尺寸过小 ${dims.width}x${dims.height} < ${minWidth}x${minHeight}` }
  }
  if (!aspectMatches(dims.width, dims.height, aspectRatio, 0.03)) {
    return { ok: false, error: `首帧画幅 ${dims.width}x${dims.height} 与 ${aspectRatio} 偏差 > 3%` }
  }
  return { ok: true, width: dims.width, height: dims.height, size, format: dims.format }
}

async function loadContext(novelId, episodeId) {
  const project = await getNovelProjectAsync(novelId)
  assertEditable(project, 'episodes')
  const episode = await getEpisode(novelId, episodeId)
  if (!episode || episode.novelId !== novelId) throw new Error(`episode not found: ${episodeId}`)
  return { project, episode }
}

async function ensureReferences(novelId, episode, shots) {
  const [assets, characters, entities] = await Promise.all([
    listAssetsAsync(novelId),
    listCharactersAsync(novelId),
    listEntitiesAsync(novelId),
  ])
  resolveShotReferences({
    shots,
    assets,
    characters,
    entities,
    episodeNo: Number(episode.episodeNo || 1),
    options: { maxPerShot: 6, dominantFallback: false },
  })
}

async function appearanceFor(novelId, episode, shot) {
  const names = [
    ...(Array.isArray(shot.characters) ? shot.characters.map((c) => c.name).filter(Boolean) : []),
  ]
  if (!names.length) return ''
  try {
    return await buildAppearanceDirective(novelId, Number(episode.episodeNo || 1), names)
  } catch {
    return ''
  }
}

/**
 * 批量生成首帧（缺失/失败优先）。
 *
 * @param {string} novelId
 * @param {string} episodeId
 * @param {{shotIds?: string[], provider?: string, onlyMissing?: boolean}} [opts]
 */
export async function generateKeyframes(novelId, episodeId, opts = {}) {
  const { project, episode } = await loadContext(novelId, episodeId)
  const providerId = opts.provider || episode.keyframeProvider || resolveDefaultKeyframeProviderId()
  const provider = getKeyframeProvider(providerId)
  const caps = provider.capabilities()
  const shots = [...(episode.screenplay?.shots || [])]
  const wanted = new Set((opts.shotIds || []).map(String))
  const targets = shots.filter((shot) => {
    if (wanted.size && !wanted.has(String(shot.id)) && !wanted.has(String(shot.index))) return false
    if (opts.onlyMissing && shot.keyframeUrl) return false
    return true
  })
  if (!targets.length) return { provider: providerId, generated: 0, skipped: 0, failed: 0, results: [] }

  await ensureReferences(novelId, episode, targets)

  const aspectRatio = project.videoSpec?.aspectRatio || episode.videoSpec?.aspectRatio || '9:16'
  const results = []
  let generated = 0
  let skipped = 0
  let failed = 0

  for (const shot of targets) {
    if (opts.onlyMissing && shot.keyframeUrl) {
      skipped += 1
      results.push({ shotId: shot.id, index: shot.index, status: 'skipped' })
      continue
    }
    const outputPath = shotOutputPath(novelId, episodeId, shot)
    try {
      const appearanceDirective = await appearanceFor(novelId, episode, shot)
      const prompts = compileShotPrompts({
        style: project.style || {},
        videoSpec: project.videoSpec || { aspectRatio },
        episode: { no: episode.episodeNo, title: episode.title },
        shot,
        appearanceDirective,
        references: shot.references || [],
      })
      const refs = (shot.references || []).slice(0, Math.max(1, caps.referenceImages || 1))
      await provider.generateKeyframe({
        prompt: prompts.keyframe,
        negativePrompt: prompts.negative,
        referenceImages: refs,
        aspectRatio,
        outputPath,
      })
      const check = validateKeyframeFile(outputPath, aspectRatio)
      if (!check.ok) {
        fs.rmSync(outputPath, { force: true })
        throw new Error(check.error)
      }
      shot.keyframeUrl = shotOutputUrl(novelId, episodeId, shot)
      shot.keyframeProvider = provider.id
      shot.keyframePrompt = prompts.keyframe
      shot.keyframeAt = new Date().toISOString()
      generated += 1
      results.push({ shotId: shot.id, index: shot.index, status: 'generated', url: shot.keyframeUrl, ...check })
    } catch (error) {
      failed += 1
      results.push({ shotId: shot.id, index: shot.index, status: 'failed', error: error.message })
      logger.warn(`首帧生成失败（${provider.id} / 镜 ${shot.index}）：${error.message}`)
    }
  }

  await updateEpisode(novelId, episode)
  return { provider: providerId, generated, skipped, failed, results }
}

export async function generateShotKeyframe(novelId, episodeId, shotRef, opts = {}) {
  return generateKeyframes(novelId, episodeId, {
    ...opts,
    shotIds: [String(shotRef)],
  })
}

export async function setEpisodeKeyframeProvider(novelId, episodeId, provider) {
  const { episode } = await loadContext(novelId, episodeId)
  if (provider && provider !== 'auto' && !listKeyframeProviders().some((p) => p.id === provider)) {
    throw new Error(`未知首帧生成方式: ${provider}`)
  }
  episode.keyframeProvider = provider
  await updateEpisode(novelId, episode)
  return { provider }
}

export function listProviders() {
  return {
    providers: listKeyframeProviders(),
    defaultProvider: resolveDefaultKeyframeProviderId(),
  }
}

export default { generateKeyframes, generateShotKeyframe, setEpisodeKeyframeProvider, listProviders }
