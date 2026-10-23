import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SHOT_LIMITS, validateScreenplay, validateAndRepairScreenplay } from '../src/services/shotValidator.js'

const inRange = (d) => d >= SHOT_LIMITS.minSeconds && d <= SHOT_LIMITS.maxSeconds
const totalInRange = (t) => t >= SHOT_LIMITS.minTotal && t <= SHOT_LIMITS.maxTotal

function shotsWithDurations(durations) {
  return durations.map((duration, i) => ({ index: i + 1, description: `镜${i + 1}`, dialogue: '', duration }))
}

describe('shotValidator.validateScreenplay（只读校验）', () => {
  it('9 镜 × 10s（90s）合法 → 无问题', () => {
    assert.deepEqual(validateScreenplay(shotsWithDurations([10, 10, 10, 10, 10, 10, 10, 10, 10]), 90), [])
  })

  it('4 镜 × 22.5s → 报镜数/单镜/总时长问题', () => {
    const issues = validateScreenplay(shotsWithDurations([22.5, 22.5, 22.5, 22.5]), 90)
    assert.ok(issues.some((x) => x.code === 'too_few_shots'))
    assert.ok(issues.some((x) => x.code === 'bad_shot_duration'))
    assert.ok(issues.some((x) => x.code === 'bad_total') === false) // 总时长 90 在范围内
  })
})

describe('shotValidator.validateAndRepairScreenplay（校验并修复）', () => {
  it('4 镜 × 22.5s → 修复为 ≥8 镜、每镜 ≤12s、总时长 85–95s', () => {
    const input = shotsWithDurations([22.5, 22.5, 22.5, 22.5])
    const out = validateAndRepairScreenplay(input, 90)
    assert.ok(out.shots.length >= SHOT_LIMITS.minCount, `镜数 ${out.shots.length}`)
    assert.ok(out.shots.length <= SHOT_LIMITS.maxCount)
    for (const s of out.shots) assert.ok(inRange(s.duration), `单镜 ${s.duration}s`)
    assert.ok(totalInRange(out.totalSeconds), `总时长 ${out.totalSeconds}s`)
    assert.ok(out.repairs.some((r) => r.startsWith('split')))
    // 输入不被修改
    assert.deepEqual(input.map((s) => s.duration), [22.5, 22.5, 22.5, 22.5])
  })

  it('9 镜 × 10s 合法输入保持不变（repairs 为空）', () => {
    const input = shotsWithDurations([10, 10, 10, 10, 10, 10, 10, 10, 10])
    const out = validateAndRepairScreenplay(input, 90)
    assert.equal(out.shots.length, 9)
    assert.deepEqual(out.shots.map((s) => s.duration), [10, 10, 10, 10, 10, 10, 10, 10, 10])
    assert.equal(out.totalSeconds, 90)
    assert.deepEqual(out.repairs, [])
  })

  it('8 镜 × 6s（48s）→ 总时长回填到 85–95s，单镜仍 6–12s', () => {
    const out = validateAndRepairScreenplay(shotsWithDurations([6, 6, 6, 6, 6, 6, 6, 6]), 90)
    assert.ok(totalInRange(out.totalSeconds), `总时长 ${out.totalSeconds}s`)
    for (const s of out.shots) assert.ok(inRange(s.duration), `单镜 ${s.duration}s`)
    assert.ok(out.repairs.some((r) => r.startsWith('total')))
  })

  it('20 镜 × 4.5s（90s）→ 合并为 ≤15 镜且单镜 ≥6s', () => {
    const out = validateAndRepairScreenplay(shotsWithDurations(Array(20).fill(4.5)), 90)
    assert.ok(out.shots.length <= SHOT_LIMITS.maxCount, `镜数 ${out.shots.length}`)
    assert.ok(out.shots.length >= SHOT_LIMITS.minCount)
    for (const s of out.shots) assert.ok(inRange(s.duration), `单镜 ${s.duration}s`)
    assert.ok(totalInRange(out.totalSeconds))
    assert.ok(out.repairs.some((r) => r.startsWith('merge') || r.startsWith('clamp')))
  })

  it('单镜 95s → 拆为 ≥8 镜且每镜 ≤12s', () => {
    const out = validateAndRepairScreenplay(shotsWithDurations([95]), 90)
    assert.ok(out.shots.length >= SHOT_LIMITS.minCount, `镜数 ${out.shots.length}`)
    for (const s of out.shots) assert.ok(inRange(s.duration), `单镜 ${s.duration}s`)
    assert.ok(totalInRange(out.totalSeconds))
  })

  it('输出镜号连续 1..N 且保留原字段', () => {
    const input = [{ index: 7, description: '开篇', dialogue: '你好', duration: 30, note: '保留' }]
    const out = validateAndRepairScreenplay(input, 90)
    assert.deepEqual(out.shots.map((s) => s.index), out.shots.map((_, i) => i + 1))
    for (const s of out.shots) {
      assert.ok(s.description.startsWith('开篇'))
      assert.equal(s.dialogue, '你好')
      assert.equal(s.note, '保留')
    }
  })

  it('空数组 → 生成合规分镜', () => {
    const out = validateAndRepairScreenplay([], 90)
    assert.ok(out.shots.length >= SHOT_LIMITS.minCount)
    assert.ok(out.shots.length <= SHOT_LIMITS.maxCount)
    for (const s of out.shots) assert.ok(inRange(s.duration))
    assert.ok(totalInRange(out.totalSeconds))
  })
})


describe('shotValidator 拆分 id 唯一', () => {
  it('4×22.5s 拆分后 id 唯一、description 带分段标识', () => {
    const input = [1, 2, 3, 4].map((i) => ({ id: `shot-${i}`, index: i, description: `画面${i}`, dialogue: '', duration: 22.5 }))
    const out = validateAndRepairScreenplay(input, 90)
    const ids = out.shots.map((s) => s.id)
    assert.equal(new Set(ids).size, out.shots.length, `ids=${ids.join(',')}`)
    assert.ok(out.shots.some((s) => (s.description || '').includes('分段')))
  })

  it('单镜 95s 拆分后 id 唯一', () => {
    const out = validateAndRepairScreenplay([{ id: 'long', index: 1, description: '长镜', dialogue: '', duration: 95 }], 90)
    const ids = out.shots.map((s) => s.id)
    assert.equal(new Set(ids).size, out.shots.length)
  })
})
