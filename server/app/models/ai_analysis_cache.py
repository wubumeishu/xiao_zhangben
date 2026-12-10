"""ai_analysis_cache（AI 报表分析幂等缓存表，Phase 6C-1）

按 (user_id, ledger_id, month, summary_hash) 做幂等缓存。
账单未变（summary_hash 相同）不重复调用大模型。
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import String, BigInteger, Integer, Text, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


class AIAnalysisCache(Base):
    __tablename__ = "ai_analysis_cache"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    ledger_id: Mapped[str] = mapped_column(String(36), ForeignKey("ledgers.id"), nullable=False, index=True)
    month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)  # YYYY-MM
    summary_hash: Mapped[str] = mapped_column(String(64), nullable=False)  # SHA-256 hex
    headline: Mapped[str] = mapped_column(Text, nullable=False)
    highlights: Mapped[str] = mapped_column(Text, nullable=False)  # JSON 字符串
    suggestion: Mapped[str] = mapped_column(Text, nullable=False)
    generated_at: Mapped[int] = mapped_column(BigInteger, default=_now_ms, nullable=False)
    cached: Mapped[bool] = mapped_column(default=False, nullable=False)

    __table_args__ = (
        UniqueConstraint("user_id", "ledger_id", "month", "summary_hash", name="uq_ai_analysis_cache"),
    )
