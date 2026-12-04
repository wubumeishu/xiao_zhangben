# 更新日志（CHANGELOG）

记录每次功能 / 修复 / 破坏性变更。按时间倒序（最新在上）。对应提交见 `git log`。

---

## 2026-12-04 · 报表「净资产变化」智能倒推图

对应 commit：`c6fb72b`（feat(reports)）

- 报表页新增「净资产变化」卡片（`<EChartBox>` 浅蓝渐变面积折线）：
  - **智能倒推**：今日净资产 = 当前激活账本所有未删除账户当前总余额（`store.activeBalances`）；按所选周期（按月=每日、按年=每月月末）向过去倒推，历史点净资产 = 当前 − 该点之后 Σincome + 该点之后 Σexpense（transfer 净 0 不计）。
  - **口径开关**：「全部流水（推荐，含导入账单）」/「仅计影响余额流水」（默认前者）。
  - 顶部指标：当前净资产 / 本期净资产变化额（较期初，涨绿跌红）+ 小字提示「基于当前账户余额与历史流水智能倒推估算」。

---

## 2026-12-04 · 删账本免冲突 + 数据备份重构 + 最后账本保护

对应 commit：`88cbe56` / `39e6fab` / `7a8cf4a` / `1f84d4b`

### 新增
- **批量解决冲突引擎** `resolveAllConflicts`：千条差异本地循环写 IndexedDB 后只 reloadFromDb 一次 + 只批量 push 一次；`conflict-modal.vue` 冲突≥2 时顶部批量处理栏（全部用我的/云端的/两边都留，二次确认 + loading 防连点），列表默认渲染前 50 条。
- **数据备份重构** `local-backup.vue`（无原生 input）：全量 JSON 备份（6 表 + 元信息）；当前账本 XLSX 表格；JSON 导入含增量合并（按 ID 跳过已有、补入缺失标 dirty/base_version:0）与全量覆盖恢复（清空 6 表 + 重置同步游标/冲突），导入后 reloadFromDb 重算余额并触发同步。
- **最后账本保护** `ensureLastLedgerDefault`：仅剩 1 个未删除账本且非默认时自动设默认 + 激活；deleteLedger / reloadFromDb / init / ledger-manager 初始化兜底。

### 修复
- **删账本上千条差异**：服务端 `sync.py` 幂等免冲突（两边均软删除 / 业务字段全同 → accepted，`_business_fields_identical`）；客户端 `syncEngine.js` applyPull 过滤假冲突对齐云端；`deleteLedger` 对 base_version===0 子记录走 hardDelete、已上云才 softDelete。
- **构建 OOM**：`vite.config.js` 改 esbuild 压缩 + 关 sourcemap（echarts/xlsx 大图时 terser worker 默认 4GB 堆溢出）。

---

## 2026-12-04 · ECharts 图表 + 报表增强 + 外部账单导入

对应 commit：`05b1587`（feat(client)）

### 新增
- **ECharts 图表**：引入按需打包的 `echarts`，封装通用响应式组件 `client/src/components/echart-box.vue`（`ResizeObserver` 自适应 + 销毁 `dispose()`）。
- **概览页图表升级**：分类占比环形图（中心显示总额、悬浮展示分类/金额/占比、>6 项归并「其他」）+ 每日「支出红柱 / 收入绿柱 / 结余折线」双柱趋势图。
- **报表页全面重构**：
  - 周期切换（按月 / 按年）+ 日期切换栏：按月 `< 2026年12月 >` 逐月切 + 中间点选月份 + 「有账月份」快捷胶囊（`YYYY-MM` 倒序，可看 2025 及更早历史账单）；按年 `< 2026年 >` 逐年切 + 「有账年份」胶囊。
  - 统计卡同屏展示「支出 / 收入 / 结余」三项总额；趋势图默认支出+收入双柱对比。
  - 分类分析「全部（收支同看）/ 支出 / 收入」三态，默认全部：PC 左右两列 / 手机上下两块同时展示「支出分类占比与排行」和「收入分类占比与排行」。
- **外部账单一键导入**：`bill-import-modal.vue` 支持 CSV / XLSX / XLS；XLSX/XLS 走 SheetJS `XLSX.read(arrayBuffer)` 读首表转二维数组，复用同一套表头动态扫描 + 字段映射管线；CSV 仍走 UTF-8 / GB18030 自动解码。
  - 解析器 `utils/alipayParser.js` 扩展兼容微信账单列名（`金额(元)` / `交易类型` / `当前状态` / `支付方式`）。
- **流水页按金额搜索**：关键词匹配备注、分类、账户、金额（原始数字或两位小数字符串，如 `104.1` / `104.10` / `12` / `5` 均命中）。
- **新建账本自动补全默认分类 / 账户**：`createLedger()` 落库后自动 `seedLedgerContent()`；分类管理页对空账本提供「一键补全默认分类」。

### 优化
- **导入分类映射**：支出映射（餐饮/交通/购物/娱乐/医疗/居住/通讯/人情/教育/其他支出）+ 收入映射（工资/奖金/理财/兼职/报销/退款/人情/其他收入，关键字兜底绝不留空）。
- **导入前自动补建目标账本缺失分类**：按 `(type, mappedCategoryName)` 查目标账本，缺失的自动创建（带类型/emoji/颜色，`sync_status:dirty`、`base_version:0`），保证导入后支出/收入流水 100% 有准确分类。
- **切目标账本联动**：默认账户下拉只展示目标账本下的账户，并随账本重算重复指纹。
- **勾选框**：删掉 uni-app H5 会渲染成文本框的原生 `<input type=checkbox>`，改为纯 `<view>` 自定义勾选框（16×16 圆角方框，选中蓝底白勾），消除 `fa|`/`tr|` 与 `modelValue` 报错。
- **收钱码收款 → 工资**（仅收入）：`type==='income'` 且商品说明/备注含「收钱码收款」时强制映射「工资」；支出含该词保持原消费映射，严禁误判为工资。

### 文案 & 入口
- 全界「导入支付宝账单」→「**导入外部账单**」，副标题 →「**一键导入流水**」。
- 移除流水页（`pages/transactions`）导入按钮及 emit，**只保留「我的」页一个入口**。
- 流水删除二次确认文案去掉底层技术措辞（「（软删除、数据仍保留在本地）」），只保留「确定删除这笔记录？」。

### 修复
- `pages/index/index.vue` 漏导出 `refreshSyncState`，消除导入完成 / 关闭融合弹窗时的 `TypeError`。
- `bill-import-modal` `setup()` 因改名 `accounts`→`targetAccounts` 后遗留旧引用导致 `ReferenceError: accounts is not defined`（组件挂载即崩、无法关闭），已统一为 `targetAccounts`。
- 依赖：安装 `echarts` + `xlsx` + `tslib` + `zrender`（echarts v6 按需引入需显式装 `zrender`/`tslib`，否则 Rollup 解析失败）。
- dev 服务器：装依赖后需重启（清 `node_modules/.vite` 缓存），否则 `504 Outdated Optimize Dep`。

---

## 2026-12-04 · 小账本 v1：Local-First 记账 + 云端同步

对应 commit：`e8bbf5f`

- uni-app（Vue3 + Vite）本地优先记账客户端 + FastAPI/SQLAlchemy 同步后端。
- IndexedDB（`db/adapter.js`）+ Pinia store（账本/账户/分类/流水/预算五个集合，`activeLedgerId`）。
- 同步引擎（`services/syncEngine.js`）：`pushChanges` / `pullChanges`，游标在 `localStorage.xzb_sync_cursor_<userId>`，冲突列表在 `xzb_sync_conflicts_<userId>`；`toPlainRecord` 深克隆避免 Pinia 代理传 IndexedDB 的 `DataCloneError`。
- 账本生命周期：固定 `guest_default_ledger`、通用 `mergeLedgerIntoTarget`、删除/设默认规则、后端单默认守卫。
- 流水编辑 + `occurred_at` 分钟精度（`utils/datetime.js` 统一解析本地 ISO / 日期 / 毫秒时间戳）。
- 支付宝 CSV 一键导入（GBK/GB18030 解码、表头动态扫描、状态过滤、防重复指纹）。

---

## 说明
- **一需求一 commit**：以后每个需求 / 每次更新单独一个 commit（message 写清改了什么），不允许多轮改动挤在一个 commit；CHANGELOG 顶部对应追加一条并写清 commit 号。
- 破坏性变更（删字段、改默认行为）需在条目里单独标注 ⚠️。
