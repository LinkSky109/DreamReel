/**
 * 小说来源适配器（Sprint 19 / S19-2）
 *
 * - qishuxia-txt：qishuxia.com 站点 TXT 下载（两跳 Cookie + GBK 解码）—— 首选
 * - text：用户粘贴/上传文本 —— 最稳、随时可用
 * - qishuxia-chapters：逐章抓取 —— 兜底（TXT 不可用时；限速、超时、重试）
 *
 * 边界：只做常规 HTTP 请求与 Cookie 往返；不绕过登录/验证码/加密接口。
 */

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const BASE = 'https://www.qishuxia.com'

export function parseBookId(input) {
  const s = String(input || '')
  const m = s.match(/book\/(\d+)/)
  if (m) return m[1]
  if (/^\d+$/.test(s.trim())) return s.trim()
  return null
}

/** GBK/GB18030 解码（Node 需 full-icu，Node 18+ 默认满足） */
export function decodeGbk(buf) {
  return new TextDecoder('gb18030', { fatal: false }).decode(buf)
}

function pickMeta(html, prop) {
  const re = new RegExp(`<meta[^>]*property="${prop}"[^>]*content="([^"]*)"`)
  const m = html.match(re)
  return m ? m[1] : ''
}

function readSetCookie(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return setCookies.map((c) => c.split(';')[0]).join('; ')
}

async function getChallengeCookie(bookId) {
  const res = await fetch(`${BASE}/book/${bookId}/`, { headers: { 'User-Agent': UA } })
  return readSetCookie(res)
}

/**
 * 下载整本 TXT 并解码
 * @param {string} input 书籍 URL 或 ID（如 /book/34639/ 或 34639）
 * @returns {Promise<{bookId,title,author,category,status,text}>}
 */
export async function fetchQishuxiaTxt(input) {
  const bookId = parseBookId(input)
  if (!bookId) throw new Error('无法解析书籍 ID（需形如 /book/34639/ 或 34639）')

  const cookie = await getChallengeCookie(bookId)

  // 书籍页元信息
  const bookRes = await fetch(`${BASE}/book/${bookId}/`, {
    headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) },
  })
  if (!bookRes.ok) throw new Error(`书籍页请求失败: HTTP ${bookRes.status}`)
  const bookHtml = decodeGbk(Buffer.from(await bookRes.arrayBuffer()))
  const meta = {
    bookId,
    title: pickMeta(bookHtml, 'og:novel:book_name'),
    author: pickMeta(bookHtml, 'og:novel:author'),
    category: pickMeta(bookHtml, 'og:novel:category'),
    status: pickMeta(bookHtml, 'og:novel:status'),
  }

  // TXT 下载
  const txtRes = await fetch(`${BASE}/modules/article/txtarticle.php?id=${bookId}`, {
    headers: { 'User-Agent': UA, Referer: `${BASE}/book/${bookId}/`, ...(cookie ? { Cookie: cookie } : {}) },
  })
  if (!txtRes.ok) throw new Error(`TXT 下载失败: HTTP ${txtRes.status}`)
  const buf = Buffer.from(await txtRes.arrayBuffer())
  if (buf.length < 100) throw new Error('TXT 下载内容过小，可能被拦截')

  return { ...meta, text: decodeGbk(buf) }
}

/** 逐章抓取默认参数（可整体覆盖，便于测试注入） */
export const CHAPTER_FETCH_DEFAULTS = Object.freeze({
  timeoutMs: 15000, // 单请求超时
  retries: 2, // 失败后的重试次数（总尝试 = retries + 1）
  retryDelayMs: 500, // 指数退避基数
  minIntervalMs: 1000, // 请求间隔（限速，>=1 请求/秒）
  concurrency: 3, // 并发抓取章节数（顺序仍受限速控制）
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 带超时的 fetch：超时抛可读错误（不静默返回空） */
async function fetchWithTimeout(url, { fetchImpl, timeoutMs, headers = {} }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { headers, signal: controller.signal })
  } catch (error) {
    if (error && (error.name === 'AbortError' || controller.signal.aborted)) {
      throw new Error(`请求超时（${timeoutMs}ms）：${url}`)
    }
    throw new Error(`网络请求失败：${url}（${error && error.message ? error.message : error}）`)
  } finally {
    clearTimeout(timer)
  }
}

/** 单请求：超时 + 有限重试 + HTTP 状态检查（4xx 不重试） */
async function fetchWithRetry(url, opts) {
  const { retries, retryDelayMs } = opts
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, opts)
      const ok = res.ok !== undefined ? res.ok : !(res.status >= 400)
      if (!ok) {
        const err = new Error(`HTTP ${res.status}：${url}`)
        err.status = res.status
        throw err
      }
      return res
    } catch (error) {
      lastError = error
      const fatal = error.status >= 400 && error.status < 500
      if (fatal || attempt === retries) break
      if (retryDelayMs > 0) await sleep(retryDelayMs * 2 ** attempt)
    }
  }
  throw lastError
}

/** 目录中章节链接（/book/<id>/<cid>.html），按出现顺序去重 */
export function parseChapterLinks(html, bookId) {
  const re = new RegExp(`/book/${bookId}/(\\d+)\\.html`, 'g')
  const seen = new Set()
  const links = []
  for (const m of String(html || '').matchAll(re)) {
    if (seen.has(m[1])) continue
    seen.add(m[1])
    links.push({ chapterId: m[1], title: '', url: `${BASE}/book/${bookId}/${m[1]}.html` })
  }
  return links
}

/** 章节页正文：<div id="content"> 内文本（去标签、去水印空行） */
export function parseChapterContent(html) {
  const m = String(html || '').match(/<div[^>]*id=["']content["'][^>]*>([\s\S]*?)<\/div>/i)
  if (!m) return ''
  return m[1]
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}

/** 章节页标题：优先 <h1>，其次 <title>（去掉站点后缀） */
export function parseChapterTitle(html) {
  const src = String(html || '')
  const h1 = src.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  const raw = h1 ? h1[1] : (src.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]
  if (!raw) return ''
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s*[-_|–].*$/, '')
    .trim()
}

/**
 * 逐章抓取（兜底）：目录 → 逐章正文 → 合并文本
 * @param {string} input 书籍 URL 或 ID
 * @param {object} [options] 覆盖 CHAPTER_FETCH_DEFAULTS；fetchImpl 可注入（默认全局 fetch）
 * @returns {Promise<{bookId,title,author,category,status,chapters,text}>}
 */
export async function fetchQishuxiaChapters(input, options = {}) {
  const opts = { ...CHAPTER_FETCH_DEFAULTS, ...options, fetchImpl: options.fetchImpl || fetch }
  const bookId = parseBookId(input)
  if (!bookId) throw new Error('无法解析书籍 ID（需形如 /book/34639/ 或 34639）')

  // 两跳 Cookie：首请求常为 403 但带 Set-Cookie，故只取 Cookie、不校验状态码
  const challengeRes = await fetchWithTimeout(`${BASE}/book/${bookId}/`, {
    ...opts,
    headers: { 'User-Agent': UA },
  })
  const cookie = readSetCookie(challengeRes)
  const headers = { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) }
  const reqOpts = { ...opts, headers }

  const bookRes = await fetchWithRetry(`${BASE}/book/${bookId}/`, reqOpts)
  const bookHtml = decodeGbk(Buffer.from(await bookRes.arrayBuffer()))
  const meta = {
    bookId,
    title: pickMeta(bookHtml, 'og:novel:book_name'),
    author: pickMeta(bookHtml, 'og:novel:author'),
    category: pickMeta(bookHtml, 'og:novel:category'),
    status: pickMeta(bookHtml, 'og:novel:status'),
  }

  const links = parseChapterLinks(bookHtml, bookId)
  if (!links.length) throw new Error(`未在目录页找到章节链接（book ${bookId}）`)

  const chapters = new Array(links.length)
  let cursor = 0
  let lastRequestAt = 0
  let nextSlot = Promise.resolve()
  /** 串行化取号，保证并发 worker 之间也满足最小请求间隔 */
  const throttle = () => {
    nextSlot = nextSlot.then(async () => {
      const wait = lastRequestAt + opts.minIntervalMs - Date.now()
      if (wait > 0) await sleep(wait)
      lastRequestAt = Date.now()
    })
    return nextSlot
  }
  const worker = async () => {
    while (cursor < links.length) {
      const i = cursor++
      const link = links[i]
      await throttle()
      const res = await fetchWithRetry(link.url, reqOpts)
      const html = decodeGbk(Buffer.from(await res.arrayBuffer()))
      const title = parseChapterTitle(html) || link.title
      const lines = parseChapterContent(html).split('\n')
      // 正文首行与标题重复时去掉，避免同章被切两次
      if (title && lines[0] === title) lines.shift()
      const text = lines.join('\n')
      if (!text) throw new Error(`章节正文为空：第 ${i + 1} 章 ${link.url}`)
      chapters[i] = { index: i, chapterId: link.chapterId, title, url: link.url, text }
    }
  }
  const errors = []
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency, links.length)) }, () =>
    worker().catch((e) => errors.push(e))
  )
  await Promise.all(workers)
  if (errors.length) throw new Error(`逐章抓取失败：${errors[0].message}`)

  return { ...meta, chapters, text: chapters.map((c) => c.text).join('\n\n') }
}
