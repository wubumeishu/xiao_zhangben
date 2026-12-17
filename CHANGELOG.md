# 更新日志（CHANGELOG）

记录每次功能 / 修复 / 破坏性变更。按时间倒序（最新在上）。对应提交见 `git log`。

---

## 2026-12-17 · 新增账本对账/体检接口（/api/audit）+ 7 项测试

### 新接口（server/）
- 新增 `server/app/api/audit.py`（只读审计，不写数据库）：
  - `GET /api/audit/ledgers`：当前用户所有账本体检摘要（error/warning 计数、超支账本数）；
  - `GET /api/audit/ledgers/{ledger_id}`：单账本详细体检——**余额铁律对账**（expected = 期初 + affects_account 变动和，expense/income/transfer/自转/软删/仅补录均正确计入）、**完整性 issues**（孤儿账户/分类/转账目标引用、非法类型/金额、transfer 缺目标、软删账本活跃子记录）、**预算超支检查**（分类预算 + 总预算，按 period_month 精确匹配不跨月）。
- 权限隔离：仅返回当前用户 `ledger_members` 内的账本，跨用户 403、未鉴权 401。
- 注册到 `main.py`；新增 `server/tests/test_audit.py` 7 项测试，全量后端 **66 passed**。

> 改动范围：`server/`（新增 audit.py + test_audit.py、main.py 注册）；`client/` `admin/` 0 行改动。

---

## 2026-12-17 · 同步触发真 bug 修复（emitDirty 不可达）+ lint 41 项清零

### 真 bug 修复（miniapp/）
- **新增流水/账户/分类/账本/预算不触发同步**：`store/ledger.js` 中 `createLedger` / `createAccount` / `addCategory` / `createTransaction` / `createBudget` 的 `emitDirty()` 全部位于 `return` 之后（不可达代码），本地变更永远不会主动触发同步，只能等联网切换/定时等其他触发点。已把 `emitDirty()` 移到 `return` 前——新增记录立即进入同步队列（防抖上云）。

### lint 41 项清零（0 errors / 0 warnings）
- 清理 18 个文件 41 项告警：死代码、未使用导入/变量、重复键 `goBack`、未使用函数参数、模板 `v-for` 多余索引变量；`bill-import-modal` 解构改 `delete` 模式保持字段剔除语义。`pnpm lint` 现 0 warnings，verify 门禁相应加严。

> 改动范围：仅 `miniapp/`（store、pages、components、utils、db、api、services）+ `CHANGELOG.md`、`verify.ps1`；`client/` `admin/` 0 行改动；后端 59 项测试全过；主包 985 KB < 1800 KB。

---

## 2026-12-17 · 工程优化：同步越权修复 + 核心不变量测试 + 全量验收脚本 + CI + 部署恢复闭环 + README

### 安全修复（server/）
- **同步协议越权漏洞修复**（`server/app/api/sync.py`）：此前 `push` 批次里出现他人账本 id 会直接 `_ensure_ledger_member` 补 owner，攻击者可通过推送记录抢占/写入他人账本。现新增 `_authorize_existing_ledger`：已存在的账本仅成员本人可写，非成员 403；遗留孤儿账本（无任何成员）仍幂等补 owner 放行；账本未上云的补推场景保留原逻辑。
- **`/api/health` 增加能力配置布尔值**（`server/app/api/health.py`）：返回 `wechat_configured` / `ai_configured`（不泄露密钥），部署后一眼确认 env 是否配齐。

### 自动化测试（server/tests/）
- 新增 `test_sync_core.py`（10 项）：推送新账本+子表全字段回读、`since` 增量过滤、未知表 400 / 未鉴权 401、**版本冲突拒绝写入且云端不被覆盖**（严禁 LWW）、业务字段一致的幂等重推对齐版本、双方软删除幂等接受且 pull 含软删除、**跨用户越权 403**（推交易/接管账本/推账户全拦）+ pull 不可见、孤儿账本可被首个写入者接管、单默认账本防线、health 配置 flags。
- 全量后端测试：**59 passed**（`python -m pytest server/tests -q`）。

### 全量验收脚本（根目录 verify.ps1）
- 新增 `verify.ps1`：一条命令跑完后端 pytest → 小程序 lint（0 error）→ 小程序编译 → 主包 < 1800 KB / 分包 < 2048 KB → `client/` `admin/` 相对 `backup-before-mp-weixin` 零改动。实测通过：主包 **985.2 KB**，分包 **20.8 KB**，client/admin 0 行改动。

### CI（.github/workflows/ci.yml）
- 新增 GitHub Actions：push/PR 到 main 自动跑后端 pytest（Python 3.12）+ 小程序 lint/build + 体积红线 + 零改动红线。

### 部署闭环（deploy/）
- 新增 `restore_db.sh`：恢复前自动备份当前库（`pre_restore_<ts>.db.gz` 安全网），SQLite 在线 backup API 替换主库（WAL 安全），恢复后校验表数量 + `/api/health`。
- `DEPLOY_BT.md` 更新：微信/AI/头像 env 追加说明、`/api/health` 配置确认、头像目录必须挂载卷、恢复演练步骤、上线验收清单补充。

### 文档
- 新增根目录 `README.md`：结构、铁律、本地开发、测试验收、生产部署与环境变量表、版本历史。

> 改动范围：`server/`（sync.py、health.py、tests/）、根目录（verify.ps1、README.md、.github/）、`deploy/`；`client/` `admin/` 0 行改动（verify 红线复核通过）。

---
## 2026-12-11 · Phase 6C-2b v1.4：P0 报错根治 + 5 屏大圆角轻量视觉精修

对应 commit：（本条）

> 仅 `miniapp/` 与 `CHANGELOG.md` 改动；`client/` `admin/` 0 行改动，`server/` 本条零改动。
> `pnpm lint` exit 0（0 error，45 warning 存量）；`pnpm build:mp-weixin` exit 0，主包 **1002 KB < 1800 KB**；
> 全仓 5 页 wxss `:last-child` / 标签选择器 / `>` 子代 / `:root` 扫描 0 违规；
> `pages/index/index.wxml` 仅 1 个 `<page-container>`；全仓无「自动记账已开启」等违规虚标文案。

### P0 硬缺陷修复
- **`pages/reports/index.vue` 运行时 TypeError 根治**：`setup()` 漏 `return authStore` 导致模板 `v-if="authStore.isLoggedIn"` 编译后绑定到 ledger store 实例（minifier 局部变量名不一致），读 `.isLoggedIn` 即 `undefined.isLoggedIn` 报错。已在 `return` 块补齐 `authStore`，切换报表页 0 报错。
- **`pages/reports/index.vue` 4 处违规 WXSS 选择器彻底清理**（小程序组件 wxss 不允许 `:last-child` / 标签 / `>` 子代）：
  - `.seg-item:last-child` → 显式 `.seg-item-last` 类（模板 v-for 末项挂 class）；
  - `.rank-item:last-child` → 显式 `.rank-item.is-last`（`v-for` 索引判断）；
  - `.ai-analysis-suggestion text:last-child` → 显式 `.ai-analysis-suggestion-body` 独立类；
  - `.cat-grid > .chart-card` → 子元素挂独立 `.cat-card` 类（普通 + `@media` 内 2 处）；
  - 顺手清理 `add` 页 `.meta-row:last-child` → 显式 `.meta-row-note`、`accounts` 页 `.acct-detail-item:last-child` → 显式 `.is-last`。
- **`pages/add/index.vue` 硬编码白字修复**：三类型切换内联 `:style` 中 `color:'#FFFFFF'` 改为 `var(--xzb-primary-text, #FFFFFF)`，与 Phase 6A「零硬编码色值」对齐。

### 全局视觉基底升级（App.vue）
- `pure-white`（默认主题）token 升级：`--xzb-radius-card` 12px → **16px**、`--xzb-radius-btn` 8px → **10px**；`--xzb-border` 由 `#EAEDF2` 调轻至 `#F0F2F5`；`--xzb-shadow-card` 由 `0 1px 2px rgba(17,24,39,.04)` 升级为 **`0 4px 16px rgba(15,23,42,.04)`** 柔和弥散阴影。消除「满屏 1px 工业硬边框」生硬感，两套主题卡片质感更轻盈通透。

### 5 个核心页面轻量视觉精修（不动业务接口）
- **明细页 `overview`**：
  - 流水列表降噪（最关键）：每笔独立带框小卡 → **按日期分组的统一大圆角白卡**（`tx-day-card` 16px 圆角 + 轻阴影，同天笔间仅 1px 极淡内部分割线，末项 `.is-last` 显式去底线，禁 `:last-child`）；
  - 顶部新增轻量页头（「明细」+ 当前账本名 · 月份），与下方 AI 横幅/指标卡拉开舒适间距。
- **AI 财务助理页 `ai-assistant`**：
  - 为 AI 气泡/欢迎卡/记账确认卡/迷你柱状图卡/打字指示器统一增加左侧 28px 圆形 **AI 徽标（✦ 字符 + 浅蓝底主色边）**；用户气泡配右侧 28px 主色实底白字头像（👤），建立「左 AI / 右用户」对话视觉锚点；
  - 迷你柱状图卡：白底 → **浅蓝微渐变底（`primary-bg → bg-card` 180°）+ 左侧 3px 主色强调竖条 + 淡蓝边框**，与文字气泡明确区分层级；
  - 录音浮层美化：新增**呼吸脉冲圆点动画（纯 CSS keyframes，零图片）** + 36px 加粗醒目计时数字 + 20px 大圆角浮层，「完成并识别 / 取消」双按钮保持清晰好点。
- **记一笔页 `add`**：
  - 压缩顶部冗余垂直间距：类型切换 `padding 10/16/8 → 8/16/6`、字号 14→13；金额区 `padding 12/16/10 → 10/16/8`、字号 40→36、符号 22→20；
  - 「同步到账户余额」开关从独立固定顶区 **并入 meta 表单行**（`meta-row-sync`，与 meta 统一滚动），小屏下键盘与中区比例更舒展；
  - 去掉分类网格 `max-height:200px` + `overflow-y:auto` 双层嵌套滚动，随外层 `add-scroll` 统一流畅滚动。
- **报表页 `reports`**：
  - 整页白卡去厚重 1px 边框（`stat-card` / `chart-card` `border:none`，靠柔和阴影与留白分区）；
  - 简化顶部三层控件视觉权重：分段切换白卡无边框靠阴影、日期切换栏**主色实底白字突出当前日期**、箭头改浅灰底无边框、快捷胶囊改浅灰底无边框（仅 `is-on` 主色实底白字）；
  - 「AI 财务分析」卡对齐全局大圆角柔光：`border:none` + 淡蓝底 + 16px 圆角 + 柔和阴影，保留清晰的标题/要点/建议排版，不再突兀。
- **账户页 `accounts`**：
  - **账户图标差异化**：按名称/类型关键词映射柔和底色块 + 简洁符号（微信「微」绿 / 支付宝「支」蓝 / 现金💵黄 / 信用卡「卡」紫 / 银行卡·储蓄「🏦」深蓝 / 兜底💳灰），告别千篇一律灰色💳；
  - **解决小屏拥挤**：账户卡改为清晰**上下两层结构**——上层「图标 + 账户名/类型」+「加粗余额 + 轻量编辑按钮」，下层独立一行合规状态胶囊区（「余额联动已开启」+ 真实同步状态胶囊），彻底杜绝换行错位；
  - 展开的单账户流水**融合在账户卡片下半部**（同圆角语言 + 顶部 1px 极淡分割线），消除与上方账户卡的割裂感。

### 验收门禁
- `pnpm lint` exit 0（0 error）；`pnpm build:mp-weixin` exit 0；
- 主包精确字节数 **1 026 040 B ≈ 1002.0 KB < 1800 KB**；
- 全仓（5 页 + components + app.wxss）`:last-child` / 标签选择器 / `>` 子代 / `:root` 扫描 **0 违规**；
- `pages/index/index.wxml` 仅 1 个 `<page-container>`；全仓无「自动记账已开启」等违规虚标文案；
- 本轮 `client/` `admin/` `server/` 工作区 0 改动。

---

## 2026-12-11 · Phase 6C-2b v1.3：未登录态隐藏 AI/语音入口 + 前端请求前置守卫

对应 commit：（本条）

> 仅 `miniapp/` 与 `CHANGELOG.md` 改动；`client/` `admin/` 0 行改动，`server/` 本条零改动（server 聚合/日志修复属上一条 v1.2 commit，无需再动）。
> `pnpm lint` exit 0（0 error）；`pnpm build:mp-weixin` exit 0，主包 **996 KB < 1800 KB**；`pages/index/index.wxml` 仅 1 个 `<page-container>`；`git diff backup-before-mp-weixin -- client/` 0 行、`-- admin/` 0 行。

### 背景
游客态进入/点击 AI 功能会直接触发 `GET /api/ai/status`、`POST /api/ai/chat` 返回 401 并弹「登录已失效」。现调整为：**未登录态隐藏所有 AI 与语音入口，并加前端请求前置守卫**。

### 改动清单
- **`pages/overview/index.vue`**：顶部「AI 智能助手」入口横幅加 `v-if="authStore.isLoggedIn"`，未登录隐藏；`openAiAssistant` 未登录直接 return；
- **`pages/add/index.vue`**：「语音输入 / AI 对话记账」双胶囊操作条加 `v-if="authStore.isLoggedIn"`，未登录隐藏（隐去后金额区/分类网格/贴底键盘布局无留白错位，整行整体移除无占位）；`startVoice` 与 `openAiAssistant` 加登录前置校验（语音入口点击未登录弹「去登录」引导跳个人页，不发任何 `/api/ai/*` 请求）；
- **`pages/reports/index.vue`**：底部「AI 财务分析」卡加 `v-if="authStore.isLoggedIn"`，未登录隐藏（`generateAnalysis` 原有登录守卫保留）；
- **`pages/ai-assistant/index.vue`**（前置防 401 守卫）：
  - `onMounted` 仅在 `authStore.isLoggedIn` 时才调 `getAiStatus()`，未登录直接跳过，绝不向 `/api/ai/*` 发无 Token 请求；
  - `isLoggedOut()` 改为 `!authStore.isLoggedIn || !store.activeLedger`；发送消息、点快捷示例、点语音输入前均先校验，未登录走 `pushLoginGuide()` 展示友好引导（「请先登录后使用 AI 财务助理」+「← 返回登录」按钮），不触发 401；
  - 欢迎卡未登录态改展示登录引导（文案「请先登录，即可同步云端账本并解锁 AI 语音记账」+ 返回按钮），不再展示快捷示例；
- **`pages/mine/index.vue`**（轻量文案）：未登录引导卡副标题下补一句静态文案「登录后可同步云端账本并解锁 AI 语音记账」（不新增弹窗或请求）。

---

## 2026-12-11 · Phase 6C-2b v1.2：AI 分析图表/重复渲染修复 + 录音两段式交互重构

对应 commit：（本条）

> 本次改动含 `server/`（`app/api/ai.py` 聚合口径扩展 + `app/services/ai_service.py` 图表兜底与日志补全），**需要重启后端 Docker** 后生效；`client/` `admin/` 零改动。
> `python -m pytest tests/ -q` 42 通过（新增 `analysis` 意图图表断言 2 例）；`pnpm lint` exit 0（0 error）；`pnpm build:mp-weixin` exit 0，主包 **994 KB < 1800 KB**，`pages/index/index.wxml` 仅 1 个 `<page-container>`，`git diff backup-before-mp-weixin -- client/` 0 行。

### 修复 1：AI「分析这周的支出」文本重复渲染 + 迷你柱状图退化为单个 `- ¥0`
**根因**：
1. 重复渲染——`ai-assistant/index.vue` 中 `intent === 'analysis' && data.chart` 分支先把整段 `reply` 当 `chartTitle` 塞进图表卡（加粗标题），又 push 了一条同内容普通气泡，且图表卡标题样式为 700 加粗，视觉上一张卡 + 一条气泡重复展示同一文字；
2. 图表退化——LLM 按 prompt 返回 `chart: {labels, values}` 并行数组，但前端 `buildChartBars` 只识别 `chart.items` / `chart.series[0].data` 对象数组，对标准 `labels/values` 直接走兜底 `arr = [chart]`，把整个 chart 对象当单元素映射，`Number(chart.value)` 得 `NaN` → 单根 `- ¥0` 柱；
3. 时间口径——`buildClientSummary` 只给 `daily_series`（当月 1 日起）与 `weekly_*`，后端 prompt 未区分「本周一至今」与「当月 1 日至今」，LLM 分析本周时易把日期写成 12/01。

**修改**：
- `server/app/services/ai_service.py`：`chat()` 对 analysis 意图走 `_normalize_chart()` 兜底（兼容对象数组/错配/NaN，全 0 或缺失置 `None`）；`_build_chat_prompt` 追加「数据时间范围标注」段（本周=本周一至今 / 本月=当月 1 日至今 + weekly_expense/total_expense 数值），禁止 LLM 口径漂移；`_call_llm` 网络/未预期异常日志改为 `f"{type(e).__name__}: {e!r}"` 不再打空串；
- `server/app/api/ai.py`：`_aggregate_ledger_summary` 补齐 `daily_series`（当月 1 日至今逐日收入/支出）与 `weekly_expense` / `weekly_income`（本周一至今），供 prompt 口径标注；分类排行改按 name 一次聚合避免逐笔查库；
- `miniapp/src/pages/ai-assistant/index.vue`：analysis 分支正文只渲染 1 次（普通字重气泡），图表卡标题改用 `chart.title`（如「本周每日支出趋势」），无有效 `chartBars` 不渲染空卡；`buildChartBars` 重写为优先解析 `labels/values` 并行数组（兼容 `items` / `series[0].data`），数值 `NaN` 置 0、对齐长度、按真实最大值算柱高比例；金额标签移至柱上方；
- `miniapp/src/api/ai.js`：`transcribeAudio` 与 `/api/ai/*` 四个请求统一 60000ms 超时；
- `server/tests/test_phase6c_ai.py`：新增 `test_chat_analysis_weekly_daily_chart`（真实 648/35 元流水 → 非空 chart 且 values 与真实每日支出匹配 + prompt 含本周口径）与 `test_chat_chart_all_zero_normalized_to_none`（全 0 图表兜底置 None）。

### 修复 2：录音交互两段式重构 + `recorder.js` 兼容性
**根因**：`RecorderManager.start()` 传入 `encodeBitRate`（PCM WAV 无压缩，部分机型/基础库直接报错）；「长按 + 点击混用」手势下浮层整片 `@click` 吞掉触摸抬起；`onError` / 拒权 / 隐私协议 errno 104 静默无反应；连点可触发多次 start 卡死。

**修改**：
- `miniapp/src/utils/recorder.js`：移除 `encodeBitRate` 与 `frameSize`，严格 `{ format: 'wav', sampleRate: 16000, numberOfChannels: 1, duration: 30000 }`；建立 `idle/starting/recording/stopping` 状态机防连点；`onError` 捕获并回传中文原因（识别 `errno: 104` / `privacy` 与拒权），失败立即退出录音态；`stopRecording(mode)` 支持 `finish`（上传转写）/ `cancel`（丢弃）两种显式语义；
- `miniapp/src/pages/ai-assistant/index.vue` 与 `miniapp/src/pages/add/index.vue`：统一两段式点击录音——点 🎤/「语音输入」→ 校验并申请 `scope.record` → **启动成功后才**展示浮层；浮层提供计时显示与互不干扰的「完成并识别」「取消」双按钮（`@click.stop` 防浮层吞事件）；失败 `uni.showModal` 弹具体中文原因（附原始 errMsg），不再静默。

---

## 2026-12-11 · Phase 6C-2b：v1.1 收官——记一笔语音快录 + 报表 AI 财务分析卡 + 账户合规状态标签

对应 commit：（本条）

> `miniapp/` 与 `CHANGELOG.md` 改动；`server/` `client/` `admin/` 零污染（`git diff backup-before-mp-weixin -- client/` 为 0 行）。
> 主包编译产物 **973 KB < 1800 KB**，分包 **16 KB < 2048 KB**；`pnpm lint` exit 0（0 error），`pnpm build:mp-weixin` exit 0。

### 记一笔页（`miniapp/src/pages/add/index.vue`）
- 金额展示区下方、分类网格上方新增紧凑双胶囊操作条：
  - **语音输入** 胶囊：点击开始/停止录音（复用 `utils/recorder.js` 16kHz WAV + `transcribeAudio` 转写），调 `parseRecord` 智能回填 `type`/`amount`/`category_id`/`account_id`/`date`/`note`，Toast 提示「已智能填充，请核对后保存」；
  - **AI 对话记账** 胶囊：`uni.navigateTo` 跳转 `/pages/ai-assistant/index`；
- 录音中胶囊高亮为 `--xzb-voice-btn-bg` 主色态；不破坏 100vh 贴底键盘与分类网格滚动高度。

### 报表页（`miniapp/src/pages/reports/index.vue`）
- 收支趋势图表下方新增「AI 财务分析」卡（消费 `--xzb-ai-banner-bg` / `--xzb-ai-banner-border`）：
  - 顶部标题 + 「生成分析 / 重新生成」按钮（`aiLoading` 防抖防连点）；
  - 调 `buildClientSummary` + `getReportAnalysis`（按当前选中月份与活跃账本），展示 `headline`（核心结论）、`highlights`（要点列表）、`suggestion`（实操建议），命中缓存时标注「命中缓存」；
  - 按 `selMonth` 键保留本次会话已加载结果，切换月份未加载时展示一键生成引导；
  - 未登录态点击友好提示「请先登录后再使用 AI 分析」，后端 503 给「AI 服务暂不可用」中文提示。

### 账户页（`miniapp/src/pages/accounts/index.vue`）
- 每个账户卡片余额下方新增合规状态胶囊（保持极简/纯白双主题零回归）：
  - 活跃账户展示柔和绿标签「余额联动已开启」；
  - 依据 `authStore.isLoggedIn` 与 `syncEngine.isSyncing()`/`lastSyncFailed()` 展示同步状态胶囊：「云端已同步」/「云端同步中」/「仅本地存储」/「云端同步失败」；
- 全仓已确认无「自动记账已开启」等违规虚标文案。

---

## 2026-12-11 · Phase 6C-2a：小程序 AI 基础层 + 独立「AI 财务助理」对话页 + 明细页入口横幅

对应 commit：（本条）

> `miniapp/` 与 `CHANGELOG.md` 改动；`server/` `client/` `admin/` 零污染（`git diff backup-before-mp-weixin -- client/` 为 0 行）。
> 主包编译产物 **963 KB < 1800 KB**，分包 **16 KB < 2048 KB**；`pnpm lint` exit 0（0 error），`pnpm build:mp-weixin` exit 0。

### `miniapp/` 新增文件

**`src/api/ai.js`**
- 复用 `request.js` 的 Bearer 鉴权与 401 刷新重试，封装 5 个 AI 接口：
  - `getAiStatus()` → `GET /api/ai/status`
  - `transcribeAudio(filePath)` → `uni.uploadFile` 上传 16kHz 单声道 WAV 至 `POST /api/ai/transcribe`（multipart 字段 `file`）
  - `parseRecord(payload)` → `POST /api/ai/parse-record`
  - `sendAiChat(payload)` → `POST /api/ai/chat`
  - `getReportAnalysis(payload)` → `POST /api/ai/report-analysis`
- `buildClientSummary(ledgerStore, options)`：本地汇总月度/本周收支、分类占比 Top10、每日序列（当月 1~今天）、账户余额，供 AI 分析接口 `client_summary` 传入。

**`src/utils/recorder.js`**
- 封装 `uni.getRecorderManager()`，严格按 16kHz 单声道 PCM WAV 录音（`format: 'wav'`, `sampleRate: 16000`, `numberOfChannels: 1`, `duration: 30000`）；
- 处理 `scope.record` 麦克风权限申请，拒权后引导 `uni.openSetting`；
- 最短时长保护（< 600ms 取消并提示「说话时间太短」），返回 `{ tempFilePath, duration }`。

**`src/pages/ai-assistant/index.vue`**（并注册至 `src/pages.json`，`"navigationStyle": "custom"`）
- 根节点绑定 `:class="themeStore.themeClass"`，顶部自定义胶囊对齐导航栏（返回按钮 + 标题「AI 财务助理」）；
- 初始欢迎卡：封闭域说明 + 3 个可一键点击发送的示例胶囊；
- 消息流（`scroll-view` 自动滚底）支持 4 种气泡/卡片：
  - 用户气泡（文字或带时长语音转写文本）；
  - AI 文本气泡（分析回复或封闭域拒答提示）；
  - **自动记账确认卡**（`intent === 'record'`）：通过 `ledgerStore.createTransaction` 写入本地账本并触发异步同步，卡片展示分类/金额/账户/日期/备注，支持「修改」（弹层编辑）与「撤回」（软删除并置灰标记「已撤回」）；
  - **消费趋势迷你柱状图卡**（`intent === 'analysis'` 且含 `chart`）：纯 CSS/`<view>` 弹性柱状图渲染，展示标题、各柱比例、数值与横轴标签；
- 底部输入栏（贴底 + `env(safe-area-inset-bottom)`）：左侧语音按钮（录音中显示计时浮层，结束自动调 `transcribeAudio` 再发送）、中间文本框、右侧发送按钮；
- 未登录时友好引导去登录（不裸抛 401），后端 503 或断网给清晰中文提示。

**`src/pages/overview/index.vue`**（仅加 1 处入口横幅）
- 在 2×2 指标卡正上方新增一张圆角「AI 智能助手」横幅卡，消费 `var(--xzb-ai-banner-bg)` 和 `var(--xzb-ai-banner-border)`，点击跳转 `/pages/ai-assistant/index`，不动该页其他原有逻辑与图表。

### `src/pages.json`
- 注册 `pages/ai-assistant/index`（`"navigationStyle": "custom"`）。

---

## 2026-12-10 · Phase 6C-1：封闭域 AI 财务助手 + 可切换 ASR 语音识别引擎（纯后端）
对应 commit：（本条）

> `server/` 后端改造，`client/` `admin/` `miniapp/` 零污染（`git diff backup-before-mp-weixin -- client/ admin/ miniapp/` 均为 0 行）。
> 全部测试通过（Phase 6C-1 17 项 + Phase 6B 23 项回归，共 40 项全过）。

### 后端（`server/`）

**环境变量配置**（`server/app/core/config.py` & `server/.env.example`）
- AI 大模型（默认对齐 Agnes `agnes-3.0-flash`，标准 OpenAI 兼容协议）：
  - `AI_BASE_URL`（默认 `https://apihub.agnes-ai.com/v1`）
  - `AI_API_KEY`（默认空）
  - `AI_MODEL`（默认 `agnes-3.0-flash`）
  - `AI_TIMEOUT_SECONDS`（默认 `45`）
- 可切换 ASR 语音识别引擎：
  - `ASR_PROVIDER`（`local_sensevoice` / `api` / `disabled`，默认 `local_sensevoice`）
  - `ASR_MODEL_DIR`（默认 `/app/data/models/sensevoice`）
  - `ASR_IDLE_UNLOAD_SECONDS`（默认 `300`）
  - `ASR_NUM_THREADS`（默认 `2`）
  - `ASR_API_BASE_URL` / `ASR_API_KEY` / `ASR_API_MODEL`（供 `ASR_PROVIDER=api` 调用 OpenAI 兼容 `/audio/transcriptions`）

**双引擎 ASR 服务**（新建 `server/app/services/asr_service.py`）
- 统一入口 `transcribe_audio(audio_bytes, filename, content_type) -> dict`（返回 `{ text, language, duration_ms, provider }`）。
- 校验音频大小 `<= 5 MB`；优先用 Python 内置 `wave` + `numpy` 解析重采样 16kHz 单声道 WAV。
- **`local_sensevoice` 模式**：
  - 延迟 `import sherpa_onnx`（缺依赖时不阻断服务启动，调接口时返回 503）；
  - 从 `ASR_MODEL_DIR` 读取 `model.int8.onnx` 与 `tokens.txt`；若存在 `manifest.json`（含 SHA-256）则在首次加载前强制校验 SHA-256，校验不通过拒绝加载并报明确中文提示；
  - 懒加载 + 超过 `ASR_IDLE_UNLOAD_SECONDS` 自动卸载释放内存 + `asyncio.Semaphore(1)` 排队；
  - 自动清洗 SenseVoice 输出的情感/语种控制符（如 `<|zh|><|NEUTRAL|><|Speech|>`），只返回干净文本。
- **`api` 模式**：通过 `httpx` 转发至 `{ASR_API_BASE_URL}/audio/transcriptions`。

**服务器模型下载与校验脚本**（新建 `server/scripts/download_sensevoice.py`）
- 一键下载 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`（int8 版 `model.int8.onnx` + `tokens.txt`）至 `ASR_MODEL_DIR`；
- 支持国内镜像源参数（`--mirror` / ModelScope / hf-mirror），下载完成后自动计算并写入 `manifest.json`（文件大小 + SHA-256），支持 `--verify-only` 离线复验。

**封闭域财务 AI 服务**（新建 `server/app/services/ai_service.py`）
- 通过 `httpx` 调用 `{AI_BASE_URL}/chat/completions`（标准 OpenAI 兼容 JSON 协议，内置容错 JSON 提取，能处理模型输出带 ```json 包裹的情况）。
- 严格封闭域中文 System Prompt，越界请求一律返回 `intent: "refuse"`。
- **真实数据驱动**：消费分析与迷你趋势柱状图数据严禁大模型瞎编——优先使用前端传入的 `client_summary`，未传时由后端安全聚合当前用户所属 `ledger_id` 的 SQLite 真实流水生成精确统计值。

**AI 路由与缓存**（新建 `server/app/api/ai.py`，在 `main.py` 注册前缀 `/api/ai`）
全部接口均需 Bearer JWT 鉴权，并严格校验 `ledger_id` 归属当前用户（越权返回 403/404）：
1. **`GET /api/ai/status`**：返回 `{ ai_configured, ai_model, asr_provider, asr_ready, asr_model_loaded }`。
2. **`POST /api/ai/transcribe`**（`multipart/form-data`，字段 `file`）：语音转文字，返回 `{ text, provider, duration_ms }`。
3. **`POST /api/ai/parse-record`**：供「记一笔」页快录使用。入参 `{ ledger_id, text, client_date?, categories?, accounts? }`，返回 `{ type, amount, category_id, category_name, account_id, account_name, date, note, confidence, raw_text }`。
4. **`POST /api/ai/chat`**：供「AI 财务助理」对话页使用。入参 `{ ledger_id, message, client_date?, categories?, accounts?, client_summary?, history? }`，返回三种形态：
   - `intent: "record"`：`reply` + 结构化 `records`（数组，支持单条或多条记账草稿，供前端落本地库并展示修改/撤回卡）；
   - `intent: "analysis"`：`reply` + 可选迷你柱状图 `chart`（`{ title, subtitle, labels, values, unit: "元" }`，基于真实账单聚合）；
   - `intent: "refuse"`：礼貌封闭域引导话术 `reply`。
5. **`POST /api/ai/report-analysis`**：供「报表」页底部 AI 财务分析卡使用。入参 `{ ledger_id, month, client_summary?, force_refresh? }`，返回 `{ month, headline, highlights, suggestion, cached, generated_at }`；按 `(user_id, ledger_id, month, summary_hash)` 做幂等缓存（若落库请使用独立新表 `ai_analysis_cache` 并走幂等建表），账单未变不重复调大模型。

**新增依赖**：`numpy>=1.26` + `sherpa-onnx>=2.0.4`（requirements.txt）
- `sherpa-onnx` 提供 Linux x86_64 + Python 3.12 官方预编译 manylinux wheel（约 4 MB，含 onnxruntime），`python:3.12-slim` 容器可干净构建
- 本地模式（`ASR_PROVIDER=local_sensevoice`）需要 `sherpa-onnx`，缺失时调接口返回 503 中文提示（不阻断服务启动）；API 模式（`ASR_PROVIDER=api`）不需要 `sherpa-onnx`

**音频格式支持说明**（`asr_service.py`）
- **原生支持（纯 `wave` + `numpy`，无额外依赖）**：PCM WAV（16-bit / 8-bit / 32-bit，单声道或多声道，任意采样率自动重采样到 16kHz）
- **不支持（需额外解码库）**：MP3 / M4A / AAC——保持轻量设计，未引入 `ffmpeg` 或 `pydub`
  - **推荐方案**：小程序 6C-2 统一录 16kHz WAV 直传（微信 `RecorderManager` 默认支持）
  - **备选方案**：若必须支持 MP3/M4A，需在 `Dockerfile` 安装 `ffmpeg` 并扩展 `asr_service._resample_audio` 方法
  - 当前实现：收到非 WAV 文件时返回 HTTP 400 中文提示「不支持的音频格式（仅原生支持 PCM WAV）」

**自动化测试**（`server/tests/test_phase6c_ai.py`，17 项全过）
- 无 `AI_API_KEY` / 无本地语音模型时正常启动且调接口返回 503 ×3
- `parse-record` 正确解析并匹配分类与账户 ID + 越权访问拦截 ×2
- `chat` 覆盖 `record`（自动记账）、`analysis`（带真实聚合柱状图数据）、`refuse`（闲聊/荐股拒答）×3
- `report-analysis` 首次生成 + 二次命中缓存 + 账单变更刷新 ×3
- `transcribe` 覆盖 `local_sensevoice`（懒加载、控制符清洗、SHA-256 校验失败拦截、空闲卸载）、`api` 转发、超大/非法格式拒绝 ×3
- 越权访问他人 `ledger_id` 拦截 ×1

### 红线核对
- `git diff backup-before-mp-weixin -- client/ admin/ miniapp/` = 0 行
- 未配置 `AI_API_KEY` 或未下载本地语音模型时，FastAPI 100% 正常启动且 `/api/health` 返回 200，仅调用对应接口时返回清晰 HTTP 503 中文提示
- 记账解析接口只返回结构化草稿（自动匹配 `category_id` / `account_id`），不直接替小程序写入业务账本表（Local-First 架构零冲突）
- 本地 SenseVoice 绝对不可启动常驻！已实现按需懒加载 + 空闲超时自动卸载（默认 300 秒释放模型并 `gc.collect()`）+ 单并发锁（`asyncio.Semaphore(1)`）+ 限制推理线程数（默认 `num_threads=2`）

### 上线后需在宝塔执行的环境变量与模型下载命令
```
# Phase 6C-1 AI 财务助手 + ASR 语音识别（server/.env）
AI_API_KEY=sk_xxx
# 可选：覆盖默认 AI 模型
# AI_BASE_URL=https://apihub.agnes-ai.com/v1
# AI_MODEL=agnes-3.0-flash
# AI_TIMEOUT_SECONDS=45

# ASR 语音识别引擎配置
# ASR_PROVIDER=local_sensevoice  # 或 api / disabled
# ASR_MODEL_DIR=/app/data/models/sensevoice
# ASR_IDLE_UNLOAD_SECONDS=300
# ASR_NUM_THREADS=2
# ASR_API_BASE_URL=  # ASR_PROVIDER=api 时填写
# ASR_API_KEY=
# ASR_API_MODEL=whisper-1
```

**下载本地语音模型（首次部署时执行）**：
```
cd /opt/xiao-zhangben/server  # 或实际 server 目录
python scripts/download_sensevoice.py --model-dir /app/data/models/sensevoice
# 国内镜像加速：
python scripts/download_sensevoice.py --mirror hf-mirror --model-dir /app/data/models/sensevoice
# 离线复验：
python scripts/download_sensevoice.py --verify-only --model-dir /app/data/models/sensevoice
```

### 验收
- Phase 6C-1 新增 17 项测试全过 + Phase 6B 23 项回归全过（共 40 项）
- `git diff backup-before-mp-weixin -- client/ admin/ miniapp/` = 0 行
- 未配置 AI_API_KEY / 未下载模型时，`/api/health` 返回 200，调用 AI/ASR 接口返回 503 中文提示
- `sherpa-onnx>=2.0.4` 官方预编译 manylinux wheel（Linux x86_64 + Python 3.12，约 4 MB）确认存在，`python:3.12-slim` 容器可干净构建

---

## 2026-12-10 · Phase 6B 真机修复（第二批）：空壳账本补齐 + page-container 根治 + 头像/昵称组件加固
对应 commit：（本条）

> 微信开发者工具实测 4 个问题的修复。后端改 `server/`（需重新部署 Docker），小程序改 `miniapp/`；`client/` `admin/` 零污染。

### 问题 1：记一笔页分类区整块空白 + 账户显示 `1`
- **根因**：`wechat-login` 创建新用户时 `_create_default_ledger` 只建了账本 + 成员，**遗漏了默认收支分类（16 个）、默认账户（3 个）、默认账户类型（5 个）**，导致云端账本是空壳，小程序拉取后 `activeCategories` / `activeAccounts` 为空
- **修复**：
  - `server/app/api/wechat.py`：`_create_default_ledger` 补齐 16 个分类 + 3 个账户 + 5 个账户类型（与 `miniapp/src/db/schema.js` 种子数据完全对齐）
  - `server/tests/test_phase6b.py`：新增断言验证新微信用户默认账本下分类数和账户数均 > 0
  - `miniapp/src/store/ledger.js`：`reloadFromDb` 末尾新增 `_healEmptyShellLedger` 幂等自愈——活跃账本有效分类数为 0 时自动补齐默认分类，有效账户数为 0 时自动补齐默认账户（已有数据时不复生，避免用户删掉的反复复活）

### 问题 2：`<page-container>` 多实例报错依然出现
- **根因**：`pages/index/index.vue` 中 `<page-container :show="hasOpenModal">` 是**常驻节点**（无 `v-if`），微信框架在 `show` 从 `false` 变 `true` 时创建实例、变 `false` 时销毁实例；快速开/关弹窗时短时间内反复创建/销毁触发 "Only one instance can exist"
- **修复**：改为 `<page-container v-if="hasOpenModal">`，只在有弹窗打开时才渲染节点，彻底避免实例反复创建/销毁

### 问题 3：「更换头像」按钮竖排叠在头像正中央遮挡头像
- **修复**（`profile-modal.vue`）：
  - 整块圆形头像改为 `<button open-type="chooseAvatar">`（清除微信 button 默认样式：`padding/margin/border/background/line-height` 全清，`::after { border: none }`）
  - 去掉盖在中央的蓝色竖条，改为右下角 24px 圆形相机角标（`position: absolute; bottom: 0; right: 0`），不遮挡头像主体
  - 头像下方放一行横向 `white-space: nowrap` 提示「点击头像更换」

### 问题 4：昵称输入框加固
- **修复**（`profile-modal.vue`）：
  - `<input type="nickname">` 补上完整外观：圆角 + `--xzb-bg-subtle` 浅灰底 + `--xzb-border` 细边框 + `min-height: 44px` + 足够内边距 + `placeholder="点击输入或选用微信昵称"`
  - 同时监听 `@input`、`@blur`、`@change` 三事件从 `e.detail.value` 同步值（兼容真机微信昵称快捷填充只触发 blur/change 的情况）
  - 昵称区用 `<form @submit>` 包裹，保存按钮改 `type="submit"`，`onNickFormSubmit` 兜底读取 `e.detail.value.nickname`
  - 编译产物 `profile-modal.wxml` 中 `type="nickname"` 属性完整保留已确认

### 验收
- **需重新部署服务器 Docker**（`server/requirements.txt` 已有 `python-multipart`，本轮后端改动在 `wechat.py` 初始化逻辑 + 测试断言）
- `pnpm lint` exit 0（0 error / 38 warning）；`pnpm build:mp-weixin` exit 0
- 主包 **934 KB（956 602 字节）** < 1800 KB；分包 16.3 KB < 2048 KB
- 全仓动态 `import(` = 0；`<page-container>` 编译产物 = 1 处
- `git diff backup-before-mp-weixin -- client/ admin/` = 0 行

---

## 2026-12-10 · Phase 6B 真机修复：动态 import 改静态 + 融合弹窗幂等守卫
对应 commit：（本条）

> 微信开发者工具实测 2 个报错的修复；仅改 `miniapp/`，`client/` `server/` `admin/` 零改动。

### 问题 1：`TypeError: "../services/syncEngine.js".then is not a function`
- **根因**：`merge-ledger-modal.vue` 使用动态 `import('../services/syncEngine.js')`，微信小程序不支持动态 `import()`，uni-app/Vite 将其编译为字符串字面量调用 `.then`，运行时报错
- **修复**：
  - `merge-ledger-modal.vue`：2 处动态 `import()` 改为顶部静态 `import { resolveMergeAsMerge, resolveMergeAsSeparate }`
  - 全仓搜索确认：`miniapp/src/` 动态 `import(` 剩余 **0 处**
  - `syncEngine.js`：新增融合弹窗幂等守卫——`_pendingMerge` 已非空时（弹窗已打开/处理中）跳过重复触发，避免 `runSync` 多次调用导致 `[sync] 触发融合弹窗` 连续打印

### 问题 2：`<page-container>: Only one instance can exist`
- **核查结果**：当前源码中 `<page-container>` 仅出现在 `pages/index/index.vue` 行 222（主壳唯一实例）；`mine/index.vue` 上一轮已删除内部 `<page-container>`；编译产物全仓 `*.wxml` 中 `page-container` 仅 1 处（`pages/index/index.wxml`）
- **结论**：上一轮修复已彻底解决，本轮无需额外改动

### 验收
- `pnpm lint` exit 0（0 error / 38 warning）；`pnpm build:mp-weixin` exit 0
- 主包 **933 KB（955 209 字节）** < 1800 KB；分包 16.3 KB < 2048 KB
- 全仓动态 `import(` = 0；`<page-container>` 编译产物 = 1 处
- `git diff backup-before-mp-weixin -- client/ admin/` = 0 行

---

## 2026-12-10 · Phase 6B 线上修复：python-multipart 依赖 + page-container 多实例修复
对应 commit：（本条）

> 线上 Docker 启动崩溃（`RuntimeError: Form data requires "python-multipart" to be installed`）和微信开发者工具渲染层报错（`<page-container>: Only one instance can exist`）两个问题的修复。

### 修复 1：后端缺 python-multipart
- `server/requirements.txt` 补充 `python-multipart>=0.0.6`（FastAPI `UploadFile` / `Form` 字段必需依赖）
- `server/tests/test_phase6b.py` 23 项全过确认

### 修复 2：小程序 `<page-container>` 多实例
- **根因**：`mine/index.vue` 内渲染了一个 `<page-container>`（用于 profile-modal 遮罩），而主壳 `pages/index/index.vue` 也有一个，`MinePage` 是主壳子组件，两者同时渲染 → 同一页面树下 2 个实例
- **修复**：
  - `mine/index.vue`：删除内部 `<page-container>` 和 `pf-backdrop` 节点，改为 emit `open-profile-modal` 事件
  - `pages/index/index.vue`：新增 `showProfileModal` 状态，把 `ProfileModal` 渲染提升到主壳（复用主壳唯一的 `<page-container>`），`hasOpenModal` / `closeTopModal` 同步更新
  - 编译产物 `pages/index/index.wxml` 中 `page-container` 出现次数 = **1**（符合微信小程序限制）

### 验收
- `pnpm lint` exit 0（0 error / 38 warning）；`pnpm build:mp-weixin` exit 0
- 主包 933 KB（955 335 字节）< 1800 KB；分包 16.3 KB < 2048 KB
- `git diff backup-before-mp-weixin -- client/ admin/` = 0 行

---

## 2026-12-10 · Phase 6B：微信一键登录 + 双端账号互通 + 官方头像昵称组件
对应 commit：（本条）

> `server/` + `miniapp/` 联合改造；`client/` `admin/` 零污染（`git diff backup-before-mp-weixin -- client/ admin/` 均为 0 行）。
> 后端 23 项自动化测试全过（Mock 微信 `jscode2session`）；小程序 `pnpm lint` 0 error、`pnpm build:mp-weixin` 0 error。

### 后端（`server/`）

**SQLite 幂等迁移**（`app/db/database.py` + `app/models/user.py`）
- `users` 表补列：`wechat_openid TEXT`、`wechat_unionid TEXT`、`nickname TEXT`、`avatar_url TEXT`
- 部分唯一索引：`CREATE UNIQUE INDEX IF NOT EXISTS ix_users_wechat_openid_unique ON users (wechat_openid) WHERE wechat_openid IS NOT NULL`
- `UserOut` 新增 `nickname` / `avatar_url` / `wechat_bound: bool`（不暴露原始 openid）

**新路由**（`app/api/wechat.py`，前缀 `/api/auth`，零 Nginx 改动）

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| POST | `/api/auth/wechat-login` | 无 | `uni.login` code → jscode2session → 查/建用户 → JWT |
| POST | `/api/auth/wechat-bind` | Bearer | 已登录网页账号绑定当前微信 |
| POST | `/api/auth/wechat-bind-existing` | Bearer | 微信账号绑定已有网页账号（防丢数据守卫） |
| POST | `/api/auth/avatar` | Bearer | multipart 头像上传（≤2 MB，魔数校验） |
| GET | `/api/auth/avatars/{filename}` | 无 | 头像读取（路径穿越防护） |
| PUT | `/api/auth/profile` | Bearer | 更新 `nickname`（1-30 字）/ `avatar_url`（站内路径） |

**环境变量**（`server/.env.example`）
- `WECHAT_APPID=` / `WECHAT_APPSECRET=`（未配置时微信接口返回 503 中文报错，后端正常启动）
- `AVATAR_UPLOAD_DIR=`（默认 `server/avatars/`）

**新增依赖**：`bcrypt>=4.0`、`pytest>=8.0`、`pytest-asyncio>=0.23`（测试）

**自动化测试**（`server/tests/test_phase6b.py`，23 项全过）
- 幂等迁移（列 + 索引）×2
- `wechat-login`：新用户 / 老用户 / 503 未配置 / 40029 / 45011 ×5
- `wechat-bind`：正常 / 冲突 409 / 503 ×3
- `wechat-bind-existing`：正常迁移 / 错密码 401 / 冲突 409 / 非空云端防覆盖 409 ×4
- `avatar`：上传读取 / 路径穿越 / 文件过大 / 格式不允许 ×4
- `profile`：更新昵称 / 超长 422 / 非法 avatar_url ×3
- H5 回归：注册登录 me / 重复注册 409 ×2

### 小程序（`miniapp/`）

**API 扩展**（`src/api/auth.js`）
- `wechatLogin(code)` / `wechatBind(code)` / `wechatBindExisting(payload)`
- `uploadAvatar(filePath)`（`uni.uploadFile` 带鉴权 Header）
- `resolveAvatarUrl(url)`（站内相对路径拼 BaseURL）
- `updateProfile(payload)`

**Auth Store 扩展**（`src/store/auth.js`）
- `auth.wechatLogin()`：`uni.login` → `wechat-login`，成功后与账号密码登录态完全一致
- `auth.wechatBind()` / `auth.wechatBindExisting()` / `auth.uploadAvatar()` / `auth.updateProfile()`
- 新 getters：`displayName` / `wechatBound` / `avatarSrc`（完整 URL，直接用于 `<image src>`)

**登录弹窗升级**（`src/components/auth-modal.vue`）
- 首屏「微信一键登录」主按钮（`#07C160` 绿色，微信品牌色）
- 下方「或账号密码登录」分隔线 + 原登录/注册 Tab
- 503 / 网络失败 → 友好中文提示引导账号密码登录或继续离线记账
- 已登录卡展示圆形头像（失败回退首字母）、昵称、微信绑定状态标签
- 登录/注册成功自动触发 `runSync`（拉云端账本）

**新建个人资料弹窗**（`src/components/profile-modal.vue`）
- 官方头像组件：`<button open-type="chooseAvatar" @chooseavatar>` → `uploadAvatar` 上传持久化
- 官方昵称组件：`<input type="nickname">` 同时监听 `@blur` + `@input`（真机自动回填）
- 「保存资料」调 `PUT /api/auth/profile` 并更新 Store
- 双端互通入口：
  - 未绑定微信：「绑定当前微信」按钮（`uni.login` + `wechatBind`）
  - 已绑定微信 + 空壳账号：「绑定已有网页端账号」折叠表单（`wechatBindExisting`，成功后切换 Token + 重新触发 `runSync` 拉取原网页端全部数据）
- 外层 `<page-container>` 保持返回键拦截体验一致

**「我的」页升级**（`src/pages/mine/index.vue`）
- 已登录卡片：圆形头像（`<image>` 或首字母回退）、昵称、微信绑定状态标签
- 点击账号卡片打开 `profile-modal.vue`

### 红线核对
- 主包 **933 KB（955 692 字节，与 6A 基线完全一致）< 1800 KB**；分包 `pages-tools` **16.3 KB（16 710 字节）< 2048 KB**
  - 注：此前报告中 1147 KB 为 `du -sk` 磁盘占用（含 inode/block 对齐），非文件实际字节；精确计算（`wc -c`）6A 与 6B 均为 955 692 字节
- `git diff backup-before-mp-weixin -- client/ admin/` = 0 行
- 无 `import.meta.env`；无 `:root`；无裸 Node `require`
- 新增 20 个 `--xzb-*` 变量 100% 在 `App.vue` 两套主题均有定义

### 线上容器需补充的环境变量
```
# 微信公众平台 → 开发管理 → 开发设置
WECHAT_APPID=wx_xxxx
WECHAT_APPSECRET=xxxx
# 头像持久化目录（Docker 建议挂载卷）
AVATAR_UPLOAD_DIR=/app/data/avatars
```


## 2026-12-07 · Phase 6A 语义色隔离：新增 `--xzb-expense-text` / `--xzb-income-text` 根治收支语义色与渐变卡前景混用
对应 commit：（本条）

> 6b8f3c7 交付报告隐患根治：`minimalist` 下 `--xzb-expense-card-text` = `#FFFFFF`（专供渐变卡前景），但白底「本月结余」负值误用它 → 负结余时白底白字隐身。本条引入白底专用收支语义色并全仓隔离。仍在 `miniapp/` 内，`client/` `server/` `admin/` 零污染。

### 变量语义隔离
- `App.vue` 两套主题各新增：
- `--xzb-expense-text`（纯白 `#EF4444` / 简约 `#E5484D`）— 白底 / 浅灰底 专用支出语义文字（高对比深色系）。
- `--xzb-income-text`（纯白 `#10B981` / 简约 `#16A36D`）— 白底 / 浅灰底 专用收入语义文字。
- `--xzb-expense-card-text` / `--xzb-income-card-text` 严格只允许用于渐变指标卡（`.expense-card` / `.income-card` 及带 `--xzb-expense-card-bg` / `--xzb-income-card-bg` 渐变的元素）内部（简约下 = `#FFFFFF` 白字）。`themes.js` `CSS_VAR_KEYS` 同步登记两个新变量。

### 全仓替换位置（白底 / 浅灰底 → `*-text`；渐变卡保留 `*-card-text`）
- `overview`：「本月结余」负值、`net-card-plain` 负值、`tx-day-net`、`tx-amount`（6 处）→ `*-text`；`.expense-card/.income-card` 大卡金额保留 `*-card-text`。
- `transactions`：`summary-value`、`tx-day-net`、`tx-amount` + 行 404（7 处）→ `*-text`。
- `reports`：`stat-value.expense/income`、`nw-stat-value.up/down`（4 处）→ `*-text`；`seg-item.is-expense/is-income.is-active`（渐变底）保留 `*-card-text`。
- `accounts`：`.acct-balance.negative`、`.detail-type/amount.income/expense`（5 处）→ `*-text`；`.form-del`（渐变底）保留。
- `budget`：`.budget-remain` / `.budget-remain.over`（2 处）→ `*-text`；`.budget-card-del`（渐变底）保留。
- `auth-modal`：`.am-req`（白底）→ `*-text`；`.am-error` / `.am-logout`（渐变底）保留。
- `bill-import-modal`：`.bi-sum-num`、`.bi-pv-amt`（4 处，白底）→ `*-text`；`.bi-err`（渐变底）保留。
- `conflict-modal`：`.cm-empty`（白底）→ `income-text`；`.cm-del-tag`（渐变底）保留。
- `index`（主壳）：`.sync-dot`、`.sync-pill.has-conflict` 边框、`.sync-conflict-badge`、`.sync-substatus.failed`（4 处，白底胶囊）→ `*-text`；`.account-info-btn`（渐变底）保留。
- `mine`：`.mine-card-value.sync-ok`、`.sync-dot-green`、`.sync-live`（3 处，白底）→ `income-text`；`.account-logout-btn` / `.conflict-entry`（渐变底）保留。
- `local-backup`：`.backup-btn-xlsx`、`.backup-import-btn.is-danger`（2 处，实心按钮背景误用 card-text）→ `*-text`。

### 验证
- 一次脚本核对：纯白 / 简约各 40 个 `--xzb-*` 变量，源码 35 个被引用变量 100% 双主题均定义（含新增 2 个）；剩余 17 处 `*-card-text` 引用逐条人工核对全部落在渐变底（`.expense-card/.income-card`、`seg-item.is-*-is-active`、`--xzb-expense-card-bg` 元素），无白底混用。
- `pnpm lint` exit 0（0 error / 38 warning）；`pnpm build:mp-weixin` exit 0。
- 主包 **913.5 KB < 1800 KB**、分包 `pages-tools` **16.3 KB < 2048 KB**；编译 `app.wxss` 含 `--xzb-expense-text` / `--xzb-income-text` 定义、0 处 `:root`。
- `git diff backup-before-mp-weixin -- client/` 仍 0 行（server/ admin/ 同 0 行）。

---


---

## 2026-12-07 · Phase 6A 对比度修复：minimalist 主题同色隐身 + 指标卡对齐 + 全仓按钮反白核对
对应 commit：（本条）

> 修复微信开发者工具实测 commit 8003f0f 在 `minimalist` 主题下暴露的「文字与背景同色隐身」；仍在 `miniapp/` 内，`client/` `server/` `admin/` 零污染。

### 问题 1：实心主按钮蓝底蓝字隐身
- 根因：`--xzb-primary-text` 被同时当作「浅蓝底上的蓝字」与「实心蓝底上的反白字」混用。`minimalist` 下 `--xzb-primary-text: #2D68FF`（深蓝）落在实心 `--xzb-primary`（#2D68FF）按钮上 = 蓝底蓝字，账户页「＋ 新建」、我的页「登录」等全仓实心主按钮文字全隐身。
- 修复：`App.vue` 两套主题 `--xzb-primary-text` 统一 → `#FFFFFF`（实心主色反白专用）；新增 `--xzb-primary-soft-text`（纯白 `#2563EB` / 简约 `#2D68FF`，浅蓝底 `--xzb-primary-bg` 上的蓝字专用）。全仓扫描：所有 `background: var(--xzb-primary)` 实心按钮/标签文字统一 `var(--xzb-primary-text, #FFFFFF)`（accounts、mine、add 确认键、reports、budget、transactions、8 个弹窗组件、pages-tools 分包页全覆盖）；所有浅蓝底 `--xzb-primary-bg` 文字改 `var(--xzb-primary-soft-text)`（「编辑」按钮、勾选框、合并弹窗标签等）。

### 问题 2：明细页「本月结余」白底白字隐身 + 2×2 对齐
- 根因：`overview` 普通白卡「本月结余」金额沿用 `.sum-value.income/expense` 规则取 `var(--xzb-income-card-text)`（minimalist 下 = 白字），落在白卡上 = 白底白字；「净资产」被挂 `net-card` 渐变类，与左侧白卡不对称。
- 修复：`overview` 模板「本月结余」改 `.sum-card.balance-card`、「净资产」改 `.sum-card.net-card-plain`；白底卡金额统一 `var(--xzb-text-primary)`（负值 `var(--xzb-expense-card-text, #EF4444)`），渐变卡文字仅作用于 `.sum-card.expense-card / .income-card`。2×2 视觉层级 = 顶行红/绿渐变卡（白字），第二行「本月结余 / 净资产」白底深字；通透蓝渐变净卡（`--xzb-net-card-bg`）专供 `pages/accounts` 顶部大号主卡。`pure-white` 下 4 卡均白底且文字清晰。

### 问题 3：我的页底部「主题外观」防遮挡
- 核查：「主题外观」卡片是 `.page-body` 末项，`.page-body` 底部留白 90px + 主壳 `pageHostStyle` 额外预留 `calc(68px + env(safe-area-inset-bottom))`（TabBar 高度 + iOS 安全区），滑到底部主题卡片完整露出、无裁切，无需改动。

### 全仓对比度排查脚本
- 一次脚本核对：纯白 / 简约各定义 38 个 `--xzb-*` 变量，源码 33 个被引用变量 **100% 在两套主题均有定义**（零拼写偏差 / 零未定义）；逐规则解析 background+color 同族冲突，确认「深蓝底 + 深蓝文字」「白底 + 白字」已清零（渐变卡白字、实心底白字均为可读组合）。编译 `app.wxss` 含 `page,.theme-pure-white` + `.theme-minimalist`（各 38 变量）、0 处 `:root`、`--xzb-primary-text: #FFFFFF` ×2。

### 验收
- `pnpm lint` exit 0（0 error / 38 warning）；`pnpm build:mp-weixin` exit 0。
- 主包 **913.5 KB < 1800 KB**、分包 `pages-tools` **16.3 KB < 2048 KB**；无裸 Node `require`。
- `git diff backup-before-mp-weixin -- client/` 仍 0 行（server/ admin/ 同 0 行）。

---


---

## 2026-12-07 · Phase 6A 真机修复：setNavigationBarColor frontColor / chartTokens undefined / WXSS 变量未生效
对应 commit：（本条）

> 修复微信小程序开发者工具实测 Phase 6A（26af75c）暴露的 3 个运行时与样式缺陷；仍在 `miniapp/` 内，`client/` `server/` `admin/` 零污染。

### 问题 1：`setNavigationBarColor:fail invalid frontColor "#111827"`
- 根因：`wx.setNavigationBarColor` 的 `frontColor` 只允许 `#000000` / `#ffffff`，旧 `themes.js` 两套主题 frontColor 误用 `#111827`。
- 修复：`themes.js` 两套浅色主题 `navBar.frontColor` → `#000000`；`store/theme.js` `applyNativeNavBar()` 新增 `normalizeFrontColor()` 白名单归一（非 `#ffffff` 一律 `#000000`），并对 `uni.setBackgroundColor` / `uni.setNavigationBarColor` 各加 `fail:()=>{}` + 独立 try/catch，自定义导航栏页 / 未就绪阶段不抛未捕获异常。

### 问题 2：`Cannot read property axisTextColor / expenseColor of undefined`
- 根因：`overview` / `reports` 写 `const tk = themeStore.chartTokens` 后用 `tk.value.X`。但 setup 型 Pinia store 上 `themeStore.chartTokens` 是**已自动解包的普通对象**，`tk.value` 为 `undefined` → 图表 computed 抛错、概览金额只剩 `¥`。
- 修复：两页 `tk` 改为 `computed(() => themeStore.chartTokens)`，`tk.value` 即 token 对象，全部 `tk.value.X` 调用点不变即恢复；`themes.js` 新增 `FALLBACK_CHART_TOKENS` 并加固 `getChartTokens(id)`（注册表 / chart 缺失仍返回完整 11 字段非空对象）。全仓无残留 `themeStore.chartTokens.value` 写法（add 页本就用 `themeStore.chartTokens.expenseColor` 正确解包）。

### 问题 3：小程序端 `--xzb-*` CSS 变量未生效（卡片无背景/边框/阴影、+ 按钮透明）
- 根因：`App.vue` 默认变量块写 `.theme-pure-white, :root`，但微信小程序无 HTML `:root`，编译后 `:root` 被丢弃 → 未挂 `.theme-*` 类的页面 `--xzb-*` 全为 undefined，`var(--xzb-*)` 回退 `initial`（透明）。
- 修复：选择器改 `page, .theme-pure-white`（`page` 为小程序文档根，变量向全树下级联），`.theme-minimalist` 保持独立块；`<style>` 无 scoped。FAB / TabBar / 指标卡关键 `var(--xzb-*)` 补内联 fallback（`#2563EB` / `#FFFFFF` / `#F7F8FA`），即便级联断裂也不透明。

### ESLint 实质缺陷
- 修 `conflict-modal.vue` `no-dupe-keys`（`FIELD_LABELS` 重复 `category_id`）；`echart-box.vue` 主题 watch 未用 `val` 告警（显式引用新值 + null 守卫）。其余 38 条 warning 均为历史 unused-var，无逻辑错误，不在本门禁。

### 验收
- `pnpm lint` exit 0（0 error / 38 warning，无 `no-dupe-keys` / 无 echart 未用参数）；`pnpm build:mp-weixin` exit 0。
- 主包 **913.1 KB < 1800 KB**、分包 `pages-tools` **16.3 KB < 2048 KB**；无裸 Node `require`。
- `var(--xzb-*)` 核对：源码 772 处引用 / 32 个独立变量名，100% 在 `App.vue` 定义；编译 `app.wxss` 含 `page,.theme-pure-white`（37 变量）+ `.theme-minimalist`（37 变量），全仓 0 处 `:root`。
- `git diff backup-before-mp-weixin -- client/` 仍 0 行（server/ admin/ 同 0 行）。

---


---

## 2026-12-07 · Phase 6A：可扩展多主题引擎（纯白大圆角 + 简约）+ ESLint no-undef 门禁

对应 commit：（本条）

> 仅在 `miniapp/` 内改造；`client/`、`server/`、`admin/` 零污染（`git diff backup-before-mp-weixin -- client/` 为空）。

### 主题注册表 + Store
- 新建 `src/theme/themes.js`：`THEMES` / `THEME_MAP` / `CSS_VAR_KEYS` / `getChartTokens(id)`，内置两套主题（`pure-white` 纯白大圆角默认、`minimalist` 现代轻渐变）。
- 每套含 `id` / `name` / `desc` / `previewColors`（3~4 预览色块）/ `navBar`（原生顶栏 frontColor + backgroundColor 供分包页同步）/ `chart` JS Token（`smooth`、`areaGradient`、`expenseColor`、`incomeColor`、`balanceColor`、`areaStartColor`、`areaEndColor`、`gridLineColor`、`axisTextColor`、`tooltipBg`、`tooltipText`）。新增风格只需往 `THEMES` 追加配置 + App.vue 加变量块，零页面改动。
- 新建 `src/store/theme.js`（Pinia `useThemeStore`）：经 `storage.js` 持久化键 `xzb_theme_id`（默认 `pure-white`，非法值自动回退），暴露 `themeId` / `currentTheme` / `themeClass` / `chartTokens` / `themes` / `setTheme(id)` + `applyNativeNavBar()`；切换实时生效，杀进程重进保持选中。

### 全局语义化 CSS 变量体系（`src/App.vue`）
- `.theme-pure-white` / `.theme-minimalist` 两套完整 `--xzb-*` 变量（基础层 / 品牌导航层 / 指标卡层 / 键盘输入层 + Phase 6B/6C 预留槽位 `--xzb-ai-banner-*`、`--xzb-bubble-*`、`--xzb-voice-btn-bg`），默认 `:root` 兜底 = pure-white。
- `minimalist`：`#F5F7FA` 浅灰画布 + 纯白 16px 大圆角卡 + 弥散阴影（`0 4px 16px rgba(15,23,42,0.04)` 无硬边框）+ 首页「本月支出」珊瑚红轻渐变（`#FF7A78→#F25C5C`）/「本月收入」薄荷绿轻渐变（`#47D4A1→#24B885`）/账户页「净资产」通透蓝渐变（`#4E8CFF→#2D68FF`）+ 图表平滑曲线 + 渐变面积 + 淡虚线网格 + 浅灰软质感圆角键盘 + `tabular-nums`。

### 全页面接入 + ECharts 联动
- 独立页根节点绑定 `:class="themeStore.themeClass"`：`pages/index`、`pages/add`、`pages-tools/local-backup`、`pages-tools/xlsx-import`；概览/报表/账户/我的/主壳/弹窗组件硬编码色值统一改 `var(--xzb-*)`（保留交互/安全区/贴底键盘/`<page-container>` 逻辑零回归）。
- `echart-box.vue` 新增 `themeTokens` prop：从 `themeStore.chartTokens` 生成折线 `smooth`、渐变面积填充、配色与网格；监听主题切换自动 `setOption` 重绘，保留 `renderMode: richText` 与触摸 Tooltip。
- 「我的」页新增「主题外观」区：预览色块卡片列出全部已注册主题，高亮当前项 + 说明「后续新增功能与页面将自动适配所选主题」，点击即时切换并持久化。

### 红线 3 清理 + ESLint no-undef 门禁
- 移除 `import.meta.env` 残留（`pages/index`、`services/syncEngine.js`），改 `globalThis` 注入开关（小程序禁用 `import.meta`）。
- `miniapp/` 装 ESLint + vue 解析器，`.eslintrc.json` 开启 `no-undef: error`，全局白名单 `wx` / `uni` / `getApp` / `getCurrentPages` / `globalThis` / `console` / `setTimeout` / `clearTimeout` / `crypto` / `TextDecoder` / `navigator` 等；新增 `lint` 脚本。`pnpm lint` 0 报错（exit 0，no-undef 全清；其余历史 code smell 降为 warning 不在本门禁内）。

### 双端验收
- `client/` `server/` `admin/`：`git diff backup-before-mp-weixin -- client/` 为 0 行（Web 端 100% 未受影响）。
- `miniapp/`：`pnpm lint` 与 `pnpm build:mp-weixin` 均 exit 0；主包 **912.5 KB < 1800 KB**、分包 `pages-tools` **16.3 KB < 2048 KB**；无裸 Node 内置模块 `require`；WXSS 无项目侧禁用选择器（`[data-c-h="true"]` 为 `@dcloudio/uni-cli-shared` 运行时 display-none 辅助类，非项目源码，框架注入）。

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
