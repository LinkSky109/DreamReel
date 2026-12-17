import { novelReadService } from '../services/novelReadService.js'
import { can } from '../security/policy.js'
import { PERMISSIONS } from '../security/roles.js'

/**
 * 小说域归属校验（IDOR 防护）。
 *
 * 语义：
 * - 请求身份来自 req.userId（见 middleware/identity.js）；
 * - 组织管理员（具备 novel:delete / enterprise:manage 权限）可跨 owner 访问；
 * - owner_id 为 NULL 的历史行在迁移期保持可读（TODO(待决策)：016 回填后是否收紧）；
 * - 无权访问与不存在对外都表现为「读不到」：他人小说固定 404，避免用状态码枚举 ID。
 */

/** 是否可跨 owner 访问（组织管理员）。 */
export function isNovelAdmin(req) {
  const auth = req.auth
  if (!auth) {
    // 仅有角色、没有权限集时按角色兜底（如测试直接注入 roles）
    const roles = req.user?.roles || (req.user?.role ? [req.user.role] : [])
    return roles.includes('owner') || roles.includes('admin')
  }
  return can(auth, PERMISSIONS.NOVEL_DELETE) || can(auth, PERMISSIONS.ENTERPRISE_MANAGE)
}

/** 当前请求的 owner 过滤参数（供读服务/仓库使用）。 */
export function novelScope(req) {
  return { ownerId: req.userId ?? null, isOrgAdmin: isNovelAdmin(req) }
}

/**
 * 判断小说是否存在（忽略 owner）。用于区分「不存在」与「存在但无权」。
 * @returns {Promise<boolean>}
 */
async function novelExists(novelId) {
  try {
    await novelReadService.get(novelId)
    return true
  } catch {
    return false
  }
}

/**
 * Express 参数中间件工厂：校验 :<paramName> 指定的小说归属当前用户。
 *
 * 用法：router.param('id', requireNovelOwnership())，对全部 /:id 子路由生效。
 * 必须在 identity 之后使用。
 *
 * @param {object} [options]
 * @param {string} [options.param='id'] 路径参数名
 */
export function requireNovelOwnership({ param = 'id' } = {}) {
  return async function novelOwnership(req, res, next, rawId) {
    const novelId = rawId ?? req.params[param]
    if (!novelId || !req.userId) {
      return res.status(404).json({ success: false, error: '小说不存在' })
    }

    try {
      req.novel = await novelReadService.get(novelId, { requestId: req.id, ...novelScope(req) })
      return next()
    } catch {
      // 读不到可能是不存在，也可能是跨 owner。不存在时交给路由自身处理
      // （保留已有的 404/422 契约）；存在但无权则统一 404。
      if (!(await novelExists(novelId))) return next()
      return res.status(404).json({ success: false, error: '小说不存在' })
    }
  }
}

export default { requireNovelOwnership, isNovelAdmin, novelScope }
