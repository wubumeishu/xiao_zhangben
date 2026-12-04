/**
 * 匿名游客设备静默上报（Phase 4A-2）。
 *
 * 设计要点：
 * - 持久化 device_id（localStorage.xzb_device_id，UUID，退出登录不清空）
 * - 视口 >= 768px -> 'pc'，否则 'mobile'
 * - 同会话 10 分钟节流；登录态切换时允许立即补报一次以绑定 user_id
 * - 全程 try/catch 静默吞错，绝不阻塞渲染或记账
 */
import { buildRequestUrl } from '../api/request.js'

const DEVICE_ID_KEY = 'xzb_device_id'
const THROTTLE_MS = 10 * 60 * 1000 // 10 分钟

let _lastPingAt = 0
let _lastLoginState = null // 'anonymous' | 'authed' | null


function generateUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}


function readOrCreateDeviceId() {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY)
    if (existing) return existing
    const id = generateUuid()
    localStorage.setItem(DEVICE_ID_KEY, id)
    return id
  } catch (e) {
    return generateUuid()
  }
}


function detectPlatform() {
  if (typeof window !== 'undefined' && window.innerWidth >= 768) {
    return 'pc'
  }
  return 'mobile'
}


function readCurrentToken() {
  try {
    const raw = localStorage.getItem('xzb_auth')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && parsed.accessToken) return parsed.accessToken
    return null
  } catch (e) {
    return null
  }
}


function currentLoginState() {
  return readCurrentToken() ? 'authed' : 'anonymous'
}


/**
 * 上报一次设备心跳（静默）。
 * @param {string} [token] 可选 Bearer Token；不传则自动读 localStorage
 * @param {Object} [options] { force: boolean } force=true 绕过 10 分钟节流
 * @returns {Promise<boolean>}
 */
export async function pingDevice(token, options = {}) {
  const force = options.force === true
  const now = Date.now()

  const state = currentLoginState()
  const loginStateChanged = _lastLoginState !== null && state !== _lastLoginState
  _lastLoginState = state

  if (!force && !loginStateChanged && now - _lastPingAt < THROTTLE_MS) {
    return false
  }
  _lastPingAt = now

  try {
    const deviceId = readOrCreateDeviceId()
    const platform = detectPlatform()
    const headers = { 'Content-Type': 'application/json' }
    const effectiveToken = token || readCurrentToken()
    if (effectiveToken) headers.Authorization = 'Bearer ' + effectiveToken

    const url = buildRequestUrl('/api/telemetry/ping')
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ device_id: deviceId, platform }),
    })
    return res.ok
  } catch (e) {
    return false
  }
}


/** 模块初始化：首次进入页面时立即上报一次。 */
export function initTelemetry() {
  return pingDevice(null, { force: true })
}


/** 登录态切换（登录成功 / 退出登录）时调用，立即补报一次以绑定 / 解除 user_id。 */
export function pingOnAuthChange() {
  return pingDevice(null, { force: true })
}