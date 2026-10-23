import { Icon } from '../../../components/Icon'
import { useLang } from '../../../lib/i18n'
import type { StoryboardFilter, StoryboardQuality } from './types'

type QualityItemProps = {
  filter: StoryboardFilter
  active: boolean
  tone: 'ok' | 'warn' | 'danger'
  label: string
  detail: string
  onClick: (filter: StoryboardFilter) => void
}

function QualityItem({ filter, active, tone, label, detail, onClick }: QualityItemProps) {
  return (
    <button
      type="button"
      className={`dr-sb-quality-item is-${tone}`}
      aria-pressed={active}
      onClick={() => onClick(filter)}
    >
      <span className="dr-sb-quality-icon" aria-hidden="true">
        <Icon name={tone === 'ok' ? 'check' : 'alert'} size={14} />
      </span>
      <span>
        <strong>{label}</strong>
        <small>{detail}</small>
      </span>
    </button>
  )
}

export function StoryboardQualityBar({
  quality,
  activeFilter,
  onFilter,
}: {
  quality: StoryboardQuality
  activeFilter: StoryboardFilter
  onFilter: (filter: StoryboardFilter) => void
}) {
  const { t } = useLang()
  const countTone = quality.countOk ? 'ok' : 'danger'
  const durationTone = quality.durationOk && quality.totalOk ? 'ok' : 'warn'
  const refTone = quality.missingRefs.length ? 'warn' : 'ok'
  const stateTone = quality.missingStates.length ? 'danger' : 'ok'
  const promptTone = quality.promptIncomplete.length ? 'warn' : 'ok'
  const generatedTone = quality.failed ? 'danger' : quality.generated === quality.shotCount ? 'ok' : 'warn'

  return (
    <section className="dr-sb-quality" aria-label={t('分镜质量', 'Storyboard quality')}>
      <QualityItem
        filter="count"
        active={activeFilter === 'count'}
        tone={countTone}
        label={t('镜数', 'Shot count')}
        detail={`${quality.shotCount} / 8–15`}
        onClick={onFilter}
      />
      <QualityItem
        filter="duration"
        active={activeFilter === 'duration'}
        tone={durationTone}
        label={t('时长', 'Duration')}
        detail={`${quality.totalSeconds}s / 85–95 · 6–12s`}
        onClick={onFilter}
      />
      <QualityItem
        filter="references"
        active={activeFilter === 'references'}
        tone={refTone}
        label={t('本集参考图', 'Episode refs')}
        detail={
          quality.missingRefs.length
            ? t(`${quality.missingRefs.length} 镜缺失`, `${quality.missingRefs.length} missing`)
            : t('全部就绪', 'All ready')
        }
        onClick={onFilter}
      />
      <QualityItem
        filter="states"
        active={activeFilter === 'states'}
        tone={stateTone}
        label={t('角色形象', 'Character states')}
        detail={
          quality.missingStates.length
            ? t(`${quality.missingStates.length} 位缺失`, `${quality.missingStates.length} missing`)
            : t('本集齐全', 'Episode ready')
        }
        onClick={onFilter}
      />
      <QualityItem
        filter="prompts"
        active={activeFilter === 'prompts'}
        tone={promptTone}
        label={t('提示词', 'Prompts')}
        detail={
          quality.promptIncomplete.length
            ? t(`${quality.promptIncomplete.length} 镜待编译`, `${quality.promptIncomplete.length} pending`)
            : t('3/3 完整', '3/3 ready')
        }
        onClick={onFilter}
      />
      <QualityItem
        filter="generated"
        active={activeFilter === 'generated'}
        tone={generatedTone}
        label={t('生成进度', 'Generation')}
        detail={t(
          `${quality.generated}/${quality.shotCount} 完成 · ${quality.failed} 失败`,
          `${quality.generated}/${quality.shotCount} done · ${quality.failed} failed`
        )}
        onClick={onFilter}
      />
      {activeFilter !== 'all' ? (
        <button className="dr-sb-quality-clear" type="button" onClick={() => onFilter('all')}>
          {t('显示全部', 'Show all')}
        </button>
      ) : null}
    </section>
  )
}
