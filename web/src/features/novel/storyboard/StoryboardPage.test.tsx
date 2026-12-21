import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { LangProvider } from '../../../lib/i18n'
import { StoryboardPage } from './StoryboardPage'

const getNovel = vi.fn()
const listNovelEpisodes = vi.fn()
const listEpisodeShots = vi.fn()
const listNovelAssets = vi.fn()
const listNovelCharacters = vi.fn()
const listEpisodeStates = vi.fn()
const getVideoBackends = vi.fn()
const getKeyframeBackends = vi.fn()
const setEpisodeKeyframeProvider = vi.fn()
const generateKeyframes = vi.fn()
const generateShotKeyframe = vi.fn()
const updateShot = vi.fn()
const addShot = vi.fn()
const deleteShot = vi.fn()
const reorderShots = vi.fn()
const splitShot = vi.fn()
const mergeShot = vi.fn()
const updateShotPrompts = vi.fn()
const compileShotPrompts = vi.fn()
const resolveShotRefs = vi.fn()
const validateShots = vi.fn()
const generateShot = vi.fn()
const generateShotBatch = vi.fn()
const listShotVersions = vi.fn()
const switchShotVersion = vi.fn()
const setEpisodeVideoBackend = vi.fn()
const setEpisodeShotRefs = vi.fn()
const getVideoJob = vi.fn()

vi.mock('../../../lib/api', () => ({
  api: {
    getNovel: (id: string) => getNovel(id),
    listNovelEpisodes: (id: string) => listNovelEpisodes(id),
    listEpisodeShots: (id: string, eid: string) => listEpisodeShots(id, eid),
    listNovelAssets: (id: string) => listNovelAssets(id),
    listNovelCharacters: (id: string) => listNovelCharacters(id),
    listEpisodeStates: (id: string, eid: string) => listEpisodeStates(id, eid),
    getVideoBackends: () => getVideoBackends(),
    getKeyframeBackends: () => getKeyframeBackends(),
    setEpisodeKeyframeProvider: (id: string, eid: string, provider: string) =>
      setEpisodeKeyframeProvider(id, eid, provider),
    generateKeyframes: (id: string, eid: string, body: unknown) =>
      generateKeyframes(id, eid, body),
    generateShotKeyframe: (id: string, eid: string, shotId: string, body: unknown) =>
      generateShotKeyframe(id, eid, shotId, body),
    updateShot: (
      id: string,
      eid: string,
      shotId: string,
      body: Record<string, unknown>
    ) => updateShot(id, eid, shotId, body),
    addShot: (id: string, eid: string, body: unknown) => addShot(id, eid, body),
    deleteShot: (id: string, eid: string, shotId: string) => deleteShot(id, eid, shotId),
    reorderShots: (id: string, eid: string, shotIds: string[]) => reorderShots(id, eid, shotIds),
    splitShot: (id: string, eid: string, shotId: string) => splitShot(id, eid, shotId),
    mergeShot: (id: string, eid: string, shotId: string, withShotId: string) =>
      mergeShot(id, eid, shotId, withShotId),
    updateShotPrompts: (
      id: string,
      eid: string,
      shotId: string,
      body: Record<string, unknown>
    ) => updateShotPrompts(id, eid, shotId, body),
    compileShotPrompts: (id: string, eid: string, body: unknown) =>
      compileShotPrompts(id, eid, body),
    resolveShotRefs: (id: string, eid: string, body: unknown) => resolveShotRefs(id, eid, body),
    validateShots: (id: string, eid: string, body: unknown) => validateShots(id, eid, body),
    generateShot: (id: string, eid: string, shotId: string, body: unknown) =>
      generateShot(id, eid, shotId, body),
    generateShotBatch: (id: string, eid: string, body: unknown) => generateShotBatch(id, eid, body),
    listShotVersions: (id: string, eid: string, shotId: string) =>
      listShotVersions(id, eid, shotId),
    switchShotVersion: (id: string, eid: string, shotId: string, index: number) =>
      switchShotVersion(id, eid, shotId, index),
    setEpisodeVideoBackend: (id: string, eid: string, body: unknown) =>
      setEpisodeVideoBackend(id, eid, body),
    setEpisodeShotRefs: (
      id: string,
      eid: string,
      index: number,
      referenceImages: string[],
      references?: Record<string, unknown>[]
    ) => setEpisodeShotRefs(id, eid, index, referenceImages, references),
  },
  request: (path: string) => getVideoJob(path),
}))

vi.mock('../../../components/AuthImage', () => ({
  AuthImage: ({ alt }: { alt: string }) => <span data-testid="auth-image">{alt}</span>,
}))

vi.mock('../../../components/AuthVideo', () => ({
  AuthVideo: () => <video data-testid="auth-video" />,
}))

const shot = {
  id: 's1',
  index: 1,
  duration: 6,
  shotType: '近景',
  cameraMovement: '推',
  description: '林川拔刀',
  dialogue: '走。',
  characters: [{ characterId: 'c1', name: '林川', role: 'foreground' }],
  referenceImages: ['/storage/current.png'],
  references: [
    {
      url: '/storage/current.png',
      assetId: 'a1',
      role: 'character',
      name: '林川·第1集',
      characterId: 'c1',
      episodeNo: 1,
      primary: true,
    },
  ],
  prompts: {
    seedance25: '竖屏，近景，林川拔刀',
    seedance20: '9:16 近景 林川 拔刀',
    negative: '畸形，低清',
    source: 'auto',
  },
  status: 'draft',
  locked: false,
  versions: [],
}

const lockedShot = {
  ...shot,
  id: 's2',
  index: 2,
  description: '空镜掠过城墙',
  characters: [],
  referenceImages: [],
  references: [],
  status: 'completed',
  videoUrl: '/storage/shot2.mp4',
  locked: true,
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/novel/n1/episodes/ep1/storyboard']}>
        <LangProvider>
          <Routes>
            <Route path="/novel/:id/episodes/:eid/storyboard" element={<StoryboardPage />} />
          </Routes>
        </LangProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('StoryboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getNovel.mockResolvedValue({
      id: 'n1',
      title: '长夜将明',
      stage: 'episodes',
      counts: {},
      createdAt: '',
      updatedAt: '',
    })
    listNovelEpisodes.mockResolvedValue([
      {
        id: 'ep1',
        novelId: 'n1',
        seasonId: 's1',
        episodeNo: 1,
        title: '第一章 起风',
        targetSeconds: 90,
        videoSpec: { aspectRatio: '9:16' },
      },
    ])
    listEpisodeShots.mockResolvedValue([shot, lockedShot])
    listNovelAssets.mockResolvedValue({
      assets: [
        {
          id: 'a1',
          novelId: 'n1',
          category: 'character',
          name: '林川·第1集',
          characterId: 'c1',
          episodeNo: 1,
          imageUrl: '/storage/current.png',
          status: 'generated',
          createdAt: '',
        },
        {
          id: 'a2',
          novelId: 'n1',
          category: 'scene',
          name: '边城',
          imageUrl: '/storage/city.png',
          status: 'generated',
          createdAt: '',
        },
      ],
      stats: {},
    })
    listNovelCharacters.mockResolvedValue([
      {
        id: 'c1',
        novelId: 'n1',
        name: '林川',
        aliases: ['阿川'],
        kind: 'individual',
        card: {},
        provider: 'test',
        status: 'approved',
        createdAt: '',
        updatedAt: '',
      },
    ])
    listEpisodeStates.mockResolvedValue({
      episodeNo: 1,
      items: [
        {
          characterId: 'c1',
          name: '林川',
          exact: { appearance: '黑衣少年', equipment: '刀' },
          effective: null,
        },
      ],
    })
    getVideoBackends.mockResolvedValue([
      {
        id: 'mock',
        name: 'Mock 视频',
        configured: true,
        capabilities: { aspectRatios: ['9:16'], duration: { min: 6, max: 12 } },
      },
    ])
    getKeyframeBackends.mockResolvedValue([
      { id: 'ark-seedream', name: 'ARK Seedream/SeedEdit', configured: true, capabilities: { referenceImages: 14 } },
      { id: 'comfyui', name: 'ComfyUI SDXL + IPAdapter', configured: true, capabilities: { referenceImages: 1 } },
      { id: 'reference', name: '参考图直出', configured: true, capabilities: { referenceImages: 1 } },
    ])
    setEpisodeKeyframeProvider.mockResolvedValue({ provider: 'comfyui' })
    generateKeyframes.mockResolvedValue({ provider: 'comfyui', generated: 1, skipped: 0, failed: 0, results: [] })
    generateShotKeyframe.mockResolvedValue({})
    updateShot.mockResolvedValue({})
    addShot.mockResolvedValue({})
    deleteShot.mockResolvedValue({ deleted: true })
    reorderShots.mockResolvedValue({ shotIds: ['s1', 's2'] })
    splitShot.mockResolvedValue({})
    mergeShot.mockResolvedValue({})
    updateShotPrompts.mockResolvedValue({})
    compileShotPrompts.mockResolvedValue({ compiled: 1 })
    resolveShotRefs.mockResolvedValue({ touched: 1, added: 1, missing: [] })
    validateShots.mockResolvedValue({ valid: true })
    generateShot.mockResolvedValue({ jobId: 'j1' })
    generateShotBatch.mockResolvedValue({ jobId: 'j2', queued: 2 })
    getVideoJob.mockResolvedValue({ status: 'queued' })
    listShotVersions.mockResolvedValue({ versions: [] })
    switchShotVersion.mockResolvedValue({})
    setEpisodeVideoBackend.mockResolvedValue({})
  })

  it('渲染加载骨架', async () => {
    let resolveShots: ((value: unknown[]) => void) | undefined
    listEpisodeShots.mockReturnValue(
      new Promise((resolve) => {
        resolveShots = resolve
      })
    )
    renderPage()
    expect(screen.getByText('正在加载分镜工作台…')).toBeInTheDocument()
    resolveShots?.([shot])
    expect(await screen.findByDisplayValue('林川拔刀')).toBeInTheDocument()
  })

  it('无分镜时显示空态与新增入口', async () => {
    listEpisodeShots.mockResolvedValue([])
    renderPage()
    expect(await screen.findByText('该集还没有分镜')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '新增镜头' }).length).toBeGreaterThan(0)
  })

  it('加载失败时显示错误与重试', async () => {
    listEpisodeShots.mockRejectedValue(new Error('数据库暂时不可用'))
    renderPage()
    expect(await screen.findByText('分镜工作台加载失败')).toBeInTheDocument()
    expect(screen.getByText('数据库暂时不可用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('行内编辑 700ms 后保存', async () => {
    const user = userEvent.setup()
    renderPage()
    const input = await screen.findByLabelText('第 1 镜画面内容')
    await user.clear(input)
    await user.type(input, '林川收刀入鞘')
    await waitFor(
      () =>
        expect(updateShot).toHaveBeenCalledWith(
          'n1',
          'ep1',
          's1',
          expect.objectContaining({ description: '林川收刀入鞘' })
        ),
      { timeout: 2000 }
    )
  })

  it('参考图选择器把本集阶段图置顶并保存选择', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '打开第 1 镜检查器' }))
    await user.click(screen.getByRole('tab', { name: '人物与参考' }))
    await user.click(screen.getByRole('button', { name: '添加参考图' }))
    const dialog = await screen.findByRole('dialog', { name: '选择参考图' })
    expect(within(dialog).getByText('本集阶段图')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: /边城/ }))
    await user.click(within(dialog).getByRole('button', { name: '完成' }))
    await waitFor(
      () =>
        expect(setEpisodeShotRefs).toHaveBeenCalledWith(
          'n1',
          'ep1',
          1,
          expect.arrayContaining(['/storage/current.png', '/storage/city.png']),
          expect.any(Array)
        ),
      { timeout: 2000 }
    )
  })

  it('提示词 Tab 展示双版本、负面词和重编译', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '打开第 1 镜检查器' }))
    await user.click(screen.getByRole('tab', { name: '提示词' }))
    expect(screen.getByRole('tab', { name: 'Seedance 2.5' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Seedance 2.0' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '通用负面' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重新编译' }))
    await waitFor(() =>
      expect(compileShotPrompts).toHaveBeenCalledWith('n1', 'ep1', {
        shotIds: ['s1'],
        force: true,
      })
    )
  })

  it('生成任务完成后按 jobId 轮询结果并刷新分镜', async () => {
    getVideoJob.mockResolvedValue({ status: 'succeeded' })
    const user = userEvent.setup()
    renderPage()
    const firstRow = (await screen.findByLabelText('第 1 镜')).closest('tr') as HTMLElement
    await user.click(within(firstRow).getByRole('button', { name: '生成' }))
    const dialog = await screen.findByRole('dialog', { name: '确认生成' })
    await user.click(within(dialog).getByRole('button', { name: '确认生成' }))
    await waitFor(() => expect(getVideoJob).toHaveBeenCalledWith('/video/jobs/j1'), { timeout: 8000 })
  })

  it('锁定镜头禁用生成，未锁定镜头生成前需确认', async () => {
    const user = userEvent.setup()
    renderPage()
    const lockedRow = (await screen.findByLabelText('第 2 镜')).closest('tr') as HTMLElement
    expect(within(lockedRow).getByRole('button', { name: /生成/ })).toBeDisabled()
    const firstRow = screen.getByLabelText('第 1 镜').closest('tr') as HTMLElement
    await user.click(within(firstRow).getByRole('button', { name: '生成' }))
    const dialog = await screen.findByRole('dialog', { name: '确认生成' })
    expect(within(dialog).getByText('Mock 视频')).toBeInTheDocument()
    expect(generateShot).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: '确认生成' }))
    await waitFor(() =>
      expect(generateShot).toHaveBeenCalledWith(
        'n1',
        'ep1',
        's1',
        expect.objectContaining({ backend: 'mock', aspectRatio: '9:16' })
      )
    )
  })

  it('首帧生成方式选择与批量生成', async () => {
    const user = userEvent.setup()
    renderPage()
    const select = await screen.findByLabelText('首帧生成')
    await user.selectOptions(select, 'comfyui')
    await waitFor(() => expect(setEpisodeKeyframeProvider).toHaveBeenCalledWith('n1', 'ep1', 'comfyui'))
    await user.click(screen.getByRole('button', { name: '生成缺失首帧' }))
    await waitFor(() =>
      expect(generateKeyframes).toHaveBeenCalledWith('n1', 'ep1', {
        provider: 'comfyui',
        onlyMissing: true,
      })
    )
  })
})
