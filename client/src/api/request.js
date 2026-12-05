/**
 * 轻量网络请求层（基于 uni.request）。
 * - 基础地址：默认本地后端 http://127.0.0.1:8096（支持环境变量覆盖）
 * - 自动携带 Bearer Access Token
 * - 401 时自动调用 /api/auth/refresh 刷新并重试一次原请求
 * - 刷新失败：静默清除登录态（Local-First 数据不受影响）
 *
 * 跨端（Phase 5A）：
 * - 认证态持久化统一走 utils/storage.js（H5=localStorage 零迁移，MP-WEIXIN=uni 同步存储同键名）
 * - MP-WEIXIN 端 API_BASE_URL 默认指向线上 https://ledger.aiyuechuan.cn（支持 VITE_MP_API_BASE 覆盖），绝不用相对路径 ''
 */
import { kvGet, kvSet, kvRemove } from '../utils/storage.js'

// 基础地址：按环境自动切换，支持 VITE_API_BASE / VITE_MP_API_BASE / globalThis.__XZB_API_BASE_URL__ 覆盖
// H5 开发（DEV）→ http://127.0.0.1:8096（本地后端）
// H5 生产（PROD）→ ''（同域相对路径 /api/...，由 Nginx 反代，零跨域）
// MP-WEIXIN 生产 → https://ledger.aiyuechuan.cn（绝对 URL，小程序必须 HTTPS 白名单）
// 覆盖优先级：VITE_API_BASE / VITE_MP_API_BASE > globalThis > 平台环境默认
export const API_BASE_URL = normalizeBaseUrl(resolveDefaultBaseUrl())

/** 按平台 + 环境变量解析默认 base url */
function resolveDefaultBaseUrl() {
  const env = (typeof import.meta !== 'undefined' && import.meta.env) || {}
  const g = (typeof globalThis !== 'undefined' && globalThis.__XZB_API_BASE_URL__) || ''
  // 小程序端：VITE_MP_API_BASE 覆盖 > 线上绝对地址（绝不用相对路径）
  // #ifdef MP-WEIXIN
  return g || env.VITE_MP_API_BASE || 'https://ledger.aiyuechuan.cn'
  // #endif
  // H5 / 其他端：VITE_API_BASE > globalThis > 环境默认
  // #ifndef MP-WEIXIN
  return (
    env.VITE_API_BASE ||
    g ||
    (env.PROD ? '' : 'http://127.0.0.1:8096')
  )
  // #endif
}

/** 归一化 base url：去尾部斜杠；空值保持空（生产同域相对路径），保证 URL 拼接正确 */
function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

/** 拼接最终请求 URL（生产同域：/api/...；开发：http://127.0.0.1:8096/api/...） */
export function buildRequestUrl(path) {
  const p = String(path || '')
  const withSlash = p.startsWith('/') ? p : '/' + p
  return API_BASE_URL + withSlash
}

// 开发态：打印最终请求 URL，便于确认没有发往 5173 / 漏 /api / 重复 /api/api
export const DEBUG_LOG_URLS =
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV === true) ||
  (typeof globalThis !== 'undefined' && globalThis.__XZB_DEBUG_REQUEST_URL__ === true)

const TOKEN_KEY = 'xzb_auth'

/** 读取本地持久化的认证状态（与 store/auth.js 共用键名 xzb_auth，跨端走 storage.js） */
export function readAuthState() {
  try {
    const raw = kvGet(TOKEN_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && parsed.accessToken && parsed.refreshToken) return parsed
    return null
  } catch (e) {
    return null
  }
}

export function writeAuthState(state) {
  try {
    if (!state) kvRemove(TOKEN_KEY)
    else kvSet(TOKEN_KEY, JSON.stringify(state))
  } catch (e) {}
}

export function clearAuthState() {
  writeAuthState(null)
}

/** 获取当前 access token（无则空串） */
export function getAccessToken() {
  const s = readAuthState()
  return (s && s.accessToken) || ''
}

/** 更新 access token（刷新成功或登录成功） */
export function setAccessToken(accessToken, extra) {
  const s = readAuthState() || {}
  const next = { ...s, accessToken, ...(extra || {}) }
  writeAuthState(next)
}

// ---- 刷新 Token 队列（并发去重） ----
let refreshing = null
function refreshTokens() {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const s = readAuthState()
    if (!s || !s.refreshToken) {
      refreshing = null
      throw new Error('NO_REFRESH_TOKEN')
    }
    const res = await rawRequest({
      url: '/api/auth/refresh',
      method: 'POST',
      data: { refresh_token: s.refreshToken },
      headers: { 'Content-Type': 'application/json' },
      auth: false,
      silent: true,
    })
    if (res.statusCode === 200 && res.data && res.data.access_token) {
      setAccessToken(res.data.access_token)
      return true
    }
    // 刷新失败：静默退出登录态（不清本地账本数据）
    clearAuthState()
    return false
  })().finally(() => {
    // 允许下次再次尝试；失败也置空
    setTimeout(() => { refreshing = null }, 0)
  })
  return refreshing
}

function rawRequest(options) {
  const fullUrl = buildRequestUrl(options.url)
  if (DEBUG_LOG_URLS) {
    console.log('[小账本·请求] ' + (options.method || 'GET') + ' ' + fullUrl,
      options.data ? { body: options.data } : {})
  }
  return new Promise((resolve) => {
    uni.request({
      url: fullUrl,
      method: options.method || 'GET',
      data: options.data,
      header: options.headers || {},
      timeout: options.timeout || 20000,
      success: (res) => resolve(res),
      fail: (err) => {
        resolve({ statusCode: 0, data: null, error: err && (err.errMsg || err.message || 'network error') })
      },
    })
  })
}

/**
 * 轻量请求工具。
 * @param {Object} options { url, method, data, headers, auth=true, silent=false }
 * @returns {Promise<Object>} 归一化结果 { ok, status, data, error }
 */
export async function request(options) {
  const auth = options.auth !== false
  let res
  if (auth) {
    const token = getAccessToken()
    const headers = Object.assign({}, options.headers)
    if (token) headers.Authorization = 'Bearer ' + token
    res = await rawRequest(Object.assign({}, options, { headers }))
    // 401 → 刷新并重试一次
    if (res.statusCode === 401) {
      const ok = await refreshTokens().catch(() => false)
      if (ok) {
        const newToken = getAccessToken()
        const headers2 = Object.assign({}, options.headers)
        if (newToken) headers2.Authorization = 'Bearer ' + newToken
        res = await rawRequest(Object.assign({}, options, { headers: headers2 }))
      } else {
        return {
          ok: false,
          status: 401,
          data: res.data,
          error: (options.silent || res.data && res.data.detail) ? (res.data && res.data.detail) || '登录已失效' : '登录已失效，请重新登录',
          authExpired: true,
        }
      }
    }
  } else {
    res = await rawRequest(options)
  }

  if (res.statusCode >= 200 && res.statusCode < 300) {
    return { ok: true, status: res.statusCode, data: res.data }
  }
  // 提取服务端 detail 作为友好错误
  let error = '请求失败（' + (res.statusCode || res.error || '网络异常') + '）'
  if (res.data) {
    if (typeof res.data.detail === 'string') error = res.data.detail
    else if (Array.isArray(res.data.detail) && res.data.detail[0] && res.data.detail[0].msg) {
      error = res.data.detail.map((d) => d.msg || '').filter(Boolean).join('；')
    } else if (res.data.message) error = res.data.message
  }
  return { ok: false, status: res.statusCode, data: res.data, error }
}

export default request
