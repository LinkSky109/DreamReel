import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import config from '../config/index.js'
import logger from '../utils/logger.js'
import { VideoBackendError } from './videoBackend.js'

const DEFAULT_WORKFLOW = path.resolve(
  process.cwd(),
  'src/config/comfyuiWorkflows/sdxl_ipadapter_keyframe.json'
)
const VIDEO_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function findNodes(workflow, classType) {
  return Object.entries(workflow).filter(([, node]) => node?.class_type === classType)
}

function nodeIdOf(link) {
  return Array.isArray(link) ? String(link[0]) : null
}

/**
 * ComfyUI 首帧 Provider（SDXL + IPAdapter，本地/内网 8188）。
 *
 * 工作流为 API 格式；通过 class_type 注入：
 *   - KSampler positive/negative → CLIPTextEncode.text
 *   - EmptyLatentImage width/height
 *   - LoadImage.image（参考图先上传到 ComfyUI input）
 *   - IPAdapterAdvanced.weight / image
 *   - SaveImage.filename_prefix
 *
 * 默认模板：src/config/comfyuiWorkflows/sdxl_ipadapter_keyframe.json；
 * 可用 COMFYUI_KEYFRAME_WORKFLOW 指向另一台电脑已验证的 workflow。
 */
export class ComfyuiImageProvider {
  constructor(cfg = (config.keyframe && config.keyframe.comfyui) || {}) {
    this.id = 'comfyui'
    this.name = 'ComfyUI SDXL + IPAdapter'
    this.baseUrl = (cfg.baseUrl || '').replace(/\/+$/, '')
    this.apiToken = cfg.apiToken || ''
    this.allowedHosts =
      Array.isArray(cfg.allowedHosts) && cfg.allowedHosts.length
        ? cfg.allowedHosts
        : this.baseUrl
          ? [new URL(this.baseUrl).hostname]
          : []
    this.workflowPath = cfg.workflow || DEFAULT_WORKFLOW
    this.checkpoint = cfg.checkpoint || 'sd_xl_base_1.0.safetensors'
    this.steps = Number(cfg.steps ?? 25)
    this.cfg = Number(cfg.cfg ?? 7)
    this.sampler = cfg.sampler || 'dpmpp_2m'
    this.scheduler = cfg.scheduler || 'karras'
    this.denoise = Number(cfg.denoise ?? 1)
    this.ipadapterWeight = Number(cfg.ipadapterWeight ?? 0.7)
    this.maxRefs = Math.max(1, Number(cfg.maxRefs ?? 1))
    this.timeoutMs = Number(cfg.timeoutMs ?? 180000)
    this.pollIntervalMs = Number(cfg.pollIntervalMs ?? 2000)
    this.downloadMaxBytes = Number(cfg.downloadMaxBytes ?? 33554432)
    this.storagePath = config.storage.path
  }

  isConfigured() {
    return Boolean(this.baseUrl && fs.existsSync(this.workflowPath))
  }

  capabilities() {
    return {
      referenceImages: this.maxRefs,
      negativePrompt: true,
      aspectRatios: ['9:16', '16:9', '1:1'],
      output: 'image',
      async: false,
    }
  }

  _assertEndpoint(urlStr) {
    let u
    try {
      u = new URL(urlStr)
    } catch {
      throw new VideoBackendError('invalid_comfyui_url', `非法 ComfyUI URL: ${urlStr}`)
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new VideoBackendError('invalid_comfyui_url', 'ComfyUI 仅允许 http/https')
    }
    if (!this.allowedHosts.includes(u.hostname)) {
      throw new VideoBackendError(
        'comfyui_host_not_allowed',
        `host '${u.hostname}' 不在白名单 [${this.allowedHosts.join(', ')}]`
      )
    }
    const allowed = (p) =>
      p === '/prompt' ||
      p === '/queue' ||
      p === '/interrupt' ||
      p === '/view' ||
      p === '/upload/image' ||
      p === '/system_stats' ||
      p === '/object_info' ||
      p === '/history' ||
      p.startsWith('/history/')
    if (!allowed(u.pathname)) {
      throw new VideoBackendError('comfyui_path_not_allowed', `ComfyUI 路径不在白名单: ${u.pathname}`)
    }
    return u
  }

  async _fetch(pathname, opts = {}, timeoutMs = this.timeoutMs) {
    const url = `${this.baseUrl}${pathname}`
    this._assertEndpoint(url)
    const headers = { ...(opts.headers || {}) }
    if (this.apiToken) headers.Authorization = `Bearer ${this.apiToken}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(url, { ...opts, headers, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  _loadWorkflow() {
    if (!fs.existsSync(this.workflowPath)) {
      throw new VideoBackendError('comfyui_workflow_missing', `ComfyUI 首帧 workflow 不存在: ${this.workflowPath}`)
    }
    return clone(JSON.parse(fs.readFileSync(this.workflowPath, 'utf-8')))
  }

  async _uploadFile(localPath) {
    const buf = fs.readFileSync(localPath)
    const form = new FormData()
    form.append('image', new Blob([buf]), path.basename(localPath))
    form.append('type', 'input')
    form.append('overwrite', 'true')
    const resp = await this._fetch('/upload/image', { method: 'POST', body: form })
    if (!resp.ok) {
      throw new VideoBackendError(
        'comfyui_upload_failed',
        `ComfyUI 上传失败 ${resp.status}: ${(await resp.text()).slice(0, 200)}`
      )
    }
    const data = await resp.json().catch(() => ({}))
    return data.name || path.basename(localPath)
  }

  async _resolveReference(ref) {
    if (!ref) return null
    const value = String(ref)
    if (/^https?:\/\//i.test(value)) {
      throw new VideoBackendError(
        'comfyui_reference_remote',
        'ComfyUI 首帧参考图暂不支持远程 URL（防 SSRF），请使用 /storage/、本地文件或 data URL'
      )
    }
    let localPath = null
    if (value.startsWith('data:')) {
      const comma = value.indexOf(',')
      const mime = value.slice(5, value.indexOf(';')) || 'image/png'
      const ext = mime.includes('jpeg') ? '.jpg' : mime.includes('webp') ? '.webp' : '.png'
      const tmp = path.join(os.tmpdir(), `dr-kf-${randomUUID()}${ext}`)
      fs.writeFileSync(tmp, Buffer.from(value.slice(comma + 1), 'base64'))
      localPath = tmp
    } else if (value.startsWith('/storage/')) {
      localPath = path.join(this.storagePath, value.replace(/^\/storage\//, ''))
    } else if (fs.existsSync(value)) {
      localPath = value
    } else if (!value.includes('/') && !value.includes('\\')) {
      return value
    }
    if (!localPath || !fs.existsSync(localPath)) {
      throw new VideoBackendError('comfyui_reference_missing', `参考图不存在: ${value}`)
    }
    try {
      return await this._uploadFile(localPath)
    } finally {
      if (value.startsWith('data:')) fs.rmSync(localPath, { force: true })
    }
  }

  _dims(aspectRatio, width, height) {
    if (width && height) return { width: Math.round(width), height: Math.round(height) }
    if (aspectRatio === '16:9') return { width: 1536, height: 864 }
    if (aspectRatio === '1:1') return { width: 1024, height: 1024 }
    return { width: 864, height: 1536 }
  }

  _buildWorkflow({ prompt, negativePrompt, refNames, aspectRatio, width, height, seed }) {
    const wf = this._loadWorkflow()
    const dims = this._dims(aspectRatio, width, height)

    const checkpoints = findNodes(wf, 'CheckpointLoaderSimple')
    for (const [, node] of checkpoints) {
      if (this.checkpoint) node.inputs.ckpt_name = this.checkpoint
    }

    const samplers = findNodes(wf, 'KSampler')
    if (!samplers.length) throw new VideoBackendError('comfyui_workflow_invalid', 'workflow 缺少 KSampler')
    for (const [, ks] of samplers) {
      ks.inputs.seed = seed
      ks.inputs.steps = this.steps
      ks.inputs.cfg = this.cfg
      ks.inputs.sampler_name = this.sampler
      ks.inputs.scheduler = this.scheduler
      ks.inputs.denoise = this.denoise
      const posId = nodeIdOf(ks.inputs.positive)
      const negId = nodeIdOf(ks.inputs.negative)
      if (posId && wf[posId]) wf[posId].inputs.text = prompt
      if (negId && wf[negId]) wf[negId].inputs.text = negativePrompt || wf[negId].inputs.text || ''
    }

    for (const [, latent] of findNodes(wf, 'EmptyLatentImage')) {
      latent.inputs.width = dims.width
      latent.inputs.height = dims.height
      latent.inputs.batch_size = 1
    }

    const loadImages = findNodes(wf, 'LoadImage')
    if (!refNames.length) {
      throw new VideoBackendError(
        'missing_reference',
        'ComfyUI SDXL+IPAdapter 首帧至少需要 1 张参考图；请先解析参考图或改用 ARK Seedream'
      )
    }
    if (!loadImages.length) {
      throw new VideoBackendError('comfyui_workflow_invalid', 'workflow 缺少 LoadImage，无法注入角色参考图')
    }
    loadImages.forEach(([id, node], i) => {
      node.inputs.image = refNames[Math.min(i, refNames.length - 1)]
      node._id = id
    })

    const ipAdapters = findNodes(wf, 'IPAdapterAdvanced')
    ipAdapters.forEach(([, node], i) => {
      node.inputs.weight = this.ipadapterWeight
      const loadId = loadImages[Math.min(i, loadImages.length - 1)]?.[0]
      if (loadId) node.inputs.image = [loadId, 0]
    })

    for (const [, save] of findNodes(wf, 'SaveImage')) {
      save.inputs.filename_prefix = `dreamreel_kf_${Date.now()}_${seed}`
    }

    const out = {}
    for (const [id, node] of Object.entries(wf)) {
      out[id] = { class_type: node.class_type, inputs: node.inputs }
    }
    return out
  }

  async _submit(workflow, clientId) {
    const resp = await this._fetch('/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    })
    const text = await resp.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      /* ignore */
    }
    if (!resp.ok) {
      const nodeErrors = data?.node_errors ? JSON.stringify(data.node_errors).slice(0, 500) : ''
      throw new VideoBackendError(
        'comfyui_submit_failed',
        `ComfyUI /prompt ${resp.status}: ${(data?.error?.message || text).slice(0, 300)} ${nodeErrors}`
      )
    }
    if (!data?.prompt_id) throw new VideoBackendError('comfyui_submit_failed', 'ComfyUI /prompt 未返回 prompt_id')
    return data.prompt_id
  }

  async _wait(promptId) {
    const deadline = Date.now() + this.timeoutMs
    while (Date.now() < deadline) {
      const resp = await this._fetch(`/history/${encodeURIComponent(promptId)}`)
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}))
        const entry = data[promptId]
        if (entry) {
          if (entry.status?.status_str === 'error') {
            throw new VideoBackendError('comfyui_execution_failed', 'ComfyUI 执行失败')
          }
          if (entry.status?.completed === true || entry.outputs) {
            const file = this._pickOutput(entry.outputs)
            if (file) return file
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs))
    }
    throw new VideoBackendError('comfyui_timeout', `ComfyUI 首帧生成超时（>${this.timeoutMs}ms）`)
  }

  _pickOutput(outputs = {}) {
    for (const nodeOutput of Object.values(outputs || {})) {
      if (!nodeOutput || typeof nodeOutput !== 'object') continue
      for (const arr of Object.values(nodeOutput)) {
        if (!Array.isArray(arr)) continue
        for (const item of arr) {
          if (item && typeof item === 'object' && item.filename) {
            const ext = path.extname(item.filename).toLowerCase()
            if (VIDEO_EXTS.has(ext)) return item
          }
        }
      }
    }
    return null
  }

  async _download(file, outputPath) {
    const qs = new URLSearchParams({
      filename: file.filename,
      subfolder: file.subfolder || '',
      type: file.type || 'output',
    })
    const resp = await this._fetch(`/view?${qs.toString()}`)
    if (!resp.ok) throw new VideoBackendError('comfyui_download_failed', `ComfyUI 图片下载失败 ${resp.status}`)
    const reader = resp.body.getReader()
    const chunks = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > this.downloadMaxBytes) {
        await reader.cancel().catch(() => {})
        throw new VideoBackendError('comfyui_download_too_large', `ComfyUI 首帧超过下载上限 ${this.downloadMaxBytes} 字节`)
      }
      chunks.push(Buffer.from(value))
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, Buffer.concat(chunks))
    return received
  }

  async generateKeyframe({
    prompt,
    negativePrompt = '',
    referenceImages = [],
    aspectRatio = '9:16',
    width,
    height,
    outputPath,
  }) {
    if (!this.isConfigured()) {
      throw new VideoBackendError(
        'backend_not_configured',
        'ComfyUI 首帧未配置（缺 COMFYUI_KEYFRAME_BASE_URL 或 workflow）'
      )
    }
    if (!prompt || !String(prompt).trim()) throw new VideoBackendError('missing_prompt', '首帧提示词不能为空')
    if (!outputPath) throw new VideoBackendError('missing_output', '缺少 outputPath')

    const refs = (Array.isArray(referenceImages) ? referenceImages : [])
      .map((ref) => (typeof ref === 'string' ? ref : ref?.url))
      .filter(Boolean)
      .slice(0, this.maxRefs)
    const refNames = []
    for (const ref of refs) {
      const name = await this._resolveReference(ref)
      if (name) refNames.push(name)
    }
    const seed = Math.floor(Math.random() * 1e15)
    const workflow = this._buildWorkflow({
      prompt: String(prompt),
      negativePrompt: String(negativePrompt || ''),
      refNames,
      aspectRatio,
      width,
      height,
      seed,
    })
    const promptId = await this._submit(workflow, randomUUID())
    const file = await this._wait(promptId)
    const bytes = await this._download(file, outputPath)
    logger.info(`ComfyUI 首帧生成完成: ${path.basename(outputPath)} (${bytes} bytes, prompt=${promptId})`)
    return { outputPath, provider: this.id, model: this.checkpoint, promptId, bytes }
  }
}

export default ComfyuiImageProvider
