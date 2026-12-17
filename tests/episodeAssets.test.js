import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import config from '../src/config/index.js'
import { createNovelProject, deleteNovelProject, updateNovelProject } from '../src/services/novelProjectService.js'
import { withNovelTransaction } from '../src/repositories/unitOfWork.js'
import { getEpisode, updateEpisode } from '../src/services/novelEpisodeStore.js'
import { generateEpisodeAssets, getEpisodeAssets } from '../src/services/episodeAssetService.js'
import { resolveVideoSpec } from '../src/services/videoSpec.js'
import './helpers/pg-teardown.js'

const execFileAsync = promisify(execFile)

/**
 * task-3：单集资产生成按 resolveVideoSpec 传参，不再硬编码比例/分辨率。
 * mock provider 全程本地（无外网），图像尺寸用 ffprobe 校验。
 */

async function probeSize(file) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
  ])
  const [width, height] = stdout.trim().split(',').map(Number)
  return { width, height }
}

function fakeVideoProvider(calls) {
  return {
    name: 'fake-video',
    async generateVideo(params) {
      calls.push(params)
      return { taskId: 'task-1' }
    },
    async getTaskStatus() {
      return { status: 'failed', error: '测试占位：不产出视频' }
    },
  }
}

describe('单集资产生成 · 规格来自 resolveVideoSpec', () => {
  const created = []
  // 本地 .env 可能设置 VIDEO_RESOLUTION，作为显式覆盖会压过 spec；这里清空以验证 spec 链路
  const savedResolution = process.env.VIDEO_RESOLUTION
  before(() => {
    process.env.VIDEO_RESOLUTION = ''
  })

  after(async () => {
    if (savedResolution === undefined) delete process.env.VIDEO_RESOLUTION
    else process.env.VIDEO_RESOLUTION = savedResolution
    for (const id of created) {
      try {
        await deleteNovelProject(id)
      } catch {
        /* 项目可能未落库 */
      }
    }
  })

  async function makeEpisode({ projectPatch = {}, episodePatch = {} } = {}) {
    const project = await createNovelProject({ title: `资产生成测试-${Date.now()}-${Math.random()}` })
    created.push(project.id)
    if (Object.keys(projectPatch).length) await updateNovelProject(project.id, projectPatch)
    const episodeId = `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    await withNovelTransaction(project.id, async (repos) => {
      const seasonIds = await repos.seasons.upsertMany(project.id, [
        { id: `season-${episodeId}`, seasonNo: 1, title: '第一季', episodeCount: 1 },
      ])
      await repos.episodes.upsertMany(project.id, [
        {
          id: episodeId,
          seasonId: seasonIds.get(1),
          episodeNo: 1,
          logicalKey: 's1:e1',
          title: '第一集',
          targetSeconds: 10,
          screenplay: {
            shots: [{ index: 1, description: '主角走进雨夜', dialogue: '别走', duration: 5 }],
          },
          ...episodePatch,
        },
      ])
    })
    return { projectId: project.id, episodeId }
  }

  it('默认 9:16：关键帧图为 1080x1920，假视频 provider 收到 resolver 的比例/分辨率', async () => {
    const calls = []
    const { projectId, episodeId } = await makeEpisode()
    const provider = fakeVideoProvider(calls)

    const episode = await generateEpisodeAssets(projectId, episodeId, {
      audio: false, video: true, provider,
    })

    const imagePath = episode.assets.image.filePath
    assert.equal(fs.existsSync(imagePath), true)
    assert.deepEqual(await probeSize(imagePath), { width: 1080, height: 1920 })
    assert.equal(episode.assets.image.url, `/storage/images/novels/${projectId}/${episodeId}_frame.png`)

    assert.equal(calls.length, 1)
    // 期望值直接由 resolver 计算，保证断言的是同一单一来源而不是手写常量
    const expected = resolveVideoSpec({ project: { videoSpec: undefined }, episode: {} })
    assert.equal(calls[0].aspectRatio, expected.aspectRatio)
    assert.equal(calls[0].aspectRatio, '9:16')
    assert.equal(calls[0].resolution, '1080p')
    // 视频失败只记错误，不抛
    assert.equal(episode.assets.video.status, 'failed')
    assert.match(episode.assets.video.error, /测试占位/)
  })

  it('项目级 16:9 / 720p：关键帧图为 1280x720，视频请求跟随横屏', async () => {
    const calls = []
    const { projectId, episodeId } = await makeEpisode({
      projectPatch: { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 24 } },
    })

    const episode = await generateEpisodeAssets(projectId, episodeId, {
      audio: false, video: true, provider: fakeVideoProvider(calls),
    })

    const expected = resolveVideoSpec({
      project: { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 24 } },
      episode: {},
    })
    assert.deepEqual(await probeSize(episode.assets.image.filePath), { width: 1280, height: 720 })
    assert.equal(calls[0].aspectRatio, expected.aspectRatio)
    assert.equal(calls[0].resolution, expected.resolution)
    assert.equal(calls[0].aspectRatio, '16:9')
    assert.equal(calls[0].resolution, '720p')
  })

  it('集级覆盖优先于项目级，opts 仍可覆盖分辨率', async () => {
    const calls = []
    const { projectId, episodeId } = await makeEpisode({
      projectPatch: { videoSpec: { aspectRatio: '16:9', resolution: '720p' } },
      episodePatch: { videoSpec: { aspectRatio: '9:16', resolution: '480p' } },
    })

    const episode = await generateEpisodeAssets(projectId, episodeId, {
      audio: false, video: true, provider: fakeVideoProvider(calls),
    })

    assert.deepEqual(await probeSize(episode.assets.image.filePath), { width: 480, height: 854 })
    assert.equal(calls[0].aspectRatio, '9:16')
    assert.equal(calls[0].resolution, '480p')

    const calls2 = []
    const ep2 = await getEpisode(projectId, episodeId)
    await updateEpisode(projectId, ep2, { assets: {} })
    const second = await generateEpisodeAssets(projectId, episodeId, {
      audio: false, video: true, resolution: '720p', provider: fakeVideoProvider(calls2),
    })
    assert.equal(calls2[0].resolution, '720p')
    assert.deepEqual(await probeSize(second.assets.image.filePath), { width: 480, height: 854 })
  })

  it('音轨：旁白音落到 audio/voices/novels/<id>/，并记录在 assets.audio', async () => {
    const { projectId, episodeId } = await makeEpisode()
    const episode = await generateEpisodeAssets(projectId, episodeId, {
      image: false, video: false, audio: true,
    })
    assert.ok(episode.assets.audio, JSON.stringify(episode.assets.audio))
    assert.equal(episode.assets.audio.error, undefined)
    assert.match(episode.assets.audio.url, new RegExp(`^/storage/audio/voices/novels/${projectId}/`))
    const abs = path.join(path.resolve(config.storage.path), episode.assets.audio.url.replace(/^\/storage\//, ''))
    assert.equal(fs.existsSync(abs), true)

    const stored = await getEpisodeAssets(projectId, episodeId)
    assert.equal(stored.audio.url, episode.assets.audio.url)
  })
})
