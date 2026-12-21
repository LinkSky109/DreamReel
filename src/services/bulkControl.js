import { getPool } from '../db/client.js'

/**
 * 批量出图控制。
 *
 * 两套入口：
 * - 同步镜像（beginRun / cancelRun / isCancelled / finishRun / getRunStatus）：进程内 Map，
 *   保留给旧的同步调用方与既有测试；不跨进程、重启丢失。
 * - 持久化入口（beginPersistentRun / cancelPersistentRun / isCancelledPersistent /
 *   finishPersistentRun / getPersistentRunStatus）：以 video_jobs 行为准，
 *   用一行 control 任务（payload.kind = 'control'）承载开始/取消/结束，跨进程可见、重启不丢。
 *
 * worker 不领取 control 行，只领取真正的批量项。
 */

export const NOVEL_BULK_TYPES = ['novel_asset_batch', 'season_asset_batch', 'season_episode_batch']

const ACTIVE_STATUSES = ['queued', 'running']
const CONTROL_FILTER = "payload->>'kind' = 'control'"
const JOB_FILTER = "COALESCE(payload->>'kind', '') <> 'control'"

function poolOf(opts) {
  return opts.pool || getPool()
}

// ---------------------------------------------------------------------------
// 同步镜像（旧调用方兼容）
// ---------------------------------------------------------------------------

const runs = new Map()

export function beginRun(novelId, meta = {}) {
  const run = {
    novelId,
    cancelled: false,
    running: true,
    startedAt: new Date().toISOString(),
    cancelledAt: null,
    lastError: null,
    ...meta,
  }
  runs.set(novelId, run)
  return run
}

export function cancelRun(novelId) {
  const run = runs.get(novelId) || { novelId, startedAt: null }
  run.cancelled = true
  run.running = false
  run.cancelledAt = new Date().toISOString()
  runs.set(novelId, run)
  return run
}

export function isCancelled(novelId) {
  const run = runs.get(novelId)
  return Boolean(run && run.cancelled)
}

export function finishRun(novelId, { ok = 0, failed = 0 } = {}) {
  const run = runs.get(novelId)
  if (!run) return null
  run.running = false
  run.ok = ok
  run.failed = failed
  run.finishedAt = new Date().toISOString()
  return run
}

export function getRunStatus(novelId) {
  return runs.get(novelId) || { novelId, cancelled: false, running: false, startedAt: null }
}

// ---------------------------------------------------------------------------
// 持久化入口（video_jobs）
// ---------------------------------------------------------------------------

async function latestControlRow(novelId, opts = {}) {
  const { rows } = await poolOf(opts).query(
    `SELECT id, type, status, cancel_requested, started_at, finished_at, message
       FROM video_jobs
      WHERE novel_id = $1 AND type = ANY($2::text[]) AND ${CONTROL_FILTER}
      ORDER BY created_at DESC
      LIMIT 1`,
    [novelId, NOVEL_BULK_TYPES]
  )
  return rows[0] || null
}

async function latestJobRow(novelId, opts = {}) {
  const { rows } = await poolOf(opts).query(
    `SELECT id, type, status, cancel_requested, started_at, finished_at, total, completed, message, error_message
       FROM video_jobs
      WHERE novel_id = $1 AND type = ANY($2::text[]) AND ${JOB_FILTER}
      ORDER BY created_at DESC
      LIMIT 1`,
    [novelId, NOVEL_BULK_TYPES]
  )
  return rows[0] || null
}

/**
 * 开始（或沿用）一轮持久化批量运行。
 * 已有一轮未取消的 control 行时沿用；否则插入新行（reset 语义：清除上一轮取消状态）。
 */
export async function beginPersistentRun(novelId, meta = {}, opts = {}) {
  const current = await latestControlRow(novelId, opts)
  if (current && ACTIVE_STATUSES.includes(current.status) && !current.cancel_requested) {
    return {
      novelId,
      running: true,
      cancelled: false,
      resumed: true,
      jobId: current.id,
      startedAt: current.started_at ? new Date(current.started_at).toISOString() : null,
      ...meta,
    }
  }

  const id = `bulkctl_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 10)}`
  const { rows } = await poolOf(opts).query(
    `INSERT INTO video_jobs (id, user_id, scope, novel_id, type, status, total, payload, started_at)
     VALUES ($1, $2, 'novel', $3, 'novel_asset_batch', 'running', 0, $4::jsonb, now())
     RETURNING id, started_at`,
    [id, meta.userId || 'system', novelId, JSON.stringify({ kind: 'control', novelId, ...meta })]
  )
  return {
    novelId,
    running: true,
    cancelled: false,
    resumed: false,
    jobId: rows[0].id,
    startedAt: new Date(rows[0].started_at).toISOString(),
  }
}

/** 持久化取消：给所有排队/运行中的批量行打取消标记；queued 的直接转 canceled。 */
export async function cancelPersistentRun(novelId, opts = {}) {
  const { rows } = await poolOf(opts).query(
    `UPDATE video_jobs
        SET cancel_requested = true,
            status = CASE WHEN status = 'queued' THEN 'canceled' ELSE status END,
            finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END,
            updated_at = now()
      WHERE novel_id = $1 AND type = ANY($2::text[]) AND status IN ('queued', 'running')
      RETURNING id, status, cancel_requested, updated_at`,
    [novelId, NOVEL_BULK_TYPES]
  )
  const cancelledAt = rows.length ? new Date(rows[0].updated_at).toISOString() : new Date().toISOString()
  return { novelId, cancelled: true, cancelledAt, jobs: rows.map((r) => r.id) }
}

/** 最新一轮是否已被取消（新一轮 beginPersistentRun 会清除）。 */
export async function isCancelledPersistent(novelId, opts = {}) {
  const current = await latestControlRow(novelId, opts)
  return Boolean(current && current.cancel_requested)
}

/** 结束当前一轮 control 行，并汇总最近一个批量任务的进度。 */
export async function finishPersistentRun(novelId, { ok = 0, failed = 0 } = {}, opts = {}) {
  const { rows } = await poolOf(opts).query(
    `UPDATE video_jobs
        SET status = 'succeeded', finished_at = now(), updated_at = now(), message = $2
      WHERE id = (
        SELECT id FROM video_jobs
         WHERE novel_id = $1 AND type = ANY($3::text[]) AND status IN ('queued', 'running')
           AND ${CONTROL_FILTER}
         ORDER BY created_at DESC
         LIMIT 1
      )
      RETURNING id, type, status, cancel_requested, total, completed, finished_at`,
    [novelId, `ok=${ok} failed=${failed}`, NOVEL_BULK_TYPES]
  )
  const control = rows[0] || (await latestControlRow(novelId, opts))
  if (!control) return null
  const job = await latestJobRow(novelId, opts)
  return {
    novelId,
    jobId: control.id,
    batchJobId: job?.id || null,
    type: control.type,
    status: control.status,
    running: ACTIVE_STATUSES.includes(control.status),
    cancelled: control.cancel_requested === true,
    ok,
    failed,
    total: job?.total ?? control.total ?? 0,
    completed: job?.completed ?? control.completed ?? 0,
    finishedAt: control.finished_at ? new Date(control.finished_at).toISOString() : null,
  }
}

/** 持久化状态查询：当前轮 control 状态 + 最近批量任务进度。 */
export async function getPersistentRunStatus(novelId, opts = {}) {
  const control = await latestControlRow(novelId, opts)
  const job = await latestJobRow(novelId, opts)
  if (!control && !job) {
    return { novelId, cancelled: false, running: false, startedAt: null, jobId: null, status: null }
  }
  return {
    novelId,
    jobId: job?.id || control?.id || null,
    controlJobId: control?.id || null,
    type: job?.type || control?.type || null,
    status: job?.status || control?.status || null,
    running: Boolean(
      (control && ACTIVE_STATUSES.includes(control.status)) || (job && ACTIVE_STATUSES.includes(job.status))
    ),
    cancelled: control?.cancel_requested === true || job?.cancel_requested === true,
    startedAt:
      job?.started_at || control?.started_at
        ? new Date(job?.started_at || control?.started_at).toISOString()
        : null,
    finishedAt:
      job?.finished_at || control?.finished_at
        ? new Date(job?.finished_at || control?.finished_at).toISOString()
        : null,
    total: job?.total ?? 0,
    completed: job?.completed ?? 0,
    message: job?.message || control?.message || '',
    error: job?.error_message || null,
  }
}

export default {
  beginRun,
  cancelRun,
  isCancelled,
  finishRun,
  getRunStatus,
  beginPersistentRun,
  cancelPersistentRun,
  isCancelledPersistent,
  finishPersistentRun,
  getPersistentRunStatus,
  NOVEL_BULK_TYPES,
}
