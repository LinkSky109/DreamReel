/**
 * 分镜提示词编译器（设计稿 Phase 2 / §2）
 *
 * 原则：LLM 只产出结构化分镜内容；本编译器确定性地把
 * 「结构化字段 + 风格包 + 本集形象 + 参考图信息」拼成 provider 可用的提示词。
 *
 * 输出 prompts：
 *  - seedance25：中文自然语言长句（Seedance 2.5）
 *  - seedance20：中文关键词短句（Seedance 2.0）
 *  - negative：负面提示词（风格预设 + 镜头级追加），永不拼进正向
 *  - motion：英文运动提示词（一镜一动作 + 一句镜头运动，供 ComfyUI / film service）
 *  - keyframe：英文静态首帧提示词（pose/framing/light）
 *
 * 纯函数、不可变：只读输入，返回全新对象，不修改 shot。
 * 手动覆盖优先级：shot.promptOverrides.<key> > shot.prompts（source='manual'）> 自动编译。
 */

const SHOT_TYPE_EN = {
  大远景: 'Extreme wide shot',
  远景: 'Wide shot',
  全景: 'Full shot',
  中景: 'Medium shot',
  近景: 'Medium close-up shot',
  特写: 'Close-up shot',
}

const CAMERA_ZH = {
  固定: '固定机位',
  推: '缓慢推镜',
  拉: '缓慢拉镜',
  摇: '缓慢摇镜',
  移: '平稳横移',
  跟: '平稳跟拍',
  环绕: '缓慢环绕',
  升降: '缓慢升降',
}

const CAMERA_SHORT_ZH = {
  固定: '固定机位',
  推: '推镜',
  拉: '拉镜',
  摇: '摇镜',
  移: '横移',
  跟: '跟拍',
  环绕: '环绕',
  升降: '升降',
}

const CAMERA_EN = {
  固定: 'Static camera, no movement.',
  推: 'Extremely slow camera push-in.',
  拉: 'Slow camera pull-back.',
  摇: 'Slow camera pan.',
  移: 'Smooth lateral camera move.',
  跟: 'Steady camera follow.',
  环绕: 'Smooth arc around the subject.',
  升降: 'Slow crane movement.',
}

const ART_STYLE = {
  manga: {
    tokens: '干净勾线，平涂上色，低饱和度柔和阴影，二次元漫画风格，非3D非写实',
    short: '平涂漫画，清晰线条，柔和色彩，二次元',
    composition: '漫剧构图，画面预留台词气泡位置，高清细腻，人物形象稳定',
    compositionShort: '漫剧留白放台词',
  },
  realistic: {
    tokens: '写实电影质感，自然光，胶片颗粒，真实材质细节',
    short: '写实电影，自然光，真实材质',
    composition: '电影感构图，高清细腻，人物形象稳定',
    compositionShort: '电影构图',
  },
}

const DEFAULT_NEGATIVE = {
  manga: [
    '畸形五官',
    '扭曲肢体',
    '多手指',
    '崩坏人脸',
    '模糊',
    '低分辨率',
    '水印',
    'logo',
    '文字字幕',
    '真人照片',
    '3D渲染',
    '厚涂油画',
    '噪点',
    '脏画面',
    '刺眼强光',
    '多余杂物',
  ],
  realistic: [
    '畸形五官',
    '扭曲肢体',
    '多手指',
    '崩坏人脸',
    '模糊',
    '低分辨率',
    '水印',
    'logo',
    '文字字幕',
    '噪点',
    '脏画面',
    '过度锐化',
    '塑料质感',
  ],
}

/** 画幅中文标签 */
function aspectLabel(videoSpec = {}) {
  const ratio = String(videoSpec.aspectRatio || '9:16')
  if (ratio === '16:9') return '横屏16:9'
  return '竖屏9:16'
}

/** 画幅短标签（2.0 用） */
function aspectShort(videoSpec = {}) {
  const ratio = String(videoSpec.aspectRatio || '9:16')
  return ratio === '16:9' ? '16:9横屏' : '9:16竖屏'
}

/** 风格家族：manga / realistic（按风格名与视觉描述探测，默认 manga） */
function detectFamily(style = {}) {
  const hay = `${style.name || ''} ${style.visual || ''} ${style.description || ''}`
  if (/写实|真人|电影|实拍|胶片|纪录/.test(hay)) return 'realistic'
  return 'manga'
}

/** 按 provider/model 探测字符上限（设计稿 §2.4 建议值；未提供 provider 时不截断） */
function detectCaps(provider = '', model = '') {
  const src = `${provider || ''} ${model || ''}`
  if (!src.trim()) return null
  return {
    seedance25: 300,
    seedance20: 180,
    motion: 300,
    keyframe: 300,
  }
}

/** 在最后一个分隔符处截断，尽量保持语义完整 */
function smartSlice(text, cap) {
  if (!cap || !Number.isFinite(cap) || text.length <= cap) return text
  const head = text.slice(0, cap)
  const cut = Math.max(head.lastIndexOf('，'), head.lastIndexOf('.'), head.lastIndexOf(','), head.lastIndexOf(' '))
  if (cut > cap * 0.6) return head.slice(0, cut)
  return head
}

/** 负面词归一：接受字符串（中英文逗号/分号分隔）或数组；去重保序 */
function normalizeNegativeList(value) {
  const parts = Array.isArray(value)
    ? value
    : String(value || '')
        .split(/[，,;；\n]/)
        .map((x) => x.trim())
        .filter(Boolean)
  const seen = new Set()
  return parts.filter((x) => {
    const key = String(x)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function joinUnique(sep, parts) {
  const seen = new Set()
  return parts
    .map((x) => String(x).trim())
    .filter((x) => {
      if (!x || seen.has(x)) return false
      seen.add(x)
      return true
    })
    .join(sep)
}

/** 只注入与本镜出场角色相关的形象行；无人物列表时整段注入 */
function relevantAppearance(directive, shot) {
  const raw = String(directive || '').trim()
  if (!raw) return ''
  const names = (shot.characters || []).map((c) => c && c.name).filter(Boolean)
  const lines = raw
    .split(/\n+/)
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean)
  if (!names.length || !lines.length) return lines.join('；')
  const kept = lines.filter((line) => names.some((n) => line.startsWith(n)))
  return (kept.length ? kept : lines).join('；')
}

function characterNames(shot) {
  return (shot.characters || [])
    .map((c) => (c && typeof c === 'object' ? c.name : c))
    .filter((n) => n && String(n).trim())
    .map((n) => String(n).trim())
}

function joinParts(parts) {
  return parts
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join('，')
}

/** 英文提示词用句号连接，避免中文逗号混入 */
function joinEnglish(parts) {
  return parts
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .map((x) => (/[.!?]$/.test(x) ? x : `${x}.`))
    .join(' ')
}

/** 只保留 ASCII 英文，避免把中文画面描述拼进英文 prompt */
function englishOnly(value) {
  const text = String(value || '').trim()
  return /^[\x00-\x7F\s.,;:!?'"()\-]+$/.test(text) ? text : ''
}

/** Seedance 2.5：自然语言长句 */
function buildSeedance25({ style, videoSpec, shot, appearance, family }) {
  const art = ART_STYLE[family]
  const artTokens = joinUnique('，', [style.line, style.shading, style.rendering].filter(Boolean)) || art.tokens
  const names = characterNames(shot)
  const props = Array.isArray(shot.props) ? shot.props.filter(Boolean).join('、') : ''
  return joinParts([
    aspectLabel(videoSpec),
    style.name,
    style.visual || style.description,
    artTokens,
    art.composition,
    appearance ? `本集角色形象：${appearance}` : '',
    shot.shotType,
    names.length ? `出场人物：${names.join('、')}` : '',
    shot.description,
    CAMERA_ZH[shot.cameraMovement] || '',
    shot.location ? `地点：${shot.location}` : '',
    shot.timeOfDay ? `时间：${shot.timeOfDay}` : '',
    shot.emotion ? `情绪：${shot.emotion}` : '',
    props ? `道具：${props}` : '',
    shot.note,
  ])
}

/** Seedance 2.0：关键词短句 */
function buildSeedance20({ style, videoSpec, shot, appearance, family }) {
  const art = ART_STYLE[family]
  const artShort = joinUnique('，', [style.line, style.shading, style.rendering].filter(Boolean)) || art.short
  const names = characterNames(shot)
  return joinParts([
    aspectShort(videoSpec),
    style.name,
    style.visual || style.description,
    artShort,
    art.compositionShort,
    appearance ? `本集形象：${appearance}` : '',
    shot.shotType,
    names.length ? names.join('、') : '',
    shot.description,
    CAMERA_SHORT_ZH[shot.cameraMovement] || '',
    shot.location,
    shot.timeOfDay,
    shot.emotion,
  ])
}

/** 负面提示词：风格预设 + 镜头级追加（永不拼进正向） */
function buildNegative({ style, shot, family }) {
  const preset = style.negativePreset
    ? normalizeNegativeList(style.negativePreset)
    : DEFAULT_NEGATIVE[family]
  const shotLevel = []
  const hints = Array.isArray(shot.negativeHints) ? shot.negativeHints : shot.negativeHints ? [shot.negativeHints] : []
  shotLevel.push(...hints)
  const names = characterNames(shot)
  if (names.length > 1) shotLevel.push('多人物畸变', '多人站位错乱')
  if (shot.cameraMovement === '环绕') shotLevel.push('剧烈旋转眩晕')
  return joinUnique('，', [...preset, ...shotLevel])
}

/** 英文运动提示词：一镜一动作 + 一句镜头运动（供 ComfyUI / film service） */
function buildMotion({ shot, references }) {
  const names = characterNames(shot)
  const primary = (references || []).find((r) => r && r.primary) || (references || [])[0]
  const subject = names.length ? names.join(' and ') : primary && primary.name ? primary.name : 'The figure'
  const explicitAction = englishOnly(shot.actionBeat)
  const action = explicitAction || `${subject} performs one clear, continuous action.`
  const camera = CAMERA_EN[shot.cameraMovement] || 'Static camera, no movement.'
  return joinEnglish([action, camera, 'Stable and consistent, no camera shake'])
}

/** 英文静态首帧提示词：pose / framing / light，明确排除运动 */
function buildKeyframe({ style, shot, references }) {
  const names = characterNames(shot)
  const primary = (references || []).find((r) => r && r.primary) || (references || [])[0]
  const subject = names.length ? names.join(' and ') : primary && primary.name ? primary.name : 'The figure'
  const shotType = SHOT_TYPE_EN[shot.shotType] || 'Full shot'
  const location = englishOnly(shot.location)
  const timeOfDay = englishOnly(shot.timeOfDay)
  const emotion = englishOnly(shot.emotion)
  const description = englishOnly(shot.description)
  return joinEnglish([
    shotType,
    `${subject} in a static pose`,
    location ? `Location: ${location}` : '',
    timeOfDay ? `Time of day: ${timeOfDay}` : '',
    emotion ? `Mood: ${emotion}` : '',
    description ? `Visual reference: ${description}` : '',
    `Lighting: ${englishOnly(style.cameraLanguage) || 'soft and consistent'}`,
    'Static keyframe: pose, framing, and lighting only. No motion',
  ])
}

/**
 * 编译单个分镜的五份提示词。
 *
 * @param {object} input
 * @param {object} input.style           项目风格包（等价于传 project 时取其 style）
 * @param {object} input.project         project.style 的别名入口 { style: {...} }
 * @param {object} input.videoSpec       { aspectRatio: '9:16'|'16:9', resolution }
 * @param {object} input.episode         { no, title }
 * @param {object} input.shot            结构化分镜（含 characters/prompts/promptOverrides 等）
 * @param {string} input.appearanceDirective 本集形象指令（buildAppearanceDirective 产物）
 * @param {Array}  input.references      本镜参考图（ShotReference[]）
 * @param {string} input.provider        'seedance-2.5' | 'seedance-2-0-fast' 等
 * @param {string} input.model           模型 ID（可选）
 * @returns {{ seedance25: string, seedance20: string, negative: string, motion: string, keyframe: string, source: 'auto'|'manual', compiledAt: string }}
 */
export function compileShotPrompts(input = {}) {
  const style =
    input.style && typeof input.style === 'object'
      ? input.style
      : input.project && input.project.style && typeof input.project.style === 'object'
        ? input.project.style
        : {}
  const videoSpec = input.videoSpec && typeof input.videoSpec === 'object' ? input.videoSpec : {}
  const shot = input.shot && typeof input.shot === 'object' ? input.shot : {}
  const episode = input.episode && typeof input.episode === 'object' ? input.episode : {}
  const references = Array.isArray(input.references) ? input.references : []
  const appearanceDirective = String(input.appearanceDirective || '')
  const provider = String(input.provider || '')
  const model = String(input.model || '')
  const family = detectFamily(style)
  const caps = detectCaps(provider, model)
  const appearance = relevantAppearance(appearanceDirective, shot)
  const descriptionFallback = shot.description ? '' : episode.title ? `第${episode.no ?? ''}集《${episode.title}》画面` : ''

  const manual = shot.prompts && typeof shot.prompts === 'object' ? shot.prompts : {}
  const overrides = shot.promptOverrides && typeof shot.promptOverrides === 'object' ? shot.promptOverrides : {}

  const pick = (key, compiled) => {
    if (typeof overrides[key] === 'string' && overrides[key].trim()) return overrides[key].trim()
    if (manual.source === 'manual' && typeof manual[key] === 'string' && manual[key].trim()) {
      return manual[key].trim()
    }
    return compiled
  }

  const manualSource =
    manual.source === 'manual' ||
    ['seedance25', 'seedance20', 'negative', 'motion', 'keyframe'].some(
      (key) => typeof overrides[key] === 'string' && overrides[key].trim()
    )

  return {
    seedance25: smartSlice(
      pick('seedance25', buildSeedance25({ style, videoSpec, shot: { ...shot, description: shot.description || descriptionFallback }, appearance, family })),
      caps && caps.seedance25
    ),
    seedance20: smartSlice(
      pick('seedance20', buildSeedance20({ style, videoSpec, shot: { ...shot, description: shot.description || descriptionFallback }, appearance, family })),
      caps && caps.seedance20
    ),
    negative: smartSlice(pick('negative', buildNegative({ style, shot, family })), caps && caps.seedance25),
    motion: smartSlice(pick('motion', buildMotion({ shot, references })), caps && caps.motion),
    keyframe: smartSlice(pick('keyframe', buildKeyframe({ style, shot, references })), caps && caps.keyframe),
    source: manualSource ? 'manual' : 'auto',
    compiledAt: new Date().toISOString(),
  }
}

export default { compileShotPrompts }
