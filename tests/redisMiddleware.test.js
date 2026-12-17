import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import request from 'supertest'

/**
 * R3-T3.8（首片）：Redis 限流/幂等抽象 + 安全响应头。
 * 无 Redis 服务时用 fake client 验证语义；真实多实例由部署环境验证。
 */
const testStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-redis-mw-'))
process.env.NODE_ENV = 'test'
process.env.REQUIRE_AUTH = 'false'
process.env.STORAGE_PATH = testStorage
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-for-dreamreel-testing-only-32chars'

const { default: app } = await import('../src/server.js')
await import('./helpers/pg-teardown.js')
const { rateLimit } = await import('../src/middleware/rateLimit.js')
const { idempotency } = await import('../src/middleware/idempotency.js')
const { storageService } = await import('../src/services/storageService.js')

function fakeRedis() {
  const store = new Map()
  // 惰性过期：读取时清掉已过期的 key，模拟 Redis 的 TTL 语义。
  const alive = (key) => {
    const entry = store.get(key)
    if (!entry) return null
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      store.delete(key)
      return null
    }
    return entry
  }
  return {
    store,
    async incr(key) {
      const entry = alive(key)
      const next = Number(entry?.value || 0) + 1
      store.set(key, { value: next, expiresAt: entry?.expiresAt ?? null })
      return next
    },
    async pExpire(key, ms) {
      const entry = alive(key)
      if (!entry) return 0
      entry.expiresAt = Date.now() + ms
      return 1
    },
    async pTTL(key) {
      const entry = alive(key)
      if (!entry) return -2
      if (entry.expiresAt === null) return -1
      return Math.max(0, entry.expiresAt - Date.now())
    },
    async get(key) {
      return alive(key)?.value ?? null
    },
    async set(key, value, options = {}) {
      if (options.NX && alive(key)) return null
      store.set(key, { value, expiresAt: options.PX ? Date.now() + options.PX : null })
      return 'OK'
    },
    async del(key) {
      store.delete(key)
      return 1
    },
  }
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    req: { id: 'test-req' },
    getHeader(key) {
      return this.headers[key]
    },
    setHeader(key, value) {
      this.headers[key] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function mockReq(headers = {}) {
  return {
    method: 'POST',
    baseUrl: '/api',
    path: '/items',
    ip: '127.0.0.1',
    auth: { userId: 'u1' },
    get(name) {
      return headers[name.toLowerCase()]
    },
  }
}

before(() => {
  // app import 即可，无需额外准备
})

after(() => {
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(testStorage, { recursive: true, force: true })
})

describe('Redis 限流', () => {
  it('超过 max 返回 429，并在 fake Redis 中共享计数', async () => {
    const redis = fakeRedis()
    const mw = rateLimit({ windowMs: 60_000, max: 2, bucket: 'test', redis })
    const req = { method: 'GET', ip: '1.2.3.4', auth: null }
    const statuses = []
    for (let i = 0; i < 3; i++) {
      const res = mockRes()
      await mw(req, res, () => {})
      statuses.push(res.statusCode)
    }
    assert.deepEqual(statuses, [200, 200, 429])
  })

  it('首次请求为计数 key 设置与窗口一致的 TTL', async () => {
    const redis = fakeRedis()
    const windowMs = 60_000
    const mw = rateLimit({ windowMs, max: 5, bucket: 'ttl-first', redis })
    const res = mockRes()
    await mw({ method: 'GET', ip: '10.0.0.1', auth: null }, res, () => {})
    const ttl = await redis.pTTL('ratelimit:ttl-first:10.0.0.1')
    assert.ok(ttl > 0 && ttl <= windowMs, `ttl 应在 (0, ${windowMs}] 内，实际 ${ttl}`)
  })

  it('窗口内计数累加且不延长 TTL', async () => {
    const redis = fakeRedis()
    const mw = rateLimit({ windowMs: 60_000, max: 5, bucket: 'accumulate', redis })
    const req = { method: 'GET', ip: '10.0.0.2', auth: null }
    const key = 'ratelimit:accumulate:10.0.0.2'
    const res1 = mockRes()
    await mw(req, res1, () => {})
    const ttlAfterFirst = await redis.pTTL(key)
    const res2 = mockRes()
    await mw(req, res2, () => {})
    assert.equal(res1.headers['RateLimit-Remaining'], '4')
    assert.equal(res2.headers['RateLimit-Remaining'], '3')
    assert.equal(redis.store.get(key).value, 2)
    assert.ok((await redis.pTTL(key)) <= ttlAfterFirst, 'TTL 不应被后续请求延长')
  })

  it('窗口过期后计数重置', async () => {
    const redis = fakeRedis()
    const mw = rateLimit({ windowMs: 30, max: 5, bucket: 'expire', redis })
    const req = { method: 'GET', ip: '10.0.0.3', auth: null }
    await mw(req, mockRes(), () => {})
    await mw(req, mockRes(), () => {})
    assert.equal(Number(redis.store.get('ratelimit:expire:10.0.0.3').value), 2)
    await new Promise((resolve) => setTimeout(resolve, 40))
    const res = mockRes()
    await mw(req, res, () => {})
    assert.equal(res.headers['RateLimit-Remaining'], '4')
    assert.equal(Number(redis.store.get('ratelimit:expire:10.0.0.3').value), 1)
  })

  it('无 TTL 的旧 key 只补 TTL，不重置计数', async () => {
    const redis = fakeRedis()
    const windowMs = 60_000
    const key = 'ratelimit:legacy:10.0.0.4'
    // 模拟旧版本遗留：有计数但没有过期时间。
    redis.store.set(key, { value: 3, expiresAt: null })
    assert.equal(await redis.pTTL(key), -1)
    const mw = rateLimit({ windowMs, max: 5, bucket: 'legacy', redis })
    const res = mockRes()
    await mw({ method: 'GET', ip: '10.0.0.4', auth: null }, res, () => {})
    assert.equal(res.headers['RateLimit-Remaining'], '1')
    assert.equal(redis.store.get(key).value, 4)
    const ttl = await redis.pTTL(key)
    assert.ok(ttl > 0 && ttl <= windowMs, `旧 key 应被补上 TTL，实际 ${ttl}`)
  })
})

describe('Redis 幂等', () => {
  it('重复 key 命中处理中返回 409，完成后重放', async () => {
    const redis = fakeRedis()
    const mw = idempotency({ ttlMs: 60_000, redis })
    const headers = { 'idempotency-key': 'key-1' }

    const res1 = mockRes()
    let called = false
    await mw(mockReq(headers), res1, () => {
      called = true
    })
    assert.equal(called, true)

    const res2 = mockRes()
    let called2 = false
    await mw(mockReq(headers), res2, () => {
      called2 = true
    })
    assert.equal(called2, false)
    assert.equal(res2.statusCode, 409)

    res1.status(200)
    res1.json({ ok: true })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const res3 = mockRes()
    let called3 = false
    await mw(mockReq(headers), res3, () => {
      called3 = true
    })
    assert.equal(called3, false)
    assert.equal(res3.statusCode, 200)
    assert.deepEqual(res3.body, { ok: true })
    assert.equal(res3.headers['Idempotent-Replayed'], 'true')
  })
})

describe('安全响应头', () => {
  it('健康检查带 CSP/框架防护，测试环境不带 HSTS', async () => {
    const res = await request(app).get('/health')
    assert.equal(res.status, 200)
    assert.match(res.headers['content-security-policy'], /default-src 'self'/)
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/)
    assert.equal(res.headers['x-frame-options'], 'DENY')
    assert.equal(res.headers['strict-transport-security'], undefined)
  })
})
