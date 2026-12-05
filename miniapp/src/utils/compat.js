/**
 * 跨端兼容工具（miniapp 版，Phase 5B）。
 * - uuid()：缺少 crypto.randomUUID 的小程序基础库降级为安全 RFC4122 v4 伪随机。
 * - getWindowWidth()：uni.getWindowInfo?.()，兜底 uni.getSystemInfoSync()。
 */

export function uuid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch (e) {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function getWindowWidth() {
  try {
    if (typeof uni !== 'undefined') {
      if (uni.getWindowInfo) {
        const info = uni.getWindowInfo()
        if (info && info.windowWidth) return info.windowWidth
      }
      const sys = uni.getSystemInfoSync && uni.getSystemInfoSync()
      if (sys && sys.windowWidth) return sys.windowWidth
    }
  } catch (e) {}
  return 0
}
