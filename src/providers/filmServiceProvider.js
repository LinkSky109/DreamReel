import fs from 'fs'
import path from 'path'
import { BaseVideoProvider } from './baseVideoProvider.js'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import {
  VideoBackendError,
  normalizeVideoJobState,
  isFrames4n1,
  durationToFrames,
} from './videoBackend.js'
import { resolveSeedanceMedia } from './seedanceVideoProvider.js'

/**
 * 远程成片服务（8189）Provider —— 另一台电脑的 ComfyUI 管线（film_service.py）。
 *
 * 契约（从 film_client.py / 使用手册.md 反推）：
 *   GET  /health                 健康检查（comfy 状态、vram、queue、jobs）
 *   POST /jobs                   body = job spec → { id }
 *   GET  /jobs/:id               { state, stage, comfy_prompt_id, output_bytes, qa_ok, error }
 *   GET  /jobs/:id/file          下载成片 mp4
 *   GET  /jobs/:id/log           失败/质检逐项日志
 *   POST /jobs/:id/cancel        interrupt ComfyUI + 清队列 + 杀交付子进程
 *   鉴权：X-Auth-Token（另有 IP 白名单）
 *
 * 硬约束（服务端会直接拒绝越界参数）：
 *   - 镜头数 2–6 / 任务
 *   - frames 必须 4n+1（测试范围 9–121 @24fps）
 *   - 每镜一张首帧；HTTP 模式用 image_base64（SMB 仅文档说明，本 provider 不实现）
 *   - 英文运动提示词；负面词服务端内置，不传
 *   - 并发 = 1（8GB 显存），轮询间隔 5s，单 job 12–18 分钟
 *   - 服务重启会丢内存队列 → 调用方需持久化 remote id 并支持重提
 */

const VALID_ORIENTATIONS = ['landscape', 'portrait']
const VALID_QUALITY = ['standard', 'high']
const VALID_DELIVER_HEIGHTS = [720, 1080]

function aspectToOrientation(aspectRatio) {
  if (aspectRatio === '9:16') return 'portrait'
  if (aspectRatio === '16:9') return 'landscape'
  throw new VideoBackendError(
    'invalid_aspect_ratio',
    `film service 仅支持 9:16 / 16:9，收到 ${aspectRatio}`
  )
}

function resolutionToHeight(resolution) {
  if (resolution === '1080p') return 1080
  if (resolution === '720p') return 720
  return undefined
}

function sanitizeName(name) {
  return String(name || 'film').replace(/[^A-Za-z0-9_.-]/g, '-')
}

function mapHttpError(status, bodyText) {
  const codeMap = {
    400: 'bad_request',
    401: 'unauthorized',
    403: 'forbidden',
    404: 'not_found',
    409: 'conflict',
    429: 'rate_limited',
  }
  let message = bodyText
  try {
    const parsed = JSON.parse(bodyText)
    message = parsed.error || parsed.message || bodyText
  } catch {
    /* keep raw text */
  }
  const code = codeMap[status] || (status >= 500 ? 'upstream_error' : 'http_error')
  return new VideoBackendError(code, `film service HTTP ${status}: ${String(message).slice(0, 300)}`)
}

/**
 * 把归一化请求编译成 8189 job spec（wire JSON，含 image_base64）。
 * 纯函数（除首帧读取），供 provider 与编排层复用/测试。
 *
 * @param {import('./videoBackend.js').NormalizedVideoRequest} req
 * @param {{storagePath?: string, inlineMaxMb?: number, minShots?: number, maxShots?: number,
 *          minFrames?: number, maxFrames?: number}} [opts]
 * @returns {Object} job spec
 */
export function buildFilmJobSpec(req = {}, opts = {}) {
  const storagePath = opts.storagePath || config.storage.path
  const inlineMaxMb = Number(opts.inlineMaxMb ?? 5)
  const minShots = Number(opts.minShots ?? 2)
  const maxShots = Number(opts.maxShots ?? 6)
  const minFrames = Number(opts.minFrames ?? 9)
  const maxFrames = Number(opts.maxFrames ?? 121)

  const shots = Array.isArray(req.shots) ? req.shots : []
  if (shots.length < minShots || shots.length > maxShots) {
    throw new VideoBackendError(
      'invalid_shot_count',
      `film service 单个任务需要 ${minShots}–${maxShots} 个镜头，收到 ${shots.length} 个`
    )
  }
  const ratios = new Set(shots.map((shot) => shot.aspectRatio).filter(Boolean))
  if (ratios.size > 1) {
    throw new VideoBackendError(
      'invalid_aspect_ratio',
      `同一个 film job 不能混合画面比例（${[...ratios].join(', ')}）；请按集级 videoSpec 统一`
    )
  }

  const orientation =
    req.orientation || aspectToOrientation(shots[0]?.aspectRatio || '16:9')
  if (!VALID_ORIENTATIONS.includes(orientation)) {
    throw new VideoBackendError('invalid_orientation', `orientation 必须是 landscape / portrait，收到 ${orientation}`)
  }
  const quality = req.quality || 'standard'
  if (!VALID_QUALITY.includes(quality)) {
    throw new VideoBackendError('invalid_quality', `quality 必须是 standard / high，收到 ${quality}`)
  }
  const deliverHeight = req.deliverHeight ?? resolutionToHeight(shots[0]?.resolution)
  if (deliverHeight !== undefined && !VALID_DELIVER_HEIGHTS.includes(deliverHeight)) {
    throw new VideoBackendError('invalid_deliver_height', `deliver_height 必须是 720 / 1080，收到 ${deliverHeight}`)
  }

  const wireShots = shots.map((shot, i) => {
    const tag = shot.tag || String.fromCharCode(97 + i) // a..f
    // 8189 只接受英文运动提示词；seedance25/20 是云端模型的提示词，不能混用
    const prompt = String(shot.prompts?.motion || '').trim()
    if (!prompt) {
      throw new VideoBackendError(
        'missing_motion_prompt',
        `镜头 ${tag} 缺英文 motion prompt（一镜一动作 + 镜头运动）`
      )
    }

    const frames = Number(
      shot.frames ?? durationToFrames(shot.duration, { min: minFrames })
    )
    if (!isFrames4n1(frames) || frames < minFrames || frames > maxFrames) {
      throw new VideoBackendError(
        'invalid_frames',
        `镜头 ${tag}：frames 必须是 4n+1 且在 ${minFrames}–${maxFrames} 范围，收到 ${frames}`
      )
    }

    const keyframe = shot.keyframeUrl || null
    if (!keyframe) {
      throw new VideoBackendError('missing_keyframe', `镜头 ${tag} 缺首帧（keyframeUrl）`)
    }
    const resolved = resolveSeedanceMedia(keyframe, {
      mode: 'base64',
      inlineMaxMb,
      storagePath,
    })
    if (!resolved || !resolved.startsWith('data:')) {
      throw new VideoBackendError(
        'unsupported_keyframe_source',
        `镜头 ${tag} 首帧必须是 /storage/、本地文件或 data URL（SMB 方式仅文档说明，HTTP 模式需内联 base64）`
      )
    }

    return {
      tag,
      image_base64: resolved.slice(resolved.indexOf(',') + 1),
      prompt,
      frames,
      seed: shot.seed ?? 2026102000 + i,
    }
  })

  const grade = { ramp_preset: req.rampPreset || 'crodil' }
  if (Array.isArray(req.rampSegments) && req.rampSegments.length) grade.ramp_segments = req.rampSegments

  const job = {
    name: sanitizeName(
      req.name ||
        req.metadata?.name ||
        (req.episode?.episodeNo ? `ep${req.episode.episodeNo}` : undefined)
    ),
    orientation,
    quality,
    shots: wireShots,
    grade,
  }
  if (deliverHeight !== undefined) job.deliver_height = deliverHeight
  for (const key of ['steps', 'cfg', 'shift', 'crf', 'grain', 'sharpen']) {
    if (req[key] !== undefined) job[key] = req[key]
  }
  if (req.noInterp === true) job.no_interp = true
  if (req.noUpscale === true) job.no_upscale = true
  return job
}

export class FilmServiceProvider extends BaseVideoProvider {
  constructor(cfg = {}) {
    super(cfg)
    const c = cfg.filmService || {}
    this.name = 'film-service'
    this.baseUrl = (c.url || '').replace(/\/+$/, '')
    this.token = c.token || ''
    this.minShots = Number(c.minShots ?? 2)
    this.maxShots = Number(c.maxShots ?? 6)
    this.minFrames = Number(c.minFrames ?? 9)
    this.maxFrames = Number(c.maxFrames ?? 121)
    this.inlineMaxMb = Number(c.inlineMaxMb ?? 5)
    this.pollIntervalMs = Number(c.pollIntervalMs ?? 5000)
    this.submitTimeoutMs = Number(c.submitTimeoutMs ?? 30000)
    this.downloadMaxBytes = Number(c.downloadMaxBytes ?? 536870912)
    this.storagePath = cfg.storagePath || config.storage.path
  }

  isConfigured() {
    return Boolean(this.baseUrl)
  }

  capabilities() {
    return {
      kind: 'multi-shot-film',
      referenceImages: 0, // 5B 只吃每镜首帧；参考图进首帧阶段
      negativePrompt: false, // 服务端内置负面词，不传
      aspectRatios: ['16:9', '9:16'],
      duration: { min: this.minFrames / 24, max: this.maxFrames / 24 },
      frameRule: '4n+1',
      maxShotsPerJob: this.maxShots,
      audio: false,
      output: 'film',
      async: true,
    }
  }

  async _request(method, pathname, body) {
    const url = `${this.baseUrl}${pathname}`
    const headers = {}
    if (this.token) headers['X-Auth-Token'] = this.token
    const opts = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      opts.body = JSON.stringify(body)
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.submitTimeoutMs)
    try {
      const resp = await fetch(url, { ...opts, signal: controller.signal })
      if (!resp.ok) {
        throw mapHttpError(resp.status, await resp.text())
      }
      return resp
    } finally {
      clearTimeout(timer)
    }
  }

  async healthCheck(timeoutMs = 5000) {
    if (!this.isConfigured()) return false
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const resp = await fetch(`${this.baseUrl}/health`, {
          headers: this.token ? { 'X-Auth-Token': this.token } : {},
          signal: controller.signal,
        })
        return resp.ok
      } finally {
        clearTimeout(timer)
      }
    } catch {
      return false
    }
  }

  async submit(req = {}) {
    if (!this.isConfigured()) {
      throw new VideoBackendError('backend_not_configured', 'film service 未配置（缺 FILM_SERVICE_URL）')
    }
    const spec = buildFilmJobSpec(req, {
      storagePath: this.storagePath,
      inlineMaxMb: this.inlineMaxMb,
      minShots: this.minShots,
      maxShots: this.maxShots,
      minFrames: this.minFrames,
      maxFrames: this.maxFrames,
    })
    const resp = await this._request('POST', '/jobs', spec)
    const data = await resp.json()
    if (!data?.id) throw new VideoBackendError('bad_response', 'film service POST /jobs 未返回 id')
    logger.info(`film service job 已提交: ${data.id} (${spec.shots.length} shots, ${spec.orientation})`)
    return { remoteId: data.id, state: 'queued' }
  }

  async poll(remoteId) {
    const resp = await this._request('GET', `/jobs/${encodeURIComponent(remoteId)}`)
    const j = await resp.json()
    return normalizeVideoJobState(j)
  }

  async fetch(remoteId, { outputPath } = {}) {
    const dest =
      outputPath || path.join(this.storagePath, 'videos', 'film-service', `${remoteId}.mp4`)
    fs.mkdirSync(path.dirname(dest), { recursive: true })

    let resp
    try {
      resp = await this._request('GET', `/jobs/${encodeURIComponent(remoteId)}/file`)
    } catch (error) {
      if (error instanceof VideoBackendError && error.code === 'not_found') {
        throw new VideoBackendError('not_ready', `film service 成片尚未就绪（${remoteId}）`)
      }
      throw error
    }

    const reader = resp.body.getReader()
    const chunks = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > this.downloadMaxBytes) {
        await reader.cancel().catch(() => {})
        throw new VideoBackendError('download_too_large', `film service 产物超过下载上限 ${this.downloadMaxBytes} 字节`)
      }
      chunks.push(Buffer.from(value))
    }
    fs.writeFileSync(dest, Buffer.concat(chunks))
    return { filePath: dest }
  }

  async fetchLog(remoteId) {
    const resp = await this._request('GET', `/jobs/${encodeURIComponent(remoteId)}/log`)
    return resp.text()
  }

  async cancel(remoteId) {
    await this._request('POST', `/jobs/${encodeURIComponent(remoteId)}/cancel`, {})
  }
}

export default FilmServiceProvider
