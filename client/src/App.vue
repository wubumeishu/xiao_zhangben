<!--
  App.vue：uni-app 根组件（H5 端只生效 <script> 和全局 <style>，<template> 会被忽略）。
  只做应用生命周期钩子 + 全局样式。
  Pinia store 初始化由 pages/index/index.vue 的 setup() 完成（此时 app.use(pinia) 已完成）。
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
/* 全局：浅色极简 + tabular-nums + 隐藏滚动条 */
/* 隐藏所有滚动条（页面用自然滚动，不显示 scrollbar） */
page, body, #app, view, scroll-view, .page-host {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
page::-webkit-scrollbar,
body::-webkit-scrollbar,
#app::-webkit-scrollbar,
view::-webkit-scrollbar,
scroll-view::-webkit-scrollbar,
.scroll-view::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

page, body, #app {
  background: #F7F8FA;
  color: #111827;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  -webkit-font-smoothing: antialiased;
  font-variant-numeric: tabular-nums;
  margin: 0;
  padding: 0;
}
text, view, input, button, .amount, .price {
  font-variant-numeric: tabular-nums;
}
</style>
