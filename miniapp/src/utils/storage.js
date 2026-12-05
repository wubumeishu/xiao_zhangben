/**
 * KV 存储适配层（miniapp 版，Phase 5B）。
 * 微信小程序端统一走 uni.getStorageSync / setStorageSync / removeStorageSync。
 * 键名与 Web 端完全一致（xzb_auth / xzb_device_id / xzb_sync_cursor_* / xzb_sync_conflicts_* /
 * xzb_account_types / xzb_seeded_v1），双端同键同语义。
 */

export function kvGet(key) {
  try {
    const v = uni.getStorageSync(key)
    return v === '' || v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v))
  } catch (e) {
    return null
  }
}

export function kvSet(key, value) {
  try {
    uni.setStorageSync(key, value == null ? '' : String(value))
  } catch (e) {}
}

export function kvRemove(key) {
  try {
    uni.removeStorageSync(key)
  } catch (e) {}
}

export function kvGetJSON(key) {
  const raw = kvGet(key)
  if (raw == null) return null
  try {
    return JSON.parse(raw)
  } catch (e) {
    return null
  }
}

export function kvSetJSON(key, value) {
  if (value == null) kvRemove(key)
  else kvSet(key, JSON.stringify(value))
}
