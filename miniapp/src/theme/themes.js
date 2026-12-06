/**
 * 主题注册表（Phase 6A · 可扩展多主题引擎）。
 *
 * 设计目标：
 * - 未来新增风格只需在下方 THEMES 数组追加一套配置（CSS 变量类 + chart JS Token 对象），
 *   页面 / 图表 / 键盘零改动即可适配（零硬编码色值）。
 * - 每套主题暴露两组产物：
 *   1) CSS 语义变量（由 App.vue 的 .theme-<id> 选择器承载，变量名与下方 CSS_VAR_KEYS 对齐）；
 *   2) chart JS Token（供 Canvas 2D ECharts 读取，小程序无 CSS var，必须走 JS 对象）。
 *
 * 字段约定：
 * - id / name / desc / previewColors（3~4 个预览色块）/ navBar（原生顶栏 frontColor + backgroundColor）
 * - chart：smooth / areaGradient / expenseColor / incomeColor / balanceColor /
 *          areaStartColor / areaEndColor / gridLineColor / axisTextColor / tooltipBg / tooltipText
 */

/** CSS 语义变量键（与 App.vue 中 .theme-* 选择器定义一一对齐） */
export const CSS_VAR_KEYS = [
  // 基础层
  '--xzb-bg-page', '--xzb-bg-card', '--xzb-bg-subtle',
  '--xzb-border', '--xzb-shadow-card',
  '--xzb-radius-card', '--xzb-radius-btn',
  '--xzb-text-primary', '--xzb-text-secondary', '--xzb-text-muted',
  // 品牌与导航层
  '--xzb-primary', '--xzb-primary-bg', '--xzb-primary-text', '--xzb-primary-soft-text',
  '--xzb-nav-bg', '--xzb-tabbar-bg',
  '--xzb-fab-bg', '--xzb-fab-shadow',
  // 指标卡层
  '--xzb-expense-card-bg', '--xzb-expense-card-text', '--xzb-expense-card-sub',
  '--xzb-income-card-bg', '--xzb-income-card-text', '--xzb-income-card-sub',
  '--xzb-expense-text', '--xzb-income-text',
  '--xzb-net-card-bg', '--xzb-net-card-text', '--xzb-net-card-sub',
  // 键盘与输入层
  '--xzb-kbd-bg', '--xzb-kbd-key-bg', '--xzb-kbd-key-shadow', '--xzb-kbd-confirm-bg',
  // 预留槽位（Phase 6B 微信登录 & 6C AI/语音记账 直接复用，零硬编码色值）
  '--xzb-ai-banner-bg', '--xzb-ai-banner-border',
  '--xzb-bubble-user-bg', '--xzb-bubble-user-text',
  '--xzb-bubble-ai-bg', '--xzb-bubble-ai-text',
  '--xzb-voice-btn-bg',
]

/**
 * 主题注册表（数组顺序 = 「我的 → 主题外观」卡片展示顺序）。
 * 新增主题：往此数组 push 一套对象 + 在 App.vue 追加对应 .theme-<id> 变量块即可。
 */
export const THEMES = [
  {
    id: 'pure-white',
    name: '纯白大圆角',
    desc: '干净素雅：纯白指标卡 + 极细浅边框，简洁折线 / 柱图，干净平面键盘',
    previewColors: ['#FFFFFF', '#F7F8FA', '#2563EB', '#10B981'],
    navBar: { frontColor: '#000000', backgroundColor: '#FFFFFF' },
    chart: {
      smooth: false,
      areaGradient: false,
      expenseColor: '#EF4444',
      incomeColor: '#10B981',
      balanceColor: '#3B82F6',
      areaStartColor: 'rgba(59,130,246,0.0)',
      areaEndColor: 'rgba(59,130,246,0.0)',
      gridLineColor: '#F0F2F5',
      axisTextColor: '#9CA3AF',
      tooltipBg: '#FFFFFF',
      tooltipText: '#111827',
    },
  },
  {
    id: 'minimalist',
    name: '简约',
    desc: '现代轻渐变：柔和浅灰画布 + 纯白大圆角弥散阴影卡，渐变指标卡 + 平滑曲线 + 虚线网格',
    previewColors: ['#F5F7FA', '#FF7A78', '#47D4A1', '#4E8CFF'],
    navBar: { frontColor: '#000000', backgroundColor: '#F5F7FA' },
    chart: {
      smooth: true,
      areaGradient: true,
      expenseColor: '#F25C5C',
      incomeColor: '#24B885',
      balanceColor: '#2D68FF',
      areaStartColor: 'rgba(45,104,255,0.28)',
      areaEndColor: 'rgba(45,104,255,0.02)',
      gridLineColor: '#EEF1F5',
      axisTextColor: '#9CA3AF',
      tooltipBg: 'rgba(255,255,255,0.96)',
      tooltipText: '#111827',
    },
  },
]

/** id -> 主题对象（O(1) 查询，新增主题自动并入） */
export const THEME_MAP = THEMES.reduce((acc, t) => {
  acc[t.id] = t
  return acc
}, {})

/** 默认主题 id（持久化键缺失 / 非法值时回退） */
export const DEFAULT_THEME_ID = 'pure-white'

/** 当前所有已注册主题 id（store 校验 / 「我的」页枚举用） */
export const THEME_IDS = THEMES.map((t) => t.id)

/**
 * 取某主题的 chart Token（容错：未知 id 回退默认主题）。
 * 返回全新副本，避免调用方误改注册表。
 */
/** 兜底完整 token（pure-white 取值）：注册表 / chart 缺失时永远返回非空完整对象，杜绝 undefined。 */
export const FALLBACK_CHART_TOKENS = {
  smooth: false,
  areaGradient: false,
  expenseColor: '#EF4444',
  incomeColor: '#10B981',
  balanceColor: '#3B82F6',
  areaStartColor: 'rgba(59,130,246,0.0)',
  areaEndColor: 'rgba(59,130,246,0.0)',
  gridLineColor: '#F0F2F5',
  axisTextColor: '#9CA3AF',
  tooltipBg: '#FFFFFF',
  tooltipText: '#111827',
}

export function getChartTokens(id) {
  const t = THEME_MAP[id] || THEME_MAP[DEFAULT_THEME_ID] || { chart: {} }
  const c = t.chart || {}
  return {
    smooth: !!c.smooth,
    areaGradient: !!c.areaGradient,
    expenseColor: c.expenseColor || FALLBACK_CHART_TOKENS.expenseColor,
    incomeColor: c.incomeColor || FALLBACK_CHART_TOKENS.incomeColor,
    balanceColor: c.balanceColor || FALLBACK_CHART_TOKENS.balanceColor,
    areaStartColor: c.areaStartColor || FALLBACK_CHART_TOKENS.areaStartColor,
    areaEndColor: c.areaEndColor || FALLBACK_CHART_TOKENS.areaEndColor,
    gridLineColor: c.gridLineColor || FALLBACK_CHART_TOKENS.gridLineColor,
    axisTextColor: c.axisTextColor || FALLBACK_CHART_TOKENS.axisTextColor,
    tooltipBg: c.tooltipBg || FALLBACK_CHART_TOKENS.tooltipBg,
    tooltipText: c.tooltipText || FALLBACK_CHART_TOKENS.tooltipText,
  }
}
