# 小账本（多端同步个人/家庭记账软件）

本地优先（Local-First）的记账工具：未登录纯本地可用，登录后云端同步与备份；
小程序（微信）端支持一键登录、双端账号互通、官方头像昵称组件、AI 财务助理与语音记账。

## 目录结构

| 目录 | 说明 |
| --- | --- |
| `server/` | FastAPI + SQLAlchemy + SQLite 后端（登录/同步/微信/AI/ASR/管理端 API） |
| `miniapp/` | uni-app (Vue3) 微信小程序（主包 < 1800 KB） |
| `client/` | uni-app (Vue3 + Vite) H5/PC 客户端（**红线：Phase 6B 起零改动**） |
| `admin/` | Vue3 + Element Plus 管理端（**红线：零改动**） |
| `deploy/` | 宝塔 + Docker 部署手册、备份/恢复脚本 |
| `server/tests/` | 后端 pytest 自动化测试（59 项，Mock 微信/AI 不耗外网） |
| `verify.ps1` | 全量验收脚本（一条命令跑完所有门禁） |

## 核心设计铁律（SPEC.md）

- **Local-First**：所有读写先落本地，UI 立即响应；登录后云端仅作同步与备份。
- **显式冲突处理**：严禁 LWW 静默覆盖；发现版本冲突时拒绝写入，由客户端生成差异清单让用户逐条三选一。
- **余额铁律**：账户当前余额 = 期初余额 + 所有 `affects_account=true` 且未删除流水的变动和。
- **同步元字段**：所有业务表含 `version / base_version / updated_at / deleted_at / sync_status`。
- **权限隔离**：同步接口仅允许操作当前用户 `ledger_members` 中的账本（owner/editor/viewer）。

## 本地开发

### 后端

```bash
cd server
python -m venv .venv && .venv\Scripts\activate   # Windows
pip install -r requirements.txt
python -m uvicorn app.main:app --port 8096 --reload
```

### 小程序（微信）

```bash
cd miniapp
pnpm install
pnpm dev:mp-weixin      # 开发：微信开发者工具导入 miniapp/dist/dev/mp-weixin
pnpm build:mp-weixin    # 构建：导入 miniapp/dist/build/mp-weixin
```

### H5 客户端 / 管理端（仅维护基线，Phase 6B 起禁止改动）

```bash
cd client && pnpm install && pnpm dev
cd admin && pnpm install && pnpm dev
```

## 测试与验收

### 一条命令全量验收（推荐）

```powershell
powershell -ExecutionPolicy Bypass -File .\verify.ps1
```

门禁内容：后端 pytest 全量 → 小程序 lint（0 error）→ 小程序编译 → 主包 < 1800 KB / 分包 < 2048 KB → `client/`、`admin/` 相对 `backup-before-mp-weixin` 零改动。

### 单独跑

```bash
python -m pytest server/tests -q          # 后端 59 项（含同步协议/权限隔离/微信/AI 全 Mock）
cd miniapp && pnpm lint && pnpm build:mp-weixin
```

## 生产部署（摘要）

详见 `deploy/DEPLOY_BT.md`（宝塔 + Docker）。

必需环境变量（`server/.env`，`.env` 不入库）：

| 变量 | 说明 |
| --- | --- |
| `ENV` | `production`（强制校验密钥强度） |
| `SECRET_KEY` | JWT 签名密钥，`python -c "import secrets; print(secrets.token_hex(32))"` 生成 |
| `DATABASE_URL` | Docker 用 `sqlite:////app/data/prod.db` |
| `CORS_ORIGINS` | 域名白名单，逗号分隔 |
| `WECHAT_APPID` / `WECHAT_APPSECRET` | 微信一键登录（不配则后端正常启动，微信接口返回 503） |
| `AVATAR_UPLOAD_DIR` | 头像目录，生产必须 `/app/data/avatars`（挂载卷内） |
| `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` | AI 财务助理（不配则 AI 接口返回 503） |
| `ASR_*` | 语音识别引擎（local_sensevoice / api / disabled） |

部署后 `curl https://<域名>/api/health` 可一眼确认：`wechat_configured` / `ai_configured` 是否已配齐。

备份：宝塔计划任务每日 03:00 跑 `deploy/backup_db.sh`（保留 14 天）；恢复用 `deploy/restore_db.sh`（自动先备份当前库）。

## 版本历史

见 `CHANGELOG.md`。当前主线：Phase 1 本地闭环 → 2 后端账号 → 3A 增量同步+显式冲突 → 3B 管理端 → 4A 生产加固 → 4B 双端账本合并 → 5A/5B 小程序编译适配 → 6A 多主题 → 6B 微信登录互通 → 6C AI 财务助理+ASR → 6D ASR 修复+主题云同步+界面精修。
