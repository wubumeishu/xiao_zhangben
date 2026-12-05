/**
 * 跨端 KV 存储适配层（Phase 5A 小程序兼容）。
 *
 * - H5 端：直连 window.localStorage（老用户本地 Token / 游标 / 冲突清单零迁移成本，键名完全不变）。
 * - MP-WEIXIN 端：改用 uni.getStorageSync / uni.setStorageSync / uni.removeStorageSync
 *   （小程序无浏览器 localStorage，uni 的同步存储 API 语义与键名一一对应）。
 *
 * 对外暴露 3 个同步方法（与原 localStorage 语义对齐）：
 *   kvGet(key)        -> string | null
 *   kvSet(key, value) -> void
 *   kvRemove(key)     -> void
 *
 * 所有键名保持原有命名（xzb_auth / xzb_device_id / xzb_sync_cursor_* 等），
 * 仅切换底层实现，确保两端数据键名口径完全一致。
 */

export function kvGet(key) {
  // #ifdef H5
  try {
    return localStorage.getItem(key)
  } catch (e) {
    return null
  }
  // #endif
  // #ifdef MP-WEIXIN
  try {
    const v = uni.getStorageSync(key)
    // uni.getStorageSync 对未设置的 key 返回 ''（空字符串），统一归一为 null，与 localStorage 语义对齐
    return v === '' || v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v))
  } catch (e) {
    return null
  }
  // #endif
}

export function kvSet(key, value) {
  // #ifdef H5
  try {
    localStorage.setItem(key, String(value))
  } catch (e) {
    // 忽略（隐私模式 / 配额）
  }
  // #endif
  // #ifdef MP-WEIXIN
  try {
    uni.setStorageSync(key, value == null ? '' : String(value))
  } catch (e) {
    // 忽略
  }
  // #endif
}

export function kvRemove(key) {
  // #ifdef H5
  try {
    localStorage.removeItem(key)
  } catch (e) {
    // 忽略
  }
  // #endif
  // #ifdef MP-WEIXIN
  try {
    uni.removeStorageSync(key)
  } catch (e) {
    // 忽略
  }
  // #endif
}

// 便捷封装：JSON 值读写（键名同上，值自动 JSON 序列化）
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
  if (value == null) {
    kvRemove(key)
  } else {
    kvSet(key, JSON.stringify(value))
  }
}
