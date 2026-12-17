import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Icon } from '../../../components/Icon'
import { useLang } from '../../../lib/i18n'
import type {
  NovelAsset,
  NovelCharacter,
  NovelEpisodeStates,
} from '../../../domain/types'
import { statusLabel } from './storyboardModel'
import { ContentTab } from './tabs/ContentTab'
import { CharactersRefsTab } from './tabs/CharactersRefsTab'
import { PromptsTab } from './tabs/PromptsTab'
import { GenerateTab } from './tabs/GenerateTab'
import { useShotDraft } from './useShotDraft'
import type {
  StoryboardShot,
  StoryboardShotPatch,
  VideoBackend,
} from './types'

export type InspectorTab = 'content' | 'characters' | 'prompts' | 'generate'

const TABS: { id: InspectorTab; zh: string; en: string }[] = [
  { id: 'content', zh: '内容', en: 'Content' },
  { id: 'characters', zh: '人物与参考', en: 'Cast & refs' },
  { id: 'prompts', zh: '提示词', en: 'Prompts' },
  { id: 'generate', zh: '生成 / 版本', en: 'Generate' },
]

function useDesktopInspector() {
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1440px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1440px)')
    const update = () => setDesktop(media.matches)
    update()
    media.addEventListener?.('change', update)
    return () => media.removeEventListener?.('change', update)
  }, [])
  return desktop
}

type ShotInspectorProps = {
  open: boolean
  novelId: string
  episodeId: string
  episodeNo: number
  shot: StoryboardShot | null
  initialTab?: InspectorTab
  assets: NovelAsset[]
  characters: NovelCharacter[]
  states?: NovelEpisodeStates
  backend?: VideoBackend
  keyframeProvider?: string
  aspectRatio: string
  compiling: boolean
  onClose: () => void
  onSave: (patch: StoryboardShotPatch) => Promise<void>
  onCompile: () => Promise<void>
  onGenerate: () => void
  onGenerateKeyframe?: () => void
}

function InspectorBody({
  novelId,
  episodeId,
  episodeNo,
  shot,
  initialTab,
  assets,
  characters,
  states,
  backend,
  keyframeProvider,
  aspectRatio,
  compiling,
  onClose,
  onSave,
  onCompile,
  onGenerate,
  onGenerateKeyframe,
}: Omit<ShotInspectorProps, 'open' | 'shot'> & { shot: StoryboardShot }) {
  const { t } = useLang()
  const [tab, setTab] = useState<InspectorTab>(initialTab ?? 'content')
  const { draft, update, saveState } = useShotDraft(shot, onSave)

  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab, shot.id])

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((item) => item.id === tab)
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = event.key === 'ArrowRight' ? 1 : -1
    const next = TABS[(index + direction + TABS.length) % TABS.length]
    setTab(next.id)
    requestAnimationFrame(() => {
      document.getElementById(`dr-shot-tab-${next.id}`)?.focus()
    })
  }

  let content: ReactNode
  if (tab === 'characters') {
    content = (
      <CharactersRefsTab
        novelId={novelId}
        episodeNo={episodeNo}
        shot={draft}
        assets={assets}
        characters={characters}
        states={states}
        onChange={update}
      />
    )
  } else if (tab === 'prompts') {
    content = <PromptsTab shot={draft} onChange={update} onCompile={onCompile} compiling={compiling} />
  } else if (tab === 'generate') {
    content = (
      <GenerateTab
        novelId={novelId}
        episodeId={episodeId}
        shot={draft}
        backend={backend}
        keyframeProvider={keyframeProvider}
        aspectRatio={aspectRatio}
        onChange={update}
        onGenerate={onGenerate}
        onGenerateKeyframe={onGenerateKeyframe}
      />
    )
  } else {
    content = <ContentTab shot={draft} onChange={update} />
  }

  return (
    <>
      <header className="dr-sb-inspector-head">
        <div>
          <p className="dr-eyebrow">{t('镜头检查器', 'Shot inspector')}</p>
          <h2 className="dr-sb-inspector-title">{t(`第 ${draft.index} 镜`, `Shot ${draft.index}`)}</h2>
          <div className="dr-sb-inspector-meta">
            <span className={`dr-sb-status is-${draft.status}`}>
              <Icon
                name={
                  draft.status === 'completed'
                    ? 'check'
                    : draft.status === 'failed'
                      ? 'alert'
                      : 'film'
                }
                size={12}
              />
              {statusLabel(draft.status, t)}
            </span>
            <span>{t(`保存：${saveState === 'saving' ? '保存中' : saveState === 'error' ? '失败' : saveState === 'dirty' ? '待保存' : '已同步'}`, `Save: ${saveState}`)}</span>
          </div>
        </div>
        <button className="dr-icon-btn" type="button" aria-label={t('关闭检查器', 'Close inspector')} onClick={onClose}>
          <Icon name="close" size={17} />
        </button>
      </header>

      <div className="dr-sb-inspector-tabs" role="tablist" aria-label={t('镜头检查器', 'Shot inspector')} onKeyDown={onTabKeyDown}>
        {TABS.map((item) => (
          <button
            id={`dr-shot-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls="dr-shot-inspector-panel"
            tabIndex={tab === item.id ? 0 : -1}
            className={tab === item.id ? 'is-active' : ''}
            key={item.id}
            onClick={() => setTab(item.id)}
          >
            {t(item.zh, item.en)}
          </button>
        ))}
      </div>

      <div
        id="dr-shot-inspector-panel"
        className="dr-sb-inspector-body"
        role="tabpanel"
        aria-labelledby={`dr-shot-tab-${tab}`}
      >
        {content}
      </div>
    </>
  )
}

export function ShotInspector(props: ShotInspectorProps) {
  const { t } = useLang()
  const desktop = useDesktopInspector()
  if (!props.open || !props.shot) return null

  if (desktop) {
    return (
      <aside className="dr-sb-inspector dr-sb-inspector-desktop" aria-label={t('镜头检查器', 'Shot inspector')}>
        <InspectorBody {...props} shot={props.shot} />
      </aside>
    )
  }

  return (
    <Dialog.Root open onOpenChange={(open) => (!open ? props.onClose() : undefined)}>
      <Dialog.Portal>
        <Dialog.Overlay className="dr-sb-inspector-scrim" />
        <Dialog.Content className="dr-sb-inspector dr-sb-inspector-drawer" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">{t('镜头检查器', 'Shot inspector')}</Dialog.Title>
          <InspectorBody {...props} shot={props.shot} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
