import { AuthVideo } from '../../../../components/AuthVideo'
import { Icon } from '../../../../components/Icon'
import { useLang } from '../../../../lib/i18n'
import { ShotVersionList } from '../ShotVersionList'
import { statusLabel } from '../storyboardModel'
import type { StoryboardShot, StoryboardShotPatch, VideoBackend } from '../types'

export function GenerateTab({
  novelId,
  episodeId,
  shot,
  backend,
  aspectRatio,
  onChange,
  onGenerate,
}: {
  novelId: string
  episodeId: string
  shot: StoryboardShot
  backend?: VideoBackend
  aspectRatio: string
  onChange: (patch: StoryboardShotPatch) => void
  onGenerate: () => void
}) {
  const { t } = useLang()
  const disabled = !backend?.configured || shot.locked || shot.status === 'generating'

  return (
    <div className="dr-sb-form">
      <section className="dr-sb-inspector-section">
        <div className="dr-sb-inspector-section-head">
          <div>
            <h3>{t('当前视频', 'Current video')}</h3>
            <p>
              {statusLabel(shot.status, t)}
              {shot.progress ? ` · ${shot.progress}%` : ''}
            </p>
          </div>
          <span className={`dr-sb-status is-${shot.status}`}>
            <Icon name={shot.status === 'completed' ? 'check' : shot.status === 'failed' ? 'alert' : 'film'} size={12} />
            {statusLabel(shot.status, t)}
          </span>
        </div>
        {shot.videoUrl ? (
          <div className="dr-sb-video-preview">
            <AuthVideo src={shot.videoUrl} />
          </div>
        ) : (
          <div className="dr-sb-video-empty">
            <Icon name="film" size={24} />
            <strong>{t('尚未生成视频', 'No video yet')}</strong>
            <p>{t('编译提示词并解析本集参考图后生成。', 'Compile prompts and resolve episode references before generating.')}</p>
          </div>
        )}
      </section>

      <section className="dr-sb-inspector-section">
        <div className="dr-sb-generation-spec">
          <div>
            <span>{t('后端', 'Backend')}</span>
            <strong>{backend?.name ?? t('未配置', 'Not configured')}</strong>
          </div>
          <div>
            <span>{t('比例', 'Ratio')}</span>
            <strong>{aspectRatio}</strong>
          </div>
          <div>
            <span>{t('时长', 'Duration')}</span>
            <strong>{shot.duration}s</strong>
          </div>
          <div>
            <span>{t('主参考', 'Primary ref')}</span>
            <strong>{shot.references.find((reference) => reference.primary)?.name ?? t('未设置', 'Not set')}</strong>
          </div>
        </div>
        <label className="dr-sb-check">
          <input
            type="checkbox"
            checked={Boolean(shot.continuity?.carryLastFrame)}
            onChange={(event) =>
              onChange({
                continuity: {
                  ...shot.continuity,
                  carryLastFrame: event.target.checked,
                },
              })
            }
          />
          <span>
            <strong>{t('沿用上一镜尾帧', 'Carry previous last frame')}</strong>
            <small>{t('适合长镜头和动作连续段。', 'Useful for long takes and continuous action.')}</small>
          </span>
        </label>
        {!backend?.configured ? (
          <p className="dr-sb-inline-warning" role="status">
            <Icon name="alert" size={14} />
            {t('当前没有可用视频后端，生成按钮已禁用。', 'No video backend is configured, so generation is disabled.')}
          </p>
        ) : null}
        <button className="dr-btn dr-btn-primary dr-sb-generate-wide" type="button" disabled={disabled} onClick={onGenerate}>
          <Icon name="play" size={15} />
          {shot.status === 'completed' ? t('重新生成镜头', 'Regenerate shot') : t('生成镜头', 'Generate shot')}
        </button>
      </section>

      {shot.lastGeneration ? (
        <section className="dr-sb-inspector-section">
          <h3>{t('最近一次生成', 'Last generation')}</h3>
          <dl className="dr-sb-compile-summary">
            <div><dt>{t('模型', 'Model')}</dt><dd>{shot.lastGeneration.model}</dd></div>
            <div><dt>{t('后端', 'Provider')}</dt><dd>{shot.lastGeneration.provider}</dd></div>
            <div><dt>{t('时间', 'Time')}</dt><dd>{new Date(shot.lastGeneration.at).toLocaleString()}</dd></div>
            <div><dt>{t('参考图', 'References')}</dt><dd>{shot.lastGeneration.referenceUrls?.length ?? 0}</dd></div>
          </dl>
          {shot.lastGeneration.error ? (
            <p className="dr-sb-inline-error" role="alert">{shot.lastGeneration.error}</p>
          ) : null}
        </section>
      ) : null}

      <ShotVersionList novelId={novelId} episodeId={episodeId} shot={shot} />
    </div>
  )
}
