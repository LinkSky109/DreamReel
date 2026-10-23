import config from '../config/index.js'
import { VideoBackendError } from './videoBackend.js'
import { ArkSeedreamProvider } from './arkSeedreamProvider.js'
import { ComfyuiImageProvider } from './comfyuiImageProvider.js'
import { ReferenceKeyframeProvider } from './referenceKeyframeProvider.js'

const PROVIDER_MAP = {
  'ark-seedream': () => new ArkSeedreamProvider(config.keyframe || {}),
  comfyui: () => new ComfyuiImageProvider((config.keyframe && config.keyframe.comfyui) || {}),
  reference: () => new ReferenceKeyframeProvider(),
}

const LABELS = {
  'ark-seedream': 'ARK Seedream/SeedEdit（云端多参考）',
  comfyui: 'ComfyUI SDXL + IPAdapter（本地/内网）',
  reference: '参考图直出（不生成）',
}

export function listKeyframeProviders() {
  return Object.keys(PROVIDER_MAP).map((id) => {
    const provider = PROVIDER_MAP[id]()
    return {
      id,
      name: LABELS[id] || id,
      configured: provider.isConfigured(),
      capabilities: provider.capabilities(),
    }
  })
}

export function resolveDefaultKeyframeProviderId() {
  const configured = config.keyframe?.provider || 'auto'
  if (configured !== 'auto') return configured
  if (PROVIDER_MAP['ark-seedream']().isConfigured()) return 'ark-seedream'
  if (PROVIDER_MAP.comfyui().isConfigured()) return 'comfyui'
  return 'reference'
}

export function getKeyframeProvider(id = 'auto') {
  const resolved = !id || id === 'auto' ? resolveDefaultKeyframeProviderId() : id
  const factory = PROVIDER_MAP[resolved]
  if (!factory) throw new VideoBackendError('unknown_keyframe_provider', `未知首帧生成方式: ${resolved}`)
  const provider = factory()
  if (!provider.isConfigured()) {
    throw new VideoBackendError(
      'keyframe_provider_not_configured',
      `首帧生成方式 ${resolved} 未配置（检查 ARK_API_KEY / COMFYUI_KEYFRAME_*）`
    )
  }
  return provider
}

export default { listKeyframeProviders, resolveDefaultKeyframeProviderId, getKeyframeProvider }
