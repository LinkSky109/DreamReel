import config from '../config/index.js'
import { authRequired } from './auth.js'

/**
 * 全局鉴权闸门。生产默认开启（见 config/authEnforce.js），开发/测试默认关闭。
 * 开启后：除公开白名单外，所有 /api（含 /api/v1）请求必须携带有效 Bearer token。
 * 管理面（enterprise/system/webhooks/teams/cloud-drive/api-keys）不在白名单内。
 */

const PUBLIC_RULES = [
  { method: 'POST', path: '/api/auth/login' },
  { method: 'POST', path: '/api/auth/register' },
  { method: 'POST', path: '/api/auth/refresh' },
  { method: 'POST', path: '/api/auth/forgot-password' },
  { method: 'POST', path: '/api/auth/reset-password' },
  { method: 'ANY', prefix: '/api/open/v1' },
  { method: 'GET', prefix: '/api/gallery' },
  { method: 'GET', prefix: '/api/creators' },
  // 社区只放行公开浏览路径；/api/community/reports* 涉及举报内容与审核状态，默认要求登录。
  // 前端目前只调用 POST /api/community/reports（上报举报，本身受鉴权约束），
  // 没有公开调用 GET reports 的地方；若产品后续确需公开，应显式加入白名单并注明理由。
  { method: 'GET', path: '/api/community/leaderboard' },
  { method: 'GET', prefix: '/api/community/reviews' },
  { method: 'GET', prefix: '/api/store' },
  { method: 'GET', prefix: '/api/templates' },
  { method: 'GET', prefix: '/api/styles' },
  { method: 'GET', prefix: '/api/challenges' },
  { method: 'GET', prefix: '/api/collab/shared' },
]

/**
 * 把 /api/v1 前缀归一化为 /api，使同一份公开白名单同时覆盖 legacy 与 v1 入口。
 * 例：/api/v1/auth/login → /api/auth/login；/api/v1/projects → /api/projects。
 * @param {string} full
 * @returns {string}
 */
export function normalizeApiPath(full) {
  if (typeof full !== 'string' || !full) return ''
  let normalized = full
  if (normalized === '/api/v1') {
    normalized = '/api'
  } else if (normalized.startsWith('/api/v1/')) {
    normalized = `/api${normalized.slice('/api/v1'.length)}`
  }
  // 容忍尾斜杠差异（/api/auth/login/ 与 /api/auth/login 等价）
  if (normalized.length > 1 && normalized.endsWith('/')) normalized = normalized.slice(0, -1)
  return normalized
}

export function isPublicApiRequest(req) {
  const full = normalizeApiPath(`${req.baseUrl || ''}${req.path || ''}`)
  return PUBLIC_RULES.some((rule) => {
    if (rule.method !== 'ANY' && rule.method !== req.method) return false
    if (rule.path) return full === rule.path
    // 前缀必须落在路径分段边界，避免 /api/galleryevil 命中 /api/gallery
    return full === rule.prefix || full.startsWith(`${rule.prefix}/`)
  })
}

export function authGate(req, res, next) {
  if (isPublicApiRequest(req)) return next()
  if (req.auth) return next()
  // 仅在允许匿名时才放行未登录请求；ALLOW_ANONYMOUS=false 等价于强制登录
  if (!config.auth.enforce && config.auth.allowAnonymous) return next()
  return authRequired(req, res, next)
}
