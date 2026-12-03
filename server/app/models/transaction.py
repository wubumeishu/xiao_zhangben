"""transactions（含 affects_account + target_account_id）"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import String, Integer, BigInteger, Boolean, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ledger_id: Mapped[str] = mapped_column(String(36), ForeignKey("ledgers.id"), nullable=False, index=True)
    account_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("accounts.id"), nullable=True, index=True)
    target_account_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("accounts.id"), nullable=True)
    category_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("categories.id"), nullable=True, index=True)
    type: Mapped[str] = mapped_column(String(16), nullable=False)  # expense / income / transfer
    amount: Mapped[float] = mapped_column(nullable=False)
    affects_account: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    note: Mapped[str | None] = mapped_column(String(512), nullable=True)
    occurred_at: Mapped[str] = mapped_column(String(32), nullable=False)  # ISO 8601
    # 同步元字段
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=_now_ms, nullable=False)
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
