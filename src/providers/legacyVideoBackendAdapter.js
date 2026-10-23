import fs from 'fs'
import path from 'path'
import config from '../config/index.js'
import { VideoBackendError } from './videoBackend.js'

/**
 * 把现有 BaseVideoProvider（generateVideo / getTaskStatus / cancelTask）
 * 适配成 Phase 5 的统一 VideoBackend 接口，供 comfyui / mock 等单镜后端接入小说链路。
 *
 * 这只是协议适配，不改变 provider 内部的安全策略（ComfyUI 主机白名单、上传、看门狗等）。
 */

const STATUS_MAP = {
  pending: 'queued',
  queued: 'queued',
  generating: 'generating',
  processing: 'generating',
  running: 'generating',
  completed: 'completed',
  succeeded: 'completed',
  failed: 'failed',
  not_found: 'failed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
}

export class LegacyVideoBackendAdapter {
  constructor(provider, { storagePath = config.storage.path, downloadMaxBytes = 536870912 } = {}) {
    this.provider = provider
    this.id = provider.name
    this.name = provider.name
    this.storagePath = storagePath
    this.downloadMaxBytes = downloadMaxBytes
  }

  isConfigured() {
    return typeof this.provider.isConfigured === 'function' ? this.provider.isConfigured() : true
  }

  capabilities() {
    return this.provider.capabilities()
  }

  _pickPrompt(prompts = {}) {
    return prompts.motion || prompts.seedance20 || prompts.seedance25 || ''
  }

  async submit(req = {}) {
    if (!this.isConfigured()) {
      throw new VideoBackendError('backend_not_configured', `${this.id} 未配置`)
    }
    const shots = Array.isArray(req.shots) ? req.shots : []
    if (shots.length !== 1) {
      throw new VideoBackendError(
        'invalid_shot_count',
        `${this.id} 是单镜后端，一次只能提交 1 个镜头（收到 ${shots.length} 个）`
      )
    }
    const shot = shots[0]
    const caps = this.capabilities()
    const prompt = this._pickPrompt(shot.prompts)
    if (!prompt) {
      throw new VideoBackendError('missing_prompt', `镜头 ${shot.shotId || shot.index} 缺少提示词`)
    }

    const refs = (shot.referenceImages || [])
      .map((r) => (typeof r === 'string' ? r : r?.url))
      .filter(Boolean)
      .slice(0, Math.max(0, caps.referenceImages || 0))

    const params = {
      prompt,
      duration: shot.duration || 5,
      resolution: shot.resolution,
      aspectRatio: shot.aspectRatio,
      referenceImages: refs,
      projectId: req.metadata?.projectId,
      userId: req.metadata?.userId,
      shotId: shot.shotId,
    }
    if (caps.negativePrompt && shot.prompts?.negative) params.negativePrompt = shot.prompts.negative
    // ComfyUI：duration → length（否则默认 49 帧 ≈ 3s）
    if (this.provider.defaults?.fps) {
      params.fps = this.provider.defaults.fps
      params.length = Math.max(5, Math.round((shot.duration || 5) * this.provider.defaults.fps))
    }

    const res = await this.provider.generateVideo(params)
    if (!res?.taskId) {
      throw new VideoBackendError('bad_response', `${this.id} 提交未返回 taskId`)
    }
    return { remoteId: res.taskId, state: 'queued' }
  }

  async poll(remoteId) {
    const res = await this.provider.getTaskStatus(remoteId)
    return {
      state: STATUS_MAP[res?.status] || 'generating',
      stage: null,
      videoUrl: res?.videoUrl || null,
      error: res?.error || null,
      raw: res,
    }
  }

  async fetch(remoteId, { outputPath } = {}) {
    const status = await this.poll(remoteId)
    if (status.state !== 'completed' || !status.videoUrl) {
      throw new VideoBackendError('not_ready', `${this.id} 任务 ${remoteId} 尚未产出视频`)
    }
    const dest =
      outputPath || path.join(this.storagePath, 'videos', this.id, `${remoteId}.mp4`)
    fs.mkdirSync(path.dirname(dest), { recursive: true })

    if (status.videoUrl.startsWith('/storage/')) {
      const root = path.resolve(this.storagePath)
      const src = path.resolve(root, status.videoUrl.replace(/^\/storage\//, ''))
      if (src !== root && !src.startsWith(`${root}${path.sep}`)) {
        throw new VideoBackendError('invalid_output', `产物路径越界: ${status.videoUrl}`)
      }
      if (!fs.existsSync(src)) {
        throw new VideoBackendError('artifact_not_found', `${this.id} 产物不存在: ${src}`)
      }
      if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest)
      return { filePath: dest }
    }

    if (/^https?:\/\//i.test(status.videoUrl)) {
      const resp = await fetch(status.videoUrl)
      if (!resp.ok) throw new VideoBackendError('upstream_error', `下载失败 ${resp.status}`)
      const buf = Buffer.from(await resp.arrayBuffer())
      if (buf.length > this.downloadMaxBytes) {
        throw new VideoBackendError('download_too_large', `产物超过下载上限 ${this.downloadMaxBytes} 字节`)
      }
      fs.writeFileSync(dest, buf)
      return { filePath: dest }
    }

    throw new VideoBackendError('invalid_output', `${this.id} 返回了无法解析的产物地址: ${status.videoUrl}`)
  }

  async cancel(remoteId) {
    await this.provider.cancelTask(remoteId)
  }
}

export default LegacyVideoBackendAdapter
