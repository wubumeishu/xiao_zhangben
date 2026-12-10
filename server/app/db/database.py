"""SQLAlchemy 2.0 engine/session（SQLite WAL + PG 兼容）

附带轻量幂等迁移 ensure_user_schema：启动时对老库补 users.role / users.last_login_at
列，数据不丢失、不报错。新库由 Base.metadata.create_all 直接建出完整列。
"""
import os

from sqlalchemy import create_engine, event, inspect
from sqlalchemy.orm import sessionmaker, DeclarativeBase

from app.core.config import settings

connect_args = {}
if settings.DATABASE_URL.startswith("sqlite"):
    connect_args["check_same_thread"] = False

engine = create_engine(settings.DATABASE_URL, connect_args=connect_args, echo=False)

# SQLite 连接优化：WAL + 同步降级 + 忙等待 + 外键约束
# 防止并发同步与管理端查询触发 SQLITE_BUSY 锁库
if settings.DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_conn, record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# users 表需要补的列（老库可能缺）。SQL 片段幂等：缺列才 ALTER。
# 顺序：role -> is_admin（兼容投影）-> last_login_at -> Phase 6B 微信互通列
_USER_MIGRATIONS = [
    ("role", "ALTER TABLE users ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'user'"),
    ("is_admin", "ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT 0"),
    ("last_login_at", "ALTER TABLE users ADD COLUMN last_login_at INTEGER"),
    # Phase 6B
    ("wechat_openid", "ALTER TABLE users ADD COLUMN wechat_openid TEXT"),
    ("wechat_unionid", "ALTER TABLE users ADD COLUMN wechat_unionid TEXT"),
    ("nickname", "ALTER TABLE users ADD COLUMN nickname TEXT"),
    ("avatar_url", "ALTER TABLE users ADD COLUMN avatar_url TEXT"),
    # Phase 6D：主题外观偏好（可空，白名单 pure-white / minimalist，应用层校验）
    ("theme", "ALTER TABLE users ADD COLUMN theme VARCHAR(32)"),
]

# Phase 6B：部分唯一索引（仅在 wechat_openid IS NOT NULL 的行上建 UNIQUE）
_INDEX_MIGRATIONS = [
    (
        "ix_users_wechat_openid_unique",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_wechat_openid_unique "
        "ON users (wechat_openid) WHERE wechat_openid IS NOT NULL",
    ),
]


def ensure_user_schema() -> list[str]:
    """幂等迁移：检查 users 表是否有 role / last_login_at / Phase 6B 列，缺失则 ALTER TABLE 补齐。

    老库（缺列）不报错、不丢失数据。新库（已由 create_all 建出）直接跳过。
    同时幂等创建 wechat_openid 部分唯一索引。
    返回实际执行的 ALTER / CREATE INDEX 语句列表（无缺失则空列表）。
    """
    if not settings.DATABASE_URL.startswith("sqlite"):
        # PostgreSQL 走迁移工具（不在 Phase 4A-1 范围）
        return []

    inspector = inspect(engine)
    if not inspector.has_table("users"):
        return []  # 表都不存在，交给 create_all

    existing_cols = {c["name"] for c in inspector.get_columns("users")}
    executed: list[str] = []
    with engine.begin() as conn:
        for col, stmt in _USER_MIGRATIONS:
            if col not in existing_cols:
                conn.exec_driver_sql(stmt)
                executed.append(stmt)
        # 幂等创建索引（CREATE UNIQUE INDEX IF NOT EXISTS）
        for idx_name, idx_stmt in _INDEX_MIGRATIONS:
            conn.exec_driver_sql(idx_stmt)
            executed.append(idx_stmt)
    return executed


def db_size_bytes() -> int:
    """返回当前 SQLite 文件体积（字节）；非 SQLite 返回 0。"""
    if not settings.DATABASE_URL.startswith("sqlite"):
        return 0
    path = settings.DATABASE_URL.split("///", 1)[-1]
    # 处理相对路径（sqlite:///./dev.db -> ./dev.db 相对 CWD）
    abs_path = os.path.abspath(path)
    if os.path.exists(abs_path):
        return os.path.getsize(abs_path)
    return 0
