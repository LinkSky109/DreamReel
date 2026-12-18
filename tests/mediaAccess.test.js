import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import config from '../src/config/index.js'
import { mediaAccess } from '../src/middleware/mediaAccess.js'

const original = {
  enforce: config.auth.enforce,
  allowAnonymous: config.auth.allowAnonymous,
}

function invoke(url) {
  let status = null
  let nextCalled = false
  const req = { originalUrl: url, headers: {}, query: {} }
  const res = {
    status(code) {
      status = code
      return this
    },
    json() {
      return this
    },
  }
  mediaAccess(req, res, () => {
    nextCalled = true
  })
  return { status, nextCalled }
}

beforeEach(() => {
  config.auth.enforce = false
  config.auth.allowAnonymous = true
})

afterEach(() => {
  config.auth.enforce = original.enforce
  config.auth.allowAnonymous = original.allowAnonymous
})

describe('mediaAccess 匿名模式', () => {
  it('开发/测试允许匿名时放行受保护媒体（与 /api 一致）', () => {
    const result = invoke('/storage/images/novels/n1/assets/a.png')
    assert.equal(result.nextCalled, true)
    assert.equal(result.status, null)
  })

  it('强制登录时匿名媒体仍返回 401', () => {
    config.auth.enforce = true
    config.auth.allowAnonymous = false
    const result = invoke('/storage/images/novels/n1/assets/a.png')
    assert.equal(result.nextCalled, false)
    assert.equal(result.status, 401)
  })

  it('公开目录始终放行', () => {
    config.auth.enforce = true
    config.auth.allowAnonymous = false
    const result = invoke('/storage/scenes/mars.png')
    assert.equal(result.nextCalled, true)
    assert.equal(result.status, null)
  })
})
