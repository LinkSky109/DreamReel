import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, request } from '../../../lib/api'
import { useLang } from '../../../lib/i18n'
import { showToast } from '../../../lib/toast'
import { Icon } from '../../../components/Icon'
import { Modal } from '../../../components/Modal'
import { StoryboardHeader } from './StoryboardHeader'
import { StoryboardQualityBar } from './StoryboardQualityBar'
import { StoryboardTable } from './StoryboardTable'
import { StoryboardCardList } from './StoryboardCardList'
import { ShotInspector, type InspectorTab } from './ShotInspector'
import {
  buildQuality,
  filterShots,
  normalizeShots,
  recomputeTimeline,
} from './storyboardModel'
import type { ShotSaveState } from './useShotDraft'
import type {
  StoryboardFilter,
  StoryboardShot,
  StoryboardShotPatch,
  StoryboardView,
  KeyframeBackend,
  VideoBackend,
} from './types'
import './storyboard.css'

type ConfirmAction =
  | { kind: 'generate-one'; shotId: string }
  | { kind: 'generate-batch'; shotIds: string[] }
  | { kind: 'delete'; shotIds: string[] }

/** 生成任务轮询：任务进入终态后刷新分镜，以服务端回写结果驱动镜头状态。 */
const JOB_POLL_INTERVAL_MS = 5000
const TERMINAL_JOB_STATUSES = new Set(['succeeded', 'failed', 'canceled'])

interface ActiveJob {
  id: string
  shotIds: string[]
}

interface JobSnapshot {
  status?: string
  errorMessage?: string | null
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [query])
  return matches
}

function normalizeKeyframeBackends(raw: Record<string, unknown>[] | undefined): KeyframeBackend[] {
  return (raw ?? [])
    .filter((item) => typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      configured: item.configured !== false,
      capabilities:
        item.capabilities && typeof item.capabilities === 'object'
          ? (item.capabilities as KeyframeBackend['capabilities'])
          : undefined,
    }))
}

function normalizeBackends(raw: Record<string, unknown>[] | undefined): VideoBackend[] {
  return (raw ?? [])
    .filter((item) => typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      configured: item.configured !== false,
      capabilities:
        item.capabilities && typeof item.capabilities === 'object'
          ? (item.capabilities as VideoBackend['capabilities'])
          : undefined,
    }))
}

function LoadingState({ label }: { label: string }) {
  return (
    <div className="dr-sb-loading" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="dr-skeleton dr-sb-skeleton-head" />
      <div className="dr-skeleton dr-sb-skeleton-bar" />
      <div className="dr-skeleton dr-sb-skeleton-table" />
    </div>
  )
}

export function StoryboardPage() {
  const { id = '', eid = '' } = useParams()
  const { t } = useLang()
  const queryClient = useQueryClient()
  const compact = useMediaQuery('(max-width: 767px)')
  const [view, setView] = useState<StoryboardView>('table')
  const [shots, setShots] = useState<StoryboardShot[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState<StoryboardFilter>('all')
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('content')
  const [backendId, setBackendId] = useState('')
  const [keyframeProvider, setKeyframeProvider] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [compilingShot, setCompilingShot] = useState<string | null>(null)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [saveState, setSaveState] = useState<ShotSaveState>('idle')
  const [activeJobs, setActiveJobs] = useState<ActiveJob[]>([])

  const novelQuery = useQuery({
    queryKey: ['novel', id],
    queryFn: () => api.getNovel(id),
    enabled: Boolean(id),
  })
  const episodesQuery = useQuery({
    queryKey: ['novel-episodes', id],
    queryFn: () => api.listNovelEpisodes(id),
    enabled: Boolean(id),
  })
  const shotsQuery = useQuery({
    queryKey: ['novel-shots', id, eid],
    queryFn: () => api.listEpisodeShots(id, eid),
    enabled: Boolean(id && eid),
  })
  const assetsQuery = useQuery({
    queryKey: ['novel-assets', id],
    queryFn: () => api.listNovelAssets(id),
    enabled: Boolean(id),
  })
  const statesQuery = useQuery({
    queryKey: ['novel-episode-states', id, eid],
    queryFn: () => api.listEpisodeStates(id, eid),
    enabled: Boolean(id && eid),
  })
  const charactersQuery = useQuery({
    queryKey: ['novel-characters', id],
    queryFn: () => api.listNovelCharacters(id),
    enabled: Boolean(id),
  })
  const backendsQuery = useQuery({
    queryKey: ['video-backends'],
    queryFn: () => api.getVideoBackends(),
    retry: false,
  })
  const keyframeBackendsQuery = useQuery({
    queryKey: ['keyframe-backends'],
    queryFn: () => api.getKeyframeBackends(),
    retry: false,
  })

  const episode = (episodesQuery.data ?? []).find((item) => item.id === eid)
  const episodeMeta = episode as
    | (typeof episode & {
        videoBackend?: string
        keyframeProvider?: string
        videoSpec?: { aspectRatio?: string; resolution?: string; fps?: number }
      })
    | undefined
  const episodeNo = episodeMeta?.episodeNo ?? 1
  const targetSeconds = episodeMeta?.targetSeconds ?? 90
  // 画幅单一来源：集级 videoSpec 缺失时回退项目级（后端 resolveVideoSpec 同优先级）
  const aspectRatio =
    episodeMeta?.videoSpec?.aspectRatio ?? novelQuery.data?.videoSpec?.aspectRatio ?? '9:16'
  const assets = useMemo(() => assetsQuery.data?.assets ?? [], [assetsQuery.data])
  const characters = useMemo(() => charactersQuery.data ?? [], [charactersQuery.data])
  const backends = normalizeBackends(backendsQuery.data)
  const configuredBackends = backends.filter((backend) => backend.configured)
  const keyframeBackends = normalizeKeyframeBackends(keyframeBackendsQuery.data)
  const configuredKeyframeBackends = keyframeBackends.filter((backend) => backend.configured)
  const rawShots = useMemo(() => {
    const payload = shotsQuery.data as unknown
    if (Array.isArray(payload)) return payload
    if (payload && typeof payload === 'object' && Array.isArray((payload as { shots?: unknown[] }).shots)) {
      return (payload as { shots: unknown[] }).shots
    }
    return []
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shots` here is a payload property, not the state variable
  }, [shotsQuery.data])
  const stateCharacterIds = useMemo(
    () =>
      new Set(
        (statesQuery.data?.items ?? [])
          .map((item) => item.characterId)
          .filter((item): item is string => Boolean(item))
      ),
    [statesQuery.data]
  )
  const loadContext = useMemo(
    () => ({
      novelId: id,
      episodeId: eid,
      episodeNo,
      assets,
      characters,
      stateCharacterIds,
    }),
    [assets, characters, eid, episodeNo, id, stateCharacterIds]
  )
  const normalizedShots = useMemo(
    () => normalizeShots(rawShots, loadContext),
    [loadContext, rawShots]
  )
  const quality = useMemo(
    () => buildQuality(shots, loadContext, targetSeconds),
    [loadContext, shots, targetSeconds]
  )
  const filteredShots = useMemo(
    () => filterShots(shots, filter, quality),
    [filter, quality, shots]
  )
  const selectedShot = shots.find((shot) => shot.id === selectedId) ?? null
  const activeBackend = configuredBackends.find((backend) => backend.id === backendId)

  useEffect(() => {
    setShots(normalizedShots)
  }, [normalizedShots])

  useEffect(() => {
    if (episodeMeta?.videoBackend && configuredBackends.some((backend) => backend.id === episodeMeta.videoBackend)) {
      setBackendId(episodeMeta.videoBackend)
      return
    }
    setBackendId((current) =>
      configuredBackends.some((backend) => backend.id === current)
        ? current
        : configuredBackends[0]?.id ?? ''
    )
    // episodeMeta is intentionally read only when the episode or backend list changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendsQuery.data, episode?.id])

  useEffect(() => {
    if (
      episodeMeta?.keyframeProvider &&
      configuredKeyframeBackends.some((backend) => backend.id === episodeMeta.keyframeProvider)
    ) {
      setKeyframeProvider(episodeMeta.keyframeProvider)
      return
    }
    setKeyframeProvider((current) =>
      configuredKeyframeBackends.some((backend) => backend.id === current)
        ? current
        : configuredKeyframeBackends[0]?.id ?? ''
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyframeBackendsQuery.data, episode?.id])

  useEffect(() => {
    if (shots.length && (!selectedId || !shots.some((shot) => shot.id === selectedId))) {
      setSelectedId(shots[0].id)
    }
    setSelectedIds((current) => {
      const valid = new Set([...current].filter((shotId) => shots.some((shot) => shot.id === shotId)))
      return valid.size === current.size ? current : valid
    })
  }, [selectedId, shots])

  const refreshShots = async () => {
    await queryClient.invalidateQueries({ queryKey: ['novel-shots', id, eid] })
  }

  useEffect(() => {
    if (!activeJobs.length) return
    let disposed = false

    const poll = async () => {
      const settled: { jobId: string; status: string; errorMessage?: string | null }[] = []
      for (const job of activeJobs) {
        try {
          const snapshot = await request<JobSnapshot>(`/video/jobs/${job.id}`)
          const status = snapshot?.status ?? ''
          if (TERMINAL_JOB_STATUSES.has(status)) {
            settled.push({ jobId: job.id, status, errorMessage: snapshot?.errorMessage })
          }
        } catch {
          // 任务已被清理或查询失败：停止轮询该任务，避免无限请求
          settled.push({ jobId: job.id, status: 'unknown' })
        }
      }
      if (disposed || !settled.length) return
      const settledIds = new Set(settled.map((item) => item.jobId))
      setActiveJobs((current) => current.filter((job) => !settledIds.has(job.id)))
      const failed = settled.find((item) => item.status === 'failed')
      const canceled = settled.find((item) => item.status === 'canceled')
      if (failed) {
        showToast(failed.errorMessage || t('生成失败', 'Generation failed'), 'error')
      } else if (canceled) {
        showToast(t('生成已取消', 'Generation canceled'), 'info')
      } else {
        showToast(t('生成完成', 'Generation finished'), 'success')
      }
      await refreshShots()
    }

    void poll()
    const timer = window.setInterval(() => void poll(), JOB_POLL_INTERVAL_MS)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
    // 只按任务集合重跑；refreshShots/t 每次渲染都会重建，闭包内使用最新值即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJobs])

  const trackJob = (jobId: string | undefined, shotIds: string[]) => {
    if (!jobId) return
    setActiveJobs((current) =>
      current.some((job) => job.id === jobId) ? current : [...current, { id: jobId, shotIds }]
    )
  }

  const runAction = async (key: string, action: () => Promise<string>) => {
    setBusyAction(key)
    try {
      const message = await action()
      showToast(message, 'success')
    } catch (error) {
      showToast((error as Error).message, 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const saveShot = async (shotId: string, patch: StoryboardShotPatch) => {
    const shot = shots.find((item) => item.id === shotId)
    if (!shot) return
    const { references, referenceImages, prompts, ...content } = patch
    setSaveState('saving')
    try {
      const tasks: Promise<unknown>[] = []
      if (Object.keys(content).length) {
        tasks.push(api.updateShot(id, eid, shotId, content as Record<string, unknown>))
      }
      if (references || referenceImages) {
        const refs =
          references ??
          (referenceImages ?? []).map((url) => ({
            url,
            role: 'other' as const,
            name: url.split('/').pop() || url,
            primary: false,
            source: 'manual' as const,
          }))
        tasks.push(
          api.setEpisodeShotRefs(
            id,
            eid,
            shot.index,
            refs.map((reference) => reference.url),
            refs as unknown as Record<string, unknown>[]
          )
        )
      }
      if (prompts) {
        tasks.push(
          api.updateShotPrompts(id, eid, shotId, {
            ...prompts,
            source: prompts.source === 'manual' ? 'manual' : 'auto',
          })
        )
      }
      await Promise.all(tasks)
      setShots((current) =>
        recomputeTimeline(
          current.map((item) => (item.id === shotId ? { ...item, ...patch } : item))
        )
      )
      setSaveState('saved')
    } catch (error) {
      setSaveState('error')
      showToast((error as Error).message, 'error')
      throw error
    }
  }

  const toggleLock = async (shotIds: string[]) => {
    const targets = shots.filter((shot) => shotIds.includes(shot.id))
    if (!targets.length) return
    const nextLocked = targets.some((shot) => !shot.locked)
    setBusyAction('lock')
    try {
      await Promise.all(
        targets.map((shot) => api.updateShot(id, eid, shot.id, { locked: nextLocked }))
      )
      setShots((current) =>
        current.map((shot) => (shotIds.includes(shot.id) ? { ...shot, locked: nextLocked } : shot))
      )
      showToast(
        nextLocked ? t('已锁定所选镜头', 'Selected shots locked') : t('已解锁所选镜头', 'Selected shots unlocked'),
        'success'
      )
    } catch (error) {
      showToast((error as Error).message, 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const requestGenerate = (shotId: string) => {
    const shot = shots.find((item) => item.id === shotId)
    if (!shot || shot.locked || shot.status === 'generating') return
    if (!activeBackend) {
      showToast(t('请先选择可用视频后端', 'Choose an available video backend'), 'error')
      return
    }
    setConfirmAction({ kind: 'generate-one', shotId })
  }

  const requestGenerateMissing = () => {
    if (!activeBackend) {
      showToast(t('请先选择可用视频后端', 'Choose an available video backend'), 'error')
      return
    }
    const ids = shots
      .filter((shot) => shot.status !== 'completed' && !shot.locked && shot.status !== 'generating')
      .map((shot) => shot.id)
    if (!ids.length) {
      showToast(t('没有需要生成的未锁定分镜', 'No unlocked shots need generation'), 'info')
      return
    }
    setConfirmAction({ kind: 'generate-batch', shotIds: ids })
  }

  const executeConfirm = async () => {
    if (!confirmAction) return
    const action = confirmAction
    setConfirmAction(null)
    setBusyAction('confirm')
    try {
      if (action.kind === 'generate-one') {
        const result = await api.generateShot(id, eid, action.shotId, {
          backend: backendId,
          aspectRatio,
          usePrevFrame: Boolean(
            shots.find((shot) => shot.id === action.shotId)?.continuity?.carryLastFrame
          ),
        })
        trackJob(result.jobId, [action.shotId])
        setShots((current) =>
          current.map((shot) =>
            shot.id === action.shotId ? { ...shot, status: 'generating' } : shot
          )
        )
        showToast(t('单镜生成任务已提交', 'Shot generation queued'), 'success')
      } else if (action.kind === 'generate-batch') {
        const result = await api.generateShotBatch(id, eid, {
          backend: backendId,
          shotIds: action.shotIds,
          onlyMissing: false,
        })
        trackJob(result.jobId, result.shotIds ?? action.shotIds)
        setShots((current) =>
          current.map((shot) =>
            action.shotIds.includes(shot.id) ? { ...shot, status: 'generating' } : shot
          )
        )
        showToast(
          t(`已提交 ${action.shotIds.length} 镜批量生成`, `${action.shotIds.length} shots queued`),
          'success'
        )
      } else {
        await Promise.all(action.shotIds.map((shotId) => api.deleteShot(id, eid, shotId)))
        setShots((current) => recomputeTimeline(current.filter((shot) => !action.shotIds.includes(shot.id))))
        setSelectedIds(new Set())
        showToast(t(`已删除 ${action.shotIds.length} 镜`, `${action.shotIds.length} shots deleted`), 'success')
      }
    } catch (error) {
      showToast((error as Error).message, 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const splitShot = async (shotId: string) => {
    await runAction('split', async () => {
      await api.splitShot(id, eid, shotId)
      await refreshShots()
      return t('镜头已拆分', 'Shot split')
    })
  }

  const mergeSelected = async () => {
    const chosen = shots.filter((shot) => selectedIds.has(shot.id))
    if (chosen.length !== 2) {
      showToast(t('请选择相邻的两个镜头再合并', 'Select two adjacent shots to merge'), 'error')
      return
    }
    const firstIndex = shots.findIndex((shot) => shot.id === chosen[0].id)
    const adjacent = shots[firstIndex + 1]?.id === chosen[1].id
    if (!adjacent) {
      showToast(t('只能合并相邻镜头', 'Only adjacent shots can be merged'), 'error')
      return
    }
    await runAction('merge', async () => {
      await api.mergeShot(id, eid, chosen[0].id, chosen[1].id)
      setSelectedIds(new Set())
      await refreshShots()
      return t('镜头已合并', 'Shots merged')
    })
  }

  const reorder = async (draggedId: string, targetId: string) => {
    const from = shots.findIndex((shot) => shot.id === draggedId)
    const to = shots.findIndex((shot) => shot.id === targetId)
    if (from < 0 || to < 0 || from === to) return
    const previous = shots
    const next = [...shots]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    const ordered = recomputeTimeline(next)
    setShots(ordered)
    try {
      await api.reorderShots(id, eid, ordered.map((shot) => shot.id))
    } catch (error) {
      setShots(previous)
      showToast((error as Error).message, 'error')
    }
  }

  const moveShot = (shotId: string, direction: -1 | 1) => {
    const index = shots.findIndex((shot) => shot.id === shotId)
    const target = shots[index + direction]
    if (target) void reorder(shotId, target.id)
  }

  const changeKeyframeProvider = async (nextProvider: string) => {
    const previous = keyframeProvider
    setKeyframeProvider(nextProvider)
    try {
      await api.setEpisodeKeyframeProvider(id, eid, nextProvider)
      showToast(t('本集首帧生成方式已更新', 'Episode keyframe provider updated'), 'success')
    } catch (error) {
      setKeyframeProvider(previous)
      showToast((error as Error).message, 'error')
    }
  }

  const generateKeyframesAction = async () => {
    if (!keyframeProvider) {
      showToast(t('请先选择首帧生成方式', 'Choose a keyframe provider'), 'error')
      return
    }
    await runAction('keyframes', async () => {
      const result = await api.generateKeyframes(id, eid, {
        provider: keyframeProvider,
        onlyMissing: true,
      })
      await refreshShots()
      return t(
        `首帧生成：${result.generated} 成功 / ${result.failed} 失败 / ${result.skipped} 跳过`,
        `Keyframes: ${result.generated} generated / ${result.failed} failed / ${result.skipped} skipped`
      )
    })
  }

  const changeBackend = async (nextBackend: string) => {
    const previous = backendId
    setBackendId(nextBackend)
    try {
      await api.setEpisodeVideoBackend(id, eid, { backend: nextBackend })
      showToast(t('本集视频后端已更新', 'Episode video backend updated'), 'success')
    } catch (error) {
      setBackendId(previous)
      showToast((error as Error).message, 'error')
    }
  }

  const compileShot = async (shotId: string) => {
    setCompilingShot(shotId)
    try {
      await api.compileShotPrompts(id, eid, { shotIds: [shotId], force: true })
      await refreshShots()
      showToast(t('镜头提示词已重编译', 'Shot prompts recompiled'), 'success')
    } catch (error) {
      showToast((error as Error).message, 'error')
      throw error
    } finally {
      setCompilingShot(null)
    }
  }

  const criticalLoading = novelQuery.isLoading || episodesQuery.isLoading || shotsQuery.isLoading
  const criticalError = novelQuery.error ?? episodesQuery.error ?? shotsQuery.error
  const filteredLabel =
    filter === 'all'
      ? t('全部分镜', 'All shots')
      : t('筛选结果', 'Filtered results')

  if (criticalLoading) {
    return <div className="dr-page dr-sb-page"><LoadingState label={t('正在加载分镜工作台…', 'Loading storyboard workspace…')} /></div>
  }

  if (criticalError && !shots.length) {
    return (
      <div className="dr-page dr-sb-page">
        <div className="dr-card dr-state dr-sb-error-state">
          <Icon name="alert" size={24} />
          <h1>{t('分镜工作台加载失败', 'Failed to load storyboard workspace')}</h1>
          <p>{(criticalError as Error).message}</p>
          <button
            className="dr-btn"
            type="button"
            onClick={() => {
              void novelQuery.refetch()
              void episodesQuery.refetch()
              void shotsQuery.refetch()
            }}
          >
            {t('重试', 'Retry')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="dr-page dr-sb-page">
      <StoryboardHeader
        novelId={id}
        novelTitle={novelQuery.data?.title ?? id}
        episodeNo={episodeNo}
        episodeTitle={episodeMeta?.title ?? eid}
        aspectRatio={aspectRatio}
        targetSeconds={targetSeconds}
        shotCount={quality.shotCount}
        totalSeconds={quality.totalSeconds}
        view={view}
        onViewChange={setView}
        saveState={saveState}
        backends={backends}
        backendId={backendId}
        onBackendChange={(next) => void changeBackend(next)}
        keyframeBackends={configuredKeyframeBackends}
        keyframeProvider={keyframeProvider}
        onKeyframeProviderChange={(next) => void changeKeyframeProvider(next)}
        onGenerateKeyframes={() => void generateKeyframesAction()}
        busy={Boolean(busyAction)}
        onValidate={() =>
          void runAction('validate', async () => {
            const result = await api.validateShots(id, eid, { repair: true })
            await refreshShots()
            return result.valid
              ? t('分镜校验通过', 'Storyboard validation passed')
              : t('已修复可自动处理的问题，请查看质量条', 'Automatic repairs applied; review quality')
          })
        }
        onResolveRefs={() =>
          void runAction('refs', async () => {
            const result = await api.resolveShotRefs(id, eid)
            await refreshShots()
            return t(
              `已解析 ${result.touched} 镜，新增 ${result.added} 张参考图${result.missing.length ? `，${result.missing.length} 镜仍缺失` : ''}`,
              `Resolved ${result.touched} shots, added ${result.added} references${result.missing.length ? `, ${result.missing.length} still missing` : ''}`
            )
          })
        }
        onCompilePrompts={() =>
          void runAction('compile', async () => {
            const result = await api.compileShotPrompts(id, eid, { force: false })
            await refreshShots()
            return t(`已编译 ${result.compiled} 镜提示词`, `Compiled ${result.compiled} shot prompts`)
          })
        }
        onAddShot={() =>
          void runAction('add', async () => {
            await api.addShot(id, eid, { afterShotId: selectedId, duration: 7.5 })
            await refreshShots()
            return t('已新增空白镜头', 'Blank shot added')
          })
        }
        onGenerateMissing={requestGenerateMissing}
      />

      {criticalError ? (
        <div className="dr-sb-error-banner" role="alert">
          <Icon name="alert" size={15} />
          <span>{t('刷新失败，正在显示上次数据。', 'Refresh failed; showing the last loaded data.')}</span>
          <button type="button" onClick={() => void shotsQuery.refetch()}>{t('重试', 'Retry')}</button>
        </div>
      ) : null}

      <StoryboardQualityBar quality={quality} activeFilter={filter} onFilter={setFilter} />

      <div className={`dr-sb-content ${inspectorOpen ? 'has-inspector' : ''}`}>
        <main className={`dr-sb-main-view is-${compact ? 'cards' : view}`}>
          <div className="dr-sb-list-toolbar">
            <div>
              <h2>{filteredLabel}</h2>
              <span>{filteredShots.length} / {shots.length}</span>
            </div>
            <label className="dr-sb-select-all">
              <input
                type="checkbox"
                checked={Boolean(shots.length) && selectedIds.size === shots.length}
                onChange={(event) =>
                  setSelectedIds(event.target.checked ? new Set(shots.map((shot) => shot.id)) : new Set())
                }
              />
              {t('全选', 'Select all')}
            </label>
          </div>

          {!shots.length ? (
            <div className="dr-card dr-state dr-sb-empty">
              <Icon name="film" size={26} />
              <h2>{t('该集还没有分镜', 'This episode has no shots yet')}</h2>
              <p>{t('先生成剧本，或在工作台新增第一个镜头。', 'Generate the script or add the first shot here.')}</p>
              <button
                className="dr-btn dr-btn-primary"
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void runAction('add-empty', async () => {
                    await api.addShot(id, eid, { duration: 7.5 })
                    await refreshShots()
                    return t('已新增第一个镜头', 'First shot added')
                  })
                }
              >
                <Icon name="plus" size={15} />
                {t('新增镜头', 'Add shot')}
              </button>
            </div>
          ) : filteredShots.length === 0 ? (
            <div className="dr-card dr-state dr-sb-empty">
              <Icon name="check" size={24} />
              <h2>{t('此筛选下没有镜头', 'No shots match this filter')}</h2>
              <p>{filter === 'count' && quality.countOk ? t('镜数已在规范范围内。', 'Shot count is within range.') : t('问题可能已在其他筛选中显示。', 'Check another quality filter.')}</p>
              <button className="dr-btn" type="button" onClick={() => setFilter('all')}>
                {t('显示全部', 'Show all')}
              </button>
            </div>
          ) : compact || view === 'cards' ? (
            <StoryboardCardList
              shots={filteredShots}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelect={setSelectedId}
              onCheckedChange={(shotId, checked) =>
                setSelectedIds((current) => {
                  const next = new Set(current)
                  if (checked) next.add(shotId)
                  else next.delete(shotId)
                  return next
                })
              }
              onOpenInspector={(shotId, tab) => {
                setSelectedId(shotId)
                setInspectorTab(tab ?? 'content')
                setInspectorOpen(true)
              }}
              onSave={saveShot}
              onGenerate={requestGenerate}
              onSplit={(shotId) => void splitShot(shotId)}
              onMove={moveShot}
              onDrop={(dragged, target) => void reorder(dragged, target)}
            />
          ) : (
            <StoryboardTable
              shots={filteredShots}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelect={setSelectedId}
              onCheckedChange={(shotId, checked) =>
                setSelectedIds((current) => {
                  const next = new Set(current)
                  if (checked) next.add(shotId)
                  else next.delete(shotId)
                  return next
                })
              }
              onOpenInspector={(shotId, tab) => {
                setSelectedId(shotId)
                setInspectorTab(tab ?? 'content')
                setInspectorOpen(true)
              }}
              onSave={saveShot}
              onGenerate={requestGenerate}
              onSplit={(shotId) => void splitShot(shotId)}
              onMove={moveShot}
              onDrop={(dragged, target) => void reorder(dragged, target)}
            />
          )}
        </main>

        <ShotInspector
          open={inspectorOpen}
          novelId={id}
          episodeId={eid}
          episodeNo={episodeNo}
          shot={selectedShot}
          initialTab={inspectorTab}
          assets={assets}
          characters={characters}
          states={statesQuery.data}
          backend={activeBackend}
          keyframeProvider={keyframeProvider}
          aspectRatio={aspectRatio}
          compiling={compilingShot === selectedShot?.id}
          onClose={() => setInspectorOpen(false)}
          onSave={(patch) =>
            selectedShot ? saveShot(selectedShot.id, patch) : Promise.resolve()
          }
          onCompile={() => (selectedShot ? compileShot(selectedShot.id) : Promise.resolve())}
          onGenerate={() => (selectedShot ? requestGenerate(selectedShot.id) : undefined)}
          onGenerateKeyframe={() =>
            selectedShot
              ? void runAction('keyframe', async () => {
                  const result = await api.generateKeyframes(id, eid, {
                    provider: keyframeProvider,
                    shotIds: [selectedShot.id],
                  })
                  await refreshShots()
                  const first = result.results[0] as { status?: string; error?: string } | undefined
                  if (first?.status === 'failed') throw new Error(first.error || '首帧生成失败')
                  return t('首帧已生成', 'Keyframe generated')
                })
              : undefined
          }
        />
      </div>

      {selectedIds.size ? (
        <div className="dr-sb-batch-bar" role="region" aria-label={t('批量操作', 'Bulk actions')}>
          <strong>{t(`已选 ${selectedIds.size} 镜`, `${selectedIds.size} selected`)}</strong>
          <button className="dr-btn" type="button" onClick={() => requestGenerateBatchSelected()}>
            <Icon name="play" size={14} />
            {t('批量生成', 'Generate')}
          </button>
          <button className="dr-btn" type="button" disabled={Boolean(busyAction)} onClick={() => void toggleLock([...selectedIds])}>
            <Icon name="shield" size={14} />
            {shots.filter((shot) => selectedIds.has(shot.id)).every((shot) => shot.locked)
              ? t('解锁', 'Unlock')
              : t('锁定', 'Lock')}
          </button>
          <button className="dr-btn" type="button" disabled={selectedIds.size !== 1} onClick={() => void splitShot([...selectedIds][0])}>
            <Icon name="sliders" size={14} />
            {t('拆分', 'Split')}
          </button>
          <button className="dr-btn" type="button" disabled={selectedIds.size !== 2} onClick={() => void mergeSelected()}>
            {t('合并', 'Merge')}
          </button>
          <button
            className="dr-btn dr-btn-danger"
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => setConfirmAction({ kind: 'delete', shotIds: [...selectedIds] })}
          >
            <Icon name="trash" size={14} />
            {t('删除', 'Delete')}
          </button>
          <button className="dr-sb-batch-clear" type="button" onClick={() => setSelectedIds(new Set())}>
            {t('取消选择', 'Clear')}
          </button>
        </div>
      ) : null}

      <Modal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.kind === 'delete'
            ? t('删除所选镜头', 'Delete selected shots')
            : t('确认生成', 'Confirm generation')
        }
        onClose={() => setConfirmAction(null)}
        footer={
          <>
            <button className="dr-btn" type="button" onClick={() => setConfirmAction(null)}>
              {t('取消', 'Cancel')}
            </button>
            <button
              className={confirmAction?.kind === 'delete' ? 'dr-btn dr-btn-danger' : 'dr-btn dr-btn-primary'}
              type="button"
              onClick={() => void executeConfirm()}
            >
              {confirmAction?.kind === 'delete' ? t('确认删除', 'Delete') : t('确认生成', 'Generate')}
            </button>
          </>
        }
      >
        {confirmAction ? (
          <div className="dr-sb-confirm">
            {confirmAction.kind === 'delete' ? (
              <>
                <p>{t(`将删除 ${confirmAction.shotIds.length} 个镜头，删除后无法撤销。`, `This removes ${confirmAction.shotIds.length} shots. This cannot be undone.`)}</p>
                <p className="dr-sb-inline-warning"><Icon name="alert" size={14} />{t('分镜编号和时间轴会立即重排。', 'Shot numbers and timeline will be recalculated.')}</p>
              </>
            ) : (
              <>
                <dl className="dr-sb-compile-summary">
                  <div><dt>{t('后端', 'Backend')}</dt><dd>{activeBackend?.name ?? '-'}</dd></div>
                  <div><dt>{t('镜数', 'Shots')}</dt><dd>{confirmAction.kind === 'generate-one' ? 1 : confirmAction.shotIds.length}</dd></div>
                  <div><dt>{t('画幅', 'Ratio')}</dt><dd>{aspectRatio}</dd></div>
                  <div><dt>{t('总时长', 'Duration')}</dt><dd>{confirmAction.kind === 'generate-one' ? `${shots.find((shot) => shot.id === confirmAction.shotId)?.duration ?? 0}s` : `${shots.filter((shot) => confirmAction.shotIds.includes(shot.id)).reduce((total, shot) => total + shot.duration, 0)}s`}</dd></div>
                </dl>
                <p className="dr-sb-inline-warning">
                  <Icon name="alert" size={14} />
                  {t('生成会产生费用，锁定镜头不会进入批量任务。', 'Generation may incur cost. Locked shots are excluded from batch jobs.')}
                </p>
              </>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  )

  function requestGenerateBatchSelected() {
    const ids = shots
      .filter((shot) => selectedIds.has(shot.id) && !shot.locked && shot.status !== 'generating')
      .map((shot) => shot.id)
    if (!ids.length) {
      showToast(t('所选镜头均已锁定或正在生成', 'Selected shots are locked or already generating'), 'info')
      return
    }
    if (!activeBackend) {
      showToast(t('请先选择可用视频后端', 'Choose an available video backend'), 'error')
      return
    }
    setConfirmAction({ kind: 'generate-batch', shotIds: ids })
  }
}
