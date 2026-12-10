"""users 表

字段说明：
- role：'user' / 'admin'（Phase 4A-1 引入）。is_admin 保留为兼容投影，
  读写 User.role 后 is_admin = (role == 'admin')，避免破坏 Phase 2 旧数据。
- is_active：启用/禁用账号。禁用后登录、/me、持旧 Token 一律 403。
- last_login_at：毫秒时间戳，登录成功时更新；可为空。

老库（缺 role / last_login_at 列）通过 app.db.database.ensure_user_schema
在启动时幂等 ALTER TABLE 补齐，数据不丢失。
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import String, Boolean
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.db.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    username: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    email: Mapped[str | None] = mapped_column(String(256), unique=True, nullable=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(32), unique=True, nullable=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    role: Mapped[str] = mapped_column(String(16), default="user", nullable=False)
    # 老库（Phase 2）已建出 is_admin 列，必须保留以匹配 schema；新库由 create_all 也建出。
    # 写入 role 时自动同步 is_admin（双向投影）。
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_login_at: Mapped[int | None] = mapped_column(nullable=True)
    # Phase 6B：微信账号互通
    wechat_openid: Mapped[str | None] = mapped_column(String(128), nullable=True)
    wechat_unionid: Mapped[str | None] = mapped_column(String(128), nullable=True)
    nickname: Mapped[str | None] = mapped_column(String(128), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Phase 6D：主题外观偏好（云端同步；白名单 'pure-white' / 'minimalist'，默认 NULL）
    theme: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[int] = mapped_column(nullable=False, default=_now_ms)
    updated_at: Mapped[int] = mapped_column(nullable=False, default=_now_ms)

    @validates("role")
    def _validate_role(self, key, value):
        if value not in ("user", "admin"):
            raise ValueError(f"role 必须是 'user' 或 'admin'，收到 {value!r}")
        return value

    @validates("theme")
    def _validate_theme(self, key, value):
        if value is None:
            return None
        if value not in ("pure-white", "minimalist"):
            raise ValueError(f"theme 必须是 'pure-white' / 'minimalist' / None，收到 {value!r}")
        return value

    def _sync_is_admin(self):
        """保持 is_admin 列与 role 同步（在写入 role 后调用）。"""
        self.is_admin = (self.role == "admin")
