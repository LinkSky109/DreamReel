import config from '../config/index.js'
import logger from '../utils/logger.js'
import { getNovelRepository } from '../repositories/novelRepository.js'

/**
 * 小说只读服务（Phase 3c-2）。
 *
 * PostgreSQL 是唯一读源；不存在 legacy/shadow 回退。
 */

const INTERNAL_FIELDS = ['orgId', 'version', 'deletedAt']

function toApiShape(doc) {
  const out = { ...doc }
  for (const field of INTERNAL_FIELDS) delete out[field]
  return out
}

export function createNovelReadService({ getRepo, orgId = 'default', log = logger } = {}) {
  /**
   * owner 过滤语义（见 src/middleware/novelAccess.js）：
   * - ownerId 未传：内部服务/迁移脚本，按组织读取；
   * - isOrgAdmin：组织管理员，跳过 owner 过滤；
   * - 迁移期 owner_id 为 NULL 的历史行保持可读（兼容），TODO(待决策) 回填后是否收紧。
   */
  function ownerOptions({ ownerId, isOrgAdmin } = {}) {
    if (isOrgAdmin || ownerId === undefined) return {}
    return { ownerId, includeUnowned: true }
  }

  function visibleToActor(doc, { ownerId, isOrgAdmin } = {}) {
    if (isOrgAdmin || ownerId === undefined) return true
    if (!doc.ownerId) return true // 迁移期 NULL 兼容
    return doc.ownerId === ownerId
  }

  async function repoList(scope) {
    const repo = await getRepo()
    const rows = await repo.list({ orgId, limit: 1000, ...ownerOptions(scope) })
    return rows
      .filter((row) => visibleToActor(row, scope))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  }

  return {
    async list({ requestId, ...scope } = {}) {
      try {
        const rows = await repoList(scope)
        return rows.map(toApiShape)
      } catch (error) {
        log.warn('[novel-read] postgres 读取失败', { requestId, message: error.message })
        throw error
      }
    },

    async get(id, { requestId, ...scope } = {}) {
      try {
        const repo = await getRepo()
        const doc = await repo.findById(id, { orgId, ...ownerOptions(scope) })
        if (!doc) throw new Error(`Novel project not found: ${id}`)
        // 防御纵深：仓库过滤之外再校验一次，避免上层忘记传 owner 过滤条件。
        if (!visibleToActor(doc, scope)) throw new Error(`Novel project not found: ${id}`)
        return toApiShape(doc)
      } catch (error) {
        log.warn('[novel-read] postgres 读取失败', { requestId, id, message: error.message })
        throw error
      }
    },
  }
}

let repoPromise = null

function getRepoLazy() {
  if (!repoPromise) {
    repoPromise = import('../db/client.js').then(({ getDb }) =>
      getNovelRepository({ driver: 'postgres', db: getDb() })
    )
  }
  return repoPromise
}

export const novelReadService = createNovelReadService({
  getRepo: getRepoLazy,
  orgId: config.novels.orgId,
})
