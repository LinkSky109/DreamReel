import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { useLang } from '../../../lib/i18n'
import type { NovelCharacter } from '../../../domain/types'
import type { StoryboardCharacter } from './types'

export function CharacterPicker({
  characters,
  selected,
  onChange,
}: {
  characters: NovelCharacter[]
  selected: StoryboardCharacter[]
  onChange: (characters: StoryboardCharacter[]) => void
}) {
  const { t } = useLang()
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLowerCase()
  const filtered = characters.filter(
    (character) =>
      !normalized ||
      character.name.toLowerCase().includes(normalized) ||
      character.aliases.some((alias) => alias.toLowerCase().includes(normalized))
  )
  const selectedIds = new Set(
    selected.map((character) => character.characterId ?? `name:${character.name}`)
  )

  const toggle = (character: NovelCharacter) => {
    const key = character.id
    if (selectedIds.has(key)) {
      onChange(
        selected.filter(
          (item) => item.characterId !== character.id && item.name !== character.name
        )
      )
      return
    }
    onChange([
      ...selected,
      { characterId: character.id, name: character.name, role: 'foreground' },
    ])
  }

  return (
    <div className="dr-sb-character-picker">
      <label className="dr-sb-search">
        <Icon name="search" size={15} />
        <span className="sr-only">{t('搜索角色', 'Search characters')}</span>
        <input
          className="dr-input"
          type="search"
          value={query}
          placeholder={t('搜索角色或别名', 'Search characters or aliases')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="dr-sb-character-options">
        {filtered.map((character) => {
          const checked = selectedIds.has(character.id)
          return (
            <button
              type="button"
              className="dr-sb-character-option"
              aria-pressed={checked}
              key={character.id}
              onClick={() => toggle(character)}
            >
              <span className="dr-sb-avatar" aria-hidden="true">
                {character.name.slice(0, 1)}
              </span>
              <span>
                <strong>{character.name}</strong>
                <small>{character.aliases.join(' / ') || t('无别名', 'No aliases')}</small>
              </span>
              {checked ? <Icon name="check" size={15} /> : null}
            </button>
          )
        })}
        {!filtered.length ? (
          <p className="dr-sb-empty-inline">{t('没有匹配角色', 'No matching characters')}</p>
        ) : null}
      </div>
    </div>
  )
}
