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

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const authStore = useAuthStore()
  const headers = { 'Content-Type': 'application/json' }
  if (auth && authStore.token) headers.Authorization = 'Bearer ' + authStore.token

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  // 401 / 403：清 token 并跳登录页（让路由守卫接管）
  if (res.status === 401 || res.status === 403) {
    authStore.logout()
    if (location.pathname !== '/login') {
      location.href = '/login?next=' + encodeURIComponent(location.pathname)
    }
  }

  let data = null
  try { data = await res.json() } catch (e) { /* 204 等无 body */ }

  if (!res.ok) {
    const msg = (data && data.detail) || ('请求失败 (' + res.status + ')')
    throw new ApiError(res.status, msg, data)
  }
  return data
}

// ───────── 认证 ─────────
export const login = (account, password) =>
  request('/auth/login', { method: 'POST', auth: false, body: { account, password } })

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
