import { describe, it, before, after } from 'node:test'
import assert from 'node:assert'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FilmServiceProvider, buildFilmJobSpec } from '../src/providers/filmServiceProvider.js'
import { VideoBackendError } from '../src/providers/videoBackend.js'

function startFakeFilmService(opts = {}) {
  const state = {
    submits: [],
    cancels: [],
    headers: [],
    jobBody: opts.jobBody ?? null,
    submitError: opts.submitError ?? null,
    fileError: opts.fileError ?? null,
    logError: opts.logError ?? null,
  }
  const server = http.createServer((req, res) => {
    const sendJson = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const u = new URL(req.url, 'http://127.0.0.1')
    state.headers.push({ token: req.headers['x-auth-token'] || '' })

    if (u.pathname === '/health') {
      return sendJson(opts.healthCode ?? 200, { comfy: true, queue: 0, jobs: 0 })
    }
    if (u.pathname === '/jobs' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        state.submits.push(JSON.parse(raw))
        if (state.submitError) return sendJson(state.submitError.code, state.submitError.body)
        sendJson(200, { id: 'job-1' })
      })
      return
    }
    if (u.pathname === '/jobs/job-1' && req.method === 'GET') {
      return sendJson(200, state.jobBody ?? opts.jobBody ?? { id: 'job-1', state: 'running', stage: 'generating' })
    }
    if (u.pathname === '/jobs/job-1/file') {
      if (state.fileError) return sendJson(state.fileError.code, state.fileError.body)
      res.writeHead(200, { 'Content-Type': 'video/mp4' })
      return res.end('FILMDATA')
    }
    if (u.pathname === '/jobs/job-1/log') {
      if (state.logError) return sendJson(state.logError.code, state.logError.body)
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      return res.end('line1\nline2')
    }
    if (u.pathname === '/jobs/job-1/cancel' && req.method === 'POST') {
      state.cancels.push(true)
      return sendJson(200, { ok: true })
    }
    sendJson(404, { error: 'not found' })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })
    )
  })
}

describe('FilmServiceProvider', () => {
  let ctx
  let tmpDir
  let keyframeA
  let keyframeB

  before(async () => {
    ctx = await startFakeFilmService()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-film-'))
    keyframeA = path.join(tmpDir, 'a.png')
    keyframeB = path.join(tmpDir, 'b.png')
    fs.writeFileSync(keyframeA, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
    fs.writeFileSync(keyframeB, Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]))
  })
  after(() => {
    ctx.server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function providerFor(extra = {}) {
    return new FilmServiceProvider({
      filmService: {
        url: ctx.url,
        token: 'tok-1',
        minShots: 2,
        maxShots: 6,
        minFrames: 9,
        maxFrames: 121,
        inlineMaxMb: 5,
        ...extra,
      },
      storagePath: tmpDir,
    })
  }

  function shotReq(over = {}) {
    return {
      shotId: over.shotId ?? 's1',
      index: over.index ?? 1,
      duration: over.duration ?? 3.4,
      frames: over.frames,
      keyframeUrl: over.keyframeUrl === undefined ? keyframeA : over.keyframeUrl,
      referenceImages: over.referenceImages ?? [],
      prompts: over.prompts ?? { motion: 'The figure slowly lifts its head. Slow push-in.' },
      aspectRatio: over.aspectRatio ?? '9:16',
      resolution: over.resolution ?? '720p',
      seed: over.seed ?? 2026102001,
    }
  }

  function makeReq(shots) {
    return {
      backend: 'film-service',
      name: 'ep3-part1',
      episode: { novelId: 'n1', episodeId: 'e1', episodeNo: 3 },
      shots,
    }
  }

  it('capabilities 与 8189 能力对齐', () => {
    const caps = providerFor().capabilities()
    assert.strictEqual(caps.kind, 'multi-shot-film')
    assert.strictEqual(caps.referenceImages, 0)
    assert.strictEqual(caps.negativePrompt, false)
    assert.deepStrictEqual(caps.aspectRatios, ['16:9', '9:16'])
    assert.strictEqual(caps.frameRule, '4n+1')
    assert.strictEqual(caps.maxShotsPerJob, 6)
    assert.strictEqual(caps.audio, false)
    assert.strictEqual(caps.output, 'film')
    assert.strictEqual(caps.async, true)
  })

  it('提交 2 镜 job：wire body / token header / remoteId', async () => {
    const p = providerFor()
    const req = makeReq([shotReq(), shotReq({ shotId: 's2', index: 2, keyframeUrl: keyframeB, seed: 2026102002 })])
    const res = await p.submit(req)
    assert.deepStrictEqual(res, { remoteId: 'job-1', state: 'queued' })

    const body = ctx.state.submits[0]
    assert.strictEqual(body.name, 'ep3-part1')
    assert.strictEqual(body.orientation, 'portrait')
    assert.strictEqual(body.quality, 'standard')
    assert.strictEqual(body.deliver_height, 720)
    assert.deepStrictEqual(body.grade, { ramp_preset: 'crodil' })
    assert.strictEqual(body.shots.length, 2)
    assert.deepStrictEqual(body.shots.map((s) => s.tag), ['a', 'b'])
    assert.strictEqual(body.shots[0].frames, 81) // duration 3.4 @24fps → 4n+1
    assert.strictEqual(body.shots[0].prompt, 'The figure slowly lifts its head. Slow push-in.')
    assert.strictEqual(body.shots[0].seed, 2026102001)
    assert.strictEqual(body.shots[0].image_base64, fs.readFileSync(keyframeA).toString('base64'))
    assert.strictEqual(ctx.state.headers[0].token, 'tok-1')
  })

  it('镜头数必须在 2–6：1 镜与 7 镜均拒绝', async () => {
    const p = providerFor()
    await assert.rejects(() => p.submit(makeReq([shotReq()])), (err) => {
      assert.ok(err instanceof VideoBackendError)
      assert.strictEqual(err.code, 'invalid_shot_count')
      return true
    })
    const seven = Array.from({ length: 7 }, (_, i) => shotReq({ shotId: `s${i + 1}`, index: i + 1 }))
    await assert.rejects(() => p.submit(makeReq(seven)), /2–6|2-6/)
  })

  it('同一 film job 不允许混合画面比例', async () => {
    const p = providerFor()
    await assert.rejects(
      () => p.submit(makeReq([shotReq({ aspectRatio: '9:16' }), shotReq({ aspectRatio: '16:9' })])),
      (err) => {
        assert.strictEqual(err.code, 'invalid_aspect_ratio')
        return true
      }
    )
  })

  it('frames 必须 4n+1、缺 prompt、缺首帧分别报错', async () => {
    const p = providerFor()
    await assert.rejects(() => p.submit(makeReq([shotReq({ frames: 80 }), shotReq()])), /4n\+1/)
    await assert.rejects(
      () => p.submit(makeReq([shotReq({ prompts: {} }), shotReq()])),
      /prompt/
    )
    await assert.rejects(
      () => p.submit(makeReq([shotReq({ keyframeUrl: null }), shotReq()])),
      /keyframe|首帧/
    )
  })

  it('只接受英文 motion prompt：seedance 提示词不能代替', async () => {
    const p = providerFor()
    await assert.rejects(
      () =>
        p.submit(
          makeReq([
            shotReq({ prompts: { seedance25: '中文画面描述', seedance20: '中文画面描述' } }),
            shotReq(),
          ])
        ),
      (err) => {
        assert.strictEqual(err.code, 'missing_motion_prompt')
        return true
      }
    )
  })

  it('buildFilmJobSpec 生成合规 spec（frames 由 duration 推导）', () => {
    const spec = buildFilmJobSpec(makeReq([shotReq(), shotReq()]), {
      storagePath: tmpDir,
      inlineMaxMb: 5,
    })
    assert.strictEqual(spec.name, 'ep3-part1')
    assert.strictEqual(spec.orientation, 'portrait')
    assert.deepStrictEqual(spec.shots.map((s) => s.frames), [81, 81])
    assert.strictEqual(spec.shots[0].image_base64.length > 0, true)
  })

  it('job 名优先取 metadata.name（多段任务不重名）', () => {
    const req = makeReq([shotReq(), shotReq()])
    delete req.name
    req.metadata = { name: 'ep3-part2' }
    const spec = buildFilmJobSpec(req, { storagePath: tmpDir, inlineMaxMb: 5 })
    assert.strictEqual(spec.name, 'ep3-part2')
  })

  it('HTTP 模式 keyframe 不支持远程 URL（SMB 仅文档说明）', async () => {
    const p = providerFor()
    await assert.rejects(
      () => p.submit(makeReq([shotReq({ keyframeUrl: 'https://cdn.example.com/kf.png' }), shotReq()])),
      /base64|SMB/
    )
  })

  it('轮询状态映射：running/generating、done+qa、failed', async () => {
    const p = providerFor()
    let st = await p.poll('job-1')
    assert.strictEqual(st.state, 'generating')

    ctx.state.jobBody = { id: 'job-1', state: 'done', stage: 'done', qa_ok: true }
    st = await p.poll('job-1')
    assert.strictEqual(st.state, 'completed')

    ctx.state.jobBody = { id: 'job-1', state: 'done', stage: 'done', qa_ok: false }
    st = await p.poll('job-1')
    assert.strictEqual(st.state, 'completed_with_warning')

    ctx.state.jobBody = { id: 'job-1', state: 'failed', stage: 'generating', error: 'OOM' }
    st = await p.poll('job-1')
    assert.strictEqual(st.state, 'failed')
    assert.strictEqual(st.error, 'OOM')
  })

  it('fetch 下载成片到指定路径；未就绪 404 映射为 not_ready', async () => {
    const p = providerFor()
    const out = path.join(tmpDir, 'film.mp4')
    const fetched = await p.fetch('job-1', { outputPath: out })
    assert.strictEqual(fetched.filePath, out)
    assert.strictEqual(fs.readFileSync(out, 'utf-8'), 'FILMDATA')
  })

  it('fetch 404 与 401 错误映射', async () => {
    const errCtx = await startFakeFilmService({
      fileError: { code: 404, body: { error: 'result not ready' } },
      logError: { code: 404, body: { error: 'no log' } },
    })
    try {
      const p = new FilmServiceProvider({
        filmService: { url: errCtx.url, token: 'tok-1', minShots: 2, maxShots: 6 },
        storagePath: tmpDir,
      })
      await assert.rejects(
        () => p.fetch('job-1', { outputPath: path.join(tmpDir, 'x.mp4') }),
        (err) => {
          assert.strictEqual(err.code, 'not_ready')
          return true
        }
      )
      await assert.rejects(
        () => p.fetchLog('job-1'),
        (err) => {
          assert.strictEqual(err.code, 'not_found')
          return true
        }
      )
    } finally {
      errCtx.server.close()
    }
  })

  it('submit 错误映射：401 → unauthorized、400 → bad_request', async () => {
    const errCtx = await startFakeFilmService()
    try {
      const p = new FilmServiceProvider({
        filmService: { url: errCtx.url, token: 'bad', minShots: 2, maxShots: 6 },
        storagePath: tmpDir,
      })
      errCtx.state.submitError = { code: 401, body: { error: 'bad token' } }
      await assert.rejects(
        () => p.submit(makeReq([shotReq(), shotReq()])),
        (err) => {
          assert.strictEqual(err.code, 'unauthorized')
          return true
        }
      )
      errCtx.state.submitError = { code: 400, body: { error: 'frames must be 4n+1' } }
      await assert.rejects(
        () => p.submit(makeReq([shotReq(), shotReq()])),
        (err) => {
          assert.strictEqual(err.code, 'bad_request')
          assert.match(err.message, /frames/)
          return true
        }
      )
    } finally {
      errCtx.server.close()
    }
  })

  it('cancel 调 POST /jobs/:id/cancel；healthCheck 可探测服务', async () => {
    const p = providerFor()
    await p.cancel('job-1')
    assert.strictEqual(ctx.state.cancels.length, 1)
    assert.strictEqual(await p.healthCheck(), true)
    const log = await p.fetchLog('job-1')
    assert.match(log, /line1/)
  })
})
