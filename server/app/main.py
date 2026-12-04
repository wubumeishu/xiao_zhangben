"""FastAPI 入口：CORS + 路由挂载 + 建表 + 幂等迁移"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.database import engine, Base, ensure_user_schema
from app.api import auth, health, sync, admin, telemetry

# 导入所有模型确保建表
import app.models  # noqa: F401

app = FastAPI(title="小账本 API", version="0.3.0")

# CORS：开发环境兼容所有本地端口 + 局域网手机调试 + 管理端预留端口
# 使用 origin 正则匹配 localhost / 127.0.0.1 / 192.168.x.x 及任意端口
# （Phase 4A-2 管理端 admin/ 将跑在 5175）
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # 显式列出管理端预留端口，确保 5175 一定放行（正则其实已覆盖，这里是双保险）
)

# 路由
app.include_router(health.router)
app.include_router(auth.router)
app.include_router(sync.router)
app.include_router(admin.router)
app.include_router(telemetry.router)


@app.on_event("startup")
def on_startup():
    Base.metadata.create_all(bind=engine)
    migrated = ensure_user_schema()
    print("[小账本] 数据库表已创建，service ready")
    if migrated:
        print(f"[小账本] 幂等迁移执行了 {len(migrated)} 条 ALTER：")
        for s in migrated:
            print(f"  - {s}")
