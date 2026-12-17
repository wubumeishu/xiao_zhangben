# 小账本 · 宝塔面板 + Docker 部署手册

## 架构

```
浏览器 ──HTTPS──▶ 宿主机 Nginx（宝塔）
                    ├── /          → /www/wwwroot/<site>/client/   (H5 静态)
                    ├── /admin/    → /www/wwwroot/<site>/admin/    (管理端静态)
                    └── /api/     → 127.0.0.1:8096 (反代)
                                      └── Docker 容器 xzb-server (FastAPI + SQLite)
```

## 前置条件
- 服务器已装宝塔面板
- 已安装 Docker + Docker Compose（`curl -fsSL https://get.docker.com | sh`）
- 域名 `ledger.aiyuechuan.cn` 的 DNS A 记录已指向服务器 IP

## 第 1 步：DNS 解析
在域名服务商处添加 A 记录：
- `ledger.aiyuechuan.cn` → 服务器 IP
- （可选）`admin.ledger.aiyuechuan.cn` 不需要，管理端走 `/admin/` 路径

## 第 2 步：拉取代码 & 生成强密钥
```bash
cd /www/wwwroot
git clone https://github.com/wubumeishu/xiao_zhangben.git ledger
cd ledger

# 生成 64 位十六进制强随机密钥（至少 32 字符）
python3 -c "import secrets; print(secrets.token_hex(32))"
```
把输出记下来，下一步写进 `.env`。

## 第 3 步：创建 `.env` & 启动 Docker 后端
```bash
cd /www/wwwroot/ledger
cp server/.env.example server/.env
# 编辑 server/.env，填入：
#   ENV=production
#   SECRET_KEY=<上一步生成的 64 位 hex>
#   DATABASE_URL=sqlite:////app/data/prod.db
#   CORS_ORIGINS=https://ledger.aiyuechuan.cn
#
# （按需追加，未配置时后端正常启动，对应接口返回 503 中文报错）
#   WECHAT_APPID=<微信公众平台 AppID>        # 小程序微信一键登录
#   WECHAT_APPSECRET=<微信公众平台 AppSecret>
#   AVATAR_UPLOAD_DIR=/app/data/avatars      # 头像持久化目录（默认 server/avatars，容器重建会丢）
#   AI_API_KEY=<模型 API Key>                # AI 财务助理
#   AI_BASE_URL=https://apihub.agnes-ai.com/v1
#   AI_MODEL=agnes-3.0-flash
#
# 部署完成后可用 curl https://ledger.aiyuechuan.cn/api/health 一眼确认：
# 返回 wechat_configured / ai_configured 为 true 即对应能力已配齐。
#
# 头像目录注意：.env 不配置 AVATAR_UPLOAD_DIR 时头像落在容器内 server/avatars，
# 容器重建会丢失。生产必须显式配置为挂载卷内路径 /app/data/avatars。

docker compose up -d --build
docker compose logs -f server   # 看到 "service ready" 即成功
```

## 第 4 步：创建管理员账号
```bash
cd /www/wwwroot/ledger/server
# 设置环境变量后执行（用 Docker 容器内的 Python）
docker exec -e SECRET_KEY=<你的密钥> -e DATABASE_URL=sqlite:////app/data/prod.db xzb-server \
  python -m app.create_admin
# 按提示设置用户名和强密码（至少 12 位）
```

## 第 5 步：构建前端
```bash
# 客户端 H5
cd /www/wwwroot/ledger/client
pnpm install
pnpm build:h5
# 产物在 client/dist/，上传到服务器 /www/wwwroot/<site>/client/

# 管理端
cd /www/wwwroot/ledger/admin
pnpm install
pnpm build
# 产物在 admin/dist/，上传到服务器 /www/wwwroot/<site>/admin/
```

## 第 6 步：宝塔建站
1. 宝塔面板 → 网站 → 添加站点
2. 域名 `ledger.aiyuechuan.cn`，PHP 版本选「纯静态」
3. 站点路径 `/www/wwwroot/ledger.aiyuechuan.cn/`
4. 申请 Let's Encrypt SSL 证书（宝塔 → 网站 → SSL）
5. 打开「配置文件」，把 `deploy/bt-nginx.conf` 的内容粘贴到 `server {}` 块内
6. 保存，重载 Nginx

## 第 7 步：配置定时备份
宝塔 → 计划任务 → 添加任务：
- 类型：Shell 脚本
- 周期：每天 03:00
- 命令：`cd /www/wwwroot/ledger && bash deploy/backup_db.sh`

**恢复演练（强烈建议上线前做一次）**：
1. 手动跑一次备份：`bash deploy/backup_db.sh`，确认 `./backups/` 下有 `.db.gz`；
2. 在测试环境恢复演练：`bash deploy/restore_db.sh ./backups/prod_<时间戳>.db.gz`；
3. 恢复脚本会先自动把当前库备份为 `pre_restore_<时间戳>.db.gz`（安全网），
   再通过 SQLite 在线 backup API 替换主库（WAL 安全，不直接覆盖文件）；
4. 恢复后自动校验表数量 + `/api/health`。

生产真要恢复时：**先停服**（`docker compose stop`）→ 执行 restore_db.sh → `docker compose start`，
并立即抽查几个用户的数据完整性。

## 第 8 步：上线验收清单
- [ ] `https://ledger.aiyuechuan.cn/api/health` 返回 `{"status":"ok"}`
- [ ] `/api/health` 中 `wechat_configured` / `ai_configured` 符合预期（配了微信/AI 应为 true）
- [ ] 小程序微信一键登录可用；头像目录已配置为挂载卷路径
- [ ] 浏览器打开 `https://ledger.aiyuechuan.cn/` 客户端首页正常
- [ ] 浏览器打开 `https://ledger.aiyuechuan.cn/admin/` 管理端登录页正常
- [ ] 管理端登录 → 总览图表（趋势 + 环形）正常渲染
- [ ] 手机端「添加到主屏幕」全屏体验正常（状态栏浅色）
- [ ] `docker compose ps` 显示 `healthy`
- [ ] 定时备份任务首次运行成功，`./backups/` 下有 `.db.gz` 文件
- [ ] 已做一次恢复演练（restore_db.sh）
- [ ] 本地 `powershell -ExecutionPolicy Bypass -File .\verify.ps1` 全量门禁通过
