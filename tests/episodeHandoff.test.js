import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { createNovelProject, deleteNovelProject, updateNovelProject } from '../src/services/novelProjectService.js'
import { withNovelTransaction } from '../src/repositories/unitOfWork.js'
import { exportHandoff } from '../src/services/episodeHandoffService.js'
import { resolveVideoSpec } from '../src/services/videoSpec.js'
import './helpers/pg-teardown.js'

/**
 * task-3：单集交接的 prompt/spec 跟随 resolveVideoSpec，不再写死 16:9 / 1080p。
 */

describe('单集交接 · 规格来自 resolveVideoSpec', () => {
  const created = []

  after(async () => {
    for (const id of created) {
      try {
        await deleteNovelProject(id)
      } catch {
        /* 项目可能未落库 */
      }
    }
  })

  async function makeEpisode({ projectPatch = {}, episodePatch = {} } = {}) {
    const project = await createNovelProject({ title: `交接测试-${Date.now()}-${Math.random()}` })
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
          targetSeconds: 60,
          screenplay: {
            shots: [
              { index: 1, description: '主角推门而入', dialogue: '我回来了', duration: 5 },
              { index: 2, description: '屋内一片寂静', dialogue: '', duration: 5 },
            ],
          },
          ...episodePatch,
        },
      ])
    })
    return { projectId: project.id, episodeId }
  }

  it('无显式配置：默认 9:16 / 1080p，spec.json 与 prompt 都竖屏', async () => {
    const { projectId, episodeId } = await makeEpisode()
    const result = await exportHandoff(projectId, episodeId)
    const spec = JSON.parse(fs.readFileSync(path.join(result.dir, 'spec.json'), 'utf8'))
    assert.equal(spec.ratio, '9:16')
    assert.equal(spec.resolution, '1080p')
    assert.equal(spec.fps, 24)
    assert.equal(spec.width, 1080)
    assert.equal(spec.height, 1920)
    assert.equal(spec.orientation, 'portrait')

    const prompt = fs.readFileSync(path.join(result.dir, 'prompt.txt'), 'utf8')
    assert.match(prompt, /比例 9:16/)
    assert.match(prompt, /分辨率 1080p/)
    assert.doesNotMatch(prompt, /16:9/)
  })

  it('项目级 16:9 / 720p：spec.json 跟随项目 videoSpec，prompt 同步', async () => {
    const { projectId, episodeId } = await makeEpisode({
      projectPatch: { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 30 } },
    })
    const result = await exportHandoff(projectId, episodeId)
    const spec = JSON.parse(fs.readFileSync(path.join(result.dir, 'spec.json'), 'utf8'))
    const expected = resolveVideoSpec({
      project: { videoSpec: { aspectRatio: '16:9', resolution: '720p', fps: 30 } },
      episode: {},
    })
    assert.equal(spec.ratio, expected.aspectRatio)
    assert.equal(spec.resolution, expected.resolution)
    assert.equal(spec.fps, expected.fps)
    assert.equal(spec.ratio, '16:9')
    assert.equal(spec.resolution, '720p')
    assert.equal(spec.fps, 30)
    assert.equal(spec.width, 1280)
    assert.equal(spec.height, 720)
    assert.equal(spec.orientation, 'landscape')

    const prompt = fs.readFileSync(path.join(result.dir, 'prompt.txt'), 'utf8')
    assert.match(prompt, /比例 16:9/)
    assert.match(prompt, /帧率 30fps/)
  })

  it('集级覆盖优先于项目级', async () => {
    const { projectId, episodeId } = await makeEpisode({
      projectPatch: { videoSpec: { aspectRatio: '16:9', resolution: '720p' } },
      episodePatch: { videoSpec: { aspectRatio: '9:16', resolution: '480p' } },
    })
    const result = await exportHandoff(projectId, episodeId)
    const spec = JSON.parse(fs.readFileSync(path.join(result.dir, 'spec.json'), 'utf8'))
    assert.equal(spec.ratio, '9:16')
    assert.equal(spec.resolution, '480p')
    assert.equal(spec.width, 480)
    assert.equal(spec.height, 854)
  })
})
