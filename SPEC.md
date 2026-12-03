# 小账本（多端同步个人/家庭记账软件）项目规范

## 1. 项目目录结构
- `client/`：uni-app (Vue 3 + Vite) 多端客户端，支持 H5 / PC 宽屏 / App。
- `server/`：（Phase 2 创建）FastAPI + PostgreSQL 后端。
- `admin/`：（Phase 2 创建）Vue 3 + Element Plus 管理端。

## 2. 核心设计原则（不可违背）
1. **Local-First（本地优先）**：无论是否登录，所有读写操作必须先落本地数据库，UI 立即响应。未登录纯本地使用；登录后云端仅作同步和备份。
2. **显式冲突处理（不做 LWW 自动覆盖）**：同步发现冲突时，生成差异清单由用户逐条选择「用我的 / 用云端的 / 两边都留」。
3. **UI 风格**：浅色极简风（参考设计稿），白底 + 浅灰左侧导航栏 + 克制蓝色主色调，禁止暗黑模式。
4. **响应式布局**：宽屏（PC/平板）显示左侧固定导航栏；窄屏（手机）自动切换为底部 TabBar。

## 3. 核心数据表设计（本地 SQLite / IndexedDB 通用结构）
所有表主键均使用 UUID 字符串，所有业务表必须包含同步元字段：`version` (INT), `base_version` (INT), `updated_at` (BIGINT), `deleted_at` (BIGINT, 可空), `sync_status` ('synced'|'dirty'|'conflict')。

- `ledgers`（账本表）：id, name, icon, is_default, ...同步字段
- `accounts`（账户/资产表）：id, ledger_id, name, type(现金/银行卡/支付宝/微信/信用卡), initial_balance(期初余额), ...同步字段
- `categories`（分类表）：id, ledger_id, name, type('expense'|'income'), icon, color, sort_order, ...同步字段
- `transactions`（流水表）：id, ledger_id, account_id, category_id, type('expense'|'income'|'transfer'), amount(分或小数), `affects_account`(BOOLEAN，true=同步扣减账户余额，false=不同步仅补录), note, occurred_at, ...同步字段
- `budgets`（预算表）：id, ledger_id, category_id(可空，空为总预算), amount, period_month('YYYY-MM'), ...同步字段

**账户余额铁律**：账户当前余额 = `initial_balance` + 该账户下所有 `affects_account = true` 且 `deleted_at IS NULL` 的流水变动总和。

## 4. Phase 1（当前阶段）交付范围
仅开发 `client/` 本地离线闭环，暂不写后端和登录同步：
1. 搭建跨端本地存储层 `client/src/db/`（H5 端先用 IndexedDB/localStorage 封装异步 CRUD 接口，预留 App 端 `plus.sqlite` 切换口，并内置默认账本、默认分类和默认账户的初始化种子数据）。
2. 完成 6 个核心页面及响应式侧边栏/底栏框架：
   - **概览**：本月支出、本月收入、结余、净资产卡片；分类占比图；收支趋势图；预算进度条；最近流水。
   - **流水**：按时间/类型/分类/账户筛选 + 关键词搜索 + 列表展示与编辑删除。
   - **预算**：新建/编辑月度总预算和分类预算，展示已用/剩余进度条。
   - **报表**：按月/年统计收支总览与分类排行。
   - **账户**：填写/编辑资产账户（期初余额、当前余额），查看单账户流水。
   - **记一笔**：选择支出/收入、金额、分类、账户、日期备注，以及核心开关「同步到账户余额（默认开启，关闭则仅补录不扣钱）」。
3. 顶部或侧边栏支持「切换账本」与「分类管理」入口。

## 5. 响应式与 UI/UX 细则（电脑端优化 + 手机端专属规范）

### 5.1 响应式断点
- 宽度 **>= 768px**：走 PC 宽屏布局（左侧固定导航栏）。
- 宽度 **< 768px**：走手机端布局（底部 TabBar + 中央 CTA）。

### 5.2 视觉规范（浅色极简，禁止暗黑模式）
| 元素 | 取值 |
|---|---|
| 页面底色 | #F7F8FA |
| 卡片底色 | #FFFFFF |
| 卡片边框 | 1px solid #EAEDF2 |
| 主色（品牌 / 选中 / 按钮） | #2563EB |
| 收入 / 正数 | #10B981 |
| 支出 / 负数 | 柔和红（如 #EF4444，克制使用） |
| 主文字 | #111827 |
| 次级文字 | #6B7280 |
| 辅助 / 占位 | #9CA3AF |
| 圆角 | 卡片 12–16px，按钮 8–10px |
| 阴影 | 卡片 0 1px 2px rgba(17,24,39,0.04)，克制 |

**金额数字**：所有金额展示（卡片、列表、图表、报表、计算器）**强制使用 tabular-nums 等宽数字**（CSS `font-variant-numeric: tabular-nums`），避免数字宽度跳动。

### 5.3 PC 端布局（>= 768px）
- **左侧 220px 固定导航栏**（白色底 + 右边框 #EAEDF2）：
  - 顶部：品牌区 + **账本切换下拉框**（当前账本名 ▾，点击弹出资本列表选择）。
  - 中部：5 个主菜单，自上而下：**概览、流水、预算、报表、账户**；选中态 = 浅蓝底 #EFF6FF + 图标/文字 #2563EB。
  - 底部：**同步状态胶囊**（Phase 1 显示"本地模式 / 未同步"，预留差异红点位：有 conflict 时右侧显示红点 + 数字）+ **分类管理入口**（⚙ 图标 + 文字）。
- **「+ 记一笔」**：不在导航栏常驻，改为**右上角悬浮按钮**，点击呼出**右侧 420px 宽全局抽屉（Drawer）**；抽屉从右滑入，半透明遮罩，**不打断当前页面浏览**（页面内容保持可见、可滚到抽屉后）。

### 5.4 手机端布局（< 768px）
- **底部 TabBar**：4 个常规 Tab + 中央圆形高亮「+」按钮，顺序：
  1. **明细** — 合并「月度汇总头卡」（本月收入/支出/结余）+ 按日分组流水列表；
  2. **报表** — 内含**报表 / 预算双 Tab**（页内切换，非两个底部 Tab）；
  3. **+ 记一笔** — 中央凸起圆形 FAB，点击打开全屏记一笔页；
  4. **账户** — 资产账户列表；
  5. **我的** — 含**账本切换、分类管理、同步状态、备份**四个入口。
- **「记一笔」交互**（手机端专属）：
  - 顶部：**收支类型切换**（支出 / 收入 分段控件）+ **同步余额开关**（Switch，默认开启）；
  - 中部：**4 列分类图标网格**（每行 4 个，选中高亮）；
  - 底部：**工具条**（账户 / 日期 / 备注 三个入口 + 金额展示）+ **内置自定义计算器数字键盘**（非系统 input，0-9 . 删除 清空 确认）；
  - 开关关闭时，工具条下方显示提示文案：**"仅补录历史流水，不增减账户余额"**。

### 5.5 记账表单「同步到账户余额」开关
- **默认开启**（对应 transactions.`affects_account` = true）。
- 关闭时（`affects_account` = false）：仅补录历史流水，**不增减账户余额**（不参与账户余额铁律计算）。
- 关闭状态下，表单内必须展示提示文案："仅补录历史流水，不增减账户余额"。


## 6. Phase 2：后端与账号体系

### 6.1 工程结构（server/）
```
server/
├── app/
│   ├── main.py            # FastAPI 入口 + CORS + 路由挂载
│   ├── core/
│   │   ├── config.py      # 环境变量读取（DATABASE_URL / JWT 密钥 / 过期时长）
│   │   └── security.py    # 密码哈希（bcrypt）+ JWT 签发/校验
│   ├── db/
│   │   └── database.py    # SQLAlchemy 2.0 engine/session（SQLite WAL + PG 兼容）
│   ├── models/            # SQLAlchemy 模型（业务表 + 同步元字段）
│   ├── schemas/           # Pydantic 请求/响应模型
│   └── api/
│       ├── auth.py        # /api/auth/* 路由
│       └── health.py      # /api/health
├── requirements.txt
├── .env.example
└── smoke_test.py          # 自动化冒烟脚本
```

### 6.2 数据库
- 本地开发：`sqlite:///./dev.db`（WAL 模式，免安装）
- 生产：PostgreSQL（DATABASE_URL 切换，SQLAlchemy 2.0 标准类型，不写死 SQLite 语法）
- 连接串从 `.env` 的 `DATABASE_URL` 读取

### 6.3 云端数据表（SQLAlchemy 2.0）
所有业务表统一同步元字段：`version` (INT, 默认 1)、`updated_at` (BIGINT 毫秒)、`deleted_at` (BIGINT, 可空)、`updated_by` (UUID, 可空)。

| 表 | 关键字段 |
|---|---|
| users | id, username(UNIQUE,可空), email(UNIQUE,可空), phone(UNIQUE,可空), password_hash, is_active, is_admin, created_at, updated_at |
| ledgers | id, name, icon, is_default + 同步元字段 |
| ledger_members | ledger_id, user_id, role(owner/editor/viewer) |
| accounts | id, ledger_id, name, type, initial_balance + 同步元字段 |
| categories | id, ledger_id, name, type(expense/income), icon, color, sort_order + 同步元字段 |
| transactions | id, ledger_id, account_id, target_account_id(可空), category_id, type(expense/income/transfer), amount, affects_account(BOOLEAN), note, occurred_at + 同步元字段 |
| budgets | id, ledger_id, category_id(可空=总预算), amount, period_month + 同步元字段 |
| account_types | id, ledger_id, name, icon + 同步元字段（同步客户端自定义账户类型） |

### 6.4 认证接口
- 密码：bcrypt 哈希存储
- JWT：Access 2h + Refresh 30d
- `POST /api/auth/register`：username(可选) + email(可选) + password(必填≥6位)，**username 和 email 至少填一个**，唯一性校验，创建后自动返回 Token
- `POST /api/auth/login`：account(用户名或邮箱) + password → Access + Refresh + 用户信息
- `POST /api/auth/refresh`：Refresh Token → 新 Access Token
- `GET /api/auth/me`：Bearer Token → 当前用户
- `GET /api/health`：`{"status":"ok"}`

### 6.5 本地备份与同步（客户端已实现）
- 客户端「我的 → 数据备份」：导出 JSON（5 表全量）/ 导入恢复
- Phase 2 登录后：云端同步 + 冲突显式处理（SPEC 第 2 节原则 2）

## 7. Phase 3A：增量同步协议与显式冲突检测（server/）

### 7.1 同步范围与权限隔离
- 覆盖 6 张业务表：`ledgers`、`accounts`、`categories`、`transactions`、`budgets`、`account_types`。
- 所有同步接口（`/api/sync/*`）必须校验 Bearer Token。
- **权限隔离**：仅允许同步当前用户在 `ledger_members` 中存在权限的账本（owner / editor / viewer）。
  - 新建账本时自动将该用户写入 `ledger_members` 且 `role='owner'`。
  - 带 `ledger_id` 的表（accounts / categories / transactions / budgets / account_types）在写入前校验该账本在用户授权集合内，否则 403。

### 7.2 核心铁律（不可违背）
**严禁使用 LWW（最后写入覆盖）静默覆盖冲突数据。** 发现版本冲突时，后端必须**拒绝写入**，
并将云端当前完整快照返回给客户端，由客户端生成差异清单让用户逐条三选一（用我的 / 用云端的 / 两边都留）。

### 7.3 推送接口 `POST /api/sync/push`
- 请求体：按表分组的变更列表 `changes: { <table>: [record, ...] }`。
- 每条记录携带：`id`（主键）、业务字段、`deleted_at`（软删除时间戳，可空）、`base_version`（客户端上次同步时该记录的云端版本；新建记录传 `0`）。
- **逐条校验逻辑**：
  - **云端不存在该 id**：校验通过后插入云端，`version=1`、`updated_by=当前用户`、`updated_at=当前服务器毫秒时间戳`；若为新建账本，自动在 `ledger_members` 插入 owner 记录。
  - **云端已存在且 `cloud.version === client.base_version`**：无冲突，更新云端字段（含软删除 `deleted_at`），`cloud.version += 1`，`updated_at` 更新。
  - **云端已存在且 `cloud.version !== client.base_version`**：**判定为冲突，拒绝覆盖云端**，将该条写入响应 `conflicts[]`，含 `table`、`id`、`client_record`、`cloud_record`（云端完整快照，含最新 `version` 与 `deleted_at`）。
- **响应**：`accepted[]`（每条含 `table`、`id`、`new_version`、`updated_at`）、`conflicts[]`、`server_time`（当前服务器毫秒时间戳）。

### 7.4 拉取接口 `GET /api/sync/pull?since=<cursor>`
- `since` 为客户端上次同步的服务器毫秒时间戳（首次拉取传 `0`）。
- 返回该用户有权限的所有业务表中 `updated_at > since` 的全部记录（**必须包含 `deleted_at` 不为空的软删除记录**，使客户端能感知另一端的删除操作），以及最新 `server_time` 作为下一次游标。
- **响应**：`records: { <table>: [snapshot, ...] }`、`server_time`。

### 7.5 冲突处理闭环（客户端，Phase 3B）
- 收到 `conflicts[]` 时，客户端对每条生成差异（字段级 diff），让用户逐条选择「用我的 / 用云端的 / 两边都留」。
- 用户选定后，客户端按结果重新 push：「用我的」则以当前云端 version 为 base_version 重推；「用云端的」则直接采纳 cloud_record 并本地覆盖；「两边都留」则另存新记录（新 UUID）并建立关联。
- 任何情况下**不得**在未经用户确认前用 LWW 覆盖云端。
