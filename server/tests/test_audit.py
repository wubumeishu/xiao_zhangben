"""账本对账 / 数据体检接口测试（只读审计）

覆盖：
- 余额铁律对账：expected = initial_balance + affects_account 变动和（expense/income/transfer/自转）
- 数据完整性：孤儿账户/分类引用、非法类型/金额、transfer 缺目标、软删账本活跃子记录
- 预算超支检查（分类预算 + 总预算、跨月不误算）
- 权限隔离：无权限账本 403、未鉴权 401、审计列表只含自己的账本
"""
import os
import sys
import uuid
from datetime import datetime, timezone

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.main import app  # noqa: E402
from app.db.database import Base, get_db  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.models import (
    User, Ledger, LedgerMember, Account, Category, Transaction, Budget,
)  # noqa: E402


@pytest.fixture(autouse=True)
def _test_db(monkeypatch):
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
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


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


async def _register(client, username) -> tuple[str, str]:
    res = await client.post("/api/auth/register", json={"username": username, "password": "test123456"})
    assert res.status_code == 201, res.text
    return res.json()["access_token"], res.json()["user"]["id"]


def _auth(token) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_ledger(db, user_id: str, ledger_id: str, name: str = "体检账本") -> None:
    now = _now_ms()
    db.add(Ledger(id=ledger_id, name=name, icon="💰", is_default=True, version=1, updated_at=now))
    db.add(LedgerMember(id=str(uuid.uuid4()), ledger_id=ledger_id, user_id=user_id, role="owner"))
    db.commit()


def _add_account(db, ledger_id: str, name: str, initial: float) -> str:
    aid = str(uuid.uuid4())
    db.add(Account(id=aid, ledger_id=ledger_id, name=name, type="现金", initial_balance=initial,
                   version=1, updated_at=_now_ms()))
    db.commit()
    return aid


def _add_category(db, ledger_id: str, name: str = "餐饮", type_: str = "expense") -> str:
    cid = str(uuid.uuid4())
    db.add(Category(id=cid, ledger_id=ledger_id, name=name, type=type_, icon="🍚", color="#F59E0B",
                    sort_order=1, version=1, updated_at=_now_ms()))
    db.commit()
    return cid


def _add_tx(db, ledger_id: str, **kw) -> str:
    tid = str(uuid.uuid4())
    db.add(Transaction(
        id=tid,
        ledger_id=ledger_id,
        account_id=kw.get("account_id"),
        target_account_id=kw.get("target_account_id"),
        category_id=kw.get("category_id"),
        type=kw.get("type_", "expense"),
        amount=kw.get("amount", 0.0),
        affects_account=kw.get("affects", True),
        note="",
        occurred_at=kw.get("occurred_at") or "2026-12-16T12:00:00+08:00",
        version=1,
        updated_at=_now_ms(),
    ))
    db.commit()
    return tid


def _add_budget(db, ledger_id: str, amount: float, period_month: str, category_id=None) -> str:
    bid = str(uuid.uuid4())
    db.add(Budget(id=bid, ledger_id=ledger_id, category_id=category_id, amount=amount,
                  period_month=period_month, version=1, updated_at=_now_ms()))
    db.commit()
    return bid


def _get_issue(result: dict, kind: str) -> dict | None:
    return next((i for i in result["issues"] if i["kind"] == kind), None)


# ═══════════════════════════════════════════════════════════════════════
# 1. 余额铁律对账
# ═══════════════════════════════════════════════════════════════════════

class TestBalanceAudit:
    @pytest.mark.anyio
    async def test_expected_balance_formula(self, client, _test_db):
        token, user_id = await _register(client, "audit_balance")
        _, Session = _test_db
        db = Session()
        try:
            lid = str(uuid.uuid4())
            _seed_ledger(db, user_id, lid)
            acc_a = _add_account(db, lid, "现金", 100.0)
            acc_b = _add_account(db, lid, "微信零钱", 50.0)
            cat = _add_category(db, lid)
            _add_tx(db, lid, type_="expense", amount=35.5, account_id=acc_a, category_id=cat)
            _add_tx(db, lid, type_="income", amount=20.0, account_id=acc_a)
            _add_tx(db, lid, type_="transfer", amount=50.0, account_id=acc_a, target_account_id=acc_b)
            _add_tx(db, lid, type_="expense", amount=10.0, account_id=acc_a, affects=False)
            soft = _add_tx(db, lid, type_="expense", amount=99.0, account_id=acc_a)
            tx = db.query(Transaction).filter(Transaction.id == soft).first()
            tx.deleted_at = _now_ms()
            db.commit()
        finally:
            db.close()

        res = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token))
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["ledger_id"] == lid
        assert data["issues"] == [], str(data["issues"])
        by_name = {b["name"]: b for b in data["account_balances"]}
        assert by_name["现金"]["expected_balance"] == 34.5, by_name
        assert by_name["现金"]["delta"] == -65.5, by_name
        assert by_name["微信零钱"]["expected_balance"] == 100.0, by_name

    @pytest.mark.anyio
    async def test_self_transfer_ignored(self, client, _test_db):
        token, user_id = await _register(client, "audit_selftransfer")
        _, Session = _test_db
        db = Session()
        try:
            lid = str(uuid.uuid4())
            _seed_ledger(db, user_id, lid)
            acc = _add_account(db, lid, "现金", 100.0)
            _add_tx(db, lid, type_="transfer", amount=50.0, account_id=acc, target_account_id=acc)
        finally:
            db.close()
        res = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token))
        data = res.json()
        assert data["account_balances"][0]["expected_balance"] == 100.0


# ═══════════════════════════════════════════════════════════════════════
# 2. 数据完整性 issues
# ═══════════════════════════════════════════════════════════════════════

class TestIntegrityIssues:
    @pytest.mark.anyio
    async def test_orphan_and_invalid_records(self, client, _test_db):
        token, user_id = await _register(client, "audit_integrity")
        _, Session = _test_db
        db = Session()
        try:
            lid = str(uuid.uuid4())
            _seed_ledger(db, user_id, lid)
            acc = _add_account(db, lid, "现金", 0.0)
            _add_tx(db, lid, type_="expense", amount=10.0, account_id=str(uuid.uuid4()), category_id=str(uuid.uuid4()))
            _add_tx(db, lid, type_="weird", amount=-5.0, account_id=acc)
            _add_tx(db, lid, type_="transfer", amount=20.0, account_id=acc)
            _add_tx(db, lid, type_="transfer", amount=30.0, account_id=acc, target_account_id=str(uuid.uuid4()))
        finally:
            db.close()

        res = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token))
        data = res.json()
        kinds = {i["kind"] for i in data["issues"]}
        assert "orphan_account_ref" in kinds
        assert "orphan_category_ref" in kinds
        assert "invalid_type" in kinds
        assert "invalid_amount" in kinds
        assert "transfer_missing_target" in kinds
        assert "orphan_target_account_ref" in kinds
        err = [i for i in data["issues"] if i["severity"] == "error"]
        assert len(err) == 5
        warn = [i for i in data["issues"] if i["severity"] == "warning"]
        assert len(warn) == 1

    @pytest.mark.anyio
    async def test_soft_deleted_ledger_with_active_children(self, client, _test_db):
        token, user_id = await _register(client, "audit_softdel")
        _, Session = _test_db
        db = Session()
        try:
            lid = str(uuid.uuid4())
            _seed_ledger(db, user_id, lid)
            _add_account(db, lid, "现金", 0.0)
            ledger = db.query(Ledger).filter(Ledger.id == lid).first()
            ledger.deleted_at = _now_ms()
            db.commit()
        finally:
            db.close()
        res = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token))
        data = res.json()
        issue = _get_issue(data, "soft_deleted_ledger_active_children")
        assert issue is not None, str(data["issues"])
        assert issue["severity"] == "error"


# ═══════════════════════════════════════════════════════════════════════
# 3. 预算超支检查
# ═══════════════════════════════════════════════════════════════════════

class TestBudgetCheck:
    @pytest.mark.anyio
    async def test_budget_over_and_by_category(self, client, _test_db):
        token, user_id = await _register(client, "audit_budget")
        _, Session = _test_db
        db = Session()
        try:
            lid = str(uuid.uuid4())
            _seed_ledger(db, user_id, lid)
            acc = _add_account(db, lid, "现金", 0.0)
            cat_food = _add_category(db, lid, "餐饮")
            cat_travel = _add_category(db, lid, "出行")
            _add_tx(db, lid, type_="expense", amount=80.0, account_id=acc, category_id=cat_food, occurred_at="2026-12-01T12:00:00+08:00")
            _add_tx(db, lid, type_="expense", amount=50.0, account_id=acc, category_id=cat_travel, occurred_at="2026-12-02T12:00:00+08:00")
            _add_tx(db, lid, type_="expense", amount=200.0, account_id=acc, category_id=cat_food, occurred_at="2026-11-20T12:00:00+08:00")
            _add_budget(db, lid, 100.0, "2026-12", cat_food)
            _add_budget(db, lid, 30.0, "2026-12", cat_travel)
            _add_budget(db, lid, 500.0, "2026-12")
        finally:
            db.close()

        res = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token))
        data = res.json()
        bc = {str(b["category_id"] or "total"): b for b in data["budget_check"]}
        assert bc[cat_food]["spent"] == 80.0
        assert bc[cat_food]["over"] is False
        assert bc[cat_travel]["spent"] == 50.0
        assert bc[cat_travel]["over"] is True
        assert bc[cat_travel]["usage_percent"] == 166.7
        assert bc["total"]["spent"] == 130.0
        assert bc["total"]["over"] is False


# ═══════════════════════════════════════════════════════════════════════
# 4. 权限与摘要
# ═══════════════════════════════════════════════════════════════════════

class TestAuditAuthorization:
    @pytest.mark.anyio
    async def test_cross_user_forbidden_and_unauthenticated(self, client, _test_db):
        token_a, user_a = await _register(client, "audit_owner")
        token_b, _ = await _register(client, "audit_other")
        _, Session = _test_db
        db = Session()
        lid = str(uuid.uuid4())
        _seed_ledger(db, user_a, lid)
        db.close()

        res_b = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token_b))
        assert res_b.status_code == 403, res_b.text
        res_no = await client.get(f"/api/audit/ledgers/{lid}")
        assert res_no.status_code == 401
        res_a = await client.get(f"/api/audit/ledgers/{lid}", headers=_auth(token_a))
        assert res_a.status_code == 200

    @pytest.mark.anyio
    async def test_audit_all_summary_scoped_to_user(self, client, _test_db):
        token_a, user_a = await _register(client, "audit_summary_a")
        token_b, _ = await _register(client, "audit_summary_b")
        _, Session = _test_db
        db = Session()
        try:
            _seed_ledger(db, user_a, str(uuid.uuid4()), "A的账本")
            _seed_ledger(db, user_a, str(uuid.uuid4()), "A的第二个账本")
            _seed_ledger(db, user_a, str(uuid.uuid4()), "A的第三个账本")
        finally:
            db.close()

        res_a = await client.get("/api/audit/ledgers", headers=_auth(token_a))
        assert res_a.status_code == 200
        names = [l["ledger_name"] for l in res_a.json()["ledgers"]]
        assert len(names) == 3 and "A的账本" in names, names
        res_b = await client.get("/api/audit/ledgers", headers=_auth(token_b))
        assert res_b.status_code == 200
        assert res_b.json()["ledgers"] == []
