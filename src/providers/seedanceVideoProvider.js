import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { BaseVideoProvider } from './baseVideoProvider.js'
import appConfig from '../config/index.js'
import logger from '../utils/logger.js'
import { VideoBackendError, orderReferenceImages, clipReferenceImages } from './videoBackend.js'

/**
 * Seedance 视频生成 Provider（字节跳动 / 火山方舟 ARK）
 * 文档：https://www.volcengine.com/docs/82379
 *
 * 两种接入形态共用一套逻辑（baseUrl / apiKey 不同）：
 *   - `seedance`         DreamReel 直连 ARK（SEEDANCE_API_KEY / SEEDANCE_BASE_URL）
 *   - `seedance-remote`  调另一台机器的网关（SEEDANCE_REMOTE_URL / SEEDANCE_REMOTE_TOKEN），
 *                        由网关持有 ARK key、统一出网/计费/审计。
 *
 * 参考图可达性（SEEDANCE_REFERENCE_MODE）：
 *   - `base64`（默认，无公网域名）: /storage/ 或本地路径 → data URL 内联；单图 <= SEEDANCE_INLINE_MAX_MB
 *   - `url`   : REMOTE_MEDIA_BASE_URL + HMAC 签名（expires + sig=HMAC(path+expires, secret)）
 *   - `upload`: 预留（先上传对象存储/网关换 URL），当前抛 not_implemented
 *   http(s) 直连 URL 一律原样透传（不会把 /storage 相对路径发给 ARK）。
 */

const DEFAULT_MODEL = 'doubao-seedance-2-0-260128'
const SUPPORTED_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
}

function dataUrlByteSize(dataUrl) {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return 0
  try {
    return Buffer.from(dataUrl.slice(comma + 1), 'base64').length
  } catch {
    return 0
  }
}

/**
 * 把参考图解析成 Seedance 可用的输入。
 *
 * @param {string|null} url /storage/...、本地路径、data URL 或 http(s) URL
 * @param {{
 *   mode?: 'base64'|'url'|'upload',
 *   inlineMaxMb?: number,
 *   mediaBaseUrl?: string,
 *   signingSecret?: string,
 *   storagePath?: string,
 *   urlTtl?: number,
 * }} [opts]
 * @returns {string|null}
 */
export function resolveSeedanceMedia(url, opts = {}) {
  if (!url) return null
  const mode = opts.mode || 'base64'
  const inlineMaxMb = Number(opts.inlineMaxMb ?? 5)
  const inlineMaxBytes = Math.max(1, inlineMaxMb * 1024 * 1024)

  // data URL / 直连 URL：透传（data URL 只做大小校验）
  if (/^data:/i.test(url)) {
    if (dataUrlByteSize(url) > inlineMaxBytes) {
      throw new VideoBackendError(
        'reference_too_large',
        `参考图 data URL 超过内联上限 ${opts.inlineMaxMb ?? 5}MB，请压缩后重试`
      )
    }
    return url
  }
  if (/^https?:\/\//i.test(url)) return url

  if (mode === 'upload') {
    throw new VideoBackendError(
      'not_implemented',
      'SEEDANCE_REFERENCE_MODE=upload 尚未实现（需先上传对象存储/网关换 URL）'
    )
  }

  const storagePath = opts.storagePath || appConfig.storage.path
  let localPath = null
  let virtualPath = null
  if (url.startsWith('/storage/')) {
    virtualPath = url
    const root = path.resolve(storagePath)
    localPath = path.resolve(root, url.replace(/^\/storage\//, ''))
    if (localPath !== root && !localPath.startsWith(`${root}${path.sep}`)) {
      throw new VideoBackendError('invalid_reference', `参考图路径越界: ${url}`)
    }
  } else if (fs.existsSync(url)) {
    localPath = url
  } else {
    throw new VideoBackendError('invalid_reference', `无法解析参考图: ${url}`)
  }
  if (!fs.existsSync(localPath)) {
    throw new VideoBackendError('reference_not_found', `参考图文件不存在: ${localPath}`)
  }

  const bytes = fs.readFileSync(localPath)

  if (mode === 'url') {
    if (!opts.mediaBaseUrl) {
      throw new VideoBackendError(
        'reference_mode_missing_config',
        'SEEDANCE_REFERENCE_MODE=url 需要配置 REMOTE_MEDIA_BASE_URL'
      )
    }
    if (!opts.signingSecret) {
      throw new VideoBackendError(
        'reference_mode_missing_config',
        'SEEDANCE_REFERENCE_MODE=url 需要配置 REMOTE_MEDIA_SIGNING_SECRET'
      )
    }
    const ttl = Number(opts.urlTtl ?? 3600)
    const expires = Math.floor(Date.now() / 1000) + ttl
    const p = virtualPath || url
    const sig = crypto.createHmac('sha256', opts.signingSecret).update(`${p}${expires}`).digest('hex')
    return `${String(opts.mediaBaseUrl).replace(/\/+$/, '')}${p}?expires=${expires}&sig=${sig}`
  }

  // base64
  if (bytes.length > inlineMaxBytes) {
    const mb = Math.round((bytes.length / 1048576) * 10) / 10
    throw new VideoBackendError(
      'reference_too_large',
      `参考图 ${mb}MB 超过内联上限 ${opts.inlineMaxMb ?? 5}MB，请压缩后再生成（SEEDANCE_INLINE_MAX_MB）`
    )
  }
  const mime = MIME_BY_EXT[path.extname(localPath).toLowerCase()] || 'application/octet-stream'
  return `data:${mime};base64,${bytes.toString('base64')}`
}

export class SeedanceVideoProvider extends BaseVideoProvider {
  constructor(config = {}) {
    super(config)
    this.name = 'seedance'
    this.apiKey = config.seedanceApiKey || config.seedanceRemoteToken || ''
    this.baseUrl =
      (config.seedanceBaseUrl || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '')
    // 远程网关必须优先用远程模型；直连才用 SEEDANCE_MODEL
    this.model =
      config.provider === 'seedance-remote'
        ? config.model || config.seedanceRemoteModel || config.seedanceModel || DEFAULT_MODEL
        : config.seedanceModel || config.seedanceRemoteModel || config.model || DEFAULT_MODEL
    this.pollInterval = 5000

    // 参考图可达性（Phase 5）
    this.referenceMode = config.seedanceReferenceMode || 'base64'
    this.inlineMaxMb = Number(config.seedanceInlineMaxMb ?? 5)
    this.referenceMaxCount = Math.max(1, Number(config.seedanceReferenceMaxCount ?? 8))
    this.referenceRole = config.seedanceReferenceRole || 'first_frame'
    this.negativePromptEnabled = config.seedanceNegativePrompt !== false
    this.mediaBaseUrl = config.remoteMediaBaseUrl || ''
    this.signingSecret = config.remoteMediaSigningSecret || ''
    this.downloadMaxBytes = Number(config.seedanceDownloadMaxBytes ?? 536870912)
    this.storagePath = config.storagePath || config.storage?.path || appConfig.storage.path
  }

  supportsReferenceImages() {
    return true
  }

  isConfigured() {
    return Boolean(this.apiKey) && Boolean(this.baseUrl)
  }

  /**
   * 模型时长上限：Seedance 2.5 最长 30s，2.0 系列约 15s（以 ARK 控制台为准）。
   */
  modelMaxDuration(model = this.model) {
    return /2[-.]5/i.test(model) ? 30 : 15
  }

  capabilities() {
    return {
      kind: 'single-shot',
      referenceImages: this.referenceMaxCount,
      negativePrompt: this.negativePromptEnabled,
      aspectRatios: [...SUPPORTED_ASPECT_RATIOS],
      duration: { min: 0.5, max: this.modelMaxDuration() },
      frameRule: 'any',
      maxShotsPerJob: 1,
      audio: true,
      output: 'clip',
      async: true,
    }
  }

  _validate({ duration, aspectRatio, model }) {
    const max = this.modelMaxDuration(model)
    if (duration !== undefined && duration !== null) {
      const d = Number(duration)
      if (!Number.isFinite(d) || d <= 0 || d > max) {
        throw new VideoBackendError(
          'invalid_duration',
          `Seedance 时长 ${duration}s 超出模型 ${model || this.model} 支持范围（<= ${max}s）`
        )
      }
    }
    if (aspectRatio && !SUPPORTED_ASPECT_RATIOS.includes(aspectRatio)) {
      throw new VideoBackendError(
        'invalid_aspect_ratio',
        `Seedance 不支持画面比例 ${aspectRatio}（支持: ${SUPPORTED_ASPECT_RATIOS.join(', ')}）`
      )
    }
  }

  _resolveMediaUrl(url) {
    return resolveSeedanceMedia(url, {
      mode: this.referenceMode,
      inlineMaxMb: this.inlineMaxMb,
      mediaBaseUrl: this.mediaBaseUrl,
      signingSecret: this.signingSecret,
      storagePath: this.storagePath,
    })
  }

  _pickPrompt(prompts = {}, model = this.model) {
    if (typeof prompts === 'string') return prompts
    const is25 = /2[-.]5/i.test(model)
    if (is25) return prompts.seedance25 || prompts.seedance20 || prompts.motion || ''
    return prompts.seedance20 || prompts.seedance25 || prompts.motion || ''
  }

  /**
   * 组装 ARK 请求体：文本 + N 张参考图（角色→场景→道具，primary 优先，裁剪到能力上限）。
   */
  _buildBody({
    model,
    prompt,
    negativePrompt,
    duration,
    aspectRatio,
    resolution,
    referenceImages = [],
    watermark = false,
    generateAudio = false,
  }) {
    this._validate({ duration, aspectRatio, model })

    const ordered = orderReferenceImages(referenceImages)
    const clipped = clipReferenceImages(ordered, this.referenceMaxCount)
    const content = [{ type: 'text', text: prompt || '' }]
    for (let i = 0; i < clipped.length; i++) {
      const ref = clipped[i]
      const rawUrl = typeof ref === 'string' ? ref : ref.url
      const url = this._resolveMediaUrl(rawUrl)
      const role =
        i === 0 ? this.referenceRole || undefined : this.referenceRole ? 'reference_image' : undefined
      const imageUrl = role ? { url, role } : { url }
      content.push({ type: 'image_url', image_url: imageUrl })
    }

    const body = {
      model,
      content,
      duration: duration || 5,
      // 火山方舟用 ratio（非 aspect_ratio）
      ratio: aspectRatio || '16:9',
      watermark: watermark !== undefined ? watermark : false,
    }
    if (resolution) body.resolution = resolution
    if (generateAudio) body.generate_audio = true
    if (this.negativePromptEnabled && negativePrompt) body.negative_prompt = negativePrompt
    return body
  }

  async generateVideo(params = {}) {
    if (!this.apiKey) {
      throw new Error('Seedance API key not configured. Set SEEDANCE_API_KEY environment variable.')
    }

    const body = this._buildBody({
      model: params.model || this.model,
      prompt: params.prompt || '',
      negativePrompt: params.negativePrompt,
      duration: params.duration,
      aspectRatio: params.aspectRatio,
      resolution: params.resolution,
      referenceImages: params.referenceImages || [],
      watermark: params.watermark,
      generateAudio: params.generateAudio,
    })

    logger.info(
      `Seedance generateVideo: model=${body.model}, duration=${body.duration}, refs=${body.content.length - 1}`
    )

    const resp = await fetch(`${this.baseUrl}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    if (!resp.ok) {
      const errText = await resp.text()
      throw new Error(`Seedance API error ${resp.status}: ${errText}`)
    }

    const data = await resp.json()
    return { taskId: data.id, status: 'generating' }
  }

  async getTaskStatus(taskId) {
    if (!this.apiKey) return { status: 'failed', error: 'Seedance API key not configured.' }

    const resp = await fetch(`${this.baseUrl}/contents/generations/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })

    if (!resp.ok) return { status: 'failed', error: `API error ${resp.status}` }

    const data = await resp.json()
    const statusMap = {
      queued: 'pending',
      running: 'generating',
      succeeded: 'completed',
      failed: 'failed',
      cancelled: 'cancelled',
    }
    const status = statusMap[data.status] || 'generating'
    return {
      status,
      videoUrl: data.content?.video_url || null,
      error: data.error?.message || null,
      raw: data,
    }
  }

  async cancelTask(taskId) {
    if (!this.apiKey) return { success: false, error: 'No API key' }
    await fetch(`${this.baseUrl}/contents/generations/tasks/${taskId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
    return { success: true }
  }

  // ---------- VideoBackend 接口（Phase 5） ----------

  async submit(req = {}) {
    if (!this.isConfigured()) {
      throw new VideoBackendError('backend_not_configured', 'Seedance 未配置（缺 API key / baseUrl）')
    }
    const shots = Array.isArray(req.shots) ? req.shots : []
    if (shots.length !== 1) {
      throw new VideoBackendError(
        'invalid_shot_count',
        `Seedance 是单镜后端，一次只能提交 1 个镜头（收到 ${shots.length} 个）`
      )
    }
    const shot = shots[0]
    const model = req.model || this.model
    const prompt = this._pickPrompt(shot.prompts, model)
    if (!prompt) {
      throw new VideoBackendError('missing_prompt', `镜头 ${shot.shotId || shot.index} 缺少提示词`)
    }

    const body = this._buildBody({
      model,
      prompt,
      negativePrompt: shot.prompts?.negative,
      duration: shot.duration,
      aspectRatio: shot.aspectRatio,
      resolution: shot.resolution,
      referenceImages: shot.referenceImages || [],
    })

    const resp = await fetch(`${this.baseUrl}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    if (!resp.ok) {
      const errText = await resp.text()
      throw new VideoBackendError('upstream_error', `Seedance API error ${resp.status}: ${errText}`)
    }
    const data = await resp.json()
    return { remoteId: data.id, state: 'queued' }
  }

  async poll(remoteId) {
    if (!this.apiKey) {
      return {
        state: 'failed',
        stage: null,
        videoUrl: null,
        error: 'Seedance API key not configured.',
        raw: null,
      }
    }
    const resp = await fetch(`${this.baseUrl}/contents/generations/tasks/${remoteId}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
    if (!resp.ok) {
      return { state: 'failed', stage: null, videoUrl: null, error: `API error ${resp.status}`, raw: null }
    }
    const data = await resp.json()
    const map = {
      queued: 'queued',
      running: 'generating',
      succeeded: 'completed',
      failed: 'failed',
      cancelled: 'cancelled',
    }
    return {
      state: map[data.status] || 'generating',
      stage: null,
      videoUrl: data.content?.video_url || null,
      error: data.error?.message || null,
      raw: data,
    }
  }

  async fetch(remoteId, { outputPath } = {}) {
    const status = await this.poll(remoteId)
    if (status.state !== 'completed' || !status.videoUrl) {
      throw new VideoBackendError('not_ready', `Seedance 任务 ${remoteId} 尚未产出视频（state=${status.state}）`)
    }
    const dest = outputPath || path.join(this.storagePath, 'videos', 'seedance', `${remoteId}.mp4`)
    fs.mkdirSync(path.dirname(dest), { recursive: true })

    const resp = await fetch(status.videoUrl)
    if (!resp.ok) throw new VideoBackendError('upstream_error', `下载失败 ${resp.status}: ${status.videoUrl}`)
    const buf = Buffer.from(await resp.arrayBuffer())
    if (buf.length > this.downloadMaxBytes) {
      throw new VideoBackendError('download_too_large', `Seedance 产物超过下载上限 ${this.downloadMaxBytes} 字节`)
    }
    fs.writeFileSync(dest, buf)
    return { filePath: dest }
  }

  async cancel(remoteId) {
    await this.cancelTask(remoteId)
  }
}

export default SeedanceVideoProvider
