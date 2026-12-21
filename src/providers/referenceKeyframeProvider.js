import fs from 'fs'
import path from 'path'
import config from '../config/index.js'
import { VideoBackendError } from './videoBackend.js'

function storagePathOf(url) {
  if (String(url).startsWith('/storage/')) {
    return path.join(config.storage.path, String(url).replace(/^\/storage\//, ''))
  }
  return String(url)
}

/**
 * 参考图直出：不调用模型，把该镜主参考图复制为首帧。
 * 适合无图模/离线/快速验证；要求该镜至少 1 张参考图。
 */
export class ReferenceKeyframeProvider {
  constructor() {
    this.id = 'reference'
    this.name = '参考图直出（不生成）'
  }

  isConfigured() {
    return true
  }

  capabilities() {
    return {
      referenceImages: 1,
      negativePrompt: false,
      aspectRatios: ['9:16', '16:9', '1:1'],
      output: 'image',
      async: false,
    }
  }

  async generateKeyframe({ referenceImages = [], outputPath }) {
    if (!outputPath) throw new VideoBackendError('missing_output', '缺少 outputPath')
    const refs = (Array.isArray(referenceImages) ? referenceImages : [])
      .map((ref) => (typeof ref === 'string' ? ref : ref?.url))
      .filter(Boolean)
    const primary = refs[0]
    if (!primary) throw new VideoBackendError('missing_reference', '该镜没有参考图，无法直出首帧')
    const src = storagePathOf(primary)
    if (!fs.existsSync(src)) throw new VideoBackendError('reference_not_found', `参考图不存在: ${src}`)
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.copyFileSync(src, outputPath)
    return { outputPath, provider: this.id, model: 'reference', bytes: fs.statSync(outputPath).size }
  }
}

export default ReferenceKeyframeProvider
