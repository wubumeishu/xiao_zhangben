#!/usr/bin/env bash
# 小账本 · 数据库恢复脚本（与 deploy/backup_db.sh 对称）
# 用法: bash deploy/restore_db.sh ./backups/prod_20261217_030000.db.gz
# 安全：恢复前自动备份当前生产库到 ./backups/pre_restore_<ts>.db.gz，
#       并用 SQLite 在线 backup API 替换主库（WAL 安全，不直接覆盖文件）。
set -euo pipefail

DB_CONTAINER="xzb-server"
DB_PATH="/app/data/prod.db"
BACKUP_DIR="./backups"

BACKUP_FILE="${1:-}"
if [ -z "${BACKUP_FILE}" ]; then
  echo "用法: bash deploy/restore_db.sh <backups/prod_*.db.gz>"
  exit 1
fi
test -f "${BACKUP_FILE}" || { echo "[restore] 备份文件不存在: ${BACKUP_FILE}"; exit 1; }

mkdir -p "${BACKUP_DIR}"

# ── 1) 恢复前自动备份当前生产库（安全网）────────────────────────────────────
TS=$(date +"%Y%m%d_%H%M%S")
PRE="${BACKUP_DIR}/pre_restore_${TS}.db.gz"
docker exec "${DB_CONTAINER}" python -c "
import sqlite3
s=sqlite3.connect('${DB_PATH}')
d=sqlite3.connect('/app/data/_pre_restore.db')
with d: s.backup(d)
d.close(); s.close()
"
docker cp "${DB_CONTAINER}:/app/data/_pre_restore.db" /tmp/_xzb_pre.db
gzip -c /tmp/_xzb_pre.db > "${PRE}"
rm -f /tmp/_xzb_pre.db
docker exec "${DB_CONTAINER}" rm -f /app/data/_pre_restore.db
echo "[restore] 已先备份当前库: ${PRE}"

# ── 2) 解压备份并拷入容器 ──────────────────────────────────────────────────
gunzip -c "${BACKUP_FILE}" > /tmp/_xzb_restore.db
docker cp /tmp/_xzb_restore.db "${DB_CONTAINER}:/app/data/_restore_in.db"
rm -f /tmp/_xzb_restore.db

# ── 3) SQLite 在线 backup API 替换主库（WAL 安全）───────────────────────────
docker exec "${DB_CONTAINER}" python -c "
import sqlite3
src=sqlite3.connect('/app/data/_restore_in.db')
dst=sqlite3.connect('${DB_PATH}')
with dst: src.backup(dst)
src.close(); dst.close()
"
docker exec "${DB_CONTAINER}" rm -f /app/data/_restore_in.db

# ── 4) 校验：表数量 + API 健康检查 ─────────────────────────────────────────
sleep 1
docker exec "${DB_CONTAINER}" python -c "
import sqlite3
con=sqlite3.connect('${DB_PATH}')
n=con.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
print(f'[restore] 恢复后表数量: {n}')
"
curl -fsS http://127.0.0.1:8096/api/health >/dev/null && echo "[restore] API 健康检查通过" || { echo "[restore] API 健康检查失败"; exit 1; }
echo "[restore] 完成"
