import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import config from '../src/config/index.js'
import ffmpeg from '../src/utils/ffmpeg.js'
import { createNovelProject, deleteNovelProject } from '../src/services/novelProjectService.js'
import { updateNovelProject } from '../src/services/novelProjectService.js'
import { withNovelTransaction } from '../src/repositories/unitOfWork.js'
import { getEpisode, updateEpisode } from '../src/services/novelEpisodeStore.js'
import { composeEpisode } from '../src/services/episodeComposeService.js'
import './helpers/pg-teardown.js'

const execFileAsync = promisify(execFile)

/**
 * task-3：单集成片按 resolveVideoSpec 输出，不再硬编码 1920x1080。
 * 用真实 ffmpeg 生成小样片，再用 ffprobe 断言成片尺寸/时长。
 */

async function probeSize(file) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'csv=p=0',
    file,
  ])
  const [width, height] = stdout.trim().split(',').map(Number)
  return { width, height }
}

async function makeClip(file, { width, height, duration, color = 'red' }) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  await ffmpeg.run([
    '-f', 'lavfi',
    '-i', `color=c=${color}:s=${width}x${height}:d=${duration}`,
    '-pix_fmt', 'yuv420p',
    file,
  ])
  return file
}

describe('单集成片 · 画幅/分辨率来自 resolveVideoSpec', () => {
  const created = []
  const storage = path.resolve(config.storage.path)

  before(() => {
    fs.mkdirSync(path.join(storage, 'exports', 'novels'), { recursive: true })
  })

  after(async () => {
    for (const id of created) {
      try {
        await deleteNovelProject(id)
      } catch {
        /* 项目可能未落库 */
      }
    }
  })

  async function makeProjectEpisode({ projectPatch = {}, episodePatch = {}, shots = [] } = {}) {
    const project = await createNovelProject({ title: `成片测试-${Date.now()}-${Math.random()}` })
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
          targetSeconds: 2,
          screenplay: { shots },
          ...episodePatch,
        },
      ])
    })
    return { projectId: project.id, episodeId }
  }

  it('默认竖屏：480p 覆盖 → 480x854，时长按 target', async () => {
    const { projectId, episodeId } = await makeProjectEpisode({ shots: [{ index: 1, duration: 1 }] })
    const clip = await makeClip(path.join(storage, 'videos', 'novels', projectId, 'clip.mp4'), {
      width: 320, height: 180, duration: 1,
    })
    const ep = await getEpisode(projectId, episodeId)
    await updateEpisode(projectId, ep, {
      videoSpec: { resolution: '480p' },
      assets: { video: { videoUrl: `/storage/videos/novels/${projectId}/clip.mp4` } },
    })

    const composition = await composeEpisode(projectId, episodeId, { seconds: 2 })

    assert.equal(composition.videoSpec.aspectRatio, '9:16')
    assert.equal(composition.videoSpec.resolution, '480p')
    assert.equal(composition.videoSpec.width, 480)
    assert.equal(composition.videoSpec.height, 854)
    const size = await probeSize(composition.outputPath)
    assert.deepEqual(size, { width: 480, height: 854 })
    assert.ok(composition.duration >= 1.8 && composition.duration <= 2.4, `duration=${composition.duration}`)
    assert.equal(fs.existsSync(clip), true)
  })

  it('项目级 16:9 / 720p：横屏素材输出 1280x720，不拉伸', async () => {
    const { projectId, episodeId } = await makeProjectEpisode({
      projectPatch: { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 24 } },
      shots: [{ index: 1, duration: 1 }],
    })
    await makeClip(path.join(storage, 'videos', 'novels', projectId, 'clip.mp4'), {
      width: 320, height: 180, duration: 1,
    })
    const ep = await getEpisode(projectId, episodeId)
    await updateEpisode(projectId, ep, {
      assets: { video: { videoUrl: `/storage/videos/novels/${projectId}/clip.mp4` } },
    })

    const composition = await composeEpisode(projectId, episodeId, { seconds: 2 })

    assert.equal(composition.videoSpec.aspectRatio, '16:9')
    assert.equal(composition.videoSpec.width, 1280)
    assert.equal(composition.videoSpec.height, 720)
    assert.deepEqual(await probeSize(composition.outputPath), { width: 1280, height: 720 })
  })

  it('分镜回传片段优先于 assets.video，并统一 pad 到目标画幅', async () => {
    const { projectId, episodeId } = await makeProjectEpisode({
      episodePatch: {
        targetSeconds: 2,
        screenplay: { shots: [{ index: 1, duration: 1 }, { index: 2, duration: 1 }] },
      },
    })
    const shotsDir = path.join(storage, 'videos', 'novels', projectId, 'shots', episodeId)
    await makeClip(path.join(shotsDir, 'shot01.mp4'), { width: 320, height: 180, duration: 1, color: 'blue' })
    await makeClip(path.join(shotsDir, 'shot02.mp4'), { width: 320, height: 180, duration: 1, color: 'green' })
    const ep = await getEpisode(projectId, episodeId)
    await updateEpisode(projectId, ep, { videoSpec: { resolution: '480p' } })

    const composition = await composeEpisode(projectId, episodeId, { seconds: 2 })

    assert.deepEqual(await probeSize(composition.outputPath), { width: 480, height: 854 })
    // 分镜片段优先：成片时长来自两段 1s 回传片段，而非 assets.video
    assert.ok(
      composition.duration >= 1.8 && composition.duration <= 2.4,
      `duration=${composition.duration}`
    )
  })

  it('fps 来自 spec：默认 24', async () => {
    const { projectId, episodeId } = await makeProjectEpisode({ shots: [{ index: 1, duration: 1 }] })
    await makeClip(path.join(storage, 'videos', 'novels', projectId, 'clip.mp4'), {
      width: 160, height: 90, duration: 1,
    })
    const ep = await getEpisode(projectId, episodeId)
    await updateEpisode(projectId, ep, {
      videoSpec: { resolution: '480p' },
      assets: { video: { videoUrl: `/storage/videos/novels/${projectId}/clip.mp4` } },
    })
    const composition = await composeEpisode(projectId, episodeId, { seconds: 1 })
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate',
      '-of', 'csv=p=0', composition.outputPath,
    ])
    assert.equal(stdout.trim(), '24/1')
  })
})
