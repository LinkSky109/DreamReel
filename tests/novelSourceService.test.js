import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseChapterLinks,
  parseChapterContent,
  parseChapterTitle,
  fetchQishuxiaChapters,
} from '../src/services/novelSourceService.js'

/**
 * qishuxia 逐章抓取单测：注入 fetch，不依赖真实外网。
 * fixture 全为 ASCII，避免 GBK 解码在测试里引入编码噪声。
 */

const BOOK_ID = '12345'
const fast = { retries: 1, retryDelayMs: 0, minIntervalMs: 0, timeoutMs: 200, concurrency: 2 }

function htmlResponse(html, status = 200) {
  const buf = Buffer.from(html, 'utf-8')
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { getSetCookie: () => ['sid=abc; Path=/'] },
    arrayBuffer: async () => buf,
  }
}

function bookPage(links) {
  return `<html><head>
<meta property="og:novel:book_name" content="Demo Book"/>
<meta property="og:novel:author" content="Demo Author"/>
<meta property="og:novel:category" content="SciFi"/>
</head><body>
${links.map((id) => `<a href="/book/${BOOK_ID}/${id}.html">ch ${id}</a>`).join('\n')}
</body></html>`
}

function chapterPage(title, body) {
  return `<html><head><title>${title} - Demo</title></head><body>
<h1>${title}</h1>
<div id="content">${body}<br/><br/>watermark line</div>
</body></html>`
}

function makeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    calls.push(url)
    if (init.signal && init.signal.aborted) {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    const key = Object.keys(routes).find((k) => url.endsWith(k))
    if (!key) return htmlResponse('not found', 404)
    const route = routes[key]
    return typeof route === 'function' ? route(url, init) : htmlResponse(route)
  }
}

describe('qishuxia 章节解析', () => {
  it('目录链接按出现顺序去重', () => {
    const html = `<a href="/book/1/22.html">a</a><a href="/book/1/11.html">b</a><a href="/book/1/22.html">c</a><a href="/book/1/33.html">d</a>`
    const links = parseChapterLinks(html, '1')
    assert.deepEqual(links.map((l) => l.chapterId), ['22', '11', '33'])
    assert.equal(links[0].url, 'https://www.qishuxia.com/book/1/22.html')
  })

  it('正文取 #content 内文本并去标签', () => {
    const text = parseChapterContent('<div id="content">line1<br/>line2<b>x</b></div><div>tail</div>')
    assert.equal(text, 'line1\nline2x')
  })

  it('无 #content 时返回空串', () => {
    assert.equal(parseChapterContent('<div class="other">x</div>'), '')
  })

  it('标题优先 h1，并去掉站点后缀', () => {
    assert.equal(parseChapterTitle('<h1>Chapter 1</h1>'), 'Chapter 1')
    assert.equal(parseChapterTitle('<title>Chapter 2 - Demo</title>'), 'Chapter 2')
  })
})

describe('fetchQishuxiaChapters', () => {
  it('成功解析多章正文', async () => {
    const fetchImpl = makeFetch({
      [`/book/${BOOK_ID}/`]: bookPage(['101', '102', '103']),
      '/book/12345/101.html': chapterPage('Chapter 101', 'body 101'),
      '/book/12345/102.html': chapterPage('Chapter 102', 'body 102'),
      '/book/12345/103.html': chapterPage('Chapter 103', 'body 103'),
    })
    const r = await fetchQishuxiaChapters(`https://www.qishuxia.com/book/${BOOK_ID}/`, { ...fast, fetchImpl })
    assert.equal(r.bookId, BOOK_ID)
    assert.equal(r.title, 'Demo Book')
    assert.equal(r.author, 'Demo Author')
    assert.equal(r.chapters.length, 3)
    assert.deepEqual(r.chapters.map((c) => c.title), ['Chapter 101', 'Chapter 102', 'Chapter 103'])
    assert.deepEqual(r.chapters.map((c) => c.index), [0, 1, 2])
    assert.match(r.chapters[1].text, /body 102/)
    assert.match(r.text, /body 101[\s\S]*body 103/)
  })

  it('HTTP 错误给出可读错误并重试后失败', async () => {
    const calls = []
    const fetchImpl = makeFetch(
      {
        [`/book/${BOOK_ID}/`]: bookPage(['201']),
        '/book/12345/201.html': () => htmlResponse('boom', 500),
      },
      calls
    )
    await assert.rejects(
      () => fetchQishuxiaChapters(`${BOOK_ID}`, { ...fast, fetchImpl }),
      /逐章抓取失败：HTTP 500/
    )
    const chapterCalls = calls.filter((u) => u.endsWith('/201.html'))
    assert.equal(chapterCalls.length, fast.retries + 1)
  })

  it('超时给出可读错误', async () => {
    const hang = (_url, init = {}) =>
      new Promise((_resolve, reject) => {
        const abort = () => {
          const err = new Error('aborted')
          err.name = 'AbortError'
          reject(err)
        }
        if (init.signal) {
          if (init.signal.aborted) return abort()
          init.signal.addEventListener('abort', abort)
        }
      })
    await assert.rejects(
      () => fetchQishuxiaChapters(`${BOOK_ID}`, { ...fast, retries: 0, timeoutMs: 20, fetchImpl: hang }),
      /请求超时（20ms）/
    )
  })

  it('空章节列表给出可读错误', async () => {
    const fetchImpl = makeFetch({ [`/book/${BOOK_ID}/`]: bookPage([]) })
    await assert.rejects(
      () => fetchQishuxiaChapters(`${BOOK_ID}`, { ...fast, fetchImpl }),
      /未在目录页找到章节链接/
    )
  })

  it('无法解析书籍 ID 时报错', async () => {
    await assert.rejects(() => fetchQishuxiaChapters('not-a-book-id', fast), /无法解析书籍 ID/)
  })
})
