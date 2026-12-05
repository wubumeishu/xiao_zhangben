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
/* ===== 全局基础（小程序端，仅用 page 伪类 + 类选择器，避免标签名/ID/属性选择器） ===== */
page {
  background: #F7F8FA;
  color: #111827;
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
</style>