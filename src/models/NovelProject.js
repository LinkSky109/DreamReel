import { generateId } from '../utils/idGenerator.js'

/** 阶段顺序：进入更靠后的阶段后，之前的阶段锁定（不可修改/重新生成） */
export const STAGES = ['source', 'characters', 'world', 'series', 'episodes', 'assets', 'compose']

/**
 * 小说项目（Sprint 19+）
 * 一部小说 = 一个项目；含阶段进度、备选集合与选定项。
 */
export class NovelProject {
  constructor(data = {}) {
    this.id = data.id || generateId()
    this.title = data.title || ''
    this.author = data.author || ''
    this.category = data.category || ''
    this.sourceType = data.sourceType || 'text' // text | qishuxia-txt | qishuxia-chapters
    this.sourceRef = data.sourceRef || ''
    this.style = data.style || { scope: 'book', name: '', description: '' }
    // 阶段进度（进入下一阶段后，之前的阶段锁定）
    this.stage = STAGES.includes(data.stage) ? data.stage : 'source'
    this.status = data.status || 'created'
    this.dir = data.dir || ''
    this.counts = data.counts || { chapters: 0, characters: 0 }
    // 备选集合（多次生成）与选定项
    this.characterSets = Array.isArray(data.characterSets) ? data.characterSets : []
    this.selectedCharacterSet = data.selectedCharacterSet || null
    this.worldSets = Array.isArray(data.worldSets) ? data.worldSets : []
    this.selectedWorldSet = data.selectedWorldSet || null
    // 该小说的模型偏好（供应商/模型），抽取时按 小说 → 用户 → 全局 → Mock 解析
    this.providerPreferences = data.providerPreferences || { llm: null, updatedAt: null }
    // 章节段落标记：{ chapter: 章节序号, para: 段落下标, at }
    this.marks = Array.isArray(data.marks) ? data.marks : []
    // 改编分镜草稿：由段落标记生成，后续可导出/送入制作
    this.storyboard = Array.isArray(data.storyboard) ? data.storyboard : []
    // 归属用户（owner 隔离）。迁移期历史数据可能为 null（见 016 迁移注释）。
    this.ownerId = data.ownerId || null
    // 视频规格：新项目默认 9:16 竖屏；单集可在 episode.payload.videoSpec 覆盖。
    // 旧数据不含此字段，回填脚本 scripts/backfill-novel-shot-fields.js 会给旧数据补 16:9。
    this.videoSpec = data.videoSpec || { aspectRatio: '9:16', resolution: '1080p', fps: 24 }
    this.createdAt = data.createdAt || new Date().toISOString()
    this.updatedAt = data.updatedAt || this.createdAt
  }

  toJSON() {
    return { ...this }
  }
}
