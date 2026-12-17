/**
 * 画幅 / 分辨率单一来源（P0 管线正确性）。
 *
 * 优先级（逐字段）：镜头覆盖 → episode.payload.videoSpec → project.videoSpec
 * → 默认值（9:16 / 1080p / 24fps）。
 *
 * 旧数据兼容：集已有 `assets.video` 或 `composition` 且整条链上没有任何
 * videoSpec 时，按 16:9 / 1080p / 24fps 解析（保持既有输出不变）。
 *
 * 只接受 9:16 / 16:9 两种比例，其它一律抛错。
 */

export const VIDEO_ASPECT_RATIOS = ['9:16', '16:9']

/** 新项目默认：竖屏短剧 */
export const DEFAULT_VIDEO_SPEC = Object.freeze({ aspectRatio: '9:16', resolution: '1080p', fps: 24 })

/** 旧数据默认：横屏，保持现状 */
export const LEGACY_VIDEO_SPEC = Object.freeze({ aspectRatio: '16:9', resolution: '1080p', fps: 24 })

const ORIENTATION_BY_RATIO = { '9:16': 'portrait', '16:9': 'landscape' }

/** 分辨率短边像素（竖屏为宽，横屏为高） */
const SHORT_SIDE_BY_RESOLUTION = { '480p': 480, '720p': 720, '1080p': 1080, '1440p': 1440, '2160p': 2160 }

/** 比例 → 朝向；非法比例直接拒绝。 */
export function orientationFor(aspectRatio) {
  const orientation = ORIENTATION_BY_RATIO[String(aspectRatio)]
  if (!orientation) {
    throw new Error(`不支持的画幅比例：${aspectRatio}（仅支持 ${VIDEO_ASPECT_RATIOS.join(' / ')}）`)
  }
  return orientation
}

/** 分辨率 → 短边像素；未知分辨率回退 1080（比例仍严格校验）。 */
export function shortSideFor(resolution, fallback = 1080) {
  const key = String(resolution || '').trim().toLowerCase()
  if (SHORT_SIDE_BY_RESOLUTION[key]) return SHORT_SIDE_BY_RESOLUTION[key]
  const match = /^(\d+)p$/.exec(key)
  if (match) return Number(match[1])
  return fallback
}

/** 9:16 → 竖屏（短边为宽）；16:9 → 横屏（短边为高）。长边按 16:9 取偶数。 */
export function dimensionsFor(aspectRatio, resolution) {
  const orientation = orientationFor(aspectRatio)
  const shortSide = shortSideFor(resolution)
  const longSide = Math.round((shortSide * 16) / 9 / 2) * 2
  return orientation === 'portrait'
    ? { width: shortSide, height: longSide }
    : { width: longSide, height: shortSide }
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== ''
}

function layerHasFields(layer) {
  return Boolean(layer) && ['aspectRatio', 'resolution', 'fps'].some((field) => hasValue(layer[field]))
}

/** 镜头覆盖：优先 shot.videoSpec，其次镜头上的扁平 aspectRatio/resolution/fps。 */
function shotSpec(shot) {
  if (!shot || typeof shot !== 'object') return null
  if (shot.videoSpec && typeof shot.videoSpec === 'object') return shot.videoSpec
  const flat = {}
  for (const field of ['aspectRatio', 'resolution', 'fps']) {
    if (hasValue(shot[field])) flat[field] = shot[field]
  }
  return Object.keys(flat).length ? flat : null
}

/** 集级覆盖：episode.payload.videoSpec（PG payload）或 episode.videoSpec。 */
function episodeSpec(episode) {
  if (!episode || typeof episode !== 'object') return null
  return (episode.payload && episode.payload.videoSpec) || episode.videoSpec || null
}

/** 项目级默认：project.videoSpec。 */
function projectSpec(project) {
  if (!project || typeof project !== 'object') return null
  return project.videoSpec || (project.payload && project.payload.videoSpec) || null
}

/** 旧数据是否已有成片/合成产物（无 videoSpec 时按 16:9 解析）。 */
function hasLegacyVideo(episode) {
  if (!episode || typeof episode !== 'object') return false
  const assets = episode.assets
  const assetVideo = Array.isArray(assets)
    ? assets.some((asset) => asset && (asset.category === 'video' || asset.type === 'video' || asset.video))
    : Boolean(assets && assets.video)
  return assetVideo || Boolean(episode.composition)
}

/**
 * 解析某镜头最终生效的视频规格。
 *
 * @param {{project?: object, episode?: object, shot?: object, fallback?: object}} [context]
 * @returns {{aspectRatio: string, resolution: string, fps: number, orientation: 'portrait'|'landscape', width: number, height: number}}
 */
export function resolveVideoSpec({ project, episode, shot, fallback } = {}) {
  const layers = [shotSpec(shot), episodeSpec(episode), projectSpec(project)]
  const configured = layers.some(layerHasFields)
  const base = !configured && hasLegacyVideo(episode) ? LEGACY_VIDEO_SPEC : DEFAULT_VIDEO_SPEC
  const fb = fallback && typeof fallback === 'object' ? fallback : {}

  const pick = (field) => {
    for (const layer of layers) if (layer && hasValue(layer[field])) return layer[field]
    if (hasValue(fb[field])) return fb[field]
    return base[field]
  }

  const aspectRatio = String(pick('aspectRatio'))
  const resolution = String(pick('resolution'))
  const fpsValue = Number(pick('fps'))
  const fps = Number.isFinite(fpsValue) && fpsValue > 0 ? Math.round(fpsValue) : base.fps
  const orientation = orientationFor(aspectRatio)
  const { width, height } = dimensionsFor(aspectRatio, resolution)
  return { aspectRatio, resolution, fps, orientation, width, height }
}

export default { resolveVideoSpec, dimensionsFor, orientationFor, shortSideFor }
