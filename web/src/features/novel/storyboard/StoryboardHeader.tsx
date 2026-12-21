import { Link } from 'react-router-dom'
import { Icon } from '../../../components/Icon'
import { useLang } from '../../../lib/i18n'
import type { ShotSaveState } from './useShotDraft'
import type { KeyframeBackend, StoryboardView, VideoBackend } from './types'

type StoryboardHeaderProps = {
  novelId: string
  novelTitle: string
  episodeNo: number
  episodeTitle: string
  aspectRatio: string
  targetSeconds: number
  shotCount: number
  totalSeconds: number
  view: StoryboardView
  onViewChange: (view: StoryboardView) => void
  saveState: ShotSaveState
  backends: VideoBackend[]
  backendId: string
  onBackendChange: (backendId: string) => void
  keyframeBackends: KeyframeBackend[]
  keyframeProvider: string
  onKeyframeProviderChange: (provider: string) => void
  onGenerateKeyframes: () => void
  busy: boolean
  onValidate: () => void
  onResolveRefs: () => void
  onCompilePrompts: () => void
  onAddShot: () => void
  onGenerateMissing: () => void
}

function saveLabel(state: ShotSaveState, t: (zh: string, en: string) => string) {
  if (state === 'dirty') return t('待保存', 'Unsaved')
  if (state === 'saving') return t('保存中…', 'Saving…')
  if (state === 'saved') return t('已保存', 'Saved')
  if (state === 'error') return t('保存失败', 'Save failed')
  return t('自动保存已开启', 'Autosave on')
}

export function StoryboardHeader({
  novelId,
  novelTitle,
  episodeNo,
  episodeTitle,
  aspectRatio,
  targetSeconds,
  shotCount,
  totalSeconds,
  view,
  onViewChange,
  saveState,
  backends,
  backendId,
  onBackendChange,
  keyframeBackends,
  keyframeProvider,
  onKeyframeProviderChange,
  onGenerateKeyframes,
  busy,
  onValidate,
  onResolveRefs,
  onCompilePrompts,
  onAddShot,
  onGenerateMissing,
}: StoryboardHeaderProps) {
  const { t } = useLang()
  const configuredBackends = backends.filter((backend) => backend.configured)
  const backendAvailable = configuredBackends.length > 0
  const configuredKeyframeBackends = keyframeBackends.filter((backend) => backend.configured)

  return (
    <header className="dr-sb-header">
      <div className="dr-sb-breadcrumb">
        <Link to={`/novel/${novelId}?tab=episode`}>
          <Icon name="arrow-left" size={14} />
          {t('返回单集', 'Back to episodes')}
        </Link>
        <span aria-hidden="true">/</span>
        <span>{novelTitle}</span>
        <span aria-hidden="true">/</span>
        <span>{t(`第 ${episodeNo} 集`, `Episode ${episodeNo}`)}</span>
      </div>

      <div className="dr-sb-title-row">
        <div className="dr-sb-title">
          <p className="dr-eyebrow">{t('分镜工作台', 'Storyboard workspace')}</p>
          <h1>{episodeTitle || t(`第 ${episodeNo} 集`, `Episode ${episodeNo}`)}</h1>
          <div className="dr-sb-meta" aria-label={t('分镜摘要', 'Storyboard summary')}>
            <span>{t('画幅', 'Ratio')} {aspectRatio}</span>
            <span>{t('目标', 'Target')} {targetSeconds}s</span>
            <span>{t('分镜', 'Shots')} {shotCount}</span>
            <span>{t('总时长', 'Duration')} {totalSeconds}s</span>
            <span
              className={`dr-sb-save is-${saveState}`}
              role="status"
              aria-live="polite"
            >
              <span aria-hidden="true" />
              {saveLabel(saveState, t)}
            </span>
          </div>
        </div>

        <div className="dr-sb-view-toggle" role="group" aria-label={t('视图', 'View')}>
          <button
            type="button"
            aria-pressed={view === 'table'}
            onClick={() => onViewChange('table')}
          >
            {t('表格', 'Table')}
          </button>
          <button
            type="button"
            aria-pressed={view === 'cards'}
            onClick={() => onViewChange('cards')}
          >
            {t('卡片', 'Cards')}
          </button>
        </div>
      </div>

      <div className="dr-sb-actions">
        <button className="dr-btn" type="button" disabled={busy} onClick={onValidate}>
          <Icon name="check" size={15} />
          {t('校验并修复', 'Validate & repair')}
        </button>
        <button className="dr-btn" type="button" disabled={busy} onClick={onResolveRefs}>
          <Icon name="sparkles" size={15} />
          {t('解析本集参考图', 'Resolve references')}
        </button>
        <button className="dr-btn" type="button" disabled={busy} onClick={onCompilePrompts}>
          <Icon name="file-text" size={15} />
          {t('编译提示词', 'Compile prompts')}
        </button>
        <button className="dr-btn" type="button" disabled={busy} onClick={onAddShot}>
          <Icon name="plus" size={15} />
          {t('新增镜头', 'Add shot')}
        </button>

        <label className="dr-sb-backend">
          <span>{t('视频后端', 'Video backend')}</span>
          <select
            className="dr-select"
            value={backendId}
            disabled={!backendAvailable || busy}
            onChange={(event) => onBackendChange(event.target.value)}
          >
            {!backendAvailable ? (
              <option value="">{t('暂无可用后端', 'No backend configured')}</option>
            ) : null}
            {configuredBackends.map((backend) => (
              <option value={backend.id} key={backend.id}>
                {backend.name}
              </option>
            ))}
          </select>
        </label>

        <label className="dr-sb-backend">
          <span>{t('首帧生成', 'Keyframes')}</span>
          <select
            className="dr-select"
            value={keyframeProvider}
            disabled={busy || !configuredKeyframeBackends.length}
            onChange={(event) => onKeyframeProviderChange(event.target.value)}
          >
            {!configuredKeyframeBackends.length ? (
              <option value="">{t('暂无可选方式', 'Not configured')}</option>
            ) : null}
            {configuredKeyframeBackends.map((backend) => (
              <option value={backend.id} key={backend.id}>
                {backend.name}
              </option>
            ))}
          </select>
        </label>

        <button
          className="dr-btn"
          type="button"
          disabled={busy || !configuredKeyframeBackends.length}
          onClick={onGenerateKeyframes}
        >
          <Icon name="sparkles" size={15} />
          {t('生成缺失首帧', 'Generate keyframes')}
        </button>

        <button
          className="dr-btn dr-btn-primary"
          type="button"
          disabled={busy || !backendAvailable}
          onClick={onGenerateMissing}
        >
          <Icon name="play" size={15} />
          {t('生成缺失分镜', 'Generate missing')}
        </button>
      </div>
    </header>
  )
}
