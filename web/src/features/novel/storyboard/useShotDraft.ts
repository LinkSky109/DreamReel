import { useCallback, useEffect, useRef, useState } from 'react'
import type { StoryboardShot, StoryboardShotPatch } from './types'

export type ShotSaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

const SAVE_DELAY_MS = 700

export function useShotDraft(
  shot: StoryboardShot,
  onSave: (patch: StoryboardShotPatch) => Promise<void>
) {
  const [draft, setDraft] = useState(shot)
  const [saveState, setSaveState] = useState<ShotSaveState>('idle')
  const pendingRef = useRef<StoryboardShotPatch>({})
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveVersionRef = useRef(0)
  const onSaveRef = useRef(onSave)

  useEffect(() => {
    onSaveRef.current = onSave
  }, [onSave])

  useEffect(() => {
    if (saveState === 'idle' || saveState === 'saved') {
      setDraft(shot)
    }
  }, [shot, saveState])

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const patch = pendingRef.current
    pendingRef.current = {}
    if (Object.keys(patch).length === 0) return

    const version = ++saveVersionRef.current
    setSaveState('saving')
    try {
      await onSaveRef.current(patch)
      if (saveVersionRef.current === version) setSaveState('saved')
    } catch {
      if (saveVersionRef.current === version) setSaveState('error')
    }
  }, [])

  const update = useCallback(
    (patch: StoryboardShotPatch) => {
      setDraft((current) => ({ ...current, ...patch }))
      pendingRef.current = { ...pendingRef.current, ...patch }
      setSaveState('dirty')
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        void flush()
      }, SAVE_DELAY_MS)
    },
    [flush]
  )

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    []
  )

  return { draft, update, saveState, saveNow: flush }
}
