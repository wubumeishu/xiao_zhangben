/**
 * 轻量网络请求层（基于 uni.request，小程序端纯净版，Phase 5B）。
 * - 基础地址：默认线上 https://ledger.aiyuechuan.cn（支持 globalThis.__XZB_API_BASE_URL__ 覆盖）
 * - 100% 纯 JS 字符串拼接 URL 与 Query 参数（不依赖 URL / URLSearchParams 全局对象）
 * - 自动携带 Bearer Access Token
 * - 401 时自动调用 /api/auth/refresh 刷新并重试一次原请求
 * - 刷新失败：静默清除登录态（Local-First 数据不受影响）
 *
 * 认证态持久化走 utils/storage.js（uni.getStorageSync / setStorageSync / removeStorageSync，
 * 键名 xzb_auth 与 Web 端完全一致）。
 */
import { kvGet, kvSet, kvRemove } from '../utils/storage.js'

// 小程序端 base url：globalThis.__XZB_API_BASE_URL__ 覆盖 > 线上绝对地址（绝不使用相对路径 ''）
const API_BASE_URL = (typeof globalThis !== 'undefined' && globalThis.__XZB_API_BASE_URL__) || 'https://ledger.aiyuechuan.cn'

/** 归一化 base url：去尾部斜杠；空值保持空，保证 URL 拼接正确 */
function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

/** 拼接最终请求 URL：base + path（纯 JS 字符串拼接，无 URL 全局对象） */
export function buildRequestUrl(path) {
  const p = String(path || '')
  const withSlash = p.startsWith('/') ? p : '/' + p
  return normalizeBaseUrl(API_BASE_URL) + withSlash
}

/** 拼接 Query 参数到 URL（纯 JS 字符串拼接，无 URLSearchParams） */
export function appendQuery(url, params) {
  if (!params || typeof params !== 'object') return url
  const keys = Object.keys(params).filter((k) => params[k] !== undefined && params[k] !== null)
  if (keys.length === 0) return url
  const qs = keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k]))).join('&')
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + qs
}

// 开发态日志开关：globalThis.__XZB_DEBUG_REQUEST_URL__ === true 时打印请求 URL
export const DEBUG_LOG_URLS = (typeof globalThis !== 'undefined' && globalThis.__XZB_DEBUG_REQUEST_URL__ === true)

const TOKEN_KEY = 'xzb_auth'

/** 读取本地持久化的认证状态（键名 xzb_auth，跨端走 storage.js） */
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
  const next = Object.assign({}, s, { accessToken: accessToken })
  if (extra) Object.assign(next, extra)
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
  let fullUrl = buildRequestUrl(options.url)
  // GET 请求带 data 时自动拼 Query（纯字符串拼接，无 URLSearchParams）
  if (options.data && (options.method === 'GET' || options.method === 'get' || !options.method)) {
    fullUrl = appendQuery(fullUrl, options.data)
  }
  if (DEBUG_LOG_URLS) {
    console.log('[小账本·请求] ' + (options.method || 'GET') + ' ' + fullUrl,
      options.data ? { body: options.data } : {})
  }
  return new Promise((resolve) => {
    uni.request({
      url: fullUrl,
      method: options.method || 'GET',
      data: options.method === 'GET' || options.method === 'get' || !options.method ? undefined : options.data,
      header: options.headers || { 'Content-Type': 'application/json' },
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
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers)
    if (token) headers.Authorization = 'Bearer ' + token
    res = await rawRequest(Object.assign({}, options, { headers }))
    // 401 → 刷新并重试一次
    if (res.statusCode === 401) {
      const ok = await refreshTokens().catch(() => false)
      if (ok) {
        const newToken = getAccessToken()
        const headers2 = Object.assign({ 'Content-Type': 'application/json' }, options.headers)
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
