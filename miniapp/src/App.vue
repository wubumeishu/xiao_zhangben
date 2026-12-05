<!--
  App.vue：uni-app 根组件。
  全局样式（微信小程序端）：浅色极简 + tabular-nums + 底部安全区 + 按钮默认边框去除 + 弹窗滚动穿透防护。
-->
<script>
export default {
  onLaunch() {
    console.log('[小账本] App Launch, local-first mode')
  },
  onShow() {},
  onHide() {},
}
</script>

<style>
/* ===== 全局基础（小程序端） ===== */
page {
  background: #F7F8FA;
  color: #111827;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-variant-numeric: tabular-nums;
  margin: 0;
  padding: 0;
}

/* 隐藏滚动条（小程序端无 scrollbar 概念，保留声明无害） */
page, view, scroll-view {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

/* 金额数字等宽（防跳动） */
text, view, input, button, .amount, .price {
  font-variant-numeric: tabular-nums;
}

/* ===== 微信小程序专属 UI 细节（Phase 5B） ===== */
/* 1) 按钮默认边框：uni-app 会把 <button> 渲染成小程序原生 button，自带 ::after 边框，去掉 */
button::after {
  border: none;
}

/* 2) 底部安全区：iOS 全面屏手势条区域（TabBar / 固定底栏 / FAB 统一用变量） */
page {
  --safe-bottom: env(safe-area-inset-bottom, 0px);
}
.safe-bottom-pad {
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

/* 3) 弹窗打开时的滚动穿透防护：遮罩层显示时锁住 page 滚动（配合 .sheet-backdrop 使用） */
body.no-scroll, page.no-scroll {
  overflow: hidden;
  position: fixed;
  width: 100%;
  height: 100%;
}
</style>
