# 更新日志（CHANGELOG）

记录每次功能 / 修复 / 破坏性变更。按时间倒序（最新在上）。对应提交见 `git log`。

---

## 2026-12-06 · Phase 5A：微信小程序（mp-weixin）原生编译适配（核心运行层）

对应 commit：（本条）

> ⚠️ 线上 H5（https://ledger.aiyuechuan.cn/）已正式运行——本轮所有改动均通过 uni-app 条件编译（#ifdef MP-WEIXIN / #ifdef H5）隔离，H5 现有逻辑、本地存储键名与构建结果零回归（pnpm build:h5 零报错）。

### 新增
- **KV 存储适配层** `utils/storage.js`：H5 直连 localStorage（老用户 Token/游标零迁移）；MP-WEIXIN 走 uni.getStorageSync/setStorageSync/removeStorageSync（同键名 xzb_auth / xzb_device_id / xzb_sync_cursor_* / xzb_sync_conflicts_* / xzb_account_types / xzb_seeded_v1）。auth / syncEngine / telemetry / db / 账户类型管理 全部改走此层，裸 localStorage 清零。
- **UUID 降级** `utils/compat.js`：crypto.randomUUID 缺失的小程序基础库自动降级为安全 RFC4122 v4 伪随机；getWindowWidth() 统一取宽（H5=innerWidth，小程序=uni.getWindowInfo?.() 兜底 getSystemInfoSync）。
- **小程序本地 DB** `db/adapter.js` 新增 useWeixinFileSystem()：wx.getFileSystemManager() 按表拆存 ${wx.env.USER_DATA_PATH}/xzb_db/<table>.json（200MB 上限，超 uni.setStorage 10MB 限制）；内存缓存 + 按表串行写队列（合并高频写盘、防批量同步/删账本并发 writeFile 损坏 JSON）；启动自动建目录，JSON 损坏/缺失安全降级为空数组；与 H5 IndexedDB 实现 100% 同名同签名异步 API（init/put/get/all/delete/clear 等，经 db/index.js 统一出口）。
- **小程序网络层** `api/request.js`：MP-WEIXIN 端 API_BASE_URL 默认 https://ledger.aiyuechuan.cn（VITE_MP_API_BASE 可覆盖，绝不相对路径）；底层 uni.request 统一携带 Authorization: Bearer 与 Content-Type: application/json，401 自动刷新重试逻辑双端共用。
- **静默设备上报** `services/telemetry.js`：MP-WEIXIN 改走 uni.request 上报 /api/telemetry/ping；platform 固定 'mobile'（与后端 pc|mobile 校验及管理端终端环形图口径一致）；全程 try/catch 静默吞错。

### 降级兜底（Phase 5B 补齐）
- `echart-box.vue`：MP 端 ECharts 区渲染「图表即将支持」占位（H5 端 ECharts/ResizeObserver/window.resize 全保留在 #ifdef H5）；概览/报表页不白屏不报错。
- `local-backup.vue` / `bill-import-modal.vue`：MP 端文件下载/选择/导入按钮暂显「即将支持」toast（DOM 文件选择、Blob、FileReader、XLSX.writeFile 全部隔离在 #ifdef H5）；H5 行为不变。
- `syncEngine.isOnline()`：MP 端改 uni.getNetworkTypeSync() 探测（H5 保持 navigator.onLine）。

### 构建与配置
- `package.json` 补齐 `dev:mp-weixin` / `build:mp-weixin` 脚本（@dcloudio/uni-mp-weixin 依赖已在位）。
- `manifest.json` mp-weixin 节点：保留 appid（""，待填正式 AppID）；启用 setting.es6/postcss/minified、urlCheck:false、usingComponents、lazyCodeLoading:requiredComponents、optimization.subPackages。
- `vite.config.js`：esbuild 压缩 + 关 sourcemap 同一份配置覆盖 h5/mp-weixin 双端（uni 构建插件按 UNI_PLATFORM 自动切目标）。
- 双端验收：pnpm build:h5 零报错；pnpm build:mp-weixin 零报错，产物 client/dist/build/mp-weixin 共 **671 KB（91 文件）**，Top5：common/vendor.js 399KB（uni 运行时）、services/syncEngine.js 16.5KB、pages/index/index.wxss 11KB、pages/index/index.js 10.4KB、pages/reports/index.js 9.6KB。

---


## 2026-12-04 · 报表「净资产变化」智能倒推图

对应 commit：`c6fb72b`（feat(reports)）

- 报表页新增「净资产变化」卡片（`<EChartBox>` 浅蓝渐变面积折线）：
  - **智能倒推**：今日净资产 = 当前激活账本所有未删除账户当前总余额（`store.activeBalances`）；按所选周期（按月=每日、按年=每月月末）向过去倒推，历史点净资产 = 当前 − 该点之后 Σincome + 该点之后 Σexpense（transfer 净 0 不计）。