"""Phase 3A 双设备增量同步 + 显式冲突 自动化测试

模拟设备 A 与设备 B 登录同一账号，跑 4 个核心场景：
  1. 设备 A 推送新账本/账户/流水 -> accepted 且 version=1
  2. 设备 B pull(since=0) -> 拉取设备 A 全部数据
  3. 修改冲突：A/B 同基于 version=1 改同一笔流水金额，A 先 push 成功(v=2)，
     B 再 push(base_version=1) -> 云端拒绝，该记录进 conflicts[] 且返回完整云端快照
  4. 删改冲突：A 软删除该流水(云端 version=3)，B 基于 version=2 修改该流水再 push
     -> 触发冲突，返回云端含 deleted_at 的快照

运行：先启动后端（python -m uvicorn app.main:app --port 8096），
然后  python sync_smoke_test.py
"""
import sys
import time
import uuid
import httpx

BASE = "http://127.0.0.1:8096"


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def register(username: str, password: str = "secret123") -> dict:
    r = httpx.post(f"{BASE}/api/auth/register",
                   json={"username": username, "password": password}, timeout=10)
    r.raise_for_status()
    return r.json()


def login(username: str, password: str = "secret123") -> dict:
    r = httpx.post(f"{BASE}/api/auth/login",
                   json={"account": username, "password": password}, timeout=10)
    r.raise_for_status()
    return r.json()


def headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def push(token: str, changes: dict) -> dict:
    r = httpx.post(f"{BASE}/api/sync/push",
                   json={"changes": changes}, headers=headers(token), timeout=15)
    r.raise_for_status()
    return r.json()


def pull(token: str, since: int = 0) -> dict:
    r = httpx.get(f"{BASE}/api/sync/pull",
                  params={"since": since}, headers=headers(token), timeout=15)
    r.raise_for_status()
    return r.json()


def record(table_fields: dict, rid: str, base_version: int,
           deleted_at=None, **extra) -> dict:
    """构造一条推送记录（扁平契约：同步元字段 + 业务字段同层，服务端 extra='allow' 接收）。"""
    return {
        "id": rid,
        "base_version": base_version,
        "deleted_at": deleted_at,
        **table_fields,
        **extra,
    }


def check(cond: bool, label: str) -> bool:
    mark = "[OK]" if cond else "[FAIL]"
    print(f"  {mark} {label}")
    return cond


def main() -> int:
    print(f"Sync smoke test -> {BASE}")
    uname = f"sync_{uuid.uuid4().hex[:8]}"
    reg = register(uname)
    user_id = reg["user"]["id"]
    token_a = login(uname)["access_token"]
    token_b = login(uname)["access_token"]
    print(f"  [INFO] 注册账号 {uname} (user_id={user_id[:8]}...), 设备 A/B 各持一个 token")

    ok = True
    ledger_id = str(uuid.uuid4())
    account_id = str(uuid.uuid4())
    category_id = str(uuid.uuid4())
    tx_id = str(uuid.uuid4())
    budget_id = str(uuid.uuid4())
    atype_id = str(uuid.uuid4())

    # ---------- 场景 1：设备 A 推送新账本/账户/流水 ----------
    print("\n[场景 1] 设备 A 推送新账本 / 账户 / 流水 -> accepted, version=1")
    resp = push(token_a, {
        "ledgers": [record({"name": "同步测试账本", "icon": "💰", "is_default": True},
                           ledger_id, 0)],
        "accounts": [record({"ledger_id": ledger_id, "name": "现金", "type": "现金",
                             "initial_balance": 100.0},
                            account_id, 0)],
        "categories": [record({"ledger_id": ledger_id, "name": "餐饮", "type": "expense",
                               "icon": "🍚", "color": "#F59E0B", "sort_order": 1},
                              category_id, 0)],
        "transactions": [record({"ledger_id": ledger_id, "account_id": account_id,
                                 "category_id": category_id, "type": "expense",
                                 "amount": 20.0, "affects_account": True,
                                 "note": "午餐", "occurred_at": now_iso()},
                                tx_id, 0)],
        "budgets": [record({"ledger_id": ledger_id, "category_id": None,
                            "amount": 500.0, "period_month": time.strftime("%Y-%m")},
                           budget_id, 0)],
        "account_types": [record({"ledger_id": ledger_id, "name": "现金", "icon": "💵"},
                                 atype_id, 0)],
    })
    acc = resp["accepted"]
    acc_ids = {(a["table"], a["id"]): a["new_version"] for a in acc}
    ok &= check(len(acc) == 6, f"accepted 共 {len(acc)} 条（期望 6）")
    ok &= check(all(v == 1 for v in acc_ids.values()), "所有新建记录 version=1")
    ok &= check(("transactions", tx_id) in acc_ids, "流水已 accepted")
    print(f"    server_time={resp['server_time']}")
    print(f"    accepted ids: {[(a['table'], a['id'][:4]) for a in acc]}")

    # ---------- 场景 2：设备 B pull(since=0) 拉取全部 ----------
    print("\n[场景 2] 设备 B pull(since=0) -> 拉取设备 A 全部数据")
    pulled = pull(token_b, 0)
    p_tx = pulled["records"]["transactions"]
    ok &= check(len(pulled["records"]["ledgers"]) >= 1, "拉到 ledgers")
    ok &= check(any(t["id"] == tx_id for t in p_tx), f"拉到流水 {tx_id[:4]}...")
    ok &= check(any(a["id"] == account_id for a in pulled["records"]["accounts"]), "拉到 accounts")
    ok &= check(any(c["id"] == category_id for c in pulled["records"]["categories"]), "拉到 categories")
    print(f"    拉到 transactions={len(p_tx)}, server_time={pulled['server_time']}")

    # ---------- 场景 3：修改冲突 ----------
    print("\n[场景 3] 修改冲突：A/B 同基于 version=1 改同一笔流水金额")
    # 设备 A 先 push：base_version=1 -> 成功，云端 version=2
    r_a = push(token_a, {"transactions": [
        record({"ledger_id": ledger_id, "account_id": account_id,
                "category_id": category_id, "type": "expense",
                "amount": 35.0, "affects_account": True,
                "note": "午餐(改)", "occurred_at": now_iso()},
                tx_id, 1)]})
    a_acc = {(x["table"], x["id"]): x["new_version"] for x in r_a["accepted"]}
    ok &= check(("transactions", tx_id) in a_acc and a_acc[("transactions", tx_id)] == 2,
                "设备 A 修改成功 -> 云端 version=2")
    ok &= check(len(r_a["conflicts"]) == 0, "设备 A 无冲突")

    # 设备 B 基于 base_version=1（陈旧）再 push -> 必须冲突
    r_b = push(token_b, {"transactions": [
        record({"ledger_id": ledger_id, "account_id": account_id,
                "category_id": category_id, "type": "expense",
                "amount": 99.0, "affects_account": True,
                "note": "午餐(B改)", "occurred_at": now_iso()},
                tx_id, 1)]})
    confs = [c for c in r_b["conflicts"] if c["id"] == tx_id]
    ok &= check(len(r_b["accepted"]) == 0, "设备 B 无 accepted（被拒绝）")
    ok &= check(len(confs) == 1, "设备 B 触发 1 条冲突")
    if confs:
        c = confs[0]
        cloud = c["cloud_record"]
        ok &= check(cloud.get("version") == 2, f"冲突返回云端 version=2（实际 {cloud.get('version')}）")
        ok &= check(cloud.get("amount") == 35.0, "云端快照 amount=35（设备 A 的值）")
        ok &= check(c["client_record"].get("amount") == 99.0, "客户端快照 amount=99（设备 B 的值）")
        ok &= check("deleted_at" in cloud, "云端快照含 deleted_at 字段")
        print(f"    冲突：client.amount={c['client_record'].get('amount')} vs cloud.amount={cloud.get('amount')}(v{cloud.get('version')})")

    # ---------- 场景 4：删改冲突 ----------
    print("\n[场景 4] 删改冲突：A 软删除流水(version=3)，B 基于 version=2 修改再 push")
    # 设备 A 软删除：base_version=2 -> 成功，云端 version=3, deleted_at 非空
    r_del = push(token_a, {"transactions": [
        record({"ledger_id": ledger_id, "account_id": account_id,
                "category_id": category_id, "type": "expense",
                "amount": 35.0, "affects_account": True,
                "note": "午餐(改)", "occurred_at": now_iso()},
                tx_id, 2, deleted_at=int(time.time() * 1000))]} )
    del_acc = {(x["table"], x["id"]): x["new_version"] for x in r_del["accepted"]}
    ok &= check(("transactions", tx_id) in del_acc and del_acc[("transactions", tx_id)] == 3,
                "设备 A 软删除成功 -> 云端 version=3")

    # 设备 B 基于 base_version=2 修改（陈旧）-> 必须冲突，且云端快照含 deleted_at
    r_b2 = push(token_b, {"transactions": [
        record({"ledger_id": ledger_id, "account_id": account_id,
                "category_id": category_id, "type": "expense",
                "amount": 42.0, "affects_account": True,
                "note": "午餐(B再改)", "occurred_at": now_iso()},
                tx_id, 2)]})
    confs2 = [c for c in r_b2["conflicts"] if c["id"] == tx_id]
    ok &= check(len(r_b2["accepted"]) == 0, "设备 B 无 accepted")
    ok &= check(len(confs2) == 1, "设备 B 触发 1 条删改冲突")
    if confs2:
        cloud2 = confs2[0]["cloud_record"]
        ok &= check(cloud2.get("version") == 3, f"云端 version=3（实际 {cloud2.get('version')}）")
        ok &= check(cloud2.get("deleted_at") is not None, "云端快照含非空 deleted_at")
        print(f"    删改冲突：cloud.version={cloud2.get('version')}, cloud.deleted_at={cloud2.get('deleted_at')}")

    print()
    if ok:
        print("=== ALL SYNC SCENARIOS PASSED ===")
        return 0
    else:
        print("=== SYNC FAILURES DETECTED ===")
        return 1


if __name__ == "__main__":
    sys.exit(main())
