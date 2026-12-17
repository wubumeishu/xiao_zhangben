"""核心同步协议回归测试（Phase 3A 铁律 + 权限隔离）

覆盖：
- 推送新账本 + 子表记录 -> accepted，version=1，pull 可拉回完整字段
- 版本冲突不覆盖云端（严禁 LWW 静默覆盖），返回云端完整快照
- 业务字段完全一致的幂等重推 -> accepted，对齐云端 version，不制造冲突
- 双方均已软删除的幂等接受，且 pull 返回软删除记录
- 跨用户越权：不能写入他人账本、不能把他人账本改到自己名下、pull 看不到他人数据
- 遗留孤儿账本（无任何成员）可被首个写入者接管（兼容早期数据）
- 单默认账本防线：第二个 is_default=True 的新账本降级为 False
- 未知同步表 400 / 未鉴权 401
- /api/health 返回能力配置布尔值
"""
import os
import sys
import uuid
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.main import app  # noqa: E402
from app.db.database import Base, get_db  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.models import Ledger  # noqa: E402


@pytest.fixture(autouse=True)
def _test_db(monkeypatch):
    """每次测试用独立 in-memory SQLite，隔离测试。"""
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


# ─── 工具函数 ────────────────────────────────────────────────────────────────

async def _register(client: AsyncClient, username: str) -> tuple[str, str]:
    res = await client.post("/api/auth/register", json={"username": username, "password": "test123456"})
    assert res.status_code == 201, res.text
    data = res.json()
    return data["access_token"], data["user"]["id"]


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _push(client: AsyncClient, token: str, changes: dict):
    return await client.post("/api/sync/push", json={"changes": changes}, headers=_auth(token))


async def _pull(client: AsyncClient, token: str, since: int = 0):
    return await client.get(f"/api/sync/pull?since={since}", headers=_auth(token))


def _ledger_record(ledger_id: str, name: str = "测试账本", base_version: int = 0, **extra) -> dict:
    rec = {"id": ledger_id, "base_version": base_version, "name": name, "icon": "💰", "is_default": True}
    rec.update(extra)
    return rec


async def _create_ledger(client: AsyncClient, token: str, ledger_id: str | None = None, name: str = "测试账本") -> str:
    lid = ledger_id or str(uuid.uuid4())
    res = await _push(client, token, {"ledgers": [_ledger_record(lid, name)]})
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["conflicts"] == [], data
    return lid


def _find(records: list[dict], rec_id: str) -> dict | None:
    return next((r for r in records if r["id"] == rec_id), None)


# ═══════════════════════════════════════════════════════════════════════════
# 1. 基础推送 / 拉取
# ═══════════════════════════════════════════════════════════════════════════

class TestSyncBasics:
    @pytest.mark.anyio
    async def test_push_new_ledger_and_child_records(self, client):
        token, _ = await _register(client, "sync_basic")
        lid, acc_id, cat_id, tx_id, bd_id, at_id = (str(uuid.uuid4()) for _ in range(6))
        changes = {
            "ledgers": [_ledger_record(lid, "我的账本")],
            "accounts": [{
                "id": acc_id, "base_version": 0, "ledger_id": lid,
                "name": "现金", "type": "现金", "initial_balance": 100.0,
            }],
            "categories": [{
                "id": cat_id, "base_version": 0, "ledger_id": lid,
                "name": "餐饮", "type": "expense", "icon": "🍚", "color": "#F59E0B", "sort_order": 1,
            }],
            "transactions": [{
                "id": tx_id, "base_version": 0, "ledger_id": lid,
                "account_id": acc_id, "category_id": cat_id, "type": "expense",
                "amount": 35.5, "affects_account": True, "note": "午饭",
                "occurred_at": "2026-12-16T12:00:00+08:00",
            }],
            "budgets": [{
                "id": bd_id, "base_version": 0, "ledger_id": lid,
                "category_id": cat_id, "amount": 1000.0, "period_month": "2026-12",
            }],
            "account_types": [{
                "id": at_id, "base_version": 0, "ledger_id": lid,
                "name": "虚拟账户", "icon": "🎮",
            }],
        }
        res = await _push(client, token, changes)
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["conflicts"] == []
        assert len(data["accepted"]) == 6
        assert all(a["new_version"] == 1 for a in data["accepted"])

        pull = await _pull(client, token)
        assert pull.status_code == 200, pull.text
        records = pull.json()["records"]
        for table in ("ledgers", "accounts", "categories", "transactions", "budgets", "account_types"):
            assert len(records[table]) == 1, f"{table} 应拉回 1 条"
        assert records["ledgers"][0]["name"] == "我的账本"
        assert records["ledgers"][0]["version"] == 1
        tx = records["transactions"][0]
        assert tx["amount"] == 35.5
        assert tx["affects_account"] is True
        assert tx["note"] == "午饭"
        assert tx["occurred_at"] == "2026-12-16T12:00:00+08:00"
        assert records["accounts"][0]["initial_balance"] == 100.0

    @pytest.mark.anyio
    async def test_pull_since_filters_updated_at(self, client):
        token, _ = await _register(client, "sync_since")
        lid = str(uuid.uuid4())
        res = await _push(client, token, {"ledgers": [_ledger_record(lid, "账本A")]})
        assert res.status_code == 200
        server_time = res.json()["server_time"]

        # since == 本次写入时间 -> updated_at > since 不成立，返回空
        empty = await _pull(client, token, since=server_time)
        assert empty.status_code == 200
        assert all(len(v) == 0 for v in empty.json()["records"].values())

        # 更新后 updated_at > since，应能拉到
        upd = await _push(client, token, {"ledgers": [_ledger_record(lid, "账本A改", base_version=1)]})
        assert upd.status_code == 200
        assert upd.json()["accepted"][0]["new_version"] == 2
        pull = await _pull(client, token, since=server_time)
        ledgers = pull.json()["records"]["ledgers"]
        assert len(ledgers) == 1 and ledgers[0]["name"] == "账本A改"

    @pytest.mark.anyio
    async def test_unknown_table_400_and_unauthenticated_401(self, client):
        token, _ = await _register(client, "sync_guard")
        res = await _push(client, token, {"not_a_table": [{"id": "x", "base_version": 0}]})
        assert res.status_code == 400, res.text

        no_auth_push = await client.post("/api/sync/push", json={"changes": {}})
        assert no_auth_push.status_code == 401
        no_auth_pull = await client.get("/api/sync/pull?since=0")
        assert no_auth_pull.status_code == 401


# ═══════════════════════════════════════════════════════════════════════════
# 2. 显式冲突处理（严禁 LWW 静默覆盖）
# ═══════════════════════════════════════════════════════════════════════════

class TestSyncConflict:
    @pytest.mark.anyio
    async def test_conflict_does_not_overwrite_cloud(self, client):
        token, _ = await _register(client, "sync_conflict")
        lid = await _create_ledger(client, token, name="云端名")

        # base_version=0 落后于云端 version=1 -> 冲突，拒绝写入
        res = await _push(client, token, {"ledgers": [_ledger_record(lid, "本地名", base_version=0)]})
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["accepted"] == []
        assert len(data["conflicts"]) == 1
        conf = data["conflicts"][0]
        assert conf["table"] == "ledgers"
        assert conf["id"] == lid
        assert conf["client_record"]["name"] == "本地名"
        assert conf["cloud_record"]["name"] == "云端名"
        assert conf["cloud_record"]["version"] == 1

        # 云端数据未被覆盖
        pull = await _pull(client, token)
        cloud = _find(pull.json()["records"]["ledgers"], lid)
        assert cloud["name"] == "云端名"
        assert cloud["version"] == 1

        # 用户按冲突快照用正确 base_version 重试 -> 接受并升版
        retry = await _push(client, token, {"ledgers": [_ledger_record(lid, "本地名", base_version=1)]})
        assert retry.status_code == 200
        assert retry.json()["conflicts"] == []
        assert retry.json()["accepted"][0]["new_version"] == 2
        pull2 = await _pull(client, token)
        assert _find(pull2.json()["records"]["ledgers"], lid)["name"] == "本地名"

    @pytest.mark.anyio
    async def test_idempotent_same_fields_aligns_version(self, client):
        token, _ = await _register(client, "sync_idem")
        lid = await _create_ledger(client, token, name="原始")
        upd = await _push(client, token, {"ledgers": [_ledger_record(lid, "改1", base_version=1)]})
        assert upd.json()["accepted"][0]["new_version"] == 2

        # 同样的业务字段 + 落后的 base_version：幂等接受、对齐云端 version，不制造冲突
        again = await _push(client, token, {"ledgers": [_ledger_record(lid, "改1", base_version=1)]})
        assert again.status_code == 200
        data = again.json()
        assert data["conflicts"] == []
        assert data["accepted"][0]["new_version"] == 2
        pull = await _pull(client, token)
        assert _find(pull.json()["records"]["ledgers"], lid)["version"] == 2

    @pytest.mark.anyio
    async def test_soft_delete_idempotent_and_pull_contains_deleted(self, client):
        token, _ = await _register(client, "sync_del")
        lid = await _create_ledger(client, token)
        acc_id = str(uuid.uuid4())
        res = await _push(client, token, {"accounts": [{
            "id": acc_id, "base_version": 0, "ledger_id": lid,
            "name": "现金", "type": "现金", "initial_balance": 0.0,
        }]})
        assert res.status_code == 200

        deleted_at = 1730000000000
        d1 = await _push(client, token, {"accounts": [{
            "id": acc_id, "base_version": 1, "ledger_id": lid, "deleted_at": deleted_at,
        }]})
        assert d1.status_code == 200, d1.text
        assert d1.json()["conflicts"] == []
        assert d1.json()["accepted"][0]["new_version"] == 2

        # 双方均已软删除：再次推送幂等接受，不冲突
        d2 = await _push(client, token, {"accounts": [{
            "id": acc_id, "base_version": 1, "ledger_id": lid, "deleted_at": deleted_at,
        }]})
        assert d2.status_code == 200, d2.text
        assert d2.json()["conflicts"] == []
        assert d2.json()["accepted"][0]["new_version"] == 2

        # pull 必须包含软删除记录，客户端才能感知另一端删除
        pull = await _pull(client, token)
        deleted = _find(pull.json()["records"]["accounts"], acc_id)
        assert deleted is not None
        assert deleted["deleted_at"] == deleted_at


# ═══════════════════════════════════════════════════════════════════════════
# 3. 权限隔离 / 越权防护
# ═══════════════════════════════════════════════════════════════════════════

class TestSyncAuthorization:
    @pytest.mark.anyio
    async def test_cross_user_cannot_push_into_other_ledger(self, client):
        token_a, _ = await _register(client, "sync_owner_a")
        token_b, _ = await _register(client, "sync_intruder_b")
        lid = await _create_ledger(client, token_a, name="A的账本")

        # B 尝试往 A 的账本推交易 -> 403
        tx_id = str(uuid.uuid4())
        attack_tx = await _push(client, token_b, {"transactions": [{
            "id": tx_id, "base_version": 0, "ledger_id": lid,
            "type": "expense", "amount": 1.0, "affects_account": True,
            "occurred_at": "2026-12-16T12:00:00+08:00",
        }]})
        assert attack_tx.status_code == 403, attack_tx.text

        # B 尝试直接把 A 的账本推到自己名下（同名同 id 更新/接管）-> 403
        attack_ledger = await _push(client, token_b, {"ledgers": [_ledger_record(lid, "被B接管", base_version=0)]})
        assert attack_ledger.status_code == 403, attack_ledger.text

        # B 尝试推账户到 A 的账本 -> 403
        attack_acc = await _push(client, token_b, {"accounts": [{
            "id": str(uuid.uuid4()), "base_version": 0, "ledger_id": lid,
            "name": "入侵账户", "type": "现金", "initial_balance": 0.0,
        }]})
        assert attack_acc.status_code == 403, attack_acc.text

        # B pull 看不到 A 的任何数据
        pull_b = await _pull(client, token_b)
        assert pull_b.status_code == 200
        records_b = pull_b.json()["records"]
        for table, rows in records_b.items():
            assert rows == [], f"B 不应看到 {table} 数据"

        # A 的数据完好且 A 仍可继续写入
        pull_a = await _pull(client, token_a)
        ledger_a = _find(pull_a.json()["records"]["ledgers"], lid)
        assert ledger_a["name"] == "A的账本"
        assert ledger_a["version"] == 1
        upd = await _push(client, token_a, {"ledgers": [_ledger_record(lid, "A改名", base_version=1)]})
        assert upd.status_code == 200
        assert upd.json()["accepted"][0]["new_version"] == 2

    @pytest.mark.anyio
    async def test_orphan_ledger_without_members_can_be_claimed(self, client, _test_db):
        """遗留孤儿账本（云端有 ledger 但无任何成员）：首个写入者补 owner 放行。"""
        token, user_id = await _register(client, "sync_orphan")
        lid = str(uuid.uuid4())
        _, TestSession = _test_db
        db = TestSession()
        try:
            db.add(Ledger(id=lid, name="孤儿账本", icon="💰", is_default=False, version=1, updated_at=1))
            db.commit()
        finally:
            db.close()

        res = await _push(client, token, {"ledgers": [_ledger_record(lid, "孤儿账本", base_version=1)]})
        assert res.status_code == 200, res.text
        assert res.json()["conflicts"] == []
        assert res.json()["accepted"][0]["new_version"] == 2
        pull = await _pull(client, token)
        assert _find(pull.json()["records"]["ledgers"], lid) is not None

    @pytest.mark.anyio
    async def test_second_default_ledger_downgraded(self, client):
        token, _ = await _register(client, "sync_default")
        lid1, lid2 = str(uuid.uuid4()), str(uuid.uuid4())
        r1 = await _push(client, token, {"ledgers": [_ledger_record(lid1, "默认1", is_default=True)]})
        assert r1.status_code == 200
        r2 = await _push(client, token, {"ledgers": [_ledger_record(lid2, "默认2", is_default=True)]})
        assert r2.status_code == 200, r2.text
        pull = await _pull(client, token)
        ledgers = pull.json()["records"]["ledgers"]
        l1, l2 = _find(ledgers, lid1), _find(ledgers, lid2)
        assert l1["is_default"] is True
        assert l2["is_default"] is False, "第二个默认账本应被降级为 False（单默认防线）"


# ═══════════════════════════════════════════════════════════════════════════
# 4. 健康检查
# ═══════════════════════════════════════════════════════════════════════════

class TestHealth:
    @pytest.mark.anyio
    async def test_health_reports_config_flags(self, client):
        res = await client.get("/api/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        assert isinstance(data["wechat_configured"], bool)
        assert isinstance(data["ai_configured"], bool)

        with patch.object(settings, "WECHAT_APPID", "wx_appid"), \
             patch.object(settings, "WECHAT_APPSECRET", "wx_secret"), \
             patch.object(settings, "AI_API_KEY", "sk-test"):
            res2 = await client.get("/api/health")
            assert res2.json()["wechat_configured"] is True
            assert res2.json()["ai_configured"] is True

        with patch.object(settings, "WECHAT_APPID", ""), \
             patch.object(settings, "WECHAT_APPSECRET", ""), \
             patch.object(settings, "AI_API_KEY", ""):
            res3 = await client.get("/api/health")
            assert res3.json()["wechat_configured"] is False
            assert res3.json()["ai_configured"] is False
