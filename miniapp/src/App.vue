<!--
  App.vue：uni-app 根组件。
  全局样式（微信小程序端）：浅色极简 + tabular-nums + 底部安全区 + 按钮默认边框去除 + 弹窗滚动穿透防护。
  Phase 6A：全局语义化 CSS 变量体系（.theme-pure-white / .theme-minimalist），
  所有页面 / 组件硬编码色值统一改为 var(--xzb-*)（预留 6B/6C 槽位，零硬编码）。
-->
<script>
import { useThemeStore } from './store/theme.js'

export default {
  onLaunch() {
    console.log('[小账本] App Launch, local-first mode')
    // Phase 6A：启动即应用主题到原生导航栏（顶栏分包页同步）
    try { useThemeStore().applyNativeNavBar() } catch (e) { /* 静默 */ }
  },
  onShow() {},
  onHide() {},
}
</script>

<style>
/* ===== 全局基础（小程序端，仅用 page 伪类 + 类选择器，避免标签名/ID/属性选择器） ===== */
page {
  background: var(--xzb-bg-page, #F7F8FA);
  color: var(--xzb-text-primary, #111827);
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-variant-numeric: tabular-nums;
  margin: 0;
  padding: 0;
  --safe-bottom: env(safe-area-inset-bottom, 0px);
}

/* 金额数字等宽（防跳动）：仅类选择器 */
.amount, .price {
  font-variant-numeric: tabular-nums;
}

/* 底部安全区工具类 */
.safe-bottom-pad {
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

/* 弹窗打开时锁滚动 */
.page-no-scroll {
  overflow: hidden;
  position: fixed;
  width: 100%;
  height: 100%;
}

/* =====================================================================
 * Phase 6A · 全局语义化 CSS 变量体系（--xzb-*）
 * 默认 = pure-white（根节点未挂 .theme-* 类时的兜底，与 pure-white 取值一致）
 * 页面根节点绑定 :class="themeStore.themeClass" 覆盖到对应主题
 * ===================================================================== */
page, .theme-pure-white {
  /* 基础层 */
  --xzb-bg-page: #F7F8FA;
  --xzb-bg-card: #FFFFFF;
  --xzb-bg-subtle: #F7F8FA;
  --xzb-border: #F0F2F5;
  --xzb-shadow-card: 0 4px 16px rgba(15, 23, 42, 0.04);
  --xzb-radius-card: 16px;
  --xzb-radius-btn: 10px;
  --xzb-text-primary: #111827;
  --xzb-text-secondary: #6B7280;
  --xzb-text-muted: #9CA3AF;
  /* 品牌与导航层 */
  --xzb-primary: #2563EB;
  --xzb-primary-bg: #EFF6FF;
  --xzb-primary-text: #FFFFFF;
  --xzb-primary-soft-text: #2563EB;
  --xzb-nav-bg: #FFFFFF;
  --xzb-tabbar-bg: #FFFFFF;
  --xzb-fab-bg: #2563EB;
  --xzb-fab-shadow: 0 4px 14px rgba(37, 99, 235, 0.35), 0 0 0 4px #FFFFFF;
  /* 指标卡层（纯白平面） */
  --xzb-expense-card-bg: #FFFFFF;
  --xzb-expense-card-text: #EF4444;
  --xzb-expense-card-sub: #6B7280;
  --xzb-income-card-bg: #FFFFFF;
  --xzb-income-card-text: #10B981;
  --xzb-income-card-sub: #6B7280;
  /* 白底 / 浅灰底 专用收支语义色（高对比深色系，勿与渐变卡前景 *-card-text 混用） */
  --xzb-expense-text: #EF4444;
  --xzb-income-text: #10B981;
  --xzb-net-card-bg: #FFFFFF;
  --xzb-net-card-text: #111827;
  --xzb-net-card-sub: #9CA3AF;
  /* 键盘与输入层（干净平面键盘） */
  --xzb-kbd-bg: #F5F7FA;
  --xzb-kbd-key-bg: #F7F8FA;
  --xzb-kbd-key-shadow: none;
  --xzb-kbd-confirm-bg: #2563EB;
  /* 预留槽位（6B 微信登录 & 6C AI/语音记账 直接复用，零硬编码色值） */
  --xzb-ai-banner-bg: #EFF6FF;
  --xzb-ai-banner-border: #BFDBFE;
  --xzb-bubble-user-bg: #2563EB;
  --xzb-bubble-user-text: #FFFFFF;
  --xzb-bubble-ai-bg: #F7F8FA;
  --xzb-bubble-ai-text: #111827;
  --xzb-voice-btn-bg: #2563EB;
}

/* ---- 简约（现代轻渐变）：#F5F7FA 柔和浅灰画布 + 纯白 16px 大圆角卡 + 弥散阴影 + 渐变指标卡 ---- */
.theme-minimalist {
  /* 基础层 */
  --xzb-bg-page: #F5F7FA;
  --xzb-bg-card: #FFFFFF;
  --xzb-bg-subtle: #F5F7FA;
  --xzb-border: transparent;
  --xzb-shadow-card: 0 4px 16px rgba(15, 23, 42, 0.04);
  --xzb-radius-card: 16px;
  --xzb-radius-btn: 10px;
  --xzb-text-primary: #111827;
  --xzb-text-secondary: #6B7280;
  --xzb-text-muted: #9CA3AF;
  /* 品牌与导航层 */
  --xzb-primary: #2D68FF;
  --xzb-primary-bg: #EAF1FF;
  --xzb-primary-text: #FFFFFF;
  --xzb-primary-soft-text: #2D68FF;
  --xzb-nav-bg: #F5F7FA;
  --xzb-tabbar-bg: #FFFFFF;
  --xzb-fab-bg: #2D68FF;
  --xzb-fab-shadow: 0 4px 14px rgba(45, 104, 255, 0.32), 0 0 0 4px #FFFFFF;
  /* 指标卡层（轻渐变） */
  --xzb-expense-card-bg: linear-gradient(135deg, #FF7A78 0%, #F25C5C 100%);
  --xzb-expense-card-text: #FFFFFF;
  --xzb-expense-card-sub: rgba(255, 255, 255, 0.85);
  --xzb-income-card-bg: linear-gradient(135deg, #47D4A1 0%, #24B885 100%);
  --xzb-income-card-text: #FFFFFF;
  --xzb-income-card-sub: rgba(255, 255, 255, 0.85);
  /* 白底 / 浅灰底 专用收支语义色（深色系，勿与渐变卡前景 *-card-text 混用） */
  --xzb-expense-text: #E5484D;
  --xzb-income-text: #16A36D;
  --xzb-net-card-bg: linear-gradient(135deg, #4E8CFF 0%, #2D68FF 100%);
  --xzb-net-card-text: #FFFFFF;
  --xzb-net-card-sub: rgba(255, 255, 255, 0.85);
  /* 键盘与输入层（浅灰底软质感圆角独立按键） */
  --xzb-kbd-bg: #EEF1F5;
  --xzb-kbd-key-bg: #FFFFFF;
  --xzb-kbd-key-shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04);
  --xzb-kbd-confirm-bg: #2D68FF;
  /* 预留槽位 */
  --xzb-ai-banner-bg: #EAF1FF;
  --xzb-ai-banner-border: #BFDBFE;
  --xzb-bubble-user-bg: #2D68FF;
  --xzb-bubble-user-text: #FFFFFF;
  --xzb-bubble-ai-bg: #FFFFFF;
  --xzb-bubble-ai-text: #111827;
  --xzb-voice-btn-bg: #2D68FF;
}
</style>
