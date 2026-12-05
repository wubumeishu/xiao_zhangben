#!/usr/bin/env bash
set -euo pipefail
DB_CONTAINER="xzb-server"
DB_PATH="/app/data/prod.db"
BACKUP_DIR="./backups"
RETENTION_DAYS=14
TS=$(date +"%Y%m%d_%H%M%S")
OUT="${BACKUP_DIR}/prod_${TS}.db.gz"
mkdir -p "${BACKUP_DIR}"
echo "[backup] start $(date '+%Y-%m-%d %H:%M:%S')"
docker exec "${DB_CONTAINER}" python -c "
import sqlite3
s=sqlite3.connect('${DB_PATH}')
d=sqlite3.connect('/app/data/_bk.db')
with d: s.backup(d)
d.close();s.close()
"
docker cp "${DB_CONTAINER}:/app/data/_bk.db" /tmp/_xzb_bk.db
gzip -c /tmp/_xzb_bk.db > "${OUT}"
rm -f /tmp/_xzb_bk.db
docker exec "${DB_CONTAINER}" rm -f /app/data/_bk.db
echo "[backup] done ${OUT} ($(du -h ${OUT} | cut -f1))"
find "${BACKUP_DIR}" -name "prod_*.db.gz" -mtime +"${RETENTION_DAYS}" -delete 2>/dev/null || true
echo "[backup] kept $(ls ${BACKUP_DIR}/prod_*.db.gz 2>/dev/null | wc -l) files"
