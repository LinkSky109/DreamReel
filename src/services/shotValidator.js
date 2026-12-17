/**
 * 分镜校验与修复（设计稿 Phase 3）
 *
 * 纯函数：不读存储、不发网络请求、不修改输入对象（先浅拷贝，再在副本上修复）。
 *
 * 约束（90s 竖屏短剧，见 docs/plans/2026-10-23-storyboard-video-generation-design.md §5.5 / §7 Phase 3）：
 *  - 镜数 8–15：minCount = ceil(85 / 12) = 8；maxCount = floor(95 / 6) = 15
 *  - 单镜 6–12s
 *  - 总时长 85–95s
 * 修复策略：
 *  - 单镜超 12s → 按 ceil(d/12) 等分
 *  - 镜数不足 → 反复拆最长镜
 *  - 镜数过多 → 反复合并最短两镜（相邻优先；合并后仍超 12s 再等分）
 *  - 单镜 clamp 到 [6,12] 后，总时长水位填充回 [85,95]
 */

export const SHOT_LIMITS = Object.freeze({
  minCount: Math.ceil(85 / 12), // 8
  maxCount: Math.floor(95 / 6), // 15
  minSeconds: 6,
  maxSeconds: 12,
  minTotal: 85,
  maxTotal: 95,
  defaultTarget: 90,
  averageSeconds: 7.5,
})

const round2 = (n) => Math.round(n * 100) / 100

const durationOf = (shot) => {
  const n = Number(shot && shot.duration)
  return Number.isFinite(n) ? n : 0
}

const totalOf = (shots) => round2(shots.reduce((sum, s) => sum + durationOf(s), 0))

function cloneShot(shot, index) {
  return { ...(shot || {}), index, duration: durationOf(shot) }
}

function indexOfLongest(list) {
  let best = 0
  for (let i = 1; i < list.length; i += 1) {
    if (durationOf(list[i]) > durationOf(list[best])) best = i
  }
  return best
}

/** 相邻优先的最短两镜（用于合并） */
function pickShortestPair(list) {
  let best = null
  for (let i = 0; i < list.length - 1; i += 1) {
    const sum = durationOf(list[i]) + durationOf(list[i + 1])
    if (!best || sum < best.sum) best = { sum, i }
  }
  if (!best) return [0, 1]
  return [best.i, best.i + 1]
}

/** 把超过 maxSeconds 的单镜按 ceil(d/maxSeconds) 等分（每段必然落在 (6, 12] 内） */
function splitOversized(list, repairs) {
  const out = []
  for (const shot of list) {
    const d = round2(durationOf(shot))
    if (d <= SHOT_LIMITS.maxSeconds + 0.01) {
      out.push(shot)
      continue
    }
    const k = Math.ceil(d / SHOT_LIMITS.maxSeconds)
    const per = round2(d / k)
    const baseId = shot.id || `s${shot.index ?? 0}`
    for (let i = 0; i < k; i += 1) {
      out.push({
        ...shot,
        id: `${baseId}-p${i + 1}`,
        description: `${shot.description || ''}（分段 ${i + 1}/${k}）`.trim(),
        duration: per,
      })
    }
    repairs.push(`split: 镜 ${shot.index} ${d}s 超上限，拆为 ${k} 段 × ${per}s`)
  }
  return out
}

function clampAll(list, repairs) {
  for (const shot of list) {
    const d = round2(durationOf(shot))
    const clamped = Math.min(SHOT_LIMITS.maxSeconds, Math.max(SHOT_LIMITS.minSeconds, d))
    if (clamped !== d) {
      repairs.push(`clamp: 镜 ${shot.index} ${d}s → ${clamped}s`)
      shot.duration = clamped
    } else {
      shot.duration = d
    }
  }
}

/**
 * 水位填充：把总时长调回 [85,95]。
 * 加时长优先补当前最短（且未到上限）的镜；减时长优先减当前最长（且高于下限）的镜，
 * 保证最终分布尽量均匀且始终可行（8 镜时容量区间 [48,96] ⊇ [85,95]）。
 */
function balanceTotal(list) {
  let guard = 0
  while (guard < 200000) {
    guard += 1
    const total = totalOf(list)
    if (total >= SHOT_LIMITS.minTotal && total <= SHOT_LIMITS.maxTotal) return total
    const dir = total < SHOT_LIMITS.minTotal ? 1 : -1
    const need = Math.abs((dir > 0 ? SHOT_LIMITS.minTotal : SHOT_LIMITS.maxTotal) - total)
    const pool = list
      .filter((s) => (dir > 0 ? durationOf(s) < SHOT_LIMITS.maxSeconds - 0.001 : durationOf(s) > SHOT_LIMITS.minSeconds + 0.001))
      .sort((a, b) => (dir > 0 ? durationOf(a) - durationOf(b) : durationOf(b) - durationOf(a)))
    const targetShot = pool[0]
    if (!targetShot) return total
    targetShot.duration = round2(durationOf(targetShot) + dir * Math.min(0.1, need))
  }
  return totalOf(list)
}

/**
 * 只读校验：返回问题列表（空数组表示合规）。
 */
export function validateScreenplay(shots, target = SHOT_LIMITS.defaultTarget) {
  const issues = []
  const list = Array.isArray(shots) ? shots : []
  const targetSeconds = Number(target) || SHOT_LIMITS.defaultTarget
  if (list.length < SHOT_LIMITS.minCount) {
    issues.push({ code: 'too_few_shots', message: `镜数 ${list.length} < ${SHOT_LIMITS.minCount}` })
  }
  if (list.length > SHOT_LIMITS.maxCount) {
    issues.push({ code: 'too_many_shots', message: `镜数 ${list.length} > ${SHOT_LIMITS.maxCount}` })
  }
  for (const shot of list) {
    const d = durationOf(shot)
    if (d < SHOT_LIMITS.minSeconds || d > SHOT_LIMITS.maxSeconds) {
      issues.push({ code: 'bad_shot_duration', index: shot.index, message: `镜 ${shot.index} ${d}s 不在 6–12s` })
    }
  }
  const total = totalOf(list)
  if (total < SHOT_LIMITS.minTotal || total > SHOT_LIMITS.maxTotal) {
    issues.push({ code: 'bad_total', message: `总时长 ${total}s 不在 85–95s` })
  }
  if (
    total >= SHOT_LIMITS.minTotal &&
    total <= SHOT_LIMITS.maxTotal &&
    Math.abs(total - targetSeconds) > 0.5
  ) {
    issues.push({ code: 'off_target', message: `总时长 ${total}s 偏离目标 ${targetSeconds}s` })
  }
  return issues
}

/**
 * 校验并修复：返回 { shots, totalSeconds, repairs }。
 * 不修改传入的 shots 数组或其元素；合法输入保持不变（repairs 为空数组）。
 */
export function validateAndRepairScreenplay(shots, target = SHOT_LIMITS.defaultTarget) {
  const repairs = []
  const targetSeconds = Math.min(
    SHOT_LIMITS.maxTotal,
    Math.max(SHOT_LIMITS.minTotal, Number(target) || SHOT_LIMITS.defaultTarget)
  )
  const input = Array.isArray(shots) ? shots : []

  let list = input.map((s, i) => cloneShot(s, i + 1))

  if (!list.length) {
    const n = Math.max(SHOT_LIMITS.minCount, Math.round(targetSeconds / SHOT_LIMITS.averageSeconds))
    const per = round2(targetSeconds / n)
    for (let i = 0; i < n; i += 1) {
      list.push({ index: i + 1, description: '', dialogue: '', duration: per })
    }
    repairs.push(`empty: 无分镜，生成 ${n} 镜 × ${per}s`)
  }

  // 缺失/零时长：先平均补齐，再进入统一修复流程
  const invalid = list.filter((s) => !(durationOf(s) > 0))
  if (invalid.length) {
    const validSum = list.reduce((sum, s) => sum + (durationOf(s) > 0 ? durationOf(s) : 0), 0)
    const fill = round2(Math.max(1, targetSeconds - validSum) / invalid.length) || round2(targetSeconds / list.length)
    for (const shot of invalid) shot.duration = fill
    repairs.push(`duration: ${invalid.length} 镜无有效时长，暂补 ${fill}s`)
  }

  list = splitOversized(list, repairs)

  while (list.length < SHOT_LIMITS.minCount) {
    const i = indexOfLongest(list)
    const shot = list[i]
    const half = round2(durationOf(shot) / 2)
    const baseId = shot.id || `s${shot.index ?? i + 1}`
    list.splice(
      i,
      1,
      { ...shot, id: `${baseId}-p1`, description: `${shot.description || ''}（分段 1/2）`.trim(), duration: half },
      { ...shot, id: `${baseId}-p2`, description: `${shot.description || ''}（分段 2/2）`.trim(), duration: round2(durationOf(shot) - half) }
    )
    repairs.push(`expand: 拆最长镜（原镜 ${shot.index}）→ 共 ${list.length} 镜`)
  }

  while (list.length > SHOT_LIMITS.maxCount) {
    const [a, b] = pickShortestPair(list)
    const ai = Math.min(a, b)
    const bi = Math.max(a, b)
    const shotA = list[ai]
    const shotB = list[bi]
    const merged = {
      ...shotA,
      description: [shotA.description, shotB.description].filter(Boolean).join(' '),
      dialogue: [shotA.dialogue, shotB.dialogue].filter(Boolean).join(' '),
      duration: round2(durationOf(shotA) + durationOf(shotB)),
    }
    list.splice(bi, 1)
    list.splice(ai, 1, merged)
    if (durationOf(merged) > SHOT_LIMITS.maxSeconds + 0.01) {
      const half = round2(durationOf(merged) / 2)
      list.splice(ai, 1, { ...merged, duration: half }, { ...merged, duration: round2(durationOf(merged) - half) })
      repairs.push(`merge: 合并最短两镜后仍超 12s，再等分为 2 段`)
    } else {
      repairs.push(`merge: 合并最短两镜（${round2(durationOf(shotA))}s + ${round2(durationOf(shotB))}s）→ ${durationOf(merged)}s`)
    }
  }

  clampAll(list, repairs)

  const beforeTotal = totalOf(list)
  if (beforeTotal < SHOT_LIMITS.minTotal || beforeTotal > SHOT_LIMITS.maxTotal) {
    balanceTotal(list)
    repairs.push(`total: ${beforeTotal}s → ${totalOf(list)}s（回填到 85–95s）`)
  }

  // 最终保证 shot id 唯一（拆分/合并可能复制 id）
  const seen = new Set()
  const out = list.map((s, i) => {
    const base = s.id || `s${i + 1}`
    let id = base
    let n = 2
    while (seen.has(id)) id = `${base}-${n++}`
    seen.add(id)
    return { ...s, id, index: i + 1, duration: round2(durationOf(s)) }
  })
  return { shots: out, totalSeconds: totalOf(out), repairs }
}

export default { SHOT_LIMITS, validateScreenplay, validateAndRepairScreenplay }
