import { useEffect, type DragEvent, type KeyboardEvent } from 'react'
import { AuthImage } from '../../../components/AuthImage'
import { Icon } from '../../../components/Icon'
import { useLang } from '../../../lib/i18n'
import {
  CAMERA_MOVES,
  SHOT_TYPES,
  cameraLabel,
  formatSeconds,
  promptStatus,
  statusLabel,
  typeLabel,
} from './storyboardModel'
import type { ShotSaveState } from './useShotDraft'
import { useShotDraft } from './useShotDraft'
import type {
  StoryboardShot,
  StoryboardShotPatch,
  StoryboardView,
} from './types'

type StoryboardRowProps = {
  shot: StoryboardShot
  view: StoryboardView
  selected: boolean
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  onSelect: () => void
  onOpenInspector: (tab?: 'content' | 'characters' | 'prompts' | 'generate') => void
  onSave: (patch: StoryboardShotPatch) => Promise<void>
  onGenerate: () => void
  onSplit: () => void
  onMove: (direction: -1 | 1) => void
  onDrop: (draggedShotId: string, targetShotId: string) => void
  onSaveStateChange?: (state: ShotSaveState) => void
}

function statusIcon(status: StoryboardShot['status']) {
  if (status === 'completed') return 'check'
  if (status === 'failed') return 'alert'
  if (status === 'generating') return 'refresh'
  return 'film'
}

export function StoryboardRow({
  shot,
  view,
  selected,
  checked,
  onCheckedChange,
  onSelect,
  onOpenInspector,
  onSave,
  onGenerate,
  onSplit,
  onMove,
  onDrop,
  onSaveStateChange,
}: StoryboardRowProps) {
  const { t, lang } = useLang()
  const save = async (patch: StoryboardShotPatch) => {
    await onSave(patch)
  }
  const { draft, update, saveState } = useShotDraft(shot, save)

  useEffect(() => {
    if (saveState !== 'idle') onSaveStateChange?.(saveState)
  }, [onSaveStateChange, saveState])

  const updateField = (patch: StoryboardShotPatch) => {
    update(patch)
    onSelect()
  }
  const handleDragStart = (event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', shot.id)
  }
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    const dragged = event.dataTransfer.getData('text/plain')
    if (dragged && dragged !== shot.id) onDrop(dragged, shot.id)
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter') {
      event.preventDefault()
      onOpenInspector()
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const selector = '[data-shot-row]'
      const rows = Array.from(document.querySelectorAll<HTMLElement>(selector))
      const current = rows.indexOf(event.currentTarget)
      const target = rows[current + (event.key === 'ArrowUp' ? -1 : 1)]
      target?.focus()
    }
  }

  const selection = (
    <input
      type="checkbox"
      className="dr-sb-checkbox"
      checked={checked}
      aria-label={t(`选择第 ${shot.index} 镜`, `Select shot ${shot.index}`)}
      onChange={(event) => onCheckedChange(event.target.checked)}
      onClick={(event) => event.stopPropagation()}
    />
  )
  const dragHandle = (
    <button
      className="dr-sb-drag"
      type="button"
      draggable
      aria-label={t(`拖动第 ${shot.index} 镜排序`, `Drag shot ${shot.index}`)}
      onDragStart={handleDragStart}
    >
      <Icon name="more" size={14} />
    </button>
  )
  const status = (
    <span className={`dr-sb-status is-${draft.status}`}>
      <Icon name={statusIcon(draft.status)} size={12} />
      {statusLabel(draft.status, t)}
    </span>
  )

  const commonActions = (
    <div className="dr-sb-row-actions">
      <button
        className="dr-sb-mini-btn"
        type="button"
        disabled={draft.locked || draft.status === 'generating'}
        onClick={(event) => {
          event.stopPropagation()
          onGenerate()
        }}
      >
        <Icon name="play" size={13} />
        {draft.status === 'completed' ? t('重生成', 'Regenerate') : t('生成', 'Generate')}
      </button>
      <button
        className="dr-sb-icon-action"
        type="button"
        aria-label={t(`拆分第 ${draft.index} 镜`, `Split shot ${draft.index}`)}
        onClick={(event) => {
          event.stopPropagation()
          onSplit()
        }}
      >
        <Icon name="sliders" size={14} />
      </button>
      <button
        className="dr-sb-icon-action"
        type="button"
        aria-label={t(`打开第 ${draft.index} 镜检查器`, `Open shot ${draft.index} inspector`)}
        onClick={(event) => {
          event.stopPropagation()
          onOpenInspector()
        }}
      >
        <Icon name="arrow-right" size={14} />
      </button>
    </div>
  )

  if (view === 'cards') {
    return (
      <article
        className={`dr-sb-card ${selected ? 'is-selected' : ''}`}
        data-shot-row
        tabIndex={0}
        aria-label={t(`第 ${draft.index} 镜`, `Shot ${draft.index}`)}
        onClick={onSelect}
        onKeyDown={handleKeyDown}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
        <div className="dr-sb-card-head">
          <div>
            {selection}
            {dragHandle}
            <strong>S{String(draft.index).padStart(2, '0')}</strong>
            <span>{formatSeconds(draft.startSeconds)}–{formatSeconds(draft.endSeconds)}</span>
          </div>
          {status}
        </div>
        <div className="dr-sb-card-media">
          {draft.referenceImages[0] ? (
            <AuthImage src={draft.referenceImages[0]} alt={t('分镜参考图', 'Shot reference')} />
          ) : (
            <span>{t('暂无参考图', 'No reference')}</span>
          )}
        </div>
        <p className="dr-sb-card-description">
          {draft.description || t('待填写画面内容', 'Add a visual description')}
        </p>
        <div className="dr-sb-card-meta">
          <span>{typeLabel(draft.shotType, lang)}</span>
          <span>{cameraLabel(draft.cameraMovement, lang)}</span>
          <span>{draft.duration}s</span>
          {draft.locked ? <span>{t('已锁定', 'Locked')}</span> : null}
        </div>
        <div className="dr-sb-card-people">
          {draft.characters.length
            ? draft.characters.map((character) => character.name).join('、')
            : t('空镜', 'No characters')}
        </div>
        {commonActions}
      </article>
    )
  }

  return (
    <tr
      className={`dr-sb-row ${selected ? 'is-selected' : ''}`}
      data-shot-row
      tabIndex={0}
      aria-label={t(`第 ${draft.index} 镜`, `Shot ${draft.index}`)}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
    >
      <td className="dr-sb-col-select">
        <div className="dr-sb-shot-select">
          {selection}
          {dragHandle}
        </div>
      </td>
      <td className="dr-sb-col-index">
        <strong>S{String(draft.index).padStart(2, '0')}</strong>
        {draft.locked ? <span className="dr-sb-lock">{t('锁定', 'Locked')}</span> : null}
      </td>
      <td className="dr-sb-col-time">
        <span className="dr-sb-mono">
          {formatSeconds(draft.startSeconds)}–{formatSeconds(draft.endSeconds)}
        </span>
      </td>
      <td className="dr-sb-col-duration">
        <input
          className="dr-input dr-sb-number"
          type="number"
          min={6}
          max={12}
          step={0.5}
          value={draft.duration}
          aria-label={t(`第 ${draft.index} 镜时长`, `Shot ${draft.index} duration`)}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => updateField({ duration: Number(event.target.value) })}
        />
      </td>
      <td className="dr-sb-col-type">
        <select
          className="dr-select dr-sb-select"
          value={draft.shotType}
          aria-label={t(`第 ${draft.index} 镜景别`, `Shot ${draft.index} type`)}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => updateField({ shotType: event.target.value })}
        >
          {SHOT_TYPES.map((item) => (
            <option value={item} key={item}>
              {typeLabel(item, lang)}
            </option>
          ))}
        </select>
      </td>
      <td className="dr-sb-col-camera">
        <select
          className="dr-select dr-sb-select"
          value={draft.cameraMovement}
          aria-label={t(`第 ${draft.index} 镜运镜`, `Shot ${draft.index} camera movement`)}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => updateField({ cameraMovement: event.target.value })}
        >
          {CAMERA_MOVES.map((item) => (
            <option value={item} key={item}>
              {cameraLabel(item, lang)}
            </option>
          ))}
        </select>
      </td>
      <td className="dr-sb-col-description">
        <textarea
          className="dr-input dr-sb-textarea"
          rows={2}
          value={draft.description}
          aria-label={t(`第 ${draft.index} 镜画面内容`, `Shot ${draft.index} visual description`)}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => updateField({ description: event.target.value })}
        />
      </td>
      <td className="dr-sb-col-characters">
        <button
          className="dr-sb-cell-button"
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onOpenInspector('characters')
          }}
        >
          {draft.characters.length
            ? draft.characters.map((character) => character.name).join('、')
            : t('空镜', 'None')}
        </button>
      </td>
      <td className="dr-sb-col-dialogue">
        <textarea
          className="dr-input dr-sb-textarea is-dialogue"
          rows={2}
          value={draft.dialogue}
          aria-label={t(`第 ${draft.index} 镜台词`, `Shot ${draft.index} dialogue`)}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => updateField({ dialogue: event.target.value })}
        />
      </td>
      <td className="dr-sb-col-references">
        <button
          className="dr-sb-ref-stack"
          type="button"
          aria-label={t(`第 ${draft.index} 镜参考图`, `Shot ${draft.index} references`)}
          onClick={(event) => {
            event.stopPropagation()
            onOpenInspector('characters')
          }}
        >
          {draft.references.slice(0, 3).map((reference, index) => (
            <span
              className="dr-sb-ref-thumb"
              style={{ marginLeft: index === 0 ? 0 : -10 }}
              key={`${reference.url}-${index}`}
            >
              <AuthImage src={reference.url} alt={reference.name} />
            </span>
          ))}
          <span className="dr-sb-mono">{draft.references.length}</span>
        </button>
      </td>
      <td className="dr-sb-col-prompts">
        <button
          className={`dr-sb-prompt-status ${
            draft.prompts.seedance25 && draft.prompts.seedance20 && draft.prompts.negative
              ? 'is-ready'
              : 'is-pending'
          }`}
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onOpenInspector('prompts')
          }}
        >
          {promptStatus(draft, t)}
        </button>
      </td>
      <td className="dr-sb-col-status">{status}</td>
      <td className="dr-sb-col-actions">
        {commonActions}
        <div className="dr-sb-move">
          <button type="button" onClick={() => onMove(-1)} aria-label={t('上移镜头', 'Move shot up')}>
            ↑
          </button>
          <button type="button" onClick={() => onMove(1)} aria-label={t('下移镜头', 'Move shot down')}>
            ↓
          </button>
        </div>
      </td>
    </tr>
  )
}
