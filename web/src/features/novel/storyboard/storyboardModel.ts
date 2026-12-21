import type { NovelAsset } from '../../../domain/types'
import type {
  StoryboardFilter,
  StoryboardLoadContext,
  StoryboardPrompts,
  StoryboardQuality,
  StoryboardReference,
  StoryboardShot,
  StoryboardShotStatus,
} from './types'

export const SHOT_TYPES = ['大远景', '远景', '全景', '中景', '近景', '特写']
export const CAMERA_MOVES = ['固定', '推', '拉', '摇', '移', '跟', '环绕', '升降']

const EMPTY_PROMPTS: StoryboardPrompts = {
  seedance25: '',
  seedance20: '',
  negative: '',
  source: 'auto',
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function normalizeStatus(value: unknown, videoUrl?: string | null): StoryboardShotStatus {
  if (
    value === 'draft' ||
    value === 'ready' ||
    value === 'generating' ||
    value === 'completed' ||
    value === 'failed'
  ) {
    return value
  }
  return videoUrl ? 'completed' : 'draft'
}

function assetRole(asset: NovelAsset): StoryboardReference['role'] {
  if (asset.category === 'character' || asset.category === 'clothing') return 'character'
  if (asset.category === 'equipment') return 'equipment'
  if (asset.category === 'scene' || asset.category === 'architecture') return 'scene'
  if (asset.category === 'prop') return 'prop'
  return 'other'
}

export function referenceFromUrl(url: string, assets: NovelAsset[]): StoryboardReference {
  const asset = assets.find((item) => item.imageUrl === url)
  return {
    url,
    assetId: asset?.id,
    role: asset ? assetRole(asset) : 'other',
    name: asset?.name ?? url.split('/').pop() ?? url,
    characterId: asset?.characterId ?? undefined,
    episodeNo: asset?.episodeNo ?? undefined,
    sourceId: asset?.sourceId ?? undefined,
    primary: false,
    source: 'auto',
  }
}

function normalizeCharacters(value: unknown, description: string, source: Record<string, unknown>) {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return { name: item }
      const row = item as Record<string, unknown>
      return {
        characterId: typeof row.characterId === 'string' ? row.characterId : undefined,
        name: asString(row.name),
        role:
          row.role === 'foreground' ||
          row.role === 'background' ||
          row.role === 'voice' ||
          row.role === 'crowd'
            ? row.role
            : undefined,
        appearanceNote: asString(row.appearanceNote) || undefined,
      }
    })
  }
  if (Array.isArray(source.characterIds)) {
    return source.characterIds.filter((item): item is string => typeof item === 'string').map((name) => ({ name }))
  }
  return asString(source.character)
    .split(/[、,，]/)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }))
    .filter((item) => item.name !== '无' && description.includes(item.name))
}

export function normalizeShots(rawShots: unknown[], context: StoryboardLoadContext): StoryboardShot[] {
  let cursor = 0
  return rawShots
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((raw, position) => {
      const index = asNumber(raw.index) || position + 1
      const duration = asNumber(raw.duration) || 7.5
      const description = asString(raw.description)
      const referenceImages = Array.isArray(raw.referenceImages)
        ? raw.referenceImages.filter((item): item is string => typeof item === 'string')
        : []
      const references = Array.isArray(raw.references)
        ? raw.references
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map((reference): StoryboardReference => ({
              url: asString(reference.url),
              assetId: asString(reference.assetId) || undefined,
              role:
                reference.role === 'character' ||
                reference.role === 'clothing' ||
                reference.role === 'equipment' ||
                reference.role === 'scene' ||
                reference.role === 'prop'
                  ? (reference.role as StoryboardReference['role'])
                  : 'other',
              name: asString(reference.name) || asString(reference.url).split('/').pop() || 'reference',
              characterId: asString(reference.characterId) || undefined,
              episodeNo: asNumber(reference.episodeNo) || undefined,
              sourceId: asString(reference.sourceId) || undefined,
              primary: Boolean(reference.primary),
              weight: asNumber(reference.weight) || undefined,
              source: reference.source === 'manual' ? 'manual' : 'auto',
            }))
            .filter((reference) => Boolean(reference.url))
        : referenceImages.map((url) => referenceFromUrl(url, context.assets))
      const rawPrompts = (raw.prompts ?? {}) as Record<string, unknown>
      const prompts: StoryboardPrompts = {
        seedance25: asString(rawPrompts.seedance25) || asString(raw.prompt),
        seedance20: asString(rawPrompts.seedance20),
        negative: asString(rawPrompts.negative),
        motion: asString(rawPrompts.motion) || undefined,
        keyframe: asString(rawPrompts.keyframe) || undefined,
        compiledAt: asString(rawPrompts.compiledAt) || undefined,
        source: rawPrompts.source === 'manual' ? 'manual' : 'auto',
      }
      const startSeconds = asNumber(raw.startSeconds) || cursor
      const endSeconds = asNumber(raw.endSeconds) || startSeconds + duration
      cursor = endSeconds
      const videoUrl = asString(raw.videoUrl) || undefined
      const characters = normalizeCharacters(raw.characters, description, raw)
      const id = asString(raw.id) || `${context.episodeId}-s${index}`
      const rawVersions = Array.isArray(raw.versions) ? raw.versions : []
      const versions = rawVersions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((version, versionPosition) => ({
          id: asString(version.id) || undefined,
          versionIndex: asNumber(version.versionIndex) || versionPosition,
          videoUrl: asString(version.videoUrl),
          prompt: asString(version.prompt) || undefined,
          model: asString(version.model) || undefined,
          createdAt: asString(version.createdAt) || undefined,
          consistencyScore: asNumber(version.consistencyScore) || null,
          current: Boolean(version.current),
        }))
        .filter((version) => Boolean(version.videoUrl))

      return {
        id,
        index,
        startSeconds,
        endSeconds,
        duration,
        shotType: asString(raw.shotType) || '中景',
        cameraMovement: asString(raw.cameraMovement) || '固定',
        description,
        characters,
        dialogue: asString(raw.dialogue),
        narration: asString(raw.narration),
        location: asString(raw.location),
        timeOfDay: asString(raw.timeOfDay),
        emotion: asString(raw.emotion),
        props: Array.isArray(raw.props)
          ? raw.props.filter((item): item is string => typeof item === 'string')
          : [],
        actionBeat: asString(raw.actionBeat),
        note: asString(raw.note),
        prompts: raw.prompts ? prompts : EMPTY_PROMPTS,
        references,
        referenceImages:
          referenceImages.length > 0 ? referenceImages : references.map((reference) => reference.url),
        status: normalizeStatus(raw.status, videoUrl),
        progress: asNumber(raw.progress) || undefined,
        locked: Boolean(raw.locked),
        videoUrl,
        keyframeUrl: asString(raw.keyframeUrl) || undefined,
        keyframeProvider: asString(raw.keyframeProvider) || undefined,
        keyframePrompt: asString(raw.keyframePrompt) || undefined,
        keyframeAt: asString(raw.keyframeAt) || undefined,
        versions,
        lastGeneration:
          raw.lastGeneration && typeof raw.lastGeneration === 'object'
            ? (raw.lastGeneration as StoryboardShot['lastGeneration'])
            : undefined,
        continuity:
          raw.continuity && typeof raw.continuity === 'object'
            ? (raw.continuity as StoryboardShot['continuity'])
            : undefined,
        updatedAt: asString(raw.updatedAt) || undefined,
      }
    })
    .sort((a, b) => a.index - b.index)
}

export function recomputeTimeline(shots: StoryboardShot[]): StoryboardShot[] {
  let cursor = 0
  return shots.map((shot, position) => {
    const startSeconds = cursor
    const endSeconds = startSeconds + shot.duration
    cursor = endSeconds
    return { ...shot, index: position + 1, startSeconds, endSeconds }
  })
}

export function buildQuality(
  shots: StoryboardShot[],
  context: StoryboardLoadContext,
  targetSeconds: number
): StoryboardQuality {
  const totalSeconds = shots.reduce((total, shot) => total + shot.duration, 0)
  const missingStates = Array.from(
    new Map(
      shots
        .flatMap((shot) => shot.characters)
        .filter(
          (character) =>
            character.characterId &&
            !context.stateCharacterIds.has(character.characterId)
        )
        .map((character) => [
          character.characterId ?? character.name,
          { characterId: character.characterId ?? '', name: character.name },
        ])
    ).values()
  )
  const missingRefs = shots
    .map((shot) => {
      const missingNames = shot.characters
        .filter((character) => {
          if (shot.references.length === 0) return true
          return !shot.references.some(
            (reference) =>
              reference.role === 'character' &&
              ((character.characterId && reference.characterId === character.characterId) ||
                reference.name.includes(character.name)) &&
              (reference.episodeNo ?? 0) > 0 &&
              (reference.episodeNo ?? 0) <= context.episodeNo
          )
        })
        .map((character) => character.name)
      return missingNames.length
        ? { shotId: shot.id, shotIndex: shot.index, names: missingNames }
        : null
    })
    .filter((item): item is { shotId: string; shotIndex: number; names: string[] } => Boolean(item))
  const promptIncomplete = shots
    .filter(
      (shot) =>
        !shot.prompts.seedance25.trim() ||
        !shot.prompts.seedance20.trim() ||
        !shot.prompts.negative.trim()
    )
    .map((shot) => shot.index)
  const countMin = Math.ceil(85 / 12)
  const countMax = Math.floor(95 / 6)
  const totalMin = Math.max(0, targetSeconds - 5)
  const totalMax = targetSeconds + 5
  return {
    shotCount: shots.length,
    totalSeconds: Math.round(totalSeconds * 10) / 10,
    countOk: shots.length >= countMin && shots.length <= countMax,
    durationOk: shots.every((shot) => shot.duration >= 6 && shot.duration <= 12),
    totalOk: totalSeconds >= totalMin && totalSeconds <= totalMax,
    missingStates,
    missingRefs,
    promptIncomplete,
    generated: shots.filter((shot) => shot.status === 'completed').length,
    failed: shots.filter((shot) => shot.status === 'failed').length,
    generating: shots.filter((shot) => shot.status === 'generating').length,
  }
}

export function filterShots(shots: StoryboardShot[], filter: StoryboardFilter, quality: StoryboardQuality) {
  if (filter === 'all') return shots
  if (filter === 'count') return quality.countOk ? [] : shots
  if (filter === 'duration')
    return shots.filter((shot) => shot.duration < 6 || shot.duration > 12)
  if (filter === 'references') {
    const ids = new Set(quality.missingRefs.map((item) => item.shotId))
    return shots.filter((shot) => ids.has(shot.id))
  }
  if (filter === 'states') {
    const names = new Set(quality.missingStates.map((item) => item.name))
    return shots.filter((shot) => shot.characters.some((character) => names.has(character.name)))
  }
  if (filter === 'prompts') {
    const indexes = new Set(quality.promptIncomplete)
    return shots.filter((shot) => indexes.has(shot.index))
  }
  return shots.filter(
    (shot) => shot.status !== 'completed' || !shot.videoUrl
  )
}

export function statusLabel(status: StoryboardShotStatus, t: (zh: string, en: string) => string): string {
  if (status === 'generating') return t('生成中', 'Generating')
  if (status === 'completed') return t('已完成', 'Completed')
  if (status === 'failed') return t('需重试', 'Retry')
  if (status === 'ready') return t('可生成', 'Ready')
  return t('草稿', 'Draft')
}

export function typeLabel(shotType: string, lang: 'zh' | 'en'): string {
  if (lang === 'zh') return shotType
  const labels: Record<string, string> = {
    大远景: 'Extreme wide',
    远景: 'Wide',
    全景: 'Full',
    中景: 'Medium',
    近景: 'Close',
    特写: 'Close-up',
  }
  return labels[shotType] ?? shotType
}

export function cameraLabel(camera: string, lang: 'zh' | 'en'): string {
  if (lang === 'zh') return camera
  const labels: Record<string, string> = {
    固定: 'Static',
    推: 'Push',
    拉: 'Pull',
    摇: 'Pan',
    移: 'Track',
    跟: 'Follow',
    环绕: 'Orbit',
    升降: 'Crane',
  }
  return labels[camera] ?? camera
}

export function promptStatus(shot: StoryboardShot, t: (zh: string, en: string) => string): string {
  const total = [shot.prompts.seedance25, shot.prompts.seedance20, shot.prompts.negative].filter(
    (value) => value.trim()
  ).length
  return total === 3 ? t('3/3 完整', '3/3 ready') : t(`${total}/3 待编译`, `${total}/3 pending`)
}

export function formatSeconds(value: number): string {
  return `${Math.round(value * 10) / 10}s`
}
