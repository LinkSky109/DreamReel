import { StoryboardRow } from './StoryboardRow'
import type { ShotSaveState } from './useShotDraft'
import type { StoryboardShot, StoryboardShotPatch } from './types'

type StoryboardCardListProps = {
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

export function StoryboardCardList({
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
}: StoryboardCardListProps) {
  return (
    <div className="dr-sb-card-list">
      {shots.map((shot) => (
        <StoryboardRow
          key={shot.id}
          shot={shot}
          view="cards"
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
    </div>
  )
}
