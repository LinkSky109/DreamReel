import { test, expect } from '@playwright/test'

/**
 * 核心闭环：登录 → 新建项目 → 编辑器保存 → 刷新重开 → 小说剧场。
 *
 * 只依赖 UI 文本与稳定 id（#create-name / #script-synopsis），
 * 不依赖 mock 数据的具体条数。
 */
test('登录 → 新建项目 → 编辑器保存重开 → 小说详情', async ({ page, request }) => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const email = `e2e-${suffix}@example.com`
  // 每次运行生成一次性凭据，不提交任何固定口令。
  const credential = `pw-${suffix}`
  const username = `e2e_${suffix.replace(/[^a-z0-9]/gi, '').slice(0, 16)}`

  const register = await request.post('/api/auth/register', {
    data: { username, email, password: credential },
  })
  expect(register.status(), '注册测试账号').toBe(201)

  // 1) 登录
  await page.goto('/login')
  await page.getByLabel('邮箱').fill(email)
  await page.getByLabel('密码').fill(credential)
  await page.locator('form').getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.dr-page').first()).toBeVisible()

  // 2) 项目库 → 新建项目
  const projectName = `E2E 项目 ${suffix}`
  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: /项目库|Projects/ })).toBeVisible()
  await page.getByRole('button', { name: /新建项目|New project/ }).first().click()
  await page.locator('#create-name').fill(projectName)
  await page.getByRole('button', { name: /创建项目|Create project/ }).click()

  await expect(page).toHaveURL(/\/project\/[^/]+/)
  const projectUrl = page.url()

  // 3) 编辑器：空剧本先手动添加场次，再填写梗概并保存
  await expect(page.locator('#script-synopsis')).toHaveCount(0)
  await page.getByRole('button', { name: /手动添加场次|Add scene manually/ }).click()
  await expect(page.locator('#script-synopsis')).toBeVisible()

  const synopsis = `E2E 保存校验 ${suffix}`
  await page.locator('#script-synopsis').fill(synopsis)
  await page.getByRole('button', { name: /保存剧本|Save script/ }).click()
  await expect(page.getByText(/已保存|Saved/).first()).toBeVisible()

  // 4) 刷新重开：内容必须从服务端重新加载出来
  await page.reload()
  await expect(page.locator('#script-synopsis')).toHaveValue(synopsis)

  // 5) 小说剧场：通过 API 建一部测试小说，再从列表进入详情
  //    不依赖仓库内的种子数据，CI 空存储也能跑。
  const novelTitle = `E2E 小说 ${suffix}`
  const createdNovel = await request.post('/api/novels', {
    data: { title: novelTitle, author: 'E2E' },
  })
  expect(createdNovel.status()).toBe(201)
  const novelId = (await createdNovel.json()).data?.id
  expect(novelId).toBeTruthy()

  const ingest = await request.post(`/api/novels/${novelId}/ingest`, {
    data: {
      sourceType: 'text',
      text: '第一章 开端\n这是第一章正文。\n第二章 继续\n这是第二章正文。',
    },
  })
  expect([200, 201]).toContain(ingest.status())

  await page.goto('/novels')
  await expect(page.getByText(novelTitle).first()).toBeVisible()
  await page.getByText(novelTitle).first().click()
  await expect(page).toHaveURL(new RegExp(`/novel/${novelId}`))

  // 5b) 单集关键路径：规划季集 → 单集页生成剧本 → 成片（合成按钮与成片状态）
  //     资产/成片都走 mock provider，断言只看 UI 文案与稳定的列表结构。
  const plan = await request.post(`/api/novels/${novelId}/series/plan`, {
    data: { episodesPerSeason: 1, useLLM: false },
  })
  expect(plan.status(), '分季分集规划').toBe(200)
  const episodes = await request.get(`/api/novels/${novelId}/episodes`)
  expect(episodes.status()).toBe(200)
  const episodeId = (await episodes.json()).data?.[0]?.id
  expect(episodeId, '至少规划出一集').toBeTruthy()

  await page.goto(`/novel/${novelId}?tab=episode`)
  const episodeItem = page.locator('.dr-episode-item').first()
  await expect(episodeItem).toBeVisible()
  await episodeItem.getByRole('button', { name: /生成剧本|重生成剧本/ }).click()
  // 以服务端状态为准等待剧本落库，再做后续断言。
  await expect
    .poll(async () => {
      const res = await request.get(`/api/novels/${novelId}/episodes/${episodeId}/script`)
      return res.status()
    }, { timeout: 30_000 })
    .toBe(200)
  await expect(episodeItem.getByText(/剧本✓/)).toBeVisible()

  await episodeItem.getByRole('button', { name: /生成资产/ }).click()
  await expect(episodeItem.getByText(/资产✓/)).toBeVisible({ timeout: 60_000 })

  await episodeItem.getByRole('button', { name: /合成成片/ }).click()
  await expect(page.getByText(/成片完成/).first()).toBeVisible({ timeout: 60_000 })

  // 6) 回到项目库，新项目仍在
  await page.goto('/projects')
  await expect(page.getByText(projectName).first()).toBeVisible()

  expect(projectUrl).toMatch(/\/project\//)
})
