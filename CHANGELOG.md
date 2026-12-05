# 更新日志（CHANGELOG）

记录每次功能 / 修复 / 破坏性变更。按时间倒序（最新在上）。对应提交见 `git log`。

---

## 2026-12-06 · Phase 5B：miniapp/ 独立子项目 + 图表 Canvas 2D + 微信原生文件 I/O + 2MB 主包达标

对应 commit：（本条）

> 仓库结构调整：微信小程序从 `client/` 拆出为根目录独立子项目 `miniapp/`，`client/` 还原为纯 Web 版本（`git diff backup-before-mp-weixin -- client/` 为空）。

### 仓库结构
- **`miniapp/`**：微信小程序专属子项目（uni-app mp-weixin），专职小程序维护，后续改动无需顾虑 H5 兼容。
  - `package.json` 项目名 `xiao-zhangben-miniapp`；保留 `dev:mp-weixin` / `build:mp-weixin`。
  - 主包 **886.6 KB < 1800 KB** 硬验收达标；分包 `pages-tools` **14.3 KB < 2048 KB**。
  - 主包零 xlsx 依赖（移除 SheetJS），XLSX 导入改为 CSV-only + 界面说明。
- **`client/`**：还原至 `backup-before-mp-weixin` 标签（纯 Web H5，零条件编译污染）。
- **`.gitignore`**：补 `miniapp/dist/`（`miniapp/node_modules/` 由顶层 `node_modules/` 模式覆盖）。

### Phase 5A 遗留 Bug 修复
- **`syncEngine.js` 在线状态**：微信 / uni-app 无 `uni.getNetworkTypeSync`（5A 误用）。
  改为模块级 `_isOnline`（默认 true）+ 启动时 `uni.getNetworkType()` 异步取初始值 + `uni.onNetworkStatusChange` 实时更新，`isOnline()` 同步返回，不阻塞。

### 图表 Canvas 2D 适配（`echart-box.vue`）
- ECharts 按需引入 `echarts/core`（仅 Bar/Line/Pie + Grid/Tooltip/Legend/Title + CanvasRenderer）。
- 小程序 `<canvas type="2d">` 节点 + 自绘 WxCanvas 适配类（代理 ctx/width/height/getBoundingClientRect）。
- `echarts.setPlatformAPI({ createCanvas })` + `echarts.init(wxCanvas, null, { width, height, devicePixelRatio })`。
- 触摸事件（touchstart/move/end）转发 zrender 支持 Tooltip 点击；`option` 变化安全 setOption；卸载 dispose()。
- 概览页「分类占比 / 每日趋势」+ 报表页「收支趋势 / 净资产变化 / 支出环形 / 收入环形」均正常绘制。

### 微信原生文件 I/O
- **JSON 全量备份**：写 ${wx.env.USER_DATA_PATH}/小账本备份_YYYYMMDD_HHmm.json → `wx.shareFileMessage` 唤起微信转发（基础库不支持则降级复制到剪贴板）。
- **JSON 导入**：`wx.chooseMessageFile({ count:1, type:'file', extension:['json'] })` → `FileSystemManager.readFileSync` 解析 → 复用增量合并 / 全量覆盖恢复。
- **表格导出**：主包零 xlsx，导出 CSV（UTF-8 BOM，Excel/WPS 可直接打开）→ `wx.shareFileMessage` 转发。
- **账单导入**：`wx.chooseMessageFile({ extension:['csv'] })` 读微信聊天里的 CSV 账单 → alipayParser 解析（TextDecoder 缺失时 UTF-8 手动解码兜底）。

### 分包隔离
- `pages.json` 新增 `subPackages: [{ root:'pages-tools', pages:['local-backup','xlsx-import'] }]`。
- 「数据备份」卡片从主壳 index.vue 移入分包页（主壳仅保留入口跳转，主包零重依赖）。
- 「XLSX 表格导入」入口在「我的」页 + 账单导入弹窗内，跳分包页（CSV-only，界面说明清晰）。
- `preloadRule`：进「我的」页时预载 pages-tools 分包。

### UI 细节
- 底部安全区：`env(safe-area-inset-bottom)` 变量 + TabBar/固定底栏/FAB 统一。
- 按钮默认边框：`button::after { border: none }`。
- 弹窗滚动穿透：`.no-scroll` 类（遮罩显示时锁 page 滚动）。
- App.vue 全局样式重写（小程序端）。

### 双端验收
- `client/`：`git diff backup-before-mp-weixin -- client/` 为空（Web 端 100% 未受影响）。
- `miniapp/`：`pnpm build:mp-weixin` 零报错；产物无 `getNetworkTypeSync`、无浏览器 DOM API（document.createElement / Blob / createObjectURL / ResizeObserver / window.addEventListener / navigator.onLine / fetch）。

---


## 2026-12-06 · Phase 5A：微信小程序（mp-weixin）原生编译适配（核心运行层）

对应 commit：（本条）
