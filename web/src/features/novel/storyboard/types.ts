import type { NovelAsset, NovelCharacter } from '../../../domain/types'

// TODO(contract): Phase 1 will move these DTOs into web/src/domain/types.ts and src/contracts.
export type StoryboardShotStatus =
  | 'draft'
  | 'ready'
  | 'generating'
  | 'completed'
  | 'failed'

export type StoryboardFilter =
  | 'all'
  | 'count'
  | 'duration'
  | 'references'
  | 'states'
  | 'prompts'
  | 'generated'

export type StoryboardView = 'table' | 'cards'

export type ShotCharacterRole = 'foreground' | 'background' | 'voice' | 'crowd'

export interface StoryboardCharacter {
  characterId?: string
  name: string
  role?: ShotCharacterRole
  appearanceNote?: string
}

export interface StoryboardReference {
  url: string
  assetId?: string
  role: 'character' | 'clothing' | 'equipment' | 'scene' | 'prop' | 'other'
  name: string
  characterId?: string
  episodeNo?: number
  sourceId?: string
  primary?: boolean
  weight?: number
  source?: 'auto' | 'manual'
}

export interface StoryboardPrompts {
  seedance25: string
  seedance20: string
  negative: string
  motion?: string
  keyframe?: string
  compiledAt?: string
  source: 'auto' | 'manual'
}

export interface StoryboardVersion {
  id?: string
  versionIndex?: number
  videoUrl: string
  prompt?: string
  model?: string
  createdAt?: string
  consistencyScore?: number | null
  current?: boolean
}

export interface StoryboardLastGeneration {
  provider: string
  model: string
  prompt?: string
  negativePrompt?: string
  referenceUrls?: string[]
  aspectRatio?: string
  at: string
  error?: string
}

export interface StoryboardShot {
  id: string
  index: number
  startSeconds: number
  endSeconds: number
  duration: number
  shotType: string
  cameraMovement: string
  description: string
  characters: StoryboardCharacter[]
  dialogue: string
  narration: string
  location: string
  timeOfDay: string
  emotion: string
  props: string[]
  actionBeat: string
  note: string
  prompts: StoryboardPrompts
  references: StoryboardReference[]
  referenceImages: string[]
  status: StoryboardShotStatus
  progress?: number
  locked: boolean
  videoUrl?: string | null
  keyframeUrl?: string | null
  keyframeProvider?: string
  keyframePrompt?: string
  keyframeAt?: string
  versions: StoryboardVersion[]
  lastGeneration?: StoryboardLastGeneration
  continuity?: {
    prevShotId?: string
    carryLastFrame?: boolean
    carryAppearance?: boolean
  }
  updatedAt?: string
}

export interface StoryboardQuality {
  shotCount: number
  totalSeconds: number
  countOk: boolean
  durationOk: boolean
  totalOk: boolean
  missingStates: { characterId: string; name: string }[]
  missingRefs: { shotId: string; shotIndex: number; names: string[] }[]
  promptIncomplete: number[]
  generated: number
  failed: number
  generating: number
}

export interface KeyframeBackend {
  id: string
  name: string
  configured: boolean
  capabilities?: {
    referenceImages?: number
    negativePrompt?: boolean
    aspectRatios?: string[]
    output?: 'image'
    async?: boolean
  }
}

export interface VideoBackend {
  id: string
  name: string
  configured: boolean
  capabilities?: {
    kind?: 'single-shot' | 'multi-shot-film'
    referenceImages?: number
    negativePrompt?: boolean
    aspectRatios?: string[]
    duration?: { min: number; max: number }
    maxShotsPerJob?: number
    audio?: boolean
    output?: 'clip' | 'film'
    async?: boolean
  }
}

export interface StoryboardLoadContext {
  novelId: string
  episodeId: string
  episodeNo: number
  assets: NovelAsset[]
  characters: NovelCharacter[]
  stateCharacterIds: Set<string>
}

export type StoryboardShotPatch = Partial<
  Pick<
    StoryboardShot,
    | 'duration'
    | 'shotType'
    | 'cameraMovement'
    | 'description'
    | 'characters'
    | 'dialogue'
    | 'narration'
    | 'location'
    | 'timeOfDay'
    | 'emotion'
    | 'props'
    | 'actionBeat'
    | 'note'
    | 'references'
    | 'referenceImages'
    | 'prompts'
    | 'continuity'
    | 'locked'
  >
>
