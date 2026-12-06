/**
 * 主题 Store（Phase 6A · 可扩展多主题引擎）。
 * 通过现有 storage.js 读写持久化键 xzb_theme_id（默认 'pure-white'，非法值自动回退 'pure-white'）。
 * 暴露 themeId / currentTheme / themeClass / chartTokens / themes 与 setTheme(id)。
 * setTheme 实时生效 + 持久化；杀进程重进后保持选中主题。
 */
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  THEMES, THEME_MAP, THEME_IDS, DEFAULT_THEME_ID, getChartTokens,
} from '../theme/themes.js'
import { kvGet, kvSet } from '../utils/storage.js'

const KEY = 'xzb_theme_id'

function loadPersisted() {
  try {
    const v = kvGet(KEY)
    if (v && THEME_IDS.indexOf(v) >= 0) return v
  } catch (e) {}
  return DEFAULT_THEME_ID
}

export const useThemeStore = defineStore('theme', () => {
  const themeId = ref(loadPersisted())

  const currentTheme = computed(() => THEME_MAP[themeId.value] || THEME_MAP[DEFAULT_THEME_ID])
  const themeClass = computed(() => 'theme-' + themeId.value)
  const chartTokens = computed(() => getChartTokens(themeId.value))
  const themes = computed(() => THEMES.slice())

  function setTheme(id) {
    if (!id || THEME_IDS.indexOf(id) < 0) {
      // 非法值回退默认，不写入脏数据
      themeId.value = DEFAULT_THEME_ID
      try { kvSet(KEY, DEFAULT_THEME_ID) } catch (e) {}
      return
    }
    themeId.value = id
    try { kvSet(KEY, String(id)) } catch (e) {}
  }

  /** 归一化 frontColor：微信 setNavigationBarColor 只接受 #000000 / #ffffff（严格小写 6 位十六进制）。
      非白名单值一律兜底 #000000，避免 "fail invalid frontColor" 报错。 */
  function normalizeFrontColor(c) {
    if (c === '#ffffff' || c === '#FFFFFF' || c === '#fff') return '#ffffff'
    return '#000000'
  }

  /** 应用主题到原生导航栏（原生顶栏分包页同步）：读当前主题 navBar frontColor / backgroundColor。 */
  function applyNativeNavBar() {
    const nav = currentTheme.value.navBar
    if (!nav) return
    try {
      const frontColor = normalizeFrontColor(nav.frontColor)
      const bg = nav.backgroundColor || '#FFFFFF'
      try {
        if (typeof uni !== 'undefined' && uni.setBackgroundColor) {
          uni.setBackgroundColor({ color: bg, fail: function () {} })
        }
      } catch (e) { /* ignore */ }
      try {
        if (typeof uni !== 'undefined' && uni.setNavigationBarColor) {
          uni.setNavigationBarColor({ frontColor: frontColor, backgroundColor: bg, fail: function () {} })
        }
      } catch (e) { /* 自定义导航栏页 / 未就绪阶段会抛，静默 */ }
    } catch (e) { /* ignore */ }
  }

  return {
    themeId, currentTheme, themeClass, chartTokens, themes,
    setTheme, applyNativeNavBar,
  }
})
