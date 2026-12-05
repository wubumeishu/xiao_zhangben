/**
 * 跨端兼容工具（miniapp 版，Phase 5B/5C）。
 * - uuid()：缺少 crypto.randomUUID 的小程序基础库降级为安全 RFC4122 v4 伪随机。
 * - getWindowWidth() / getPixelRatio()：优先 wx.getWindowInfo / uni.getWindowInfo，极低基础库降级。
 * - getNavBarMetrics()：计算自定义导航栏尺寸（状态栏 + 胶囊对齐 + 安全区）。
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

/**
 * 获取自定义导航栏尺寸指标（对齐微信胶囊按钮，避免真机刘海遮挡）。
 * - statusBarHeight：状态栏高度（wx.getWindowInfo().statusBarHeight，兜底 44）
 * - navBarHeight：导航内容行高度 = Math.max(40, (menu.top - statusBarHeight) * 2 + menu.height)
 * - navTotalHeight：状态栏 + 导航行（页面 padding-top 避让用）
 * - capsuleRight：胶囊右侧到屏幕右缘的距离（导航行 padding-right 避让用）
 *
 * 返回 { statusBarHeight, navBarHeight, navTotalHeight, capsuleRight, windowWidth }
 */
export function getNavBarMetrics() {
  const info = getWindowInfoCompat()
  const statusBarHeight = (info && info.statusBarHeight) || 44
  const windowWidth = (info && info.windowWidth) || 375
  let menu = null
  try {
    if (typeof wx !== 'undefined' && wx.getMenuButtonBoundingClientRect) {
      menu = wx.getMenuButtonBoundingClientRect()
    } else if (typeof uni !== 'undefined' && uni.getMenuButtonBoundingClientRect) {
      menu = uni.getMenuButtonBoundingClientRect()
    }
  } catch (e) {}
  // 胶囊缺失时（模拟器 / 极低基础库）按标准 32x56 估算
  const menuTop = (menu && menu.top) || (statusBarHeight + 4)
  const menuHeight = (menu && menu.height) || 32
  const menuLeft = (menu && menu.left) || (windowWidth - 97)
  const navBarHeight = Math.max(40, (menuTop - statusBarHeight) * 2 + menuHeight)
  const navTotalHeight = statusBarHeight + navBarHeight
  const capsuleRight = Math.max(96, windowWidth - menuLeft + 10)
  return { statusBarHeight, navBarHeight, navTotalHeight, capsuleRight, windowWidth }
}
