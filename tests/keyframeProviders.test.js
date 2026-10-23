import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ArkSeedreamProvider } from '../src/providers/arkSeedreamProvider.js'
import { ComfyuiImageProvider } from '../src/providers/comfyuiImageProvider.js'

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

function startServer(handler) {
  const server = http.createServer(handler)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` })
    )
  })
}

describe('ArkSeedreamProvider', () => {
  let ctx
  let tmp
  before(async () => {
    ctx = await startServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        ctx.lastBody = JSON.parse(raw || '{}')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: [{ b64_json: fakePng(864, 1536).toString('base64') }] }))
      })
    })
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-ark-'))
  })
  after(() => {
    ctx.server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('提交 ARK images/generations，写入 b64 图片', async () => {
    const out = path.join(tmp, 'kf.png')
    const provider = new ArkSeedreamProvider({
      arkApiKey: 'test-key',
      arkBaseUrl: ctx.url,
      arkModel: 'doubao-seedream-4-0-250828',
    })
    const r = await provider.generateKeyframe({ prompt: '少女抬头', negativePrompt: '模糊', aspectRatio: '9:16', outputPath: out })
    assert.strictEqual(r.provider, 'ark-seedream')
    assert.ok(fs.existsSync(out))
    assert.strictEqual(ctx.lastBody.model, 'doubao-seedream-4-0-250828')
    assert.ok(ctx.lastBody.prompt.includes('少女抬头'))
    assert.ok(ctx.lastBody.prompt.includes('避免'))
    assert.strictEqual(ctx.lastBody.size, '1440x2560')
    assert.strictEqual(ctx.lastBody.response_format, 'b64_json')
    assert.strictEqual(ctx.lastBody.sequential_image_generation, 'disabled')
  })

  it('本地参考图转 base64 data URL 放进 image 字段', async () => {
    const ref = path.join(tmp, 'ref.png')
    fs.writeFileSync(ref, fakePng(480, 832))
    const provider = new ArkSeedreamProvider({ arkApiKey: 'test-key', arkBaseUrl: ctx.url, arkModel: 'm' })
    await provider.generateKeyframe({ prompt: 'p', aspectRatio: '9:16', referenceImages: [ref], outputPath: path.join(tmp, 'kf2.png') })
    assert.match(ctx.lastBody.image, /^data:image\/png;base64,/)
  })

  it('缺 API key 报错', async () => {
    const provider = new ArkSeedreamProvider({ arkApiKey: '', arkBaseUrl: ctx.url, arkModel: 'm' })
    assert.strictEqual(provider.isConfigured(), false)
    await assert.rejects(() => provider.generateKeyframe({ prompt: 'p', outputPath: path.join(tmp, 'x.png') }), /未配置/)
  })
})

describe('ComfyuiImageProvider', () => {
  let ctx
  let tmp
  let workflow
  before(async () => {
    workflow = path.resolve('src/config/comfyuiWorkflows/sdxl_ipadapter_keyframe.json')
    ctx = await startServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1')
      if (u.pathname === '/upload/image') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ name: 'uploaded_ref.png' }))
        })
        return
      }
      if (u.pathname === '/prompt' && req.method === 'POST') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          ctx.lastPrompt = JSON.parse(raw)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ prompt_id: 'p1' }))
        })
        return
      }
      if (u.pathname === '/history/p1') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            p1: { status: { completed: true }, outputs: { 10: { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } },
          })
        )
        return
      }
      if (u.pathname === '/view') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(fakePng(864, 1536))
        return
      }
      res.writeHead(404)
      res.end('no')
    })
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-comfy-'))
  })
  after(() => {
    ctx.server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('上传参考图、注入提示词/尺寸/IPAdapter、下载首帧', async () => {
    const ref = path.join(tmp, 'ref.png')
    fs.writeFileSync(ref, fakePng(480, 832))
    const out = path.join(tmp, 'kf.png')
    const provider = new ComfyuiImageProvider({
      baseUrl: ctx.url,
      allowedHosts: ['127.0.0.1'],
      workflow,
      checkpoint: 'test.safetensors',
      steps: 12,
      cfg: 5,
      pollIntervalMs: 10,
      timeoutMs: 5000,
      maxRefs: 1,
    })
    const r = await provider.generateKeyframe({
      prompt: 'girl at desk',
      negativePrompt: 'blurry',
      referenceImages: [ref],
      aspectRatio: '9:16',
      outputPath: out,
    })
    assert.strictEqual(r.provider, 'comfyui')
    assert.ok(fs.existsSync(out))
    const wf = ctx.lastPrompt.prompt
    assert.strictEqual(wf['1'].inputs.ckpt_name, 'test.safetensors')
    assert.strictEqual(wf['2'].inputs.text, 'girl at desk')
    assert.strictEqual(wf['3'].inputs.text, 'blurry')
    assert.strictEqual(wf['4'].inputs.width, 864)
    assert.strictEqual(wf['4'].inputs.height, 1536)
    assert.strictEqual(wf['5'].inputs.image, 'uploaded_ref.png')
    assert.strictEqual(wf['7'].inputs.weight, 0.7)
    assert.ok(String(wf['10'].inputs.filename_prefix).startsWith('dreamreel_kf_'))
  })

  it('无参考图时报 missing_reference', async () => {
    const provider = new ComfyuiImageProvider({
      baseUrl: ctx.url,
      allowedHosts: ['127.0.0.1'],
      workflow,
      pollIntervalMs: 10,
      timeoutMs: 2000,
    })
    await assert.rejects(
      () => provider.generateKeyframe({ prompt: 'p', referenceImages: [], aspectRatio: '9:16', outputPath: path.join(tmp, 'x.png') }),
      /至少需要 1 张参考图/
    )
  })
})
