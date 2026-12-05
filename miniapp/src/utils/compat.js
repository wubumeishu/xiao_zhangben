/**
 * 跨端兼容工具（miniapp 版，Phase 5B）。
 * - uuid()：缺少 crypto.randomUUID 的小程序基础库降级为安全 RFC4122 v4 伪随机。
 * - getWindowWidth()：优先 wx.getWindowInfo?.().windowWidth（已取代 getSystemInfoSync），
 *   极低基础库不存在时降级 uni.getSystemInfoSync()。
 * - getPixelRatio()：优先 wx.getWindowInfo?.().pixelRatio，极低基础库降级。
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

/** 获取窗口信息：优先 wx.getWindowInfo / uni.getWindowInfo，极低基础库降级 getSystemInfoSync */
function getWindowInfoCompat() {
  try {
    if (typeof wx !== 'undefined' && wx.getWindowInfo) {
      return wx.getWindowInfo()
    }
  } catch (e) {}
  try {
    if (typeof uni !== 'undefined' && uni.getWindowInfo) {
      return uni.getWindowInfo()
    }
  } catch (e) {}
  try {
    if (typeof uni !== 'undefined' && uni.getSystemInfoSync) {
      return uni.getSystemInfoSync()
    }
  } catch (e) {}
  return null
}

export function getWindowWidth() {
  const info = getWindowInfoCompat()
  if (info && info.windowWidth) return info.windowWidth
  return 0
}

export function getPixelRatio() {
  const info = getWindowInfoCompat()
  if (info && info.pixelRatio) return info.pixelRatio
  return 1
}