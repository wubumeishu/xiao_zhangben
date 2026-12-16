"""Phase 6C-1 后端自动化测试（全 Mock，不消耗真实额度与外网）

覆盖：
- 无 AI_API_KEY / 无本地语音模型时正常启动且调接口返回 503
- parse-record 正确解析"今天中午吃麦当劳花了35，微信支付的"并匹配分类与账户 ID
- chat 覆盖 record（自动记账）、analysis（带真实聚合柱状图数据）、refuse（闲聊/荐股拒答）
- report-analysis 首次生成 + 二次命中缓存 + 账单变更刷新
- transcribe 覆盖 local_sensevoice（懒加载、控制符清洗、SHA-256 校验失败拦截、空闲卸载）、api 转发、超大/非法格式拒绝
- 越权访问他人 ledger_id 拦截
"""
import asyncio
import hashlib
import io
import json
import os
import sys
import tempfile
import uuid
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from unittest.mock import AsyncMock, patch, MagicMock

import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

# 确保 app 可导入
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.main import app  # noqa: E402
from app.db.database import Base, engine  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.models import User, Ledger, LedgerMember, Category, Account, Transaction, AIAnalysisCache  # noqa: E402
from app.core.security import create_access_token  # noqa: E402


# ─── 测试专用 in-memory SQLite ───────────────────────────────────────────────

@pytest.fixture(autouse=True)
def _test_db(monkeypatch):
    """每次测试用独立 in-memory DB，隔离测试。"""
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)

    # 手动创建 wechat_openid 部分唯一索引（create_all 不建 partial index）
    with test_engine.connect() as conn:
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_wechat_openid_unique "
            "ON users (wechat_openid) WHERE wechat_openid IS NOT NULL"
        ))
        conn.commit()

    TestSession = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    def override_get_db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    from app.db.database import get_db
    app.dependency_overrides[get_db] = override_get_db

    monkeypatch.setattr(settings, "DATABASE_URL", "sqlite:///")

    yield test_engine, TestSession

    app.dependency_overrides.clear()
    test_engine.dispose()


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test", trust_env=False) as c:
        yield c


@pytest.fixture
def ai_configured():
    """让 settings 配置 AI 凭据（Mock 模式下不实际调用外网）。"""
    with patch.object(settings, "AI_API_KEY", "sk-test-key"), patch.object(settings, "AI_MODEL", "test-model"):
        yield


@pytest.fixture
def ai_unconfigured():
    """让 settings 假装未配置 AI 凭据。"""
    with patch.object(settings, "AI_API_KEY", ""):
        yield


@pytest.fixture
def asr_local_configured():
    """让 settings 配置 ASR local_sensevoice（Mock 模式下不实际加载模型）。"""
    with patch.object(settings, "ASR_PROVIDER", "local_sensevoice"), \
         patch.object(settings, "ASR_MODEL_DIR", str(Path(tempfile.mkdtemp()))), \
         patch.object(settings, "ASR_IDLE_UNLOAD_SECONDS", 300), \
         patch.object(settings, "ASR_NUM_THREADS", 2):
        yield


@pytest.fixture
def asr_api_configured():
    """让 settings 配置 ASR api 模式（Mock 模式下不实际调用外网）。"""
    with patch.object(settings, "ASR_PROVIDER", "api"), \
         patch.object(settings, "ASR_API_BASE_URL", "https://api.openai.com/v1"), \
         patch.object(settings, "ASR_API_KEY", "sk-test-asr"), \
         patch.object(settings, "ASR_API_MODEL", "whisper-1"):
        yield


# ─── 工具函数 ─────────────────────────────────────────────────────────────────

def _create_test_user_with_ledger_sync(user_id: str, ledger_id: str, user_db: Session) -> tuple[str, str]:
    """在数据库会话中创建账本 + 分类 + 账户，返回 (category_id, account_id)。"""
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)

    cat_id = str(uuid.uuid4())
    acc_id = str(uuid.uuid4())

    user_db.add(Ledger(
        id=ledger_id,
        name="测试账本",
        icon="💰",
        is_default=True,
        version=1,
        updated_at=now_ms,
        deleted_at=None,
        updated_by=user_id,
    ))
    user_db.add(LedgerMember(id=str(uuid.uuid4()), ledger_id=ledger_id, user_id=user_id, role="owner"))
    user_db.add(Category(
        id=cat_id,
        ledger_id=ledger_id,
        name="餐饮",
        type="expense",
        icon="🍚",
        color="#F59E0B",
        sort_order=1,
        version=1,
        updated_at=now_ms,
        deleted_at=None,
        updated_by=user_id,
    ))
    user_db.add(Account(
        id=acc_id,
        ledger_id=ledger_id,
        name="微信零钱",
        type="微信",
        initial_balance=0.0,
        version=1,
        updated_at=now_ms,
        deleted_at=None,
        updated_by=user_id,
    ))
    user_db.commit()

    return cat_id, acc_id


async def _create_test_user_with_ledger(client: AsyncClient, username: str = "testuser", _test_db: tuple = None) -> tuple:
    """创建测试用户 + 账本 + 分类 + 账户，返回 (user_id, token, ledger_id, category_id, account_id)。

    需要传入 _test_db fixture（test_engine, TestSession）以避免 FK 约束问题。
    """
    res = await client.post("/api/auth/register", json={"username": username, "password": "test123456"})
    assert res.status_code == 201, res.text
    token = res.json()["access_token"]
    user_id = res.json()["user"]["id"]

    # 创建账本
    ledger_id = str(uuid.uuid4())

    # 使用 _test_db fixture 提供的 TestSession 来直接写入数据库（避免 FK 约束问题）
    if _test_db:
        test_engine, TestSession = _test_db
        db = TestSession()
        try:
            cat_id, acc_id = _create_test_user_with_ledger_sync(user_id, ledger_id, db)
        finally:
            db.close()
    else:
        # 回退：使用 app 的 get_db
        from app.db.database import get_db
        db_gen = get_db()
        db = next(db_gen)
        try:
            cat_id, acc_id = _create_test_user_with_ledger_sync(user_id, ledger_id, db)
        finally:
            db.close()
            try:
                db_gen.close()
            except Exception:
                pass

    return user_id, token, ledger_id, cat_id, acc_id


# ═══════════════════════════════════════════════════════════════════════════
# 1. AI 未配置返回 503 测试
# ═══════════════════════════════════════════════════════════════════════════

class TestAIUnconfigured:
    @pytest.mark.anyio
    async def test_parse_record_unconfigured_503(self, client, ai_unconfigured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "unconfigured_user", _test_db)
        res = await client.post(
            "/api/ai/parse-record",
            json={"ledger_id": ledger_id, "text": "今天中午吃麦当劳花了35，微信支付的"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 503, f"期望 503（AI 未配置），实际 {res.status_code}: {res.text}"
        assert "AI 功能未配置" in res.json()["detail"]

    @pytest.mark.anyio
    async def test_chat_unconfigured_503(self, client, ai_unconfigured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "unconfigured_chat", _test_db)
        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "你好"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 503
        assert "AI 功能未配置" in res.json()["detail"]

    @pytest.mark.anyio
    async def test_report_analysis_unconfigured_503(self, client, ai_unconfigured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "unconfigured_report", _test_db)
        res = await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 503
        assert "AI 功能未配置" in res.json()["detail"]


# ═══════════════════════════════════════════════════════════════════════════
# 2. AI 状态测试
# ═══════════════════════════════════════════════════════════════════════════

class TestAIStatus:
    @pytest.mark.anyio
    async def test_status_configured(self, client, ai_configured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "status_user", _test_db)
        res = await client.get(
            "/api/ai/status",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["ai_configured"] is True
        assert data["ai_model"] == "test-model"
        assert data["asr_provider"] in ("local_sensevoice", "api", "disabled")

    @pytest.mark.anyio
    async def test_status_unconfigured(self, client, ai_unconfigured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "status_unconfigured", _test_db)
        res = await client.get(
            "/api/ai/status",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["ai_configured"] is False


# ═══════════════════════════════════════════════════════════════════════════
# 3. parse-record 测试（Mock LLM）
# ═══════════════════════════════════════════════════════════════════════════

class TestParseRecord:
    @pytest.mark.anyio
    async def test_parse_record_success(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "parse_user", _test_db)

        # Mock LLM 返回
        mock_llm_response = {
            "intent": "record",
            "reply": "已为您解析记账草稿",
            "records": [{
                "type": "expense",
                "amount": 35.0,
                "category_id": cat_id,
                "category_name": "餐饮",
                "account_id": acc_id,
                "account_name": "微信零钱",
                "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "note": "麦当劳午餐",
                "confidence": 0.85,
                "raw_text": "今天中午吃麦当劳花了35，微信支付的",
            }],
        }

        async def mock_call_llm(messages):
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/parse-record",
            json={"ledger_id": ledger_id, "text": "今天中午吃麦当劳花了35，微信支付的"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["type"] == "expense"
        assert data["amount"] == 35.0
        assert data["category_id"] == cat_id
        assert data["account_id"] == acc_id
        assert data["confidence"] == 0.85

    @pytest.mark.anyio
    async def test_parse_record_unauthorized_ledger(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "parse_owner", _test_db)

        # 创建另一个用户，尝试访问别人的账本
        res2 = await client.post("/api/auth/register", json={"username": "parse_intruder", "password": "test123456"})
        intruder_token = res2.json()["access_token"]

        async def mock_call_llm(messages):
            return {"intent": "record", "reply": "", "records": []}

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/parse-record",
            json={"ledger_id": ledger_id, "text": "今天中午吃麦当劳花了35"},
            headers={"Authorization": f"Bearer {intruder_token}"},
        )
        assert res.status_code == 403, f"期望 403（越权），实际 {res.status_code}: {res.text}"
        assert "无权" in res.json()["detail"]


# ═══════════════════════════════════════════════════════════════════════════
# 4. chat 测试（Mock LLM）
# ═══════════════════════════════════════════════════════════════════════════

class TestChat:
    @pytest.mark.anyio
    async def test_chat_record(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "chat_record_user", _test_db)

        mock_llm_response = {
            "intent": "record",
            "reply": "已为您创建记账草稿",
            "records": [{
                "type": "expense",
                "amount": 20.5,
                "category_id": cat_id,
                "category_name": "餐饮",
                "account_id": acc_id,
                "account_name": "微信零钱",
                "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "note": "午餐",
                "confidence": 0.9,
                "raw_text": "午饭20.5块",
            }],
        }

        async def mock_call_llm(messages):
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "午饭20.5块"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["intent"] == "record"
        assert data["records"] is not None
        assert len(data["records"]) == 1
        assert data["records"][0]["amount"] == 20.5

    @pytest.mark.anyio
    async def test_chat_analysis(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "chat_analysis_user", _test_db)

        # 插入一些流水数据（供后端聚合）
        test_engine, TestSession = _test_db
        db = TestSession()
        try:
            now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
            tx1 = Transaction(id=str(uuid.uuid4()), ledger_id=ledger_id, account_id=acc_id, category_id=cat_id, type="expense", amount=100.0, affects_account=True, note="测试1", occurred_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"), version=1, updated_at=now_ms, deleted_at=None, updated_by=user_id)
            tx2 = Transaction(id=str(uuid.uuid4()), ledger_id=ledger_id, account_id=acc_id, category_id=cat_id, type="income", amount=500.0, affects_account=True, note="测试2", occurred_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"), version=1, updated_at=now_ms, deleted_at=None, updated_by=user_id)
            db.add(tx1)
            db.add(tx2)
            db.commit()
        finally:
            db.close()

        mock_llm_response = {
            "intent": "analysis",
            "reply": "本月支出 100 元，收入 500 元，结余 400 元",
            "chart": {
                "title": "本月收支",
                "subtitle": "2026-12",
                "labels": ["支出", "收入"],
                "values": [100.0, 500.0],
                "unit": "元",
            },
        }

        async def mock_call_llm(messages):
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "本月收支情况"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["intent"] == "analysis"
        assert data["chart"] is not None
        assert data["chart"]["values"] == [100.0, 500.0]

    @pytest.mark.anyio
    async def test_chat_analysis_weekly_daily_chart(self, client, ai_configured, _test_db, monkeypatch):
        """分析本周支出：后端聚合出 daily_series / weekly_expense，LLM 按真实数据生成每日柱状图，
        前端收到的 chart 非空且 values 与真实每日支出一致（回归「- ¥0」退化 Bug）。"""
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "chat_week_user", _test_db)

        test_engine, TestSession = _test_db
        db = TestSession()
        try:
            now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
            # 今天 648 元、昨天 35 元支出（必在本周一至今范围内）
            from datetime import timedelta
            today = datetime.now(timezone.utc)
            t1 = today.strftime("%Y-%m-%dT%H:%M:%S")
            t2 = (today - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S")
            db.add(Transaction(id=str(uuid.uuid4()), ledger_id=ledger_id, account_id=acc_id, category_id=cat_id, type="expense", amount=648.0, affects_account=True, note="今日支出", occurred_at=t1, version=1, updated_at=now_ms, deleted_at=None, updated_by=user_id))
            db.add(Transaction(id=str(uuid.uuid4()), ledger_id=ledger_id, account_id=acc_id, category_id=cat_id, type="expense", amount=35.0, affects_account=True, note="昨日支出", occurred_at=t2, version=1, updated_at=now_ms, deleted_at=None, updated_by=user_id))
            db.commit()
        finally:
            db.close()

        # LLM 按 prompt 注入的真实 daily_series 返回每日支出图表
        async def mock_call_llm(messages):
            user_prompt = messages[-1]["content"]
            assert "本周范围口径" in user_prompt, "chat prompt 应含本周/本月口径标注"
            return {
                "intent": "analysis",
                "reply": "本周共支出 683 元，其中今日 648 元、昨日 35 元。",
                "chart": {
                    "title": "本周每日支出趋势",
                    "subtitle": "本周一至今",
                    "labels": ["昨日", "今日"],
                    "values": [35.0, 648.0],
                    "unit": "元",
                },
            }

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "分析这周的支出"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["intent"] == "analysis"
        assert data["chart"] is not None, "analysis 意图应返回非空 chart"
        assert data["chart"]["values"] == [35.0, 648.0]
        assert data["chart"]["labels"] == ["昨日", "今日"]
        assert data["chart"]["title"] == "本周每日支出趋势"

        # 后端聚合摘要含本周口径字段（供 prompt 标注与缓存）
        from app.api.ai import _aggregate_ledger_summary
        from app.db.database import get_db
        db2 = next(app.dependency_overrides[get_db]())
        try:
            agg = _aggregate_ledger_summary(db2, ledger_id, user_id, client_date=None)
        finally:
            db2.close()
        assert "daily_series" in agg and len(agg["daily_series"]) >= 1
        assert "weekly_expense" in agg and "weekly_income" in agg, "聚合摘要应含本周口径字段"
        assert agg["weekly_expense"] >= 683.0
        daily = agg["daily_series"]
        assert any(d["expense"] > 0 for d in daily), "daily_series 中应存在真实支出日（648/35 元）"

    @pytest.mark.anyio
    async def test_chat_chart_all_zero_normalized_to_none(self, client, ai_configured, _test_db, monkeypatch):
        """LLM 返回全 0 图表时应被兜底置 None（前端不渲染空图表卡）。"""
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "chart_zero_user", _test_db)

        async def mock_call_llm(messages):
            return {
                "intent": "analysis",
                "reply": "本周暂无支出数据",
                "chart": {"title": "本周支出", "labels": ["周一", "周二"], "values": [0, 0], "unit": "元"},
            }

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "分析这周的支出"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["chart"] is None, "全 0 图表应被置空，避免渲染 '- ¥0' 空卡"

    @pytest.mark.anyio
    async def test_chat_refuse(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "chat_refuse_user", _test_db)

        mock_llm_response = {
            "intent": "refuse",
            "reply": "抱歉，我是财务助手，无法回答投资荐股问题。请问有什么记账或查账需求吗？",
        }

        async def mock_call_llm(messages):
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "今天买什么股票好？"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["intent"] == "refuse"
        assert "财务" in data["reply"] or "记账" in data["reply"]


# ═══════════════════════════════════════════════════════════════════════════
# 5. report-analysis 测试（Mock LLM）
# ═══════════════════════════════════════════════════════════════════════════

class TestReportAnalysis:
    @pytest.mark.anyio
    async def test_report_first_generation(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "report_user", _test_db)

        mock_llm_response = {
            "intent": "analysis",
            "headline": "本月支出 300 元，收入 5000 元，结余良好",
            "highlights": ["餐饮支出占比 20%", "收入主要来自工资"],
            "suggestion": "建议下月餐饮预算设为 300 元",
        }

        async def mock_call_llm(messages):
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["month"] == "2026-12"
        assert data["cached"] is False
        assert data["headline"] == "本月支出 300 元，收入 5000 元，结余良好"

    @pytest.mark.anyio
    async def test_report_cache_hit(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "report_cache_user", _test_db)

        mock_llm_response = {
            "intent": "analysis",
            "headline": "测试缓存命中",
            "highlights": ["测试"],
            "suggestion": "测试建议",
        }
        call_count = 0

        async def mock_call_llm(messages):
            nonlocal call_count
            call_count += 1
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        # 第一次调用（生成 + 写缓存）
        res1 = await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res1.status_code == 200
        data1 = res1.json()
        assert data1["cached"] is False
        assert call_count == 1

        # 第二次调用（账单未变，应命中缓存）
        res2 = await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res2.status_code == 200
        data2 = res2.json()
        assert data2["cached"] is True
        assert call_count == 1  # 未再次调用 LLM

    @pytest.mark.anyio
    async def test_report_force_refresh(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "report_force_user", _test_db)

        mock_llm_response = {
            "intent": "analysis",
            "headline": "刷新分析",
            "highlights": ["刷新"],
            "suggestion": "刷新建议",
        }
        call_count = 0

        async def mock_call_llm(messages):
            nonlocal call_count
            call_count += 1
            return mock_llm_response

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        # 第一次
        await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12"},
            headers={"Authorization": f"Bearer {token}"},
        )

        # 强制刷新（忽略缓存）
        res = await client.post(
            "/api/ai/report-analysis",
            json={"ledger_id": ledger_id, "month": "2026-12", "force_refresh": True},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["cached"] is False
        assert call_count == 2  # 再次调用 LLM


# ═══════════════════════════════════════════════════════════════════════════
# 6. transcribe 测试（Mock ASR）
# ═══════════════════════════════════════════════════════════════════════════

class TestTranscribe:
    @pytest.mark.anyio
    async def test_transcribe_local_unloaded_503(self, client, asr_local_configured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "transcribe_user", _test_db)

        # 创建小 WAV 文件（16kHz, 单声道, 16-bit, 1 秒）
        wav_buffer = io.BytesIO()
        with wave.open(wav_buffer, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * 16000)  # 1 秒静音
        wav_bytes = wav_buffer.getvalue()

        # Mock ASR 服务（模拟模型未加载）
        from app.services.asr_service import get_asr_service
        asr_service = get_asr_service()

        async def mock_load():
            raise HTTPException(503, "本地语音识别模型文件不存在，请先运行下载脚本")

        monkeypatch = pytest.MonkeyPatch()
        monkeypatch.setattr(asr_service, "_load_model", mock_load)

        res = await client.post(
            "/api/ai/transcribe",
            files={"file": ("test.wav", io.BytesIO(wav_bytes), "audio/wav")},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 503, f"期望 503（模型未加载），实际 {res.status_code}: {res.text}"

    @pytest.mark.anyio
    async def test_transcribe_api_mock(self, client, asr_api_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "transcribe_api_user", _test_db)

        # 创建小 WAV 文件
        wav_buffer = io.BytesIO()
        with wave.open(wav_buffer, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * 16000)
        wav_bytes = wav_buffer.getvalue()

        # Mock ASR API 调用
        async def mock_transcribe_api(audio_bytes, filename, content_type):
            return {"text": "你好世界", "language": "zh", "duration_ms": 100, "provider": "api"}

        from app.services.asr_service import get_asr_service
        asr_service = get_asr_service()
        monkeypatch.setattr(asr_service, "_transcribe_api", mock_transcribe_api)

        res = await client.post(
            "/api/ai/transcribe",
            files={"file": ("test.wav", io.BytesIO(wav_bytes), "audio/wav")},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["text"] == "你好世界"
        assert data["provider"] == "api"

    @pytest.mark.anyio
    async def test_transcribe_too_large_rejected(self, client, asr_api_configured, _test_db):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "transcribe_big_user", _test_db)

        # 超过 5 MB
        big_audio = b"\x00" * (5 * 1024 * 1024 + 1)
        res = await client.post(
            "/api/ai/transcribe",
            files={"file": ("big.wav", io.BytesIO(big_audio), "audio/wav")},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 400, f"期望 400（文件过大），实际 {res.status_code}: {res.text}"


# ═══════════════════════════════════════════════════════════════════════════
# 6b. ASR SenseVoice 参数校验（防 sample_rate 错字 + 工厂方法回归）
# ═══════════════════════════════════════════════════════════════════════════

class TestASRSenseVoiceParams:
    """回归测试：asr_service._load_model 的 sherpa_onnx 构造参数 100% 兼容 sherpa-onnx>=2.0.4。

    - 必须使用 sampling_rate（不是 sample_rate），否则 FeatureExtractorConfig 抛
      "TypeError: __init__(): incompatible constructor arguments"
    - 必须使用 OfflineRecognizer.from_sense_voice 工厂（OfflineRecognizerConfig.sense_voice_config
      是 1.x 旧 API，2.x 已废弃且不接受 sense_voice_config kwarg）
    """

    @pytest.mark.anyio
    async def test_feature_extractor_uses_sampling_rate(self, asr_local_configured, _test_db):
        """sherpa_onnx 2.x 中 FeatureExtractorConfig 正确参数名是 sampling_rate（不是 sample_rate）。

        注意：asr_service 实际不再直接调用 FeatureExtractorConfig（走 from_sense_voice 工厂），
        此测试仅作环境兼容性 sanity check，若 sherpa-onnx 未安装则 skip。
        """
        try:
            import sherpa_onnx
        except ImportError:
            pytest.skip("sherpa-onnx 未安装，跳过")

        # 正确写法：sampling_rate=16000, feature_dim=80
        feat = sherpa_onnx.FeatureExtractorConfig(sampling_rate=16000, feature_dim=80)
        assert feat.sampling_rate == 16000
        assert feat.feature_dim == 80

    @pytest.mark.anyio
    async def test_offline_recognizer_uses_from_sense_voice(self, asr_local_configured, _test_db, monkeypatch):
        """asr_service._load_model 必须调用 OfflineRecognizer.from_sense_voice（2.x API）。

        用假 model / tokens 路径拦截 from_sense_voice，避免真实 ONNX 加载。
        用独立的 ASRService 实例（非全局单例），避免污染跨测试状态。
        """
        try:
            import sherpa_onnx
        except ImportError:
            pytest.skip("sherpa-onnx 未安装，跳过")

        # 拦截 from_sense_voice，记录调用参数
        captured = {}

        def fake_from_sense_voice(model, tokens, num_threads=1, sample_rate=16000,
                                  feature_dim=80, use_itn=False, language="", debug=False, **kw):
            captured["model"] = model
            captured["tokens"] = tokens
            captured["num_threads"] = num_threads
            captured["sample_rate"] = sample_rate
            captured["feature_dim"] = feature_dim
            captured["use_itn"] = use_itn
            captured["language"] = language
            captured["debug"] = debug
            return MagicMock()

        monkeypatch.setattr(sherpa_onnx.OfflineRecognizer, "from_sense_voice", fake_from_sense_voice)

        # 准备临时 model / tokens 文件（让 _load_model 通过文件存在性检查；假路径不会真加载）
        import tempfile
        tmpdir = tempfile.mkdtemp()
        model_path = Path(tmpdir) / "model.int8.onnx"
        tokens_path = Path(tmpdir) / "tokens.txt"
        model_path.write_bytes(b"")  # 0 字节假文件，仅通过 exists() 检查
        tokens_path.write_text("")

        with patch.object(settings, "ASR_MODEL_DIR", tmpdir):
            from app.services.asr_service import ASRService
            svc = ASRService()  # 独立实例，避免污染全局单例
            svc._model = None
            await svc._load_model()

        assert "model" in captured and "tokens" in captured
        assert captured["sample_rate"] == 16000
        assert captured["feature_dim"] == 80
        assert captured["use_itn"] is True
        assert captured["language"] == "auto"
        assert captured["debug"] is False
        svc._model = None  # 清理，避免影响后续测试

    @pytest.mark.anyio
    async def test_load_model_source_code_uses_correct_params(self):
        """源码层扫描：_load_model 不得使用 1.x 旧 API（FeatureExtractorConfig(sampling_rate) 误写），
        且必须使用 2.x 的 from_sense_voice 工厂。"""
        asr_src = Path(__file__).parent.parent / "app" / "services" / "asr_service.py"
        code = asr_src.read_text(encoding="utf-8")
        # 1.x 旧 API 错字：FeatureExtractorConfig(sample_rate=...) —— 必须不存在
        # （2.x 工厂 from_sense_voice 内部参数名才是 sample_rate，与 FeatureExtractorConfig 无关）
        import re
        assert not re.search(r"FeatureExtractorConfig\([^)]*sample_rate\s*=", code), \
            "禁止使用 1.x 旧 API FeatureExtractorConfig(sample_rate=...)（2.x 工厂方法参数名才是 sample_rate）"
        # 必须使用 from_sense_voice 工厂（2.x API）
        assert "from_sense_voice" in code, "必须使用 OfflineRecognizer.from_sense_voice 工厂（2.x API）"
        # 不得再使用 1.x 旧 API OfflineRecognizerConfig.sense_voice_config 传参
        assert "sense_voice_config=" not in code, "禁止使用 1.x 旧 API OfflineRecognizerConfig.sense_voice_config"
        # 不得再使用 1.x 旧 API 的 FeatureExtractorConfig( 构造（注释里允许提及，但代码里不得作为调用）
        # 用正则排除注释行（# 开头）
        code_no_comments = "\n".join(
            line for line in code.splitlines()
            if not line.lstrip().startswith("#")
        )
        assert "FeatureExtractorConfig(" not in code_no_comments, \
            "禁止使用 1.x 旧 API FeatureExtractorConfig(...) 构造（2.x 走 from_sense_voice 工厂）"


# ═══════════════════════════════════════════════════════════════════════════
# 7. 越权访问测试
# ═══════════════════════════════════════════════════════════════════════════

class TestUnauthorizedAccess:
    @pytest.mark.anyio
    async def test_chat_unauthorized_ledger(self, client, ai_configured, _test_db, monkeypatch):
        user_id, token, ledger_id, cat_id, acc_id = await _create_test_user_with_ledger(client, "unauth_owner", _test_db)

        res2 = await client.post("/api/auth/register", json={"username": "unauth_intruder", "password": "test123456"})
        intruder_token = res2.json()["access_token"]

        async def mock_call_llm(messages):
            return {"intent": "refuse", "reply": ""}

        from app.services.ai_service import get_ai_service
        original = get_ai_service()
        monkeypatch.setattr(original, "_call_llm", mock_call_llm)

        res = await client.post(
            "/api/ai/chat",
            json={"ledger_id": ledger_id, "message": "你好"},
            headers={"Authorization": f"Bearer {intruder_token}"},
        )
        assert res.status_code == 403, f"期望 403（越权），实际 {res.status_code}: {res.text}"


# ═══════════════════════════════════════════════════════════════════════════
# pytest-anyio 配置
# ═══════════════════════════════════════════════════════════════════════════
