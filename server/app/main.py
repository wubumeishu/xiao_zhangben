"""FastAPI 入口：CORS + 路由挂载 + 建表"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.database import engine, Base
from app.api import auth, health, sync

# 导入所有模型确保建表
import app.models  # noqa: F401

app = FastAPI(title="小账本 API", version="0.2.0")

# CORS：开发环境兼容所有本地端口 + 局域网手机调试
# 使用 origin 正则匹配 localhost / 127.0.0.1 / 192.168.x.x 及任意端口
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
app.include_router(sync.router)


@app.on_event("startup")
def on_startup():
    Base.metadata.create_all(bind=engine)
    print("[小账本] 数据库表已创建，service ready")
