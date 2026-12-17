import fs from 'fs'
import path from 'path'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import { VideoBackendError } from './videoBackend.js'
import { resolveSeedanceMedia } from './seedanceVideoProvider.js'

/**
 * ARK Seedream / SeedEdit 首帧生成 Provider。
 *
 * 使用火山方舟图片生成 API：
 *   POST {ARK_IMAGE_BASE_URL}/images/generations
 *   body: { model, prompt, image?: string|string[], size, output_format, response_format, watermark, sequential_image_generation }
 *
 * 多参考图：Seedream 4.0/4.5/5.0 lite 支持 2–14 张；单图即图生图/编辑；不传 image 即文生图。
 * 参考图默认转 base64 data URL（无公网域名也能用），单图 ≤ 30MB；本实现限制 10MB 内联。
 */

const DEFAULT_SIZES = {
  '9:16': '1440x2560',
  '16:9': '2560x1440',
  '1:1': '2048x2048',
}

function sizeFor(aspectRatio, width, height, configured) {
  if (configured) return configured
  if (width && height) return `${Math.round(width)}x${Math.round(height)}`
  return DEFAULT_SIZES[aspectRatio] || DEFAULT_SIZES['9:16']
}

export class ArkSeedreamProvider {
  constructor(cfg = config.keyframe || {}) {
    this.id = 'ark-seedream'
    this.name = 'ARK Seedream/SeedEdit'
    this.apiKey = cfg.arkApiKey || ''
    this.baseUrl = (cfg.arkBaseUrl || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '')
    this.model = cfg.arkModel || 'doubao-seedream-4-0-250828'
    this.configuredSize = cfg.arkSize || ''
    this.watermark = cfg.arkWatermark === true
    this.timeoutMs = Number(cfg.timeoutMs ?? 180000)
    this.maxRefs = 14
  }

  isConfigured() {
    return Boolean(this.apiKey && this.baseUrl && this.model)
  }

  capabilities() {
    return {
      referenceImages: this.maxRefs,
      negativePrompt: false,
      aspectRatios: ['9:16', '16:9', '1:1'],
      output: 'image',
      async: false,
    }
  }

  _imagePayload(referenceImages = []) {
    const list = (Array.isArray(referenceImages) ? referenceImages : [])
      .map((ref) => (typeof ref === 'string' ? ref : ref?.url))
      .filter(Boolean)
      .slice(0, this.maxRefs)
    const resolved = list.map((url) =>
      resolveSeedanceMedia(url, {
        mode: 'base64',
        inlineMaxMb: 10,
        storagePath: config.storage.path,
      })
    )
    if (!resolved.length) return undefined
    return resolved.length === 1 ? resolved[0] : resolved
  }

  async generateKeyframe({
    prompt,
    negativePrompt = '',
    referenceImages = [],
    aspectRatio = '9:16',
    width,
    height,
    outputPath,
  }) {
    if (!this.isConfigured()) {
      throw new VideoBackendError(
        'backend_not_configured',
        'ARK Seedream 未配置（缺 ARK_API_KEY / SEEDANCE_API_KEY 或 ARK_IMAGE_MODEL）'
      )
    }
    if (!prompt || !String(prompt).trim()) {
      throw new VideoBackendError('missing_prompt', '首帧提示词不能为空')
    }
    if (!outputPath) throw new VideoBackendError('missing_output', '缺少 outputPath')

    const text = [String(prompt).trim(), negativePrompt ? `避免：${String(negativePrompt).trim()}` : '']
      .filter(Boolean)
      .join('；')
      .slice(0, 4000)

    const body = {
      model: this.model,
      prompt: text,
      size: sizeFor(aspectRatio, width, height, this.configuredSize),
      output_format: 'png',
      response_format: 'b64_json',
      watermark: this.watermark,
      sequential_image_generation: 'disabled',
    }
    const image = this._imagePayload(referenceImages)
    if (image) body.image = image

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    let resp
    try {
      resp = await fetch(`${this.baseUrl}/images/generations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }

    const textBody = await resp.text()
    let data = null
    try {
      data = JSON.parse(textBody)
    } catch {
      /* ignore */
    }
    if (!resp.ok) {
      const message = data?.error?.message || data?.message || textBody.slice(0, 300)
      throw new VideoBackendError('ark_image_error', `ARK 图片生成失败 ${resp.status}: ${message}`)
    }
    const item = data?.data?.[0]
    if (item?.error) {
      throw new VideoBackendError(
        'ark_image_error',
        `ARK 图片生成失败: ${item.error.message || item.error.code || 'unknown'}`
      )
    }

    let buffer = null
    if (item?.b64_json) {
      buffer = Buffer.from(item.b64_json, 'base64')
    } else if (item?.url) {
      const imgResp = await fetch(item.url)
      if (!imgResp.ok) throw new VideoBackendError('ark_download_failed', `下载生成图失败 ${imgResp.status}`)
      buffer = Buffer.from(await imgResp.arrayBuffer())
    }
    if (!buffer || !buffer.length) {
      throw new VideoBackendError('ark_empty_result', 'ARK 未返回图片数据')
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, buffer)
    logger.info(`ARK 首帧生成完成: ${path.basename(outputPath)} (${buffer.length} bytes, model=${this.model})`)
    return { outputPath, provider: this.id, model: this.model, size: body.size, bytes: buffer.length }
  }
}

export default ArkSeedreamProvider
