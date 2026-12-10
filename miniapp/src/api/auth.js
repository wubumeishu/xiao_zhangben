/**
 * 认证接口封装（对应 server/app/api/auth.py + server/app/api/wechat.py）。
 * 注意：register / login / wechat-login 本身不携带 Bearer（auth:false）。
 */
import { request, getAccessToken, buildRequestUrl } from './request.js'

/**
 * 注册：username(可选) + email(可选) + password(必填，≥6 位)，至少填一个标识。
 * 成功直接返回 { access_token, refresh_token, user }
 */
export function register(payload) {
  const data = {
    username: payload.username ? String(payload.username).trim() : null,
    email: payload.email ? String(payload.email).trim() : null,
    password: payload.password,
  }
  if (!data.username && !data.email) {
    return Promise.resolve({ ok: false, status: 400, error: '用户名和邮箱至少填一个' })
  }
  return request({ url: '/api/auth/register', method: 'POST', data, auth: false, silent: true })
}

/** 登录：account（用户名或邮箱）+ password */
export function login(payload) {
  return request({
    url: '/api/auth/login',
    method: 'POST',
    data: { account: String(payload.account || '').trim(), password: payload.password },
    auth: false,
    silent: true,
  })
}

/** 刷新：refresh_token → 新 access_token */
export function refresh(refreshToken) {
  return request({
    url: '/api/auth/refresh',
    method: 'POST',
    data: { refresh_token: refreshToken },
    auth: false,
    silent: true,
  })
}

/** 当前用户信息（需 Bearer） */
export function me() {
  return request({ url: '/api/auth/me', method: 'GET', auth: true, silent: true })
}

// ─── Phase 6B 微信互通 API ─────────────────────────────────────────────────

/**
 * 微信一键登录：uni.login code → /api/auth/wechat-login
 * 返回 { ok, data: { token, user, is_new_user } }
 */
export function wechatLogin(code) {
  return request({
    url: '/api/auth/wechat-login',
    method: 'POST',
    data: { code },
    auth: false,
    silent: true,
  })
}

/**
 * 已登录用户绑定当前微信（需 Bearer）
 */
export function wechatBind(code) {
  return request({
    url: '/api/auth/wechat-bind',
    method: 'POST',
    data: { code },
    auth: true,
    silent: true,
  })
}

/**
 * 已登录微信账号绑定已有网页账号（需 Bearer）
 * 成功返回 { token, user }（目标网页账号的新 token）
 */
export function wechatBindExisting(payload) {
  return request({
    url: '/api/auth/wechat-bind-existing',
    method: 'POST',
    data: {
      username: payload.username ? String(payload.username).trim() : null,
      password: payload.password,
    },
    auth: true,
    silent: true,
  })
}

/**
 * 上传头像（uni.uploadFile，带鉴权 Header）
 * 成功返回 { avatar_url, user }
 * @param {string} filePath 本地临时文件路径（wx.chooseAvatar 或 wx.chooseMedia 结果）
 */
export function uploadAvatar(filePath) {
  const token = getAccessToken()
  const headers = { 'Content-Type': 'multipart/form-data' }
  if (token) headers.Authorization = 'Bearer ' + token

  return new Promise((resolve) => {
    uni.uploadFile({
      url: buildRequestUrl('/api/auth/avatar'),
      filePath,
      name: 'file',
      header: headers,
      success: (res) => {
        let data = null
        try { data = JSON.parse(res.data) } catch (e) { /* ignore */ }
        if (res.statusCode >= 200 && res.statusCode < 300 && data) {
          resolve({ ok: true, status: res.statusCode, data })
        } else {
          let error = '头像上传失败'
          if (data && data.detail) error = typeof data.detail === 'string' ? data.detail : '头像上传失败'
          resolve({ ok: false, status: res.statusCode, data, error })
        }
      },
      fail: (err) => {
        resolve({ ok: false, status: 0, error: (err && err.errMsg) || '网络异常' })
      },
    })
  })
}

/**
 * 将站内相对路径 /api/auth/avatars/... 拼上当前 API BaseURL 用于展示
 */
export function resolveAvatarUrl(avatarUrl) {
  if (!avatarUrl) return ''
  if (avatarUrl.startsWith('http://') || avatarUrl.startsWith('https://')) return avatarUrl
  if (avatarUrl.startsWith('/')) {
    const base = buildRequestUrl('/')
    // base = https://ledger.aiyuechuan.cn/
    // 去掉尾部 /api/... 前缀，保留 origin
    const origin = base.replace(/\/+$/, '')
    return origin + avatarUrl
  }
  return avatarUrl
}

/**
 * 更新用户资料（需 Bearer）
 * @param {Object} payload { nickname?, avatar_url?, theme? }
 */
export function updateProfile(payload) {
  return request({
    url: '/api/auth/profile',
    method: 'PUT',
    data: payload,
    auth: true,
    silent: true,
  })
}

