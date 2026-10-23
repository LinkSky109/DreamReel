import { useLang } from '../../../lib/i18n'
import { StoryboardRow } from './StoryboardRow'
import type { ShotSaveState } from './useShotDraft'
import type { StoryboardShot, StoryboardShotPatch } from './types'

type StoryboardTableProps = {
  shots: StoryboardShot[]
  selectedId: string | null
  selectedIds: Set<string>
  onSelect: (id: string) => void
  onCheckedChange: (id: string, checked: boolean) => void
  onOpenInspector: (
    id: string,
    tab?: 'content' | 'characters' | 'prompts' | 'generate'
  ) => void
  onSave: (id: string, patch: StoryboardShotPatch) => Promise<void>
  onGenerate: (id: string) => void
  onSplit: (id: string) => void
  onMove: (id: string, direction: -1 | 1) => void
  onDrop: (draggedId: string, targetId: string) => void
  onSaveStateChange?: (state: ShotSaveState) => void
}

export function StoryboardTable({
  shots,
  selectedId,
  selectedIds,
  onSelect,
  onCheckedChange,
  onOpenInspector,
  onSave,
  onGenerate,
  onSplit,
  onMove,
  onDrop,
  onSaveStateChange,
}: StoryboardTableProps) {
  const { t } = useLang()

  return (
    <div className="dr-sb-table-wrap">
      <table className="dr-sb-table">
        <caption className="sr-only">{t('分镜表格', 'Storyboard table')}</caption>
        <thead>
          <tr>
            <th scope="col" aria-label={t('选择', 'Select')} />
            <th scope="col">{t('镜号', 'Shot')}</th>
            <th scope="col">{t('时间', 'Time')}</th>
            <th scope="col">{t('时长', 'Duration')}</th>
            <th scope="col">{t('景别', 'Type')}</th>
            <th scope="col">{t('运镜', 'Camera')}</th>
            <th scope="col">{t('画面内容', 'Visual')}</th>
            <th scope="col">{t('人物', 'Characters')}</th>
            <th scope="col">{t('台词', 'Dialogue')}</th>
            <th scope="col">{t('参考图', 'References')}</th>
            <th scope="col">{t('提示词状态', 'Prompts')}</th>
            <th scope="col">{t('状态', 'Status')}</th>
            <th scope="col">{t('操作', 'Actions')}</th>
          </tr>
        </thead>
        <tbody>
          {shots.map((shot) => (
            <StoryboardRow
              key={shot.id}
              shot={shot}
              view="table"
              selected={selectedId === shot.id}
              checked={selectedIds.has(shot.id)}
              onCheckedChange={(checked) => onCheckedChange(shot.id, checked)}
              onSelect={() => onSelect(shot.id)}
              onOpenInspector={(tab) => onOpenInspector(shot.id, tab)}
              onSave={(patch) => onSave(shot.id, patch)}
              onGenerate={() => onGenerate(shot.id)}
              onSplit={() => onSplit(shot.id)}
              onMove={(direction) => onMove(shot.id, direction)}
              onDrop={onDrop}
              onSaveStateChange={onSaveStateChange}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}
