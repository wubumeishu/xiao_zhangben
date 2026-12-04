"""环境变量配置（.env 读取）

Phase 4A-2 修复：默认 DATABASE_URL 改为**绝对路径**（基于本文件 __file__ 推导），
固定指向 server/dev.db。无论 uvicorn / create_admin.py 在哪个 CWD 启动，
100% 读写同一个数据库文件，避免相对路径 ./dev.db 在不同 CWD 下解析到不同文件
（导致「密码正确却偶发密码错误、重跑 create_admin 又能登录」的幽灵 bug）。

.env 里的 DATABASE_URL 仍可覆盖（生产切 PostgreSQL 时）。
"""
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

# 本文件位于 server/app/core/config.py -> 上 3 级是 server/ 目录
_SERVER_DIR = Path(__file__).resolve().parent.parent.parent
_DEFAULT_DEV_DB = _SERVER_DIR / "dev.db"
_DEFAULT_DATABASE_URL = f"sqlite:///{_DEFAULT_DEV_DB.as_posix()}"

class Settings:
    DATABASE_URL: str = os.getenv("DATABASE_URL", _DEFAULT_DATABASE_URL)
    JWT_SECRET: str = os.getenv("JWT_SECRET", "dev-secret-change-in-production")
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_HOURS: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_HOURS", "2"))
    REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "30"))
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "8096"))

settings = Settings()
