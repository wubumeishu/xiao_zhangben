/**
 * 跨端兼容工具（Phase 5A 小程序适配）。
 * - uuid()：缺少 crypto.randomUUID 的环境（小程序基础库）自动降级为安全的 RFC4122 v4 伪随机实现。
 * - getWindowWidth()：统一获取屏幕宽度，H5 走 window.innerWidth，小程序走 uni.getWindowInfo?.()，兜底 getSystemInfoSync。
 */

/**
 * 生成 UUID v4。
 * 优先 crypto.randomUUID（H5 现代浏览器）；
 * 小程序基础库缺少 crypto.randomUUID 时降级为 16 进制伪随机填充（RFC4122 v4 版本位/variant 位正确）。
 */
export function uuid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch (e) {}
  // 降级：安全伪随机 v4（每 16 位取 4 位，版本位=4，variant 位=8/9/a/b）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

/**
 * 获取窗口宽度（px）。
 * H5：window.innerWidth（响应式布局断点用）。
 * 小程序：uni.getWindowInfo?.()?.windowWidth，兜底 uni.getSystemInfoSync().windowWidth。
 * 任何异常返回 0（调用方自行决定默认值）。
 */
export function getWindowWidth() {
  // #ifdef H5
  try {
    return typeof window !== 'undefined' ? window.innerWidth : 0
  } catch (e) {
    return 0
  }
  // #endif
  // #ifdef MP-WEIXIN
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
  // #endif
}
