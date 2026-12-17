import { fail } from '../http/respond.js'
import { getRedisClient } from '../services/redisClient.js'

/**
 * 固定窗口限流：默认进程内；配置 REDIS_URL 后切到 Redis，多实例共享计数。
 * 超限返回 429 + RATE_LIMITED，并带 RateLimit-* 头。
 */
const buckets = new Map() // key -> { count, resetAt }
let sweeper = null

function sweep() {
  const now = Date.now()
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key)
  }
}

function ensureSweeper(windowMs) {
  if (sweeper) return
  sweeper = setInterval(sweep, Math.max(windowMs, 30000))
  sweeper.unref?.()
}

function memoryHit(key, windowMs) {
  const now = Date.now()
  let entry = buckets.get(key)
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs }
    buckets.set(key, entry)
  }
  entry.count += 1
  return { count: entry.count, ttlMs: Math.max(0, entry.resetAt - now), resetAt: entry.resetAt }
}

async function redisHit(redis, key, windowMs) {
  // 首次请求用 SET NX PX 原子地写入计数与 TTL（参考 idempotency.js 的 SET NX PX），
  // 避免 INCR 与 PEXPIRE 之间进程崩溃留下永久计数 key。
  const created = await redis.set(key, '1', { NX: true, PX: windowMs })
  if (created) return { count: 1, ttlMs: windowMs, resetAt: Date.now() + windowMs }

  const count = await redis.incr(key)
  let ttlMs = await redis.pTTL(key)
  if (ttlMs < 0) {
    // 旧版本遗留的无 TTL key：只补 TTL，不重置计数。
    // 不能 DEL 后重建，否则调用方可通过消耗配额把窗口清零、绕过限流。
    await redis.pExpire(key, windowMs)
    ttlMs = windowMs
  }
  ttlMs = Math.max(0, ttlMs)
  return { count, ttlMs, resetAt: Date.now() + ttlMs }
}

export function rateLimit({
  windowMs = 60_000,
  max = 600,
  bucket = 'default',
  keyGenerator,
  skip,
  redis = null,
} = {}) {
  ensureSweeper(windowMs)
  return async (req, res, next) => {
    if (req.method === 'OPTIONS' || (skip && skip(req))) return next()
    const identity = keyGenerator ? keyGenerator(req) : req.auth?.userId || req.ip || 'anonymous'
    const key = `ratelimit:${bucket}:${identity}`

    let hit
    try {
      const client = redis || (await getRedisClient())
      hit = client ? await redisHit(client, key, windowMs) : memoryHit(key, windowMs)
    } catch {
      hit = memoryHit(key, windowMs)
    }

    const remaining = Math.max(0, max - hit.count)
    res.setHeader('RateLimit-Limit', String(max))
    res.setHeader('RateLimit-Remaining', String(remaining))
    res.setHeader('RateLimit-Reset', String(Math.ceil(hit.resetAt / 1000)))
    if (hit.count > max) {
      res.setHeader('Retry-After', String(Math.ceil(hit.ttlMs / 1000)))
      return fail(res, 429, 'RATE_LIMITED', '请求过于频繁，请稍后重试', { bucket, retryAfterMs: hit.ttlMs })
    }
    return next()
  }
}

export function resetRateLimits() {
  buckets.clear()
}
