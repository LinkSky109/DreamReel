import {} from './baseVideoProvider.js'
import { MockVideoProvider } from './mockVideoProvider.js'
import { RunwayVideoProvider } from './runwayVideoProvider.js'
import { PikaVideoProvider } from './pikaVideoProvider.js'
import { SeedanceVideoProvider } from './seedanceVideoProvider.js'
import { MinimaxVideoProvider } from './minimaxVideoProvider.js'
import { WanVideoProvider } from './wanVideoProvider.js'
import { ComfyuiVideoProvider } from './comfyuiVideoProvider.js'
import { FilmServiceProvider } from './filmServiceProvider.js'
import { LegacyVideoBackendAdapter } from './legacyVideoBackendAdapter.js'
import { VideoBackendError } from './videoBackend.js'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import { resolveProviderConfig, buildMergedConfig, isProviderConfigured } from './providerResolver.js'

/**
 * 视频生成 Provider 工厂
 * 根据配置选择具体实现，支持降级切换
 * R20: 新增 Seedance / Minimax / Wan 国产模型矩阵（对标 LibTV）
 */
const PROVIDER_MAP = {
  mock: MockVideoProvider,
  runway: RunwayVideoProvider,
  pika: PikaVideoProvider,
  seedance: SeedanceVideoProvider,
  'seedance-remote': SeedanceVideoProvider,
  minimax: MinimaxVideoProvider,
  wan: WanVideoProvider,
  comfyui: ComfyuiVideoProvider,
  'film-service': FilmServiceProvider,
}

// 模型元数据：供前端展示可选模型与能力标签
export const VIDEO_MODEL_CATALOG = [
  { id: 'mock', name: 'Mock 占位', vendor: '本地', strengths: ['测试', '离线'], referenceImage: true, default: true, models: [{ id: 'mock', name: 'Mock', default: true }] },
  { id: 'runway', name: 'Runway Gen-3', vendor: 'Runway (美)', strengths: ['电影感', '运镜'], referenceImage: true, models: [{ id: 'gen-3-alpha', name: 'Gen-3 Alpha', default: true }] },
  { id: 'pika', name: 'Pika 1.0', vendor: 'Pika (美)', strengths: ['风格化', '动画'], referenceImage: false, models: [{ id: 'pika-1.0', name: 'Pika 1.0', default: true }] },
  { id: 'seedance', name: 'Seedance（ARK）', vendor: '字节跳动', strengths: ['国产', '中文理解强', '运镜自然'], referenceImage: true, benchmark: 'LibTV', models: [
    { id: 'doubao-seedance-2-0-260128', name: 'Seedance 2.0（ARK 模型 ID）', default: true },
    { id: 'seedance-2.5', name: 'Seedance 2.5（模型 ID 以 ARK 控制台为准）', default: false },
  ] },
  { id: 'seedance-remote', name: '远程 Seedance（网关）', vendor: '内网/自托管', strengths: ['统一出网', '统一计费', 'ARK key 不出网关'], referenceImage: true, models: [
    { id: 'doubao-seedance-2-0-260128', name: 'Seedance 2.0', default: true },
  ] },
  { id: 'film-service', name: 'ComfyUI 成片服务（8189）', vendor: '内网/自托管', strengths: ['逐镜成片', '调色/放大/质检', '2–6 镜/任务'], referenceImage: false, models: [
    { id: 'wan22-ti2v-5b', name: 'Wan2.2 TI2V-5B 管线', default: true },
  ] },
  { id: 'minimax', name: 'Minimax Hailuo', vendor: 'Minimax', strengths: ['国产', '表情细腻', '长镜头'], referenceImage: true, benchmark: 'LibTV', models: [{ id: 'video-01', name: 'Video-01', default: true }] },
  { id: 'wan', name: '通义万相 3.0', vendor: '阿里', strengths: ['国产', '国风', '电商素材'], referenceImage: true, benchmark: 'LibTV', models: [{ id: 'wanx2.1-t2v-plus', name: 'Wanx2.1 T2V Plus', default: true }] },
  { id: 'comfyui', name: 'ComfyUI（自托管）', vendor: '本地/内网', strengths: ['自托管', '成本 0', 'Wan2.2 可定制'], referenceImage: true, models: [{ id: 'wan22-ti2v', name: 'Wan2.2 TI2V-5B', default: true }] },
]

let activeProvider = null

/**
 * 获取视频 Provider 实例（全局单例，向后兼容）
 */
export function getVideoProvider() {
  if (activeProvider) return activeProvider

  const providerName = config.video.provider
  const ProviderClass = PROVIDER_MAP[providerName]

  if (!ProviderClass) {
    logger.warn(`Unknown video provider: ${providerName}, falling back to mock`)
    activeProvider = new MockVideoProvider(config.video)
  } else {
    // 统一走 buildMergedConfig：seedance-remote 换网关凭据；film-service 注入 8189 配置
    activeProvider = new ProviderClass(buildMergedConfig('video', providerName))
  }

  logger.info(`Video provider initialized: ${activeProvider.name}`)
  return activeProvider
}

/**
 * 获取项目感知的视频 Provider 实例（Phase 1）
 * @param {string|null} projectId
 * @param {string|null} userId
 * @param {BaseVideoProvider|null} defaultProvider - 解析落到全局默认/兜底时复用的实例（默认取全局单例）
 * @returns {BaseVideoProvider}
 */
export function getVideoProviderForProject(projectId = null, userId = null, defaultProvider = null) {
  if (!projectId && !userId) {
    return defaultProvider || getVideoProvider()
  }

  const resolved = resolveProviderConfig('video', projectId, userId)

  // 全局默认/兜底不需要项目级实例，复用调用方的默认 provider（避免每镜头新建实例）
  if (resolved.source === 'global-default' || resolved.source === 'fallback') {
    return defaultProvider || getVideoProvider()
  }

  const ProviderClass = PROVIDER_MAP[resolved.provider]

  if (!ProviderClass) {
    logger.warn(`Unknown video provider: ${resolved.provider}, falling back to mock`)
    return defaultProvider || new MockVideoProvider(config.video)
  }

  const mergedConfig = buildMergedConfig('video', resolved.provider, resolved.config, resolved.model)
  const instance = new ProviderClass(mergedConfig)
  logger.info(`Video provider for project=${projectId}: ${instance.name} (source=${resolved.source})`)
  return instance
}

/**
 * 视频「提交阶段」回退链：[主, ...回退]。
 * 仅用于提交（generateVideo）；因视频是异步任务，回退只在**提交成功前**发生
 * （提交成功后由 activeTasks 固定 provider 轮询，不再切换）。
 */
export function getVideoProviderChainForProject(projectId = null, userId = null, defaultProvider = null) {
  const primary = getVideoProviderForProject(projectId, userId, defaultProvider)
  const resolved = resolveProviderConfig('video', projectId, userId)
  const primaryName = primary?.name || resolved.provider
  const chain = [primary]
  const names = (config.video.fallbackProviders || []).filter(
    (n) => n && n !== primaryName && PROVIDER_MAP[n] && isProviderConfigured('video', n)
  )
  for (const n of names) {
    chain.push(new PROVIDER_MAP[n](buildMergedConfig('video', n)))
  }
  if (chain.length > 1) {
    logger.info(`Video 提交回退链: ${chain.map((p) => p.name).join(' → ')}`)
  }
  return chain
}

/**
 * 重置 provider（用于测试）
 */
export function resetVideoProvider() {
  activeProvider = null
}

/**
 * 视频后端注册表（Phase 5 抽象层）。
 * 后端以「能力 + 提交/轮询/取产物/取消」四件套接入，供小说逐镜链路与前端能力展示使用。
 */
const BACKEND_FACTORIES = {
  seedance: () => new SeedanceVideoProvider(config.video),
  'seedance-remote': () => new SeedanceVideoProvider(buildMergedConfig('video', 'seedance-remote')),
  'film-service': () =>
    new FilmServiceProvider({ filmService: config.filmService, storagePath: config.storage.path }),
  comfyui: () =>
    new LegacyVideoBackendAdapter(new ComfyuiVideoProvider(config.video), {
      storagePath: config.storage.path,
    }),
  mock: () =>
    new LegacyVideoBackendAdapter(new MockVideoProvider(config.video), {
      storagePath: config.storage.path,
    }),
}

const BACKEND_LABELS = {
  seedance: 'Seedance（ARK 直连）',
  'seedance-remote': '远程 Seedance（网关）',
  'film-service': 'ComfyUI 成片服务（8189）',
  comfyui: 'ComfyUI 直连（8188）',
  mock: 'Mock 占位',
}

/**
 * 获取指定视频后端实例。
 * @param {string} id
 * @param {{requireConfigured?: boolean}} [opts]
 * @returns {import('./videoBackend.js').VideoBackend}
 */
export function getVideoBackend(id, { requireConfigured = true } = {}) {
  const factory = BACKEND_FACTORIES[id]
  if (!factory) {
    throw new VideoBackendError('unknown_backend', `未知视频后端: ${id}`)
  }
  const backend = factory()
  if (requireConfigured && !backend.isConfigured()) {
    throw new VideoBackendError(
      'backend_not_configured',
      `视频后端 ${id} 未配置（检查 .env 对应变量）`
    )
  }
  return backend
}

/**
 * 提交阶段回退链（仅提交成功前切换；提交成功后由 remoteId 固定后端轮询）。
 * @param {string[]|null} ids 为空时读 VIDEO_BACKEND_CHAIN / VIDEO_BACKEND
 */
export function getVideoBackendChain(ids = null) {
  const names = Array.isArray(ids) && ids.length
    ? ids
    : config.video.backendChain.length
      ? config.video.backendChain
      : config.video.backend
        ? [config.video.backend]
        : []
  const chain = []
  for (const id of names) {
    const backend = getVideoBackend(id, { requireConfigured: false })
    if (backend.isConfigured()) chain.push(backend)
  }
  if (names.length && !chain.length) {
    throw new VideoBackendError(
      'backend_not_configured',
      `视频后端链 [${names.join(', ')}] 均未配置`
    )
  }
  if (chain.length > 1) {
    logger.info(`Video 后端提交回退链: ${chain.map((b) => b.name).join(' → ')}`)
  }
  return chain
}

/**
 * 列出全部后端及其能力/配置状态（供 GET /api/video/backends 与前端能力裁剪使用）。
 */
export function listVideoBackends() {
  return Object.keys(BACKEND_FACTORIES).map((id) => {
    const backend = BACKEND_FACTORIES[id]()
    return {
      id,
      name: BACKEND_LABELS[id] || id,
      capabilities: backend.capabilities(),
      configured: backend.isConfigured(),
    }
  })
}

/**
 * 全局默认视频后端 id（集级/项目级可覆盖；无配置时回落 seedance-remote）。
 */
export function resolveDefaultVideoBackendId() {
  return config.video.backend || 'seedance-remote'
}

/**
 * 获取所有可用 provider 名称
 */
export function getAvailableProviders() {
  return Object.keys(PROVIDER_MAP)
}

/**
 * 获取模型目录（R20）
 */
export function getVideoModelCatalog() {
  return VIDEO_MODEL_CATALOG.map((p) => ({
    ...p,
    configured: isProviderConfigured('video', p.id),
  }))
}

export default getVideoProvider
