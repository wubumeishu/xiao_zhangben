/**
 * 认证接口封装（对应 server/app/api/auth.py）。
 * 注意：register / login 本身不携带 Bearer（auth:false）。
 */
import { request } from './request.js'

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
