import { useAuthStore } from '../store/auth'

// 开发 / 生产统一请求 /api/...；Vite dev server 代理到 127.0.0.1:8096，
// 生产部署时由 nginx 反代 /api/ 到后端，彻底零跨域。
const BASE = '/api'

class ApiError extends Error {
  constructor(status, message, data) {
    super(message)
    this.status = status
    this.data = data
  }
}

async function request(path, { method = 'GET', body, auth = true, skipRedirect = false } = {}) {
  const authStore = useAuthStore()
  const headers = { 'Content-Type': 'application/json' }
  if (auth && authStore.token) headers.Authorization = 'Bearer ' + authStore.token

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  let data = null
  try { data = await res.json() } catch (e) { /* 204 等无 body */ }

  if (!res.ok) {
    // 提取后端 detail（FastAPI 字符串 / 校验错误数组）
    let msg = '请求失败 (' + res.status + ')'
    if (data && data.detail) {
      if (typeof data.detail === 'string') msg = data.detail
      else if (Array.isArray(data.detail)) {
        msg = data.detail.map((d) => d.msg || '').filter(Boolean).join('；')
      }
    }
    // 401 / 403：跳登录页 —— 但登录接口本身（/auth/login）除外，
    // 它 401 是「账号或密码错误」，不该清 token / 跳页，否则前端看起来像卡死
    const isAuthPath = path.startsWith('/auth/')
    if ((res.status === 401 || res.status === 403) && !isAuthPath && !skipRedirect) {
      authStore.logout()
      const base = import.meta.env.BASE_URL || '/'
      const loginPath = base.replace(/\/$/, '') + '/login'
      if (location.pathname !== loginPath) {
        location.href = loginPath + '?next=' + encodeURIComponent(location.pathname)
      }
    }
    throw new ApiError(res.status, msg, data)
  }
  return data
}

// ───────── 认证 ─────────
// 登录接口本身：401（密码错）不跳页、不清 token，把错误 message 抛给调用方展示
export const login = (account, password) =>
  request('/auth/login', { method: 'POST', auth: false, body: { account, password }, skipRedirect: true })

export const me = () => request('/auth/me')

// ───────── 管理端 ─────────
export const getOverview = () => request('/admin/overview')

export const getUsers = (params) => {
  const qs = new URLSearchParams()
  if (params.q) qs.set('q', params.q)
  if (params.status) qs.set('status', params.status)
  if (params.page) qs.set('page', params.page)
  if (params.pageSize) qs.set('page_size', params.pageSize)
  const s = qs.toString()
  return request('/admin/users' + (s ? '?' + s : ''))
}

export const updateUser = (id, body) =>
  request('/admin/users/' + id, { method: 'PATCH', body })

export const resetUserPassword = (id, newPassword) =>
  request('/admin/users/' + id + '/reset-password', { method: 'POST', body: { new_password: newPassword } })

export const deleteUser = (id) =>
  request('/admin/users/' + id, { method: 'DELETE' })

export const getLedgers = (params) => {
  const qs = new URLSearchParams()
  if (params.q) qs.set('q', params.q)
  if (params.page) qs.set('page', params.page)
  if (params.pageSize) qs.set('page_size', params.pageSize)
  const s = qs.toString()
  return request('/admin/ledgers' + (s ? '?' + s : ''))
}
