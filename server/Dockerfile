# 小账本 · FastAPI 后端（SQLite 单进程，生产最稳）
FROM python:3.12-slim

# 避免 Python 缓冲日志（方便 Docker logs 实时看）
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# 先装依赖（利用 Docker 层缓存）
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 拷贝应用代码
COPY . .

# 创建数据目录（挂载卷时宿主目录会覆盖此目录）
RUN mkdir -p /app/data

# 非 root 用户运行（安全最佳实践）
RUN useradd -m appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8096

# 健康检查：/api/health 返回 {"status":"ok"}
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8096/api/health')" || exit 1

# 单 worker：SQLite 并发写最稳（多 worker 会各自 fork 连接，锁竞争大）
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8096", "--workers", "1"]
