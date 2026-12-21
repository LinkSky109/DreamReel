import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AuthImage } from '../../../../components/AuthImage'
import { Icon } from '../../../../components/Icon'
import { useLang } from '../../../../lib/i18n'
import type { NovelAsset, NovelCharacter, NovelEpisodeStates } from '../../../../domain/types'
import { CharacterPicker } from '../CharacterPicker'
import { ReferencePicker } from '../ReferencePicker'
import type {
  StoryboardReference,
  StoryboardShot,
  StoryboardShotPatch,
} from '../types'

function stateSummary(states: NovelEpisodeStates | undefined, characterId?: string) {
  if (!characterId) return ''
  const item = states?.items.find((entry) => entry.characterId === characterId)
  const source = item?.exact ?? item?.effective
  return [source?.appearance, source?.equipment, source?.injuries].filter(Boolean).join('；')
}

export function CharactersRefsTab({
  novelId,
  episodeNo,
  shot,
  assets,
  characters,
  states,
  onChange,
}: {
  novelId: string
  episodeNo: number
  shot: StoryboardShot
  assets: NovelAsset[]
  characters: NovelCharacter[]
  states?: NovelEpisodeStates
  onChange: (patch: StoryboardShotPatch) => void
}) {
  const { t } = useLang()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [charactersOpen, setCharactersOpen] = useState(false)
  const stateIds = new Set(states?.items.map((item) => item.characterId) ?? [])

  const setReferences = (references: StoryboardReference[]) => {
    const previousSource = new Map(shot.references.map((reference) => [reference.url, reference.source]))
    const next = references.map((reference) => ({
      ...reference,
      source: reference.source ?? previousSource.get(reference.url) ?? 'manual',
    }))
    onChange({
      references: next,
      referenceImages: next.map((reference) => reference.url),
    })
  }

  const moveReference = (from: number, to: number) => {
    if (to < 0 || to >= shot.references.length) return
    const next = [...shot.references]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    setReferences(next.map((reference, index) => ({ ...reference, primary: index === 0 })))
  }

  return (
    <div className="dr-sb-form">
      <section className="dr-sb-inspector-section">
        <div className="dr-sb-inspector-section-head">
          <div>
            <h3>{t('人物', 'Characters')}</h3>
            <p>{t('人物会参与提示词和参考图质量检查。', 'Characters drive prompts and reference checks.')}</p>
          </div>
          <button className="dr-btn" type="button" onClick={() => setCharactersOpen((open) => !open)}>
            <Icon name="users" size={14} />
            {t('选择人物', 'Pick characters')}
          </button>
        </div>
        {charactersOpen ? (
          <CharacterPicker
            characters={characters}
            selected={shot.characters}
            onChange={(next) => onChange({ characters: next })}
          />
        ) : null}
        <div className="dr-sb-character-list">
          {shot.characters.map((character) => {
            const hasState = character.characterId ? stateIds.has(character.characterId) : true
            return (
              <article className="dr-sb-character-card" key={character.characterId ?? character.name}>
                <div>
                  <strong>{character.name}</strong>
                  <span className={hasState ? 'is-ok' : 'is-warn'}>
                    <Icon name={hasState ? 'check' : 'alert'} size={12} />
                    {hasState ? t('本集形象已就绪', 'Episode state ready') : t('本集形象缺失', 'State missing')}
                  </span>
                </div>
                <p>
                  {stateSummary(states, character.characterId) ||
                    t('尚未生成本集外观、装备与伤势。', 'No episode appearance, equipment or injuries yet.')}
                </p>
              </article>
            )
          })}
          {!shot.characters.length ? (
            <p className="dr-sb-empty-inline">{t('当前为空镜，不要求角色参考图。', 'No characters; character references are not required.')}</p>
          ) : null}
        </div>
        {shot.characters.some(
          (character) => character.characterId && !stateIds.has(character.characterId)
        ) ? (
          <Link className="dr-btn" to={`/novel/${novelId}?tab=episode`}>
            {t('去生成本集形象', 'Generate episode states')}
          </Link>
        ) : null}
      </section>

      <section className="dr-sb-inspector-section">
        <div className="dr-sb-inspector-section-head">
          <div>
            <h3>{t('参考图', 'References')}</h3>
            <p>
              {t(
                `优先使用本集或更早第 ${episodeNo} 集之前的阶段图。`,
                `Prefer stage art from episode ${episodeNo} or earlier.`
              )}
            </p>
          </div>
          <button className="dr-btn" type="button" onClick={() => setPickerOpen(true)}>
            <Icon name="plus" size={14} />
            {t('添加参考图', 'Add references')}
          </button>
        </div>
        <div className="dr-sb-reference-list">
          {shot.references.map((reference, index) => (
            <article
              className={`dr-sb-reference ${reference.primary ? 'is-primary' : ''}`}
              draggable
              key={`${reference.url}-${index}`}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('application/x-storyboard-ref', String(index))
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                const from = Number(event.dataTransfer.getData('application/x-storyboard-ref'))
                if (Number.isFinite(from)) moveReference(from, index)
              }}
            >
              <span className="dr-sb-reference-thumb">
                <AuthImage src={reference.url} alt={reference.name} />
              </span>
              <span className="dr-sb-reference-meta">
                <strong>{reference.name}</strong>
                <small>
                  {reference.episodeNo
                    ? t(`第 ${reference.episodeNo} 集`, `Episode ${reference.episodeNo}`)
                    : t('全书', 'Series')}
                  {reference.primary ? ` · ${t('主参考', 'Primary')}` : ''}
                </small>
              </span>
              <span className="dr-sb-reference-actions">
                <button
                  type="button"
                  aria-label={t('上移参考图', 'Move reference up')}
                  onClick={() => moveReference(index, index - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={t('下移参考图', 'Move reference down')}
                  onClick={() => moveReference(index, index + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  disabled={reference.primary}
                  onClick={() =>
                    setReferences(
                      shot.references.map((item, itemIndex) => ({
                        ...item,
                        primary: itemIndex === index,
                      }))
                    )
                  }
                >
                  {t('设为主图', 'Primary')}
                </button>
                <button
                  type="button"
                  aria-label={t('移除参考图', 'Remove reference')}
                  onClick={() => setReferences(shot.references.filter((_, itemIndex) => itemIndex !== index))}
                >
                  <Icon name="close" size={13} />
                </button>
              </span>
            </article>
          ))}
          {!shot.references.length ? (
            <div className="dr-sb-reference-empty">
              <Icon name="film" size={22} />
              <strong>{t('暂无参考图', 'No references')}</strong>
              <p>{t('添加本集阶段图，避免使用角色终态图。', 'Add current episode stage art instead of final-state art.')}</p>
            </div>
          ) : null}
        </div>
      </section>

      <ReferencePicker
        open={pickerOpen}
        assets={assets}
        currentEpisodeNo={episodeNo}
        selected={shot.references}
        onClose={() => setPickerOpen(false)}
        onChange={setReferences}
      />
    </div>
  )
}
