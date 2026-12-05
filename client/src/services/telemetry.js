/**
 * 匿名游客设备静默上报（Phase 4A-2）。
 *
 * 设计要点：
 * - 持久化 device_id（localStorage.xzb_device_id，UUID，退出登录不清空）
 * - 视口 >= 768px -> 'pc'，否则 'mobile'
 * - 同会话 10 分钟节流；登录态切换时允许立即补报一次以绑定 user_id
 * - 全程 try/catch 静默吞错，绝不阻塞渲染或记账
 *
 * 跨端（Phase 5A）：
 * - device_id / token 持久化统一走 utils/storage.js（H5=localStorage 零迁移，MP-WEIXIN=uni 同步存储同键名）
 * - UUID 缺 crypto.randomUUID 时走 utils/compat.uuid() 降级
 * - 网络上报：H5 走 fetch；MP-WEIXIN 走 uni.request 上报 {API_BASE_URL}/api/telemetry/ping
 * - platform 字段：H5 按视口 >= 768 -> 'pc' 否则 'mobile'；MP-WEIXIN 固定 'mobile'（与后端 pc|mobile 校验对齐）
 */
import { buildRequestUrl } from '../api/request.js'
import { kvGet, kvSet } from '../utils/storage.js'
import { uuid as uuidCompat } from '../utils/compat.js'

const DEVICE_ID_KEY = 'xzb_device_id'
const THROTTLE_MS = 10 * 60 * 1000 // 10 分钟

let _lastPingAt = 0
let _lastLoginState = null // 'anonymous' | 'authed' | null


function generateUuid() {
  return uuidCompat()
}


function readOrCreateDeviceId() {
  try {
    const existing = kvGet(DEVICE_ID_KEY)
    if (existing) return existing
    const id = generateUuid()
    kvSet(DEVICE_ID_KEY, id)
    return id
  } catch (e) {
    return generateUuid()
  }
}


function detectPlatform() {
  // #ifdef MP-WEIXIN
  // 小程序端固定 mobile（与后端 platform 校验及管理端终端环形图口径一致）
  return 'mobile'
  // #endif
  // #ifndef MP-WEIXIN
  try {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      return 'pc'
    }
  } catch (e) {}
  return 'mobile'
  // #endif
}


function readCurrentToken() {
  try {
    const raw = kvGet('xzb_auth')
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
    const body = JSON.stringify({ device_id: deviceId, platform })

    // #ifdef MP-WEIXIN
    // 小程序端走 uni.request（不依赖浏览器 fetch），静默吞错
    return await new Promise((resolve) => {
      uni.request({
        url,
        method: 'POST',
        data: JSON.parse(body),
        header: headers,
        timeout: 10000,
        success: (res) => resolve(res.statusCode >= 200 && res.statusCode < 300),
        fail: () => resolve(false),
      })
    })
    // #endif
    // #ifndef MP-WEIXIN
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
    })
    return res.ok
    // #endif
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