import { useState } from 'react'
import { Icon } from '../../../../components/Icon'
import { useLang } from '../../../../lib/i18n'
import { showToast } from '../../../../lib/toast'
import { PromptDiff } from '../PromptDiff'
import type { StoryboardPrompts, StoryboardShot, StoryboardShotPatch } from '../types'

type PromptVariant = 'seedance25' | 'seedance20' | 'negative'

const VARIANT_LABELS: Record<PromptVariant, { zh: string; en: string }> = {
  seedance25: { zh: 'Seedance 2.5', en: 'Seedance 2.5' },
  seedance20: { zh: 'Seedance 2.0', en: 'Seedance 2.0' },
  negative: { zh: '通用负面', en: 'Negative' },
}

export function PromptsTab({
  shot,
  onChange,
  onCompile,
  compiling,
}: {
  shot: StoryboardShot
  onChange: (patch: StoryboardShotPatch) => void
  onCompile: () => Promise<void>
  compiling: boolean
}) {
  const { t } = useLang()
  const [variant, setVariant] = useState<PromptVariant>('seedance25')
  const [baseline, setBaseline] = useState<StoryboardPrompts>(shot.prompts)
  const value = shot.prompts[variant]

  const updatePrompts = (patch: Partial<StoryboardPrompts>) => {
    onChange({ prompts: { ...shot.prompts, ...patch } })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      showToast(t('提示词已复制', 'Prompt copied'), 'success')
    } catch {
      showToast(t('无法访问剪贴板', 'Clipboard unavailable'), 'error')
    }
  }

  const recompile = async () => {
    setBaseline(shot.prompts)
    await onCompile()
  }

  return (
    <div className="dr-sb-form">
      <div className="dr-sb-prompt-toolbar">
        <div className="dr-sb-segmented" role="tablist" aria-label={t('提示词版本', 'Prompt variants')}>
          {(Object.keys(VARIANT_LABELS) as PromptVariant[]).map((item) => (
            <button
              type="button"
              role="tab"
              aria-selected={variant === item}
              className={variant === item ? 'is-active' : ''}
              key={item}
              onClick={() => setVariant(item)}
            >
              {t(VARIANT_LABELS[item].zh, VARIANT_LABELS[item].en)}
            </button>
          ))}
        </div>
        <span className="dr-sb-char-count">{value.length} {t('字', 'chars')}</span>
      </div>

      <div className="dr-sb-source-switch" role="group" aria-label={t('提示词来源', 'Prompt source')}>
        <button
          type="button"
          aria-pressed={shot.prompts.source === 'auto'}
          onClick={() => updatePrompts({ source: 'auto' })}
        >
          {t('自动编译', 'Automatic')}
        </button>
        <button
          type="button"
          aria-pressed={shot.prompts.source === 'manual'}
          onClick={() => updatePrompts({ source: 'manual' })}
        >
          {t('手动覆盖', 'Manual override')}
        </button>
      </div>

      <label className="dr-field dr-sb-field-wide">
        <span className="dr-label">
          {t(`${VARIANT_LABELS[variant].zh} 正向提示词`, `${VARIANT_LABELS[variant].en} prompt`)}
        </span>
        <textarea
          className="dr-input dr-sb-prompt-textarea"
          rows={10}
          value={value}
          onChange={(event) =>
            updatePrompts({
              [variant]: event.target.value,
              source: 'manual',
            })
          }
        />
      </label>

      <div className="dr-sb-prompt-actions">
        <button className="dr-btn" type="button" onClick={copy} disabled={!value}>
          <Icon name="download" size={14} />
          {t('复制', 'Copy')}
        </button>
        <button className="dr-btn" type="button" onClick={recompile} disabled={compiling}>
          <Icon name="refresh" size={14} />
          {compiling ? t('重编译中…', 'Recompiling…') : t('重新编译', 'Recompile')}
        </button>
      </div>

      <section className="dr-sb-inspector-section">
        <div className="dr-sb-inspector-section-head">
          <div>
            <h3>{t('与自动版本差异', 'Diff against automatic')}</h3>
            <p>{t('手动修改会保留，批量编译不会覆盖。', 'Manual edits are preserved by batch compilation.')}</p>
          </div>
        </div>
        <PromptDiff before={baseline[variant]} after={value} />
      </section>

      <section className="dr-sb-inspector-section">
        <h3>{t('编译输入摘要', 'Compile inputs')}</h3>
        <dl className="dr-sb-compile-summary">
          <div><dt>{t('来源', 'Source')}</dt><dd>{shot.prompts.source === 'manual' ? t('手动覆盖', 'Manual') : t('自动编译', 'Automatic')}</dd></div>
          <div><dt>{t('参考图', 'References')}</dt><dd>{shot.references.length}</dd></div>
          <div><dt>{t('人物', 'Characters')}</dt><dd>{shot.characters.length}</dd></div>
          <div><dt>{t('最近编译', 'Compiled')}</dt><dd>{shot.prompts.compiledAt ? new Date(shot.prompts.compiledAt).toLocaleString() : t('尚无记录', 'Not yet')}</dd></div>
        </dl>
      </section>
    </div>
  )
}
