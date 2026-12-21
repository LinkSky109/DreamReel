import type {
  ApiKeyCreated,
  ApiKeyListResponse,
  AuditLogResponse,
  Challenge,
  ChallengeDetail,
  CreatorPageData,
  EnterpriseConfig,
  EnterpriseDeployment,
  EnterpriseOverview,
  GalleryListResponse,
  RemixResult,
  Team,
  TeamListResponse,
  TeamProjectListResponse,
  TeamRole,
  DirectorProfile,
  CommunityLeaderboardItem,
  Studio,
  StorePack,
  StoreAsset,
  StudioShow,
  CommunityReview,
  CommunityReviewInput,
  CommunityReport,
  TitleSequenceTemplate,
  TitleSequenceResult,
  ApplyDirectorResult,
  AiMessage,
  AiQuickAction,
  AudioPreviewResult,
  BgmItem,
  Character,
  CommentItem,
  CurrentUser,
  DubbingResult,
  EditPlan,
  EditProfile,
  EditRenderResult,
  FilmAnalysis,
  ImageAsset,
  ImageProviderInfo,
  ModerationLog,
  NotificationItem,
  NotificationPreferences,
  NovelCharacter,
  NovelChunk,
  NovelCharacterSet,
  CloudDriveStatus,
  NovelAsset,
  NovelAssetBulkResult,
  NovelAssetCategory,
  NovelAssetStats,
  NovelBulkResult,
  NovelDetail,
  NovelEpisode,
  NovelEpisodeAssets,
  NovelEpisodeCharacterState,
  NovelEpisodeOutline,
  NovelEpisodeStates,
  NovelExtractJobs,
  NovelSchema,
  NovelSeason,
  NovelSeriesEstimate,
  NovelSeriesPlanResult,
  NovelManifest,
  NovelMark,
  NovelStoryboardShot,
  NovelSeasonAssetSubset,
  NovelSyncLedger,
  NovelSyncResult,
  NovelShot,
  NovelSyncScope,
  NovelVoiceAssignment,
  NovelVoicePreview,
  NovelVideoSpecInput,
  ResolvedVideoSpec,
  NovelWorldEntity,
  NovelWorldRelation,
  NovelWorldSet,
  NovelWorldSummary,
  QuarkQrSession,
  QuarkQrStatus,
  NovelIngestResult,
  NovelProject,
  Project,
  ProjectListResponse,
  ProjectScript,
  ProjectVersion,
  RecycleBinItem,
  StatsDashboard,
  StatsTrendPoint,
  PerformanceReport,
  ProviderStatus,
  SceneItem,
  SfxItem,
  ShareSettings,
  SubscriptionFeatures,
  SubscriptionPlan,
  SystemInfo,
  VersionCompare,
  Voice,
  QuotaOverview,
  TemplateListResponse,
  WebhookDelivery,
  WebhookEndpoint,
} from '../domain/types'

const TOKEN_KEY = 'dreamreel_token'

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/**
 * API 基址解析顺序：运行时注入 ENV_API_URL → 构建期 VITE_API_BASE_URL →
 * localStorage 覆盖 → 同源 /api。
 * 同源默认值在 Vite dev（proxy）与 Nginx/单进程托管下都成立，
 * 因此生产构建不再回退到 localhost:3000。
 */
export function apiBase(): string {
  const trimBase = (value: string | undefined | null): string | undefined => {
    const trimmed = value?.trim()
    if (!trimmed) return undefined
    return trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed
  }

  const runtimeBase = trimBase((window as Window & { ENV_API_URL?: string }).ENV_API_URL)
  if (runtimeBase) return runtimeBase

  const buildBase = trimBase(import.meta.env.VITE_API_BASE_URL)
  if (buildBase) return buildBase

  const saved = trimBase(localStorage.getItem('dreamreel_api_url'))
  if (saved) return saved

  return '/api'
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `?${qs}` : ''
}

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown }

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) headers.Authorization = `Bearer ${token}`

  const response = await fetch(`${apiBase()}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string> | undefined) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string | { code?: string; message?: string }
    message?: string
  }

  if (response.status === 401) {
    localStorage.removeItem(TOKEN_KEY)
    if (!path.startsWith('/auth/')) {
      window.dispatchEvent(new Event('dreamreel:unauthorized'))
    }
  }

  if (!response.ok) {
    const message =
      typeof payload.error === 'string'
        ? payload.error
        : payload.error?.message || payload.message || `请求失败（${response.status}）`
    const code = typeof payload.error === 'object' ? payload.error?.code : undefined
    throw new ApiError(message, response.status, code)
  }

  return payload as T
}

async function requestData<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const payload = await request<{ data: T }>(path, options)
  return payload.data
}

export const api = {
  // Auth
  getMe: () => request<{ user: CurrentUser }>('/auth/me'),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: CurrentUser }>('/auth/login', { method: 'POST', body }),
  register: (body: { username: string; email: string; password: string }) =>
    request<{ token: string; user: CurrentUser }>('/auth/register', { method: 'POST', body }),

  // Quota
  getQuota: () => request<QuotaOverview>('/quota/me'),

  // Projects
  listProjects: (params: {
    search?: string
    status?: string
    style?: string
    platform?: string
    tag?: string
    favorite?: string
    archived?: string
    sort?: string
    limit?: number
    offset?: number
  } = {}) => request<ProjectListResponse>(`/projects${buildQuery(params)}`),
  getRecentProjects: (limit = 6) =>
    request<{ projects: Project[] }>(`/projects/recent${buildQuery({ limit })}`),
  getProject: (id: string) => request<Project>(`/projects/${id}`),
  createProject: (body: {
    name: string
    description?: string
    targetDuration?: number
    platform?: string
    style?: string
    templateId?: string
  }) => request<Project>('/projects', { method: 'POST', body }),
  updateProject: (id: string, body: Partial<Project>) =>
    request<Project>(`/projects/${id}`, { method: 'PUT', body }),
  getStatsDashboard: () => request<StatsDashboard>('/stats/dashboard'),
  getStatsTrend: (days = 14) => request<StatsTrendPoint[]>(`/stats/trend?days=${days}`),
  getRecycleBin: (limit = 50) =>
    request<{ total: number; items: RecycleBinItem[] }>(`/projects/recycle-bin/list${buildQuery({ limit })}`),
  getRecycleBinStats: () =>
    request<{ total: number; oldestDeletedAt?: string | null; newestDeletedAt?: string | null }>(
      '/projects/recycle-bin/stats'
    ),
  restoreProject: (id: string) =>
    request<{ success?: boolean }>(`/projects/recycle-bin/${id}/restore`, { method: 'POST', body: {} }),
  permanentlyDeleteProject: (id: string) =>
    request<{ success?: boolean }>(`/projects/recycle-bin/${id}`, { method: 'DELETE' }),
  emptyRecycleBin: () =>
    request<{ deletedCount: number }>('/projects/recycle-bin', { method: 'DELETE' }),
  deleteProject: (id: string) => request<{ success: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  toggleFavorite: (id: string) =>
    request<{ isFavorite: boolean }>(`/projects/${id}/favorite`, { method: 'POST' }),
  toggleArchive: (id: string) =>
    request<{ isArchived: boolean }>(`/projects/${id}/archive`, { method: 'POST' }),
  duplicateProject: (id: string) =>
    request<Project>(`/projects/${id}/duplicate`, { method: 'POST', body: {} }),
  batchDelete: (projectIds: string[]) =>
    request<{ deleted: number }>('/projects/batch/delete', {
      method: 'POST',
      body: { projectIds },
    }),
  batchArchive: (projectIds: string[], archive: boolean) =>
    request<{ updated: number }>('/projects/batch/archive', {
      method: 'POST',
      body: { projectIds, archive },
    }),
  batchFavorite: (projectIds: string[], favorite: boolean) =>
    request<{ updated: number }>('/projects/batch/favorite', {
      method: 'POST',
      body: { projectIds, favorite },
    }),
  importProject: (data: unknown) =>
    request<{ message?: string }>('/projects/import', { method: 'POST', body: data }),
  exportProject: (id: string) => {
    window.open(`${apiBase()}/projects/${id}/export`, '_blank', 'noopener')
  },

  // Script & shots
  generateScript: (body: {
    idea: string
    targetDuration?: number
    platform?: string
    style?: string
    projectId?: string
  }) => request<ProjectScript>('/script/generate', { method: 'POST', body }),
  updateShot: (
    ...args:
      | [
          projectId: string,
          shotId: string,
          data: { description?: string; duration?: number; dialogue?: string; narration?: string },
        ]
      | [novelId: string, episodeId: string, shotId: string, body: Record<string, unknown>]
  ) => {
    if (args.length === 4) {
      // TODO(api): Novel storyboard endpoint; project shot editing keeps its legacy route below.
      const [novelId, episodeId, shotId, body] = args
      return requestData<Record<string, unknown>>(
        `/novels/${novelId}/episodes/${episodeId}/shots/${shotId}`,
        { method: 'PATCH', body }
      )
    }
    const [projectId, shotId, data] = args
    return request<{ success: boolean }>(`/video/shots/${shotId}`, {
      method: 'PUT',
      body: { projectId, ...data },
    })
  },
  lockShot: (projectId: string, shotId: string, locked: boolean) =>
    request<{ success: boolean }>(`/video/shots/${shotId}/lock`, {
      method: 'PUT',
      body: { projectId, locked },
    }),
  switchShotVersion: (
    ...args:
      | [projectId: string, shotId: string, versionIndex: number]
      | [novelId: string, episodeId: string, shotId: string, versionIndex: number]
  ) => {
    if (args.length === 4) {
      const [novelId, episodeId, shotId, versionIndex] = args
      return requestData<Record<string, unknown>>(
        `/novels/${novelId}/episodes/${episodeId}/shots/${shotId}/version`,
        { method: 'PUT', body: { versionIndex } }
      )
    }
    const [projectId, shotId, versionIndex] = args
    return request<{ success: boolean }>(`/video/shots/${shotId}/version/${versionIndex}`, {
      method: 'POST',
      body: { projectId },
    })
  },
  generateVideo: (body: {
    projectId: string
    shotId: string
    prompt: string
    duration: number
    aspectRatio: string
    styleId?: string
  }) => request<{ success?: boolean }>('/video/generate', { method: 'POST', body }),
  regenerateVideo: (body: { projectId: string; shotId: string; styleId?: string }) =>
    request<{ success?: boolean }>('/video/regenerate', { method: 'POST', body }),
  generateAllVideos: (projectId: string, options: { styleId?: string } = {}) =>
    request<{ success?: boolean }>(`/video/generate-all/${projectId}`, { method: 'POST', body: options }),
  listStyles: () =>
    request<{ items: { id: string; name: string; icon?: string }[] }>('/styles'),
  exportProjectVideo: (projectId: string) =>
    request<{ status: string; message: string }>(`/export/project/${projectId}`, {
      method: 'POST',
      body: {},
    }),

  // Images
  getImageProviders: () => request<ImageProviderInfo>('/images/providers'),
  generateImages: (body: {
    projectId: string
    prompt: string
    aspectRatio?: string
    style?: string
    count?: number
  }) =>
    request<{ count: number; assets: ImageAsset[] }>('/images/generate', {
      method: 'POST',
      body,
    }),
  listImageAssets: (params: { projectId?: string; status?: string } = {}) =>
    request<{ items: ImageAsset[]; total?: number }>(`/images/assets${buildQuery(params)}`),
  applyImageAsset: (
    assetId: string,
    body: { targetType: 'shot' | 'character' | 'scene'; targetId: string; projectId: string }
  ) => request<{ targetType: string; targetId: string }>(`/images/assets/${assetId}/apply`, { method: 'POST', body }),
  deleteImageAsset: (assetId: string) =>
    request<{ success: boolean }>(`/images/assets/${assetId}`, { method: 'DELETE' }),

  // Characters
  listCharacters: (projectId: string) =>
    request<{ total: number; items: Character[] }>(`/characters?projectId=${encodeURIComponent(projectId)}`),
  createCharacter: (body: { name: string; description?: string; projectId: string; referenceImages?: string[] }) =>
    request<Character>('/characters', { method: 'POST', body }),
  lockCharacter: (characterId: string, body: { projectId: string; referenceImages: string[] }) =>
    request<Character>(`/characters/${characterId}/lock`, { method: 'POST', body }),

  // Scenes
  listScenes: (params: { category?: string; search?: string } = {}) =>
    request<{ items: SceneItem[]; total?: number }>(`/scenes${buildQuery(params)}`),
  createScene: (body: { name: string; description?: string; category?: string; tags?: string[] }) =>
    request<SceneItem>('/scenes', { method: 'POST', body }),

  // Dubbing
  getVoices: () => request<{ voices: Voice[] }>('/dubbing/voices'),
  previewVoice: (body: { text: string; language?: string; voiceId?: string; speed?: number; projectId?: string }) =>
    request<{ audioUrl?: string; duration?: number; placeholder?: boolean }>('/dubbing/preview', {
      method: 'POST',
      body,
    }),
  generateDubbing: (body: {
    projectId: string
    language?: string
    voiceId?: string
    speed?: number
    burnSubtitles?: boolean
    dialogueAssignments?: Record<string, string>
    pauseSeconds?: number
  }) => request<DubbingResult>('/dubbing/generate', { method: 'POST', body }),

  // Edit plans
  getEditProfiles: () => request<{ items: EditProfile[] }>('/edit-plans/profiles'),
  generateEditPlan: (body: {
    projectId: string
    profile?: string
    targetDuration?: number
    bgmId?: string | null
  }) => request<EditPlan>('/edit-plans/generate', { method: 'POST', body }),
  getEditPlan: (projectId: string) => request<EditPlan>(`/edit-plans/${projectId}`),
  clearEditPlan: (projectId: string) =>
    request<{ cleared: boolean }>(`/edit-plans/${projectId}`, { method: 'DELETE' }),
  renderEditPlan: (projectId: string) =>
    request<EditRenderResult>(`/edit-plans/${projectId}/render`, { method: 'POST', body: {} }),
  getTransitionSupport: (projectId: string) =>
    request<{ xfade: boolean }>(`/edit-plans/${projectId}/transition-support`),
  listBgm: (params: { emotion?: string; search?: string } = {}) =>
    request<{
      items: BgmItem[]
      total?: number
      emotions?: { id: string; name: string; icon?: string }[]
    }>(`/audio/bgm${buildQuery(params)}`),
  listSfx: (params: { category?: string; search?: string } = {}) =>
    request<{
      items: SfxItem[]
      total?: number
      categories?: { id: string; name: string; icon?: string }[]
    }>(`/audio/sfx${buildQuery(params)}`),
  recommendBgm: (scriptText: string) =>
    request<{
      emotion: string
      emotionName: string
      recommendations: BgmItem[]
    }>('/audio/bgm/recommend', { method: 'POST', body: { scriptText } }),
  previewAudioMix: (body: {
    projectId: string
    language?: string
    voiceId?: string
    speed?: number
  }) => request<AudioPreviewResult>('/audio/preview', { method: 'POST', body }),

  // Templates
  listTemplates: (params: { category?: string; search?: string; type?: string } = {}) =>
    request<TemplateListResponse>(`/templates${buildQuery(params)}`),
  createFromTemplate: (templateId: string, body: Record<string, unknown> = {}) =>
    request<Project>(`/templates/${templateId}/create`, {
      method: 'POST',
      body,
    }),

  // Notifications
  listNotifications: (limit = 20) =>
    request<{ items: NotificationItem[]; unreadCount: number }>(
      `/notifications${buildQuery({ limit })}`
    ),
  markNotificationRead: (id: string) =>
    request<{ success: boolean }>(`/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    request<{ success: boolean }>('/notifications/read-all', { method: 'POST' }),
  clearNotifications: () =>
    request<{ success: boolean }>('/notifications', { method: 'DELETE' }),

  // Moderation
  checkText: (text: string, context?: string) =>
    request<{ passed: boolean; level: string; categories: string[]; matchedKeywords: string[] }>(
      '/moderation/check',
      { method: 'POST', body: { text, context } }
    ),
  getModerationStats: () => request<Record<string, number>>('/moderation/stats'),
  getModerationLogs: (limit = 50) =>
    request<{ logs: ModerationLog[]; total: number }>(`/moderation/logs${buildQuery({ limit })}`),

  // Analysis
  analyzeProject: (projectId: string) =>
    request<{ status: string; message: string }>(`/analysis/project/${projectId}`, { method: 'POST', body: {} }),
  getAnalysis: (projectId: string) => request<FilmAnalysis>(`/analysis/project/${projectId}`),

  // Collaboration
  getComments: (projectId: string, shotId?: string) =>
    request<{ total: number; items: CommentItem[] }>(
      `/collab/${projectId}/comments${shotId ? `?shotId=${encodeURIComponent(shotId)}` : ''}`
    ),
  addComment: (
    projectId: string,
    body: { content: string; userName?: string; userId?: string; shotId?: string | null }
  ) => request<CommentItem>(`/collab/${projectId}/comments`, { method: 'POST', body }),
  resolveComment: (projectId: string, commentId: string, resolved: boolean) =>
    request<CommentItem>(`/collab/${projectId}/comments/${commentId}/resolve`, {
      method: 'PATCH',
      body: { resolved },
    }),
  deleteComment: (projectId: string, commentId: string) =>
    request<{ success: boolean }>(`/collab/${projectId}/comments/${commentId}`, { method: 'DELETE' }),
  getCommentStats: (projectId: string) =>
    request<{ total?: number; resolved?: number; open?: number; unresolved?: number }>(
      `/collab/${projectId}/comments/stats`
    ),
  getShareSettings: (projectId: string) =>
    request<ShareSettings>(`/collab/${projectId}/share`),
  getSharedProject: (token: string) =>
    request<{ projectId: string; share: ShareSettings }>(`/collab/shared/${encodeURIComponent(token)}`),
  getSharedProjectDetail: (token: string) =>
    request<Project>(`/collab/shared/${encodeURIComponent(token)}/project`),
  updateShareSettings: (
    projectId: string,
    body: { isPublic?: boolean; allowComments?: boolean; password?: string | null }
  ) => request<ShareSettings>(`/collab/${projectId}/share`, { method: 'PUT', body }),

  // Versions
  getVersions: (projectId: string) =>
    request<{ total: number; items: ProjectVersion[] }>(`/projects/${projectId}/versions`),
  saveVersion: (projectId: string, body: { label?: string; description?: string }) =>
    request<ProjectVersion>(`/projects/${projectId}/versions`, { method: 'POST', body }),
  rollbackVersion: (projectId: string, versionId: string) =>
    request<{ success: boolean }>(`/projects/${projectId}/versions/${versionId}/rollback`, {
      method: 'POST',
      body: {},
    }),
  deleteVersion: (projectId: string, versionId: string) =>
    request<{ success: boolean }>(`/projects/${projectId}/versions/${versionId}`, { method: 'DELETE' }),
  compareVersions: (projectId: string, from: string, to: string) =>
    request<VersionCompare>(
      `/projects/${projectId}/versions/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    ),

  // AI assistant
  getAiQuickActions: () => request<{ actions: AiQuickAction[] }>('/ai-assistant/quick-actions'),
  getAiConversation: (projectId: string) =>
    request<{ conversation: AiMessage[]; total: number }>(`/ai-assistant/conversation/${projectId}`),
  sendAiMessage: (projectId: string, message: string) =>
    request<AiMessage>(`/ai-assistant/chat/${projectId}`, { method: 'POST', body: { message } }),
  runAiQuickAction: (projectId: string, actionId: string) =>
    request<AiMessage>(`/ai-assistant/quick-action/${projectId}`, { method: 'POST', body: { actionId } }),
  clearAiConversation: (projectId: string) =>
    request<{ success: boolean }>(`/ai-assistant/conversation/${projectId}`, { method: 'DELETE' }),

  // Novel theater
  listNovels: () => requestData<NovelProject[]>('/novels'),
  createNovel: (body: { title: string; author?: string; sourceRef?: string; sourceType?: string }) =>
    requestData<NovelProject>('/novels', { method: 'POST', body }),
  deleteNovel: (id: string) =>
    requestData<{ deleted?: boolean }>(`/novels/${id}`, { method: 'DELETE' }),
  getNovel: (id: string) => requestData<NovelDetail>(`/novels/${id}`),
  setNovelVideoSpec: (id: string, body: NovelVideoSpecInput) =>
    requestData<ResolvedVideoSpec>(`/novels/${id}/video-spec`, { method: 'PUT', body }),
  setEpisodeVideoSpec: (id: string, eid: string, body: NovelVideoSpecInput | { videoSpec: null }) =>
    requestData<ResolvedVideoSpec>(`/novels/${id}/episodes/${eid}/video-spec`, {
      method: 'PUT',
      body,
    }),
  getNovelChunks: (id: string, meta = false) =>
    requestData<NovelChunk[]>(`/novels/${id}/chunks${meta ? '?meta=1' : ''}`),
  getNovelChunk: (id: string, chunkId: string) =>
    requestData<NovelChunk>(`/novels/${id}/chunks/${chunkId}`),
  getNovelStoryboard: (id: string) => requestData<NovelStoryboardShot[]>(`/novels/${id}/storyboard`),
  createNovelStoryboardFromMarks: (id: string) =>
    requestData<{ shots: NovelStoryboardShot[]; created: number }>(
      `/novels/${id}/storyboard/from-marks`,
      { method: 'POST', body: {} }
    ),
  updateNovelStoryboardShot: (
    id: string,
    sid: string,
    body: { text?: string; duration?: number; shotType?: string; camera?: string }
  ) => requestData<NovelStoryboardShot>(`/novels/${id}/storyboard/${sid}`, { method: 'PATCH', body }),
  deleteNovelStoryboardShot: (id: string, sid: string) =>
    requestData<unknown>(`/novels/${id}/storyboard/${sid}`, { method: 'DELETE' }),
  importNovelStoryboard: (id: string, body: { projectId?: string; name?: string } = {}) =>
    requestData<{ projectId: string; projectName: string; shots: number; skipped?: number; total?: number }>(
      `/novels/${id}/storyboard/import`,
      { method: 'POST', body }
    ),
  toggleNovelMark: (id: string, chapter: number, para: number) =>
    requestData<{ marks: NovelMark[]; marked: boolean }>(`/novels/${id}/marks/toggle`, {
      method: 'POST',
      body: { chapter, para },
    }),
  reviewNovelCharacter: (
    id: string,
    cid: string,
    body: { status?: 'pending' | 'approved' | 'revision'; note?: string }
  ) => requestData<unknown>(`/novels/${id}/characters/${cid}/review`, { method: 'PATCH', body }),
  reviewNovelWorldEntity: (
    id: string,
    eid: string,
    body: { status?: 'pending' | 'confirmed' | 'revision'; note?: string }
  ) => requestData<unknown>(`/novels/${id}/world/entities/${eid}/review`, { method: 'PATCH', body }),
  bulkReviewNovel: (
    id: string,
    body: { kind: 'characters' | 'world'; ids: string[]; status: string; note?: string }
  ) => requestData<{ updated: number }>(`/novels/${id}/review/bulk`, { method: 'POST', body }),
  confirmAllNovelReview: (id: string) =>
    requestData<{ characters: number; entities: number }>(`/novels/${id}/review/confirm-all`, {
      method: 'POST',
      body: {},
    }),
  advanceNovel: (id: string, to?: string) =>
    requestData<{ stage: string }>(`/novels/${id}/advance`, { method: 'POST', body: to ? { to } : {} }),
  ingestNovel: (
    id: string,
    body: { sourceType: 'qishuxia-txt' | 'text'; url?: string; text?: string }
  ) => requestData<NovelIngestResult>(`/novels/${id}/ingest`, { method: 'POST', body }),
  getNovelSchema: (id: string) => requestData<NovelSchema>(`/novels/${id}/schema`),
  listNovelCharacters: (id: string) => requestData<NovelCharacter[]>(`/novels/${id}/characters`),
  listNovelCharacterSets: (id: string) =>
    requestData<NovelCharacterSet[]>(`/novels/${id}/characters/sets`),
  getNovelReviewStats: (id: string) =>
    requestData<{ approved?: number; revisionRate?: number; characters?: number }>(
      `/novels/${id}/review-stats`
    ),
  getNovelExtractStatus: (id: string) => requestData<NovelExtractJobs>(`/novels/${id}/extract/status`),
  extractNovelCharacters: (id: string, body: { provider: string; minFreq?: number }) =>
    requestData<{ provider: string; degraded?: boolean; characters: NovelCharacter[] }>(
      `/novels/${id}/extract`,
      { method: 'POST', body }
    ),
  extractNovelAll: (id: string, body: { provider: string }) =>
    requestData<{ provider: string; degraded?: boolean; characters: NovelCharacter[] }>(
      `/novels/${id}/extract-all`,
      { method: 'POST', body }
    ),
  selectNovelCharacterSet: (id: string, setId: string) =>
    requestData<unknown>(`/novels/${id}/characters/select`, { method: 'POST', body: { setId } }),
  approveNovelCharacter: (id: string, cid: string) =>
    requestData<NovelCharacter>(`/novels/${id}/characters/${cid}/approve`, {
      method: 'POST',
      body: {},
    }),
  listNovelSeasons: (id: string) => requestData<NovelSeason[]>(`/novels/${id}/seasons`),
  getNovelSeriesEstimate: (id: string) =>
    requestData<NovelSeriesEstimate>(`/novels/${id}/series/estimate`),
  planNovelSeries: (id: string, body: Record<string, unknown> = {}) =>
    requestData<NovelSeriesPlanResult>(`/novels/${id}/series/plan`, { method: 'POST', body }),
  getEpisodeOutline: (id: string, eid: string) =>
    requestData<NovelEpisodeOutline>(`/novels/${id}/episodes/${eid}/outline`),
  generateNovelStyle: (id: string) =>
    requestData<unknown>(`/novels/${id}/style/generate`, { method: 'POST', body: {} }),
  getNovelVoices: (id: string) => requestData<NovelVoiceAssignment>(`/novels/${id}/voices`),
  setNovelVoice: (id: string, body: { speaker: string; voice: string }) =>
    requestData<Record<string, string>>(`/novels/${id}/voices`, { method: 'PUT', body }),
  resetNovelVoices: (id: string) =>
    requestData<Record<string, string>>(`/novels/${id}/voices/reset`, { method: 'POST', body: {} }),
  previewNovelVoice: (id: string, body: { voice?: string; text?: string }) =>
    requestData<NovelVoicePreview>(`/novels/${id}/voices/preview`, { method: 'POST', body }),
  cloneNovelVoice: (id: string, body: Record<string, unknown>) =>
    requestData<{ voice: unknown; map?: Record<string, string> }>(`/novels/${id}/voices/clone`, {
      method: 'POST',
      body,
    }),
  designNovelVoice: (id: string, body: Record<string, unknown>) =>
    requestData<{ voice: unknown; map?: Record<string, string> }>(`/novels/${id}/voices/design`, {
      method: 'POST',
      body,
    }),
  getNovelSyncScopes: (id: string) => requestData<NovelSyncScope[]>(`/novels/${id}/sync/scopes`),
  getNovelManifest: (id: string, scope?: string) =>
    requestData<NovelManifest>(
      `/novels/${id}/manifest${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`
    ),
  getNovelSyncLedger: (id: string) => requestData<NovelSyncLedger>(`/novels/${id}/sync/ledger`),
  syncNovel: (id: string, body: Record<string, unknown>) =>
    requestData<NovelSyncResult>(`/novels/${id}/sync`, { method: 'POST', body }),
  getCloudDriveStatus: (verify = false) =>
    requestData<CloudDriveStatus>(`/cloud-drive/quark/status${verify ? '?verify=1' : ''}`),
  createQuarkQr: () =>
    requestData<QuarkQrSession>('/cloud-drive/quark/qr', { method: 'POST', body: {} }),
  getQuarkQrStatus: (token: string) =>
    requestData<QuarkQrStatus>(`/cloud-drive/quark/qr/${encodeURIComponent(token)}/status`),
  logoutCloudDrive: () =>
    requestData<unknown>('/cloud-drive/quark/logout', { method: 'POST', body: {} }),
  listEpisodeShots: (id: string, eid: string) =>
    requestData<NovelShot[]>(`/novels/${id}/episodes/${eid}/shots`),
  // TODO(api): Phase 4 storyboard endpoints are contract-first and may be unavailable on older backends.
  addShot: (id: string, eid: string, body: Record<string, unknown> = {}) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/shots`, {
      method: 'POST',
      body,
    }),
  deleteShot: (id: string, eid: string, shotId: string) =>
    requestData<{ deleted: boolean }>(`/novels/${id}/episodes/${eid}/shots/${shotId}`, {
      method: 'DELETE',
    }),
  reorderShots: (id: string, eid: string, shotIds: string[]) =>
    requestData<{ shotIds: string[] }>(`/novels/${id}/episodes/${eid}/shots/order`, {
      method: 'PUT',
      body: { shotIds },
    }),
  splitShot: (id: string, eid: string, shotId: string, atSeconds?: number) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/shots/${shotId}/split`, {
      method: 'POST',
      body: atSeconds === undefined ? {} : { atSeconds },
    }),
  mergeShot: (id: string, eid: string, shotId: string, withShotId: string) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/shots/${shotId}/merge`, {
      method: 'POST',
      body: { withShotId },
    }),
  updateShotPrompts: (
    id: string,
    eid: string,
    shotId: string,
    body: Partial<{
      seedance25: string
      seedance20: string
      motion: string
      keyframe: string
      negative: string
      source: 'auto' | 'manual'
    }>
  ) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/shots/${shotId}/prompts`, {
      method: 'PUT',
      body,
    }),
  compileShotPrompts: (id: string, eid: string, body: { shotIds?: string[]; force?: boolean } = {}) =>
    requestData<{ compiled: number; shots?: Record<string, unknown>[] }>(
      `/novels/${id}/episodes/${eid}/shots/compile-prompts`,
      { method: 'POST', body }
    ),
  resolveShotRefs: (
    id: string,
    eid: string,
    body: { shotIds?: string[]; fallback?: boolean } = {}
  ) =>
    requestData<{
      touched: number
      added: number
      missing: { shotId?: string; names: string[] }[]
    }>(`/novels/${id}/episodes/${eid}/shots/resolve-refs`, { method: 'POST', body }),
  validateShots: (id: string, eid: string, body: { repair?: boolean } = {}) =>
    requestData<{
      valid: boolean
      shotCount?: number
      durationOk?: boolean
      repaired?: boolean
      issues?: Record<string, unknown>[]
    }>(`/novels/${id}/episodes/${eid}/shots/validate`, { method: 'POST', body }),
  generateShot: (
    id: string,
    eid: string,
    shotId: string,
    body: {
      backend?: string
      model?: string
      aspectRatio?: string
      resolution?: string
      usePrevFrame?: boolean
      idempotencyKey?: string
    } = {}
  ) =>
    requestData<{ jobId?: string; shotId?: string; status?: string }>(
      `/novels/${id}/episodes/${eid}/shots/${shotId}/generate`,
      { method: 'POST', body }
    ),
  generateShotBatch: (
    id: string,
    eid: string,
    body: {
      backend?: string
      shotIds?: string[]
      onlyMissing?: boolean
      concurrency?: number
    } = {}
  ) =>
    requestData<{ jobId?: string; queued?: number; shotIds?: string[] }>(
      `/novels/${id}/episodes/${eid}/shots/generate-batch`,
      { method: 'POST', body }
    ),
  listShotVersions: (id: string, eid: string, shotId: string) =>
    requestData<{ versions: Record<string, unknown>[] }>(
      `/novels/${id}/episodes/${eid}/shots/${shotId}/versions`
    ),
  getVideoBackends: () => requestData<Record<string, unknown>[]>('/video/backends'),
  getKeyframeBackends: () => requestData<Record<string, unknown>[]>('/video/keyframe-backends'),
  setEpisodeKeyframeProvider: (id: string, eid: string, provider: string) =>
    requestData<{ provider: string }>(`/novels/${id}/episodes/${eid}/keyframe-provider`, {
      method: 'PUT',
      body: { provider },
    }),
  generateKeyframes: (
    id: string,
    eid: string,
    body: { shotIds?: string[]; provider?: string; onlyMissing?: boolean } = {}
  ) =>
    requestData<{
      provider: string
      generated: number
      skipped: number
      failed: number
      results: Record<string, unknown>[]
    }>(`/novels/${id}/episodes/${eid}/shots/keyframes`, { method: 'POST', body }),
  generateShotKeyframe: (
    id: string,
    eid: string,
    shotId: string,
    body: { provider?: string } = {}
  ) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/shots/${shotId}/keyframe`, {
      method: 'POST',
      body,
    }),
  setEpisodeVideoBackend: (
    id: string,
    eid: string,
    body: { backend: string; model?: string; fallback?: string[] }
  ) =>
    requestData<Record<string, unknown>>(`/novels/${id}/episodes/${eid}/video-backend`, {
      method: 'PUT',
      body,
    }),
  setEpisodeShotRefs: (
    id: string,
    eid: string,
    index: number,
    referenceImages: string[],
    references?: Record<string, unknown>[]
  ) =>
    requestData<NovelShot>(`/novels/${id}/episodes/${eid}/shots/${index}/refs`, {
      method: 'PUT',
      body: references ? { referenceImages, references } : { referenceImages },
    }),
  autoRefsEpisodeShots: (id: string, eid: string) =>
    requestData<{ shotsTouched: number; refsAdded: number }>(
      `/novels/${id}/episodes/${eid}/shots/auto-refs`,
      { method: 'POST', body: {} }
    ),
  exportEpisodeShotHandoff: (id: string, eid: string) =>
    requestData<{ dir: string; shotCount: number; refCount: number }>(
      `/novels/${id}/episodes/${eid}/handoff/shots`,
      { method: 'POST', body: {} }
    ),
  importEpisodeShotVideos: (id: string, eid: string) =>
    requestData<{ imported: string[]; total: number; missing: string[] }>(
      `/novels/${id}/episodes/${eid}/shots/import`,
      { method: 'POST', body: {} }
    ),
  listEpisodeStates: (id: string, eid: string) =>
    requestData<NovelEpisodeStates>(`/novels/${id}/episodes/${eid}/states`),
  generateEpisodeStates: (id: string, eid: string) =>
    requestData<{ count: number; states: NovelEpisodeCharacterState[] }>(
      `/novels/${id}/episodes/${eid}/states`,
      { method: 'POST', body: {} }
    ),
  upsertCharacterState: (
    id: string,
    cid: string,
    episodeNo: number,
    body: {
      appearance?: string
      equipment?: string
      injuries?: string
      abilities?: string
    }
  ) =>
    requestData<NovelEpisodeCharacterState>(`/novels/${id}/characters/${cid}/states/${episodeNo}`, {
      method: 'PUT',
      body,
    }),
  listNovelAssets: (id: string) =>
    requestData<{ assets: NovelAsset[]; stats: NovelAssetStats }>(`/novels/${id}/assets`),
  createNovelAsset: (
    id: string,
    body: { category: NovelAssetCategory; name: string; prompt?: string }
  ) => requestData<NovelAsset>(`/novels/${id}/assets`, { method: 'POST', body }),
  updateNovelAsset: (id: string, aid: string, body: { name?: string; prompt?: string }) =>
    requestData<NovelAsset>(`/novels/${id}/assets/${aid}`, { method: 'PATCH', body }),
  deleteNovelAsset: (id: string, aid: string) =>
    requestData<unknown>(`/novels/${id}/assets/${aid}`, { method: 'DELETE' }),
  generateNovelAsset: (id: string, aid: string) =>
    requestData<NovelAsset>(`/novels/${id}/assets/${aid}/generate`, { method: 'POST', body: {} }),
  bulkGenerateNovelAssets: (
    id: string,
    body: { categories?: string[]; onlyMissing?: boolean; limit?: number; concurrency?: number; reset?: boolean }
  ) => requestData<NovelAssetBulkResult>(`/novels/${id}/assets/bulk-generate`, { method: 'POST', body }),
  cancelNovelAssetBulk: (id: string) =>
    requestData<{ cancelled: boolean }>(`/novels/${id}/assets/bulk-cancel`, { method: 'POST', body: {} }),
  suggestNovelAssets: (id: string) =>
    requestData<{ created: number }>(`/novels/${id}/assets/suggest`, { method: 'POST', body: {} }),
  listNovelEpisodes: (id: string, seasonId?: string) =>
    requestData<NovelEpisode[]>(
      `/novels/${id}/episodes${seasonId ? `?seasonId=${encodeURIComponent(seasonId)}` : ''}`
    ),
  getSeasonAssetSubset: (id: string, seasonId: string) =>
    requestData<NovelSeasonAssetSubset>(`/novels/${id}/seasons/${seasonId}/assets`),
  bulkGenerateSeason: (id: string, seasonId: string, body: Record<string, unknown>) =>
    requestData<NovelBulkResult>(`/novels/${id}/seasons/${seasonId}/bulk`, { method: 'POST', body }),
  bulkGenerateSeasonAssets: (id: string, seasonId: string, body: Record<string, unknown>) =>
    requestData<NovelSeasonAssetSubset & { processed: number; ok: number; failed: number }>(
      `/novels/${id}/seasons/${seasonId}/assets/bulk-generate`,
      { method: 'POST', body }
    ),
  generateEpisodeScript: (id: string, eid: string, body: Record<string, unknown> = {}) =>
    requestData<NovelEpisode>(`/novels/${id}/episodes/${eid}/script`, { method: 'POST', body }),
  generateEpisodeAssets: (id: string, eid: string, body: Record<string, unknown> = {}) =>
    requestData<{ episodeId: string; status?: string; assets?: NovelEpisodeAssets }>(
      `/novels/${id}/episodes/${eid}/assets`,
      { method: 'POST', body }
    ),
  composeEpisode: (id: string, eid: string, body: Record<string, unknown> = {}) =>
    requestData<{ fileName?: string; [key: string]: unknown }>(
      `/novels/${id}/episodes/${eid}/compose`,
      { method: 'POST', body }
    ),
  exportEpisodeHandoff: (id: string, eid: string) =>
    requestData<{ dir?: string; [key: string]: unknown }>(`/novels/${id}/episodes/${eid}/handoff`, {
      method: 'POST',
      body: {},
    }),
  getNovelWorld: (id: string) => requestData<NovelWorldSummary>(`/novels/${id}/world`),
  listNovelWorldEntities: (id: string, type?: string) =>
    requestData<NovelWorldEntity[]>(`/novels/${id}/world/entities${type ? `?type=${encodeURIComponent(type)}` : ''}`),
  listNovelWorldRelations: (id: string) =>
    requestData<NovelWorldRelation[]>(`/novels/${id}/world/relations`),
  listNovelWorldSets: (id: string) => requestData<NovelWorldSet[]>(`/novels/${id}/world/sets`),
  selectNovelWorldSet: (id: string, setId: string) =>
    requestData<unknown>(`/novels/${id}/world/select`, { method: 'POST', body: { setId } }),
  extractNovelWorld: (id: string, body: { provider: string }) =>
    requestData<{ provider: string; degraded?: boolean; entities: number; summary: NovelWorldSummary }>(
      `/novels/${id}/world/extract`,
      { method: 'POST', body }
    ),
  patchNovelCharacter: (
    id: string,
    cid: string,
    patch: { name?: string; card?: Record<string, string> }
  ) =>
    requestData<NovelCharacter>(`/novels/${id}/characters/${cid}`, {
      method: 'PATCH',
      body: patch,
    }),

  // Teams
  listTeams: (userId?: string) =>
    request<TeamListResponse>(`/teams${buildQuery({ userId })}`),
  getTeam: (teamId: string) => request<Team>(`/teams/${encodeURIComponent(teamId)}`),
  createTeam: (body: { name: string; description?: string }) =>
    request<Team>('/teams', { method: 'POST', body }),
  updateTeam: (teamId: string, body: { name?: string; description?: string }) =>
    request<Team>(`/teams/${encodeURIComponent(teamId)}`, { method: 'PUT', body }),
  addTeamMember: (teamId: string, body: { userId: string; name?: string; role: TeamRole }) =>
    request<Team>(`/teams/${encodeURIComponent(teamId)}/members`, { method: 'POST', body }),
  updateTeamMemberRole: (teamId: string, userId: string, role: TeamRole) =>
    request<Team>(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: { role },
    }),
  removeTeamMember: (teamId: string, userId: string) =>
    request<Team>(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  listTeamProjects: (teamId: string) =>
    request<TeamProjectListResponse>(`/teams/${encodeURIComponent(teamId)}/projects`),
  addTeamProject: (teamId: string, projectId: string) =>
    request<Team>(`/teams/${encodeURIComponent(teamId)}/projects/${projectId}`, {
      method: 'POST',
      body: {},
    }),

  // API keys
  listApiKeys: (userId?: string) =>
    request<ApiKeyListResponse>(`/api-keys${buildQuery({ userId })}`),
  createApiKey: (body: { name: string; scopes?: string[] }) =>
    request<ApiKeyCreated>('/api-keys', { method: 'POST', body }),
  revokeApiKey: (id: string) =>
    request<{ success: boolean }>(`/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Enterprise
  getEnterpriseOverview: () => request<EnterpriseOverview>('/enterprise/overview'),
  getEnterpriseConfig: () => request<EnterpriseConfig>('/enterprise/config'),
  updateEnterpriseConfig: (body: Partial<EnterpriseConfig>) =>
    request<EnterpriseConfig>('/enterprise/config', { method: 'PUT', body }),
  getEnterpriseAudit: (params: { limit?: number; actor?: string; action?: string; result?: string } = {}) =>
    request<AuditLogResponse>(`/enterprise/audit${buildQuery(params)}`),
  getEnterpriseDeployment: () => request<EnterpriseDeployment>('/enterprise/deployment'),

  // Gallery & creators
  listGallery: (params: { category?: string; sort?: string } = {}) =>
    request<GalleryListResponse>(`/gallery${buildQuery(params)}`),
  recordGalleryView: (projectId: string) =>
    request<{ viewCount: number }>(`/gallery/${encodeURIComponent(projectId)}/view`, { method: 'POST' }),
  likeGalleryWork: (projectId: string, userId: string) =>
    request<{ liked: boolean; likeCount: number }>(`/gallery/${encodeURIComponent(projectId)}/like`, {
      method: 'POST',
      body: { userId },
    }),
  remixGalleryWork: (projectId: string, userId: string) =>
    request<RemixResult>(`/gallery/${encodeURIComponent(projectId)}/remix`, {
      method: 'POST',
      body: { userId },
    }),
  getCreatorPage: (userId: string) =>
    request<CreatorPageData>(`/creators/${encodeURIComponent(userId)}`),
  updateCreatorProfile: (
    userId: string,
    body: { displayName?: string; bio?: string; isPublic?: boolean }
  ) =>
    request<{ success: boolean; profile: CreatorPageData['profile'] }>(
      `/creators/${encodeURIComponent(userId)}`,
      { method: 'PUT', body }
    ),

  // Settings & system
  getSystemInfo: () => request<SystemInfo>('/system/info'),
  getProviderStatus: () => request<ProviderStatus>('/providers/status'),
  getNotificationPreferences: () =>
    request<{ preferences: NotificationPreferences }>('/notifications/preferences'),
  updateNotificationPreferences: (updates: NotificationPreferences) =>
    request<{ preferences: NotificationPreferences }>('/notifications/preferences', {
      method: 'PATCH',
      body: updates,
    }),
  listStorePacks: (type?: string, sort?: string) => {
    const search = new URLSearchParams()
    if (type && type !== 'all') search.set('type', type)
    if (sort) search.set('sort', sort)
    return request<{ total: number; items: StorePack[] }>(`/store/packs${search.toString() ? `?${search}` : ''}`)
  },
  myStoreAssets: (userId: string) =>
    request<{ total: number; totalValue: number; items: StoreAsset[] }>(`/store/my-assets?userId=${encodeURIComponent(userId)}`),
  purchaseStorePack: (packId: string, userId: string) =>
    request<{ success: boolean; orderId: string; price: number; pack: StorePack }>(`/store/packs/${packId}/purchase`, {
      method: 'POST',
      body: { userId },
    }),
  listStudios: () => request<{ total: number; items: Studio[] }>('/studios'),
  getStudio: (id: string) => request<Studio>(`/studios/${id}`),
  createStudio: (body: { name: string; description?: string; stylePositioning?: string; curatorName?: string; ownerId?: string }) =>
    request<Studio>('/studios', { method: 'POST', body }),
  signStudioMember: (id: string, body: { userId: string; name?: string; role?: string }) =>
    request<Studio>(`/studios/${id}/members`, { method: 'POST', body }),
  removeStudioMember: (id: string, userId: string) =>
    request<Studio>(`/studios/${id}/members/${encodeURIComponent(userId)}`, { method: 'DELETE', body: {} }),
  createStudioShow: (id: string, body: { title: string; synopsis?: string }) =>
    request<StudioShow>(`/studios/${id}/shows`, { method: 'POST', body }),
  addProjectToStudio: (id: string, projectId: string) =>
    request<Studio>(`/studios/${id}/projects/${projectId}`, { method: 'POST', body: {} }),
  addProjectToStudioShow: (id: string, showId: string, projectId: string) =>
    request<StudioShow>(`/studios/${id}/shows/${showId}/projects/${projectId}`, { method: 'POST', body: {} }),
  getCommunityLeaderboard: async (period = 'weekly', limit = 20) => {
    const response = await request<{ success: boolean; data: { period: string; leaderboard: CommunityLeaderboardItem[] } }>(
      `/community/leaderboard?period=${period}&limit=${limit}`
    )
    return response.data
  },
  listCommunityReviews: async (params: { limit?: number; userId?: string; movieId?: string } = {}) => {
    const search = new URLSearchParams()
    if (params.limit) search.set('limit', String(params.limit))
    if (params.userId) search.set('userId', params.userId)
    if (params.movieId) search.set('movieId', params.movieId)
    const response = await request<{ success: boolean; data: CommunityReview[] }>(
      `/community/reviews${search.toString() ? `?${search}` : ''}`
    )
    return response.data
  },
  getCommunityReview: async (id: string) => {
    const response = await request<{ success: boolean; data: CommunityReview }>(`/community/reviews/${id}`)
    return response.data
  },
  createCommunityReview: async (body: CommunityReviewInput & { userId: string }) => {
    const response = await request<{ success: boolean; data: CommunityReview }>('/community/reviews', {
      method: 'POST',
      body,
    })
    return response.data
  },
  likeCommunityReview: async (id: string, userId: string) => {
    const response = await request<{ success: boolean; data: CommunityReview }>(`/community/reviews/${id}/like`, {
      method: 'POST',
      body: { userId },
    })
    return response.data
  },
  createCommunityReport: async (body: { reviewId: string; reporterId: string; reason: string }) => {
    const response = await request<{ success: boolean; data: CommunityReport }>('/community/reports', {
      method: 'POST',
      body,
    })
    return response.data
  },
  listTitleSequences: () => request<{ total: number; items: TitleSequenceTemplate[] }>('/title-sequences'),
  generateTitleSequence: (templateId: string, body: { projectId: string; title: string; subtitle?: string }) =>
    request<TitleSequenceResult>(`/title-sequences/${templateId}/generate`, { method: 'POST', body }),
  listDirectors: () => request<{ total: number; items: DirectorProfile[] }>('/directors'),
  applyDirector: (directorId: string, projectId: string) =>
    request<ApplyDirectorResult>(`/directors/${directorId}/apply`, { method: 'POST', body: { projectId } }),
  disableDirector: (projectId: string) =>
    request<Project>('/directors/disable', { method: 'POST', body: { projectId } }),
  listChallenges: (status?: string) =>
    request<{ total: number; items: Challenge[] }>(`/challenges${status && status !== 'all' ? `?status=${status}` : ''}`),
  getChallengeDetail: (id: string) => request<ChallengeDetail>(`/challenges/${id}`),
  joinChallenge: (id: string, body: { name?: string } = {}) =>
    request<{ success: boolean; challenge: Challenge; project: Project }>(`/challenges/${id}/join`, {
      method: 'POST',
      body,
    }),
  getPlans: () => request<{ plans: SubscriptionPlan[] }>('/subscription/plans'),
  getCurrentSubscription: () => request<SubscriptionFeatures>('/subscription/current'),
  subscribe: (body: { planId: string; billingCycle: 'monthly' | 'yearly'; paymentInfo?: Record<string, string> }) =>
    request<{ success?: boolean }>('/subscription/subscribe', { method: 'POST', body }),
  cancelSubscription: () =>
    request<{ success?: boolean }>('/subscription/cancel', { method: 'POST', body: {} }),
  getPerformance: () => request<PerformanceReport>('/system/performance'),

  // Webhooks
  listWebhooks: () => request<{ webhooks: WebhookEndpoint[] }>('/webhooks'),
  getWebhookEvents: () => request<{ events: string[] }>('/webhooks/events'),
  createWebhook: (body: { name: string; url: string; events: string[]; secret?: string }) =>
    request<WebhookEndpoint>('/webhooks', { method: 'POST', body }),
  updateWebhook: (
    id: string,
    body: { name?: string; url?: string; events?: string[]; active?: boolean; secret?: string }
  ) => request<WebhookEndpoint>(`/webhooks/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteWebhook: (id: string) =>
    request<{ success: boolean }>(`/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testWebhook: (id: string) =>
    request<{ success: boolean; error?: string; statusCode?: number }>(
      `/webhooks/${encodeURIComponent(id)}/test`,
      { method: 'POST', body: {} }
    ),
  getWebhookDeliveries: (id: string, limit = 50) =>
    request<{ deliveries: WebhookDelivery[] }>(
      `/webhooks/${encodeURIComponent(id)}/deliveries?limit=${limit}`
    ),
}

export function hasToken(): boolean {
  return Boolean(localStorage.getItem(TOKEN_KEY))
}
