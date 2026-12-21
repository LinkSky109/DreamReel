import { useMemo, useState } from 'react'
import { AuthImage } from '../../../components/AuthImage'
import { Icon } from '../../../components/Icon'
import { Modal } from '../../../components/Modal'
import { useLang } from '../../../lib/i18n'
import type { NovelAsset } from '../../../domain/types'
import { referenceFromUrl } from './storyboardModel'
import type { StoryboardReference } from './types'

type ReferencePickerProps = {
  open: boolean
  assets: NovelAsset[]
  currentEpisodeNo: number
  selected: StoryboardReference[]
  onClose: () => void
  onChange: (references: StoryboardReference[]) => void
}

type AssetGroup = {
  key: string
  label: string
  assets: NovelAsset[]
}

export function ReferencePicker({
  open,
  assets,
  currentEpisodeNo,
  selected,
  onClose,
  onChange,
}: ReferencePickerProps) {
  const { t } = useLang()
  const [query, setQuery] = useState('')
  const usable = assets.filter((asset) => Boolean(asset.imageUrl))
  const current = usable.filter((asset) => asset.episodeNo === currentEpisodeNo)
  const previous = usable
    .filter((asset) => asset.episodeNo && asset.episodeNo < currentEpisodeNo)
    .sort((a, b) => (b.episodeNo ?? 0) - (a.episodeNo ?? 0))
  const book = usable
    .filter((asset) => !asset.episodeNo)
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
  const groups = useMemo<AssetGroup[]>(
    () => [
      { key: 'current', label: t('本集阶段图', 'Current episode stages'), assets: current },
      { key: 'previous', label: t('前序阶段图', 'Previous episode stages'), assets: previous },
      { key: 'book', label: t('全书设定', 'Series-wide assets'), assets: book },
    ],
    [book, current, previous, t]
  )
  const selectedUrls = new Set(selected.map((reference) => reference.url))
  const normalizedQuery = query.trim().toLowerCase()

  const toggle = (asset: NovelAsset) => {
    if (!asset.imageUrl) return
    if (selectedUrls.has(asset.imageUrl)) {
      onChange(selected.filter((reference) => reference.url !== asset.imageUrl))
      return
    }
    const next = referenceFromUrl(asset.imageUrl, assets)
    onChange([...selected, { ...next, primary: selected.length === 0 }])
  }

  return (
    <Modal
      open={open}
      title={t('选择参考图', 'Choose references')}
      onClose={onClose}
      width={720}
      footer={
        <button className="dr-btn" type="button" onClick={onClose}>
          {t('完成', 'Done')}
        </button>
      }
    >
      <div className="dr-sb-picker">
        <label className="dr-sb-search">
          <Icon name="search" size={15} />
          <span className="sr-only">{t('搜索参考图', 'Search references')}</span>
          <input
            className="dr-input"
            type="search"
            value={query}
            placeholder={t('搜索角色、场景或道具', 'Search characters, scenes or props')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <p className="dr-sb-picker-note">
          {t(
            '本集阶段图置顶；没有阶段图时才使用全书设定。第一张参考图作为主参考。',
            'Current episode stages are ranked first. The first reference is used as primary.'
          )}
        </p>

        <div className="dr-sb-asset-groups">
          {groups.map((group) => {
            const filtered = group.assets.filter(
              (asset) =>
                !normalizedQuery ||
                asset.name.toLowerCase().includes(normalizedQuery) ||
                asset.category.toLowerCase().includes(normalizedQuery)
            )
            if (!filtered.length) return null
            return (
              <section key={group.key} className="dr-sb-asset-group">
                <h3>
                  {group.label}
                  <span>{filtered.length}</span>
                </h3>
                <div className="dr-sb-asset-grid">
                  {filtered.map((asset) => {
                    const checked = selectedUrls.has(asset.imageUrl ?? '')
                    const primary = selected.find((reference) => reference.url === asset.imageUrl)?.primary
                    return (
                      <button
                        type="button"
                        className={`dr-sb-asset-card ${checked ? 'is-selected' : ''}`}
                        aria-pressed={checked}
                        key={asset.id}
                        onClick={() => toggle(asset)}
                      >
                        <span className="dr-sb-asset-image">
                          <AuthImage src={asset.imageUrl} alt={asset.name} />
                          {checked ? (
                            <span className="dr-sb-asset-check" aria-hidden="true">
                              <Icon name="check" size={13} />
                            </span>
                          ) : null}
                        </span>
                        <span className="dr-sb-asset-meta">
                          <strong>{asset.name}</strong>
                          <small>
                            {asset.episodeNo
                              ? t(`第 ${asset.episodeNo} 集`, `Episode ${asset.episodeNo}`)
                              : t('全书', 'Series')}
                            {primary ? ` · ${t('主参考', 'Primary')}` : ''}
                          </small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
          {!usable.length ? (
            <div className="dr-card dr-state">
              <Icon name="film" size={22} />
              <strong>{t('暂无可用参考图', 'No references available')}</strong>
              <p>{t('请先在设定图画廊生成本集阶段图。', 'Generate episode stage art first.')}</p>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
