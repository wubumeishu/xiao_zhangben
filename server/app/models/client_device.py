"""client_devices（匿名游客设备统计，Phase 4A-2）

device_id：客户端生成的持久化 UUID（localStorage.xzb_device_id），主键。
user_id：可空。游客为 NULL；登录后自动绑定。
platform：'pc' / 'mobile'。
first_seen_at / last_seen_at：毫秒时间戳。
visit_count：累计 ping 次数。
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import String, Integer, BigInteger, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


class ClientDevice(Base):
    __tablename__ = "client_devices"

    device_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    platform: Mapped[str] = mapped_column(String(16), default="pc", nullable=False)
    first_seen_at: Mapped[int] = mapped_column(BigInteger, default=_now_ms, nullable=False)
    last_seen_at: Mapped[int] = mapped_column(BigInteger, default=_now_ms, nullable=False)
    visit_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)