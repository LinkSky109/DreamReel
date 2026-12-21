import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { SeedanceVideoProvider, resolveSeedanceMedia } from '../src/providers/seedanceVideoProvider.js'
import { buildMergedConfig } from '../src/providers/providerResolver.js'
import config from '../src/config/index.js'

/**
 * 假 ARK API：记录提交体，回放任务状态。
 */
function startFakeArk(opts = {}) {
  const state = { submits: [], deletes: [], tokenHeaders: [], videoUrl: '', jobBody: null }
  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const u = new URL(req.url, 'http://127.0.0.1')
    state.tokenHeaders.push(req.headers.authorization || '')

    if (u.pathname === '/contents/generations/tasks' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        state.submits.push(JSON.parse(raw))
        if (opts.rejectSubmit) return send(400, { error: { message: 'bad request' } })
        send(200, { id: 'task-1' })
      })
      return
    }
    if (u.pathname === '/contents/generations/tasks/task-1') {
      if (req.method === 'DELETE') {
        state.deletes.push(true)
        return send(200, {})
      }
      return send(
        200,
        state.jobBody ||
          opts.taskBody || {
          status: 'succeeded',
            content: { video_url: state.videoUrl },
          }
      )
    }
    if (u.pathname === '/video.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' })
      return res.end('FAKEVIDEO')
    }
    send(404, { error: { message: 'not found' } })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })
    )
  })
}

function makePng(name, dir, size = 8) {
  const p = path.join(dir, name)
  fs.writeFileSync(p, Buffer.alloc(size, 0x42))
  return p
}

describe('SeedanceVideoProvider', () => {
  let ctx
  let tmpDir

  before(async () => {
    ctx = await startFakeArk()
    ctx.url = `http://127.0.0.1:${ctx.server.address().port}`
    ctx.state.videoUrl = `${ctx.url}/video.mp4`
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-seedance-'))
  })
  after(() => {
    ctx.server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function providerFor(extra = {}) {
    return new SeedanceVideoProvider({
      seedanceApiKey: 'test-key',
      seedanceBaseUrl: ctx.url,
      seedanceModel: 'doubao-seedance-2-0-260128',
      seedanceReferenceMode: 'base64',
      seedanceInlineMaxMb: 5,
      seedanceReferenceMaxCount: 8,
      seedanceReferenceRole: 'first_frame',
      seedanceNegativePrompt: true,
      storagePath: tmpDir,
      ...extra,
    })
  }

  it('缺 API key 时提交报错', async () => {
    const p = new SeedanceVideoProvider({ seedanceApiKey: '', seedanceBaseUrl: ctx.url, storagePath: tmpDir })
    await assert.rejects(() => p.generateVideo({ prompt: 'x' }), /Seedance API key not configured/)
    assert.strictEqual(p.isConfigured(), false)
  })

  it('base64 模式把本地/存储路径参考图转成 data URL 并带 first_frame 角色', async () => {
    const ref = makePng('ref.png', tmpDir)
    const p = providerFor()
    const { taskId } = await p.generateVideo({
      prompt: '少女抬头',
      duration: 5,
      aspectRatio: '9:16',
      referenceImages: [ref],
    })
    assert.strictEqual(taskId, 'task-1')
    const body = ctx.state.submits[0]
    assert.strictEqual(body.model, 'doubao-seedance-2-0-260128')
    const img = body.content.find((c) => c.type === 'image_url')
    assert.ok(img, '缺少 image_url 内容块')
    assert.match(img.image_url.url, /^data:image\/png;base64,/)
    assert.strictEqual(img.image_url.role, 'first_frame')
    assert.strictEqual(body.content[0].text, '少女抬头')
    assert.ok(ctx.state.tokenHeaders[0].startsWith('Bearer test-key'))
  })

  it('多参考图按 角色→场景→道具 排序、primary 优先并裁剪到上限', async () => {
    const a = makePng('prop.png', tmpDir)
    const b = makePng('scene.png', tmpDir)
    const c = makePng('charA.png', tmpDir)
    const d = makePng('charB.png', tmpDir)
    const p = providerFor({ seedanceReferenceMaxCount: 3 })
    await p.generateVideo({
      prompt: 'p',
      duration: 5,
      aspectRatio: '16:9',
      referenceImages: [
        { url: a, role: 'prop' },
        { url: b, role: 'scene' },
        { url: c, role: 'character' },
        { url: d, role: 'character', primary: true },
      ],
    })
    const body = ctx.state.submits[ctx.state.submits.length - 1]
    const imgs = body.content.filter((x) => x.type === 'image_url').map((x) => x.image_url)
    assert.strictEqual(imgs.length, 3)
    const b64 = (p) => `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`
    assert.deepStrictEqual(
      imgs.map((x) => x.url),
      [b64(d), b64(c), b64(b)]
    )
    assert.deepStrictEqual(
      imgs.map((x) => x.role),
      ['first_frame', 'reference_image', 'reference_image']
    )
  })

  it('支持负面词时传 negative_prompt，不支持时不传', async () => {
    const p = providerFor()
    await p.generateVideo({ prompt: 'p', duration: 5, aspectRatio: '9:16', negativePrompt: '模糊,低质量' })
    assert.strictEqual(ctx.state.submits.at(-1).negative_prompt, '模糊,低质量')

    const p2 = providerFor({ seedanceNegativePrompt: false })
    await p2.generateVideo({ prompt: 'p', duration: 5, aspectRatio: '9:16', negativePrompt: '模糊' })
    assert.strictEqual('negative_prompt' in ctx.state.submits.at(-1), false)
    assert.strictEqual(p2.capabilities().negativePrompt, false)
  })

  it('时长/比例按模型能力校验', async () => {
    const p = providerFor()
    const caps = p.capabilities()
    assert.strictEqual(caps.duration.max, 15) // 2.0 系列约 15s
    await assert.rejects(
      () => p.generateVideo({ prompt: 'p', duration: 40, aspectRatio: '9:16' }),
      /Seedance 时长/
    )
    await assert.rejects(
      () => p.generateVideo({ prompt: 'p', duration: 5, aspectRatio: '4:5' }),
      /画面比例/
    )
    const p25 = providerFor({ seedanceModel: 'doubao-seedance-2-5' })
    assert.strictEqual(p25.capabilities().duration.max, 30)
  })

  it('直连 http(s) URL 原样透传，不发 /storage 相对路径', async () => {
    const p = providerFor()
    await p.generateVideo({
      prompt: 'p',
      duration: 5,
      aspectRatio: '9:16',
      referenceImages: ['https://cdn.example.com/ref.png'],
    })
    const img = ctx.state.submits.at(-1).content.find((x) => x.type === 'image_url')
    assert.strictEqual(img.image_url.url, 'https://cdn.example.com/ref.png')
  })

  it('seedance-remote 使用远程模型/凭据，而不是直连模型', async () => {
    const saved = {
      directModel: config.video.seedanceModel,
      remoteModel: config.video.seedanceRemoteModel,
      remoteUrl: config.video.seedanceRemoteUrl,
      remoteToken: config.video.seedanceRemoteToken,
    }
    config.video.seedanceModel = 'direct-model-x'
    config.video.seedanceRemoteModel = 'remote-model-y'
    config.video.seedanceRemoteUrl = ctx.url
    config.video.seedanceRemoteToken = 'remote-token'
    try {
      const merged = buildMergedConfig('video', 'seedance-remote')
      assert.strictEqual(merged.seedanceModel, 'remote-model-y')
      assert.strictEqual(merged.model, 'remote-model-y')

      const p = new SeedanceVideoProvider(merged)
      assert.strictEqual(p.model, 'remote-model-y')
      await p.generateVideo({ prompt: 'p', duration: 5, aspectRatio: '9:16' })
      assert.strictEqual(ctx.state.submits.at(-1).model, 'remote-model-y')
      assert.match(ctx.state.tokenHeaders.at(-1), /^Bearer remote-token$/)
    } finally {
      config.video.seedanceModel = saved.directModel
      config.video.seedanceRemoteModel = saved.remoteModel
      config.video.seedanceRemoteUrl = saved.remoteUrl
      config.video.seedanceRemoteToken = saved.remoteToken
    }
  })

  it('backend 接口：submit → poll → fetch → cancel', async () => {
    const p = providerFor()
    const out = path.join(tmpDir, 'out.mp4')
    const req = {
      backend: 'seedance',
      model: 'doubao-seedance-2-0-260128',
      episode: { novelId: 'n1', episodeId: 'e1', episodeNo: 1 },
      shots: [
        {
          shotId: 's1',
          index: 1,
          duration: 5,
          referenceImages: [],
          prompts: { seedance20: '少女转身' },
          aspectRatio: '9:16',
          resolution: '720p',
        },
      ],
    }
    const submitted = await p.submit(req)
    assert.deepStrictEqual(submitted, { remoteId: 'task-1', state: 'queued' })
    assert.strictEqual(ctx.state.submits.at(-1).content[0].text, '少女转身')

    const status = await p.poll('task-1')
    assert.strictEqual(status.state, 'completed')
    assert.match(status.videoUrl, /\/video\.mp4$/)

    const fetched = await p.fetch('task-1', { outputPath: out })
    assert.strictEqual(fetched.filePath, out)
    assert.strictEqual(fs.readFileSync(out, 'utf-8'), 'FAKEVIDEO')

    await p.cancel('task-1')
    assert.strictEqual(ctx.state.deletes.length, 1)
  })

  it('submit 拒绝多镜请求（单镜后端）', async () => {
    const p = providerFor()
    const req = { episode: {}, shots: [{ prompts: {} }, { prompts: {} }] }
    await assert.rejects(() => p.submit(req), /单镜/)
  })

  it('resolveSeedanceMedia：超内联上限报错并提示', () => {
    const big = makePng('big.png', tmpDir, 2048)
    assert.throws(
      () => resolveSeedanceMedia(big, { mode: 'base64', inlineMaxMb: 0.001, storagePath: tmpDir }),
      /内联上限/
    )
  })

  it('resolveSeedanceMedia：url 模式生成 HMAC 签名 URL', () => {
    const p = makePng('sign.png', tmpDir)
    const virtual = '/storage/images/sign.png'
    // 让函数按 virtual 路径签名：直接传虚拟路径时需存在对应 storage 文件
    fs.mkdirSync(path.join(tmpDir, 'images'), { recursive: true })
    fs.copyFileSync(p, path.join(tmpDir, 'images', 'sign.png'))
    const url = resolveSeedanceMedia(virtual, {
      mode: 'url',
      mediaBaseUrl: 'https://media.example.com/',
      signingSecret: 's3cret',
      storagePath: tmpDir,
    })
    assert.ok(url.startsWith('https://media.example.com/storage/images/sign.png?expires='))
    const u = new URL(url)
    const expires = u.searchParams.get('expires')
    const expected = crypto.createHmac('sha256', 's3cret').update(`${virtual}${expires}`).digest('hex')
    assert.strictEqual(u.searchParams.get('sig'), expected)
  })

  it('resolveSeedanceMedia：data URL 与直连 URL 透传，upload 模式报未实现', () => {
    const dataUrl = 'data:image/png;base64,QUJD'
    assert.strictEqual(resolveSeedanceMedia(dataUrl, { storagePath: tmpDir }), dataUrl)
    assert.strictEqual(
      resolveSeedanceMedia('https://cdn.example.com/x.png', { storagePath: tmpDir }),
      'https://cdn.example.com/x.png'
    )
    const local = makePng('up.png', tmpDir)
    assert.throws(() => resolveSeedanceMedia(local, { mode: 'upload', storagePath: tmpDir }), /upload/)
  })

  it('resolveSeedanceMedia：拒绝 /storage 路径穿越', () => {
    assert.throws(
      () => resolveSeedanceMedia('/storage/../../etc/passwd', { storagePath: tmpDir }),
      (err) => {
        assert.strictEqual(err.code, 'invalid_reference')
        return true
      }
    )
  })
})
