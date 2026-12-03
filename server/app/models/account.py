"""accounts（账户/资产）"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import String, Integer, BigInteger, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ledger_id: Mapped[str] = mapped_column(String(36), ForeignKey("ledgers.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    type: Mapped[str] = mapped_column(String(32), nullable=False, default="现金")
    initial_balance: Mapped[float] = mapped_column(default=0.0, nullable=False)
    # 同步元字段
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=_now_ms, nullable=False)
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
