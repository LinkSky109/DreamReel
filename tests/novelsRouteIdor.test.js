import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import request from 'supertest'

/**
 * 小说路由 IDOR 回归：用户 A 不得读写用户 B 的小说。
 *
 * - 配置 REQUIRE_AUTH=true，身份来自 Bearer token（identity → req.userId）；
 * - 他人小说统一 404（与不存在同码，避免枚举 ID）；
 * - 组织管理员（owner 角色）可跨 owner 访问；
 * - 需要 PostgreSQL 测试库（TEST_DATABASE_URL 以 _test 结尾）。
 */
const testStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-novel-idor-'))
process.env.NODE_ENV = 'test'
process.env.REQUIRE_AUTH = 'true'
process.env.ALLOW_ANONYMOUS = 'false'
process.env.STORAGE_PATH = testStorage
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-dreamreel-testing-only-32chars'

const { default: app } = await import('../src/server.js')
await import('./helpers/pg-teardown.js')
const { createNovelProject, deleteNovelProject, novelDir } = await import(
  '../src/services/novelProjectService.js'
)
const { novelReadService } = await import('../src/services/novelReadService.js')
const { authService } = await import('../src/services/authService.js')
const { storageService } = await import('../src/services/storageService.js')

const password = 'secret-123'

function registerAs(prefix, roles = []) {
  const stamp = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  const result = authService.register({
    username: stamp,
    email: `${stamp}@example.com`,
    password,
  })
  if (roles.length) storageService.data.users[result.user.id].roles = roles
  return result
}

function authed(token) {
  return { Authorization: `Bearer ${token}` }
}

let userA
let userB
let admin
let novelB

before(async () => {
  userA = registerAs('idor-a')
  userB = registerAs('idor-b')
  admin = registerAs('idor-admin', ['owner'])
  novelB = await createNovelProject({ title: '用户 B 的小说', ownerId: userB.user.id })
})

after(async () => {
  if (novelB) await deleteNovelProject(novelB.id).catch(() => {})
  try {
    fs.rmSync(novelDir(novelB?.id || 'missing'), { recursive: true, force: true })
  } catch {
    /* 忽略清理错误 */
  }
  if (storageService.saveTimer) clearTimeout(storageService.saveTimer)
  fs.rmSync(testStorage, { recursive: true, force: true })
})

describe('小说路由 owner 隔离（IDOR）', () => {
  it('创建时写入当前用户 owner', async () => {
    const res = await request(app)
      .post('/api/novels')
      .set(authed(userA.token))
      .send({ title: 'A 的小说' })
    assert.equal(res.status, 201, JSON.stringify(res.body))
    assert.equal(res.body.data.ownerId, userA.user.id)

    const stored = await novelReadService.get(res.body.data.id, { ownerId: userA.user.id })
    assert.equal(stored.ownerId, userA.user.id)
    await deleteNovelProject(res.body.data.id)
  })

  it('列表只返回自己的小说', async () => {
    // 测试库在同一轮内被多个测试文件共享：其他文件可能刚好在删除自己的小说（主行还在、
    // 详情已读不到），列表接口因此短暂 400。重试只针对这个瞬时窗口，断言不变。
    const resA = await listWithRetry(userA.token)
    assert.equal(resA.status, 200, `A 的列表请求失败：${JSON.stringify(resA.body)}`)
    const resB = await listWithRetry(userB.token)
    assert.equal(resB.status, 200, `B 的列表请求失败：${JSON.stringify(resB.body)}`)

    assert.ok(!resA.body.data.some((n) => n.id === novelB.id), 'A 的列表不得包含 B 的小说')
    assert.ok(resB.body.data.some((n) => n.id === novelB.id), 'B 的列表应包含自己的小说')
  })

  /** GET /api/novels，遇到并发删除留下的瞬时 400 时短暂重试，返回最终响应。 */
  async function listWithRetry(token) {
    for (let attempt = 1; ; attempt += 1) {
      const res = await request(app).get('/api/novels').set(authed(token))
      if (res.status !== 400 || attempt >= 5) return res
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt))
    }
  }

  it('读取他人小说返回 404', async () => {
    const res = await request(app).get(`/api/novels/${novelB.id}`).set(authed(userA.token))
    assert.equal(res.status, 404)
    assert.equal(res.body.success, false)
  })

  it('不存在的 id 返回 404（不是 400）', async () => {
    const res = await request(app).get('/api/novels/0123456789abcdef').set(authed(userA.token))
    assert.equal(res.status, 404, JSON.stringify(res.body))
    assert.equal(res.body.success, false)
  })

  it('非法格式的 id 返回 400', async () => {
    const res = await request(app).get('/api/novels/bad.id%20x').set(authed(userA.token))
    assert.equal(res.status, 400, JSON.stringify(res.body))
    assert.equal(res.body.success, false)
  })

  it('写他人小说返回 404 且不生效', async () => {
    const res = await request(app)
      .put(`/api/novels/${novelB.id}/style`)
      .set(authed(userA.token))
      .send({ scope: 'book', name: '被篡改' })
    assert.equal(res.status, 404)

    const after = await novelReadService.get(novelB.id, { ownerId: userB.user.id })
    assert.notEqual(after.style?.name, '被篡改')
  })

  it('删除他人小说返回 404 且项目仍在', async () => {
    const res = await request(app).delete(`/api/novels/${novelB.id}`).set(authed(userA.token))
    assert.equal(res.status, 404)
    const still = await novelReadService.get(novelB.id, { ownerId: userB.user.id })
    assert.equal(still.id, novelB.id)
  })

  it('组织管理员可跨 owner 读取', async () => {
    const res = await request(app).get(`/api/novels/${novelB.id}`).set(authed(admin.token))
    assert.equal(res.status, 200)
    assert.equal(res.body.data.id, novelB.id)
  })

  it('未登录访问返回 401', async () => {
    const res = await request(app).get('/api/novels')
    assert.equal(res.status, 401)
  })
})
