import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readImageSize, aspectMatches } from '../src/utils/imageSize.js'
import { validateKeyframeFile } from '../src/services/keyframeService.js'

const ONE_PX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
function fakePng(width, height, pad = 2048) {
  const buf = Buffer.from(ONE_PX_PNG)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return pad > buf.length ? Buffer.concat([buf, Buffer.alloc(pad - buf.length, 0x41)]) : buf
}

describe('imageSize / keyframe 校验', () => {
  let tmp
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-kf-val-'))
  })
  after(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('读取 PNG 尺寸', () => {
    assert.deepStrictEqual(readImageSize(fakePng(864, 1536)), { width: 864, height: 1536, format: 'png' })
  })

  it('9:16 480x832 通过；500x500 画幅失败', () => {
    const ok = path.join(tmp, 'ok.png')
    fs.writeFileSync(ok, fakePng(480, 832))
    assert.strictEqual(validateKeyframeFile(ok, '9:16').ok, true)

    const bad = path.join(tmp, 'bad.png')
    fs.writeFileSync(bad, fakePng(900, 900))
    const r = validateKeyframeFile(bad, '9:16')
    assert.strictEqual(r.ok, false)
    assert.match(r.error, /画幅/)
  })

  it('aspectMatches 容忍 3%', () => {
    assert.strictEqual(aspectMatches(480, 832, '9:16'), true)
    assert.strictEqual(aspectMatches(500, 500, '9:16'), false)
  })
})
