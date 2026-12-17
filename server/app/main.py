"""FastAPI 入口：CORS + 路由挂载 + 建表 + 幂等迁移 + 生产安全校验"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.db.database import engine, Base, ensure_user_schema
from app.api import auth, health, sync, admin, telemetry, wechat, ai, audit

# 导入所有模型确保建表
import app.models  # noqa: F401

app = FastAPI(title="小账本 API", version="0.3.0")

# CORS：生产模式按 CORS_ORIGINS 白名单收紧；开发模式放行所有本地端口
if settings.ENV == "production":
    origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    # 开发：正则放行 localhost / 127.0.0.1 / 192.168.x.x 及任意端口
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

# 路由
app.include_router(health.router)
app.include_router(auth.router)
app.include_router(wechat.router)
app.include_router(sync.router)
app.include_router(admin.router)
app.include_router(telemetry.router)
app.include_router(ai.router)
app.include_router(audit.router)


@app.on_event("startup")
def on_startup():
    Base.metadata.create_all(bind=engine)
    migrated = ensure_user_schema()
    print("[小账本] 数据库表已创建，service ready")
    if migrated:
        print(f"[小账本] 幂等迁移执行了 {len(migrated)} 条 ALTER：")
        for s in migrated:
            print(f"  - {s}")
    if settings.ENV == "production":
        print(f"[小账本] 生产模式 · CORS 白名单: {settings.CORS_ORIGINS}")
