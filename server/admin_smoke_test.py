"""Phase 4A-1 自动化冒烟测试（独立临时 SQLite，不污染 dev.db）

6 个场景：
  1. 普通用户访问 /api/admin/overview -> 403
  2. 提升为管理员后访问 /api/admin/overview + /api/admin/users -> 200 且计数准确
  3. 管理员禁用普通用户后，该普通用户登录和 /api/auth/me 均 403
  4. 管理员为普通用户重置密码后，重新启用并可用新密码登录
  5. 管理员尝试禁用 / 删除自己 -> 400
  6. 管理员查询 /api/admin/ledgers 和删除测试用户 -> 200

运行：python server/admin_smoke_test.py
退出码 0 = 全绿，1 = 有失败。
"""
import os
import sys
import tempfile
import uuid

# 用临时 SQLite 文件，避免污染 dev.db
_tmp_dir = tempfile.mkdtemp(prefix="xiaozhangben_smoke_")
_tmp_db = os.path.join(_tmp_dir, "smoke.db")
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db}"
os.environ["JWT_SECRET"] = "smoke-secret-4a1"

# 把 server/ 加进 sys.path，让 app.* 可导入
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient  # noqa: E402
from app.db.database import Base, engine, ensure_user_schema, SessionLocal  # noqa: E402
from app.models import User  # noqa: E402
from app.main import app  # noqa: E402

# 显式建表 + 幂等迁移（TestClient 不会触发 on_event startup）
Base.metadata.create_all(bind=engine)
_migrated = ensure_user_schema()

client = TestClient(app)

# ───────── 工具函数 ─────────
_passed = 0
_failed = 0
_failures: list[str] = []


def check(cond: bool, label: str, detail: str = "") -> bool:
    global _passed, _failed
    if cond:
        _passed += 1
        print(f"  [OK] {label}")
        return True
    _failed += 1
    _failures.append(label + (f" -> {detail}" if detail else ""))
    print(f"  [FAIL] {label} -> {detail}")
    return False


def register_user(username: str, password: str = "secret123") -> tuple[dict, str]:
    r = client.post("/api/auth/register", json={"username": username, "password": password})
    assert r.status_code in (200, 201), f"register {username} -> {r.status_code} {r.text}"
    body = r.json()
    token = body["access_token"]
    return body["user"], token


def admin_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def promote_user(username: str, admin_token: str, target_token: str) -> None:
    """通过 admin 的 /api/admin/users/{id} 把某用户升为 admin。"""
    # 先查 user id
    r = client.get("/api/admin/users?q=" + username, headers=admin_headers(admin_token))
    assert r.status_code == 200, f"list users -> {r.status_code} {r.text}"
    items = r.json()["items"]
    target = next((i for i in items if i["username"] == username), None)
    assert target is not None, f"user {username} not found in admin list"
    r2 = client.patch(f"/api/admin/users/{target['id']}",
                      json={"role": "admin"},
                      headers=admin_headers(admin_token))
    assert r2.status_code == 200, f"promote {username} -> {r2.status_code} {r2.text}"


def main() -> int:
    print(f"Smoke test (temp db: {_tmp_db})")

    # 准备用户
    normal_username = f"normal_{uuid.uuid4().hex[:8]}"
    admin_username = f"admin_{uuid.uuid4().hex[:8]}"

    print("\n── 场景 0: 准备用户 ──")
    normal_user, normal_token = register_user(normal_username)
    check(True, f"注册普通用户 {normal_username}")
    admin_user, admin_token = register_user(admin_username)
    check(True, f"注册管理员候选 {admin_username}")

    # ─────────────────────────────────────
    print("\n── 场景 1: 普通用户访问 /api/admin/overview -> 403 ──")
    r = client.get("/api/admin/overview", headers=admin_headers(normal_token))
    check(r.status_code == 403, "普通用户访问 /api/admin/overview",
          f"got {r.status_code}, body={r.text[:120]}")
    # 普通用户访问 /api/admin/users 也是 403
    r = client.get("/api/admin/users", headers=admin_headers(normal_token))
    check(r.status_code == 403, "普通用户访问 /api/admin/users",
          f"got {r.status_code}")

    # ─────────────────────────────────────
    print("\n── 场景 2: 提升为管理员 -> 访问 200 且计数准确 ──")
    # 用一个 bootstrap 管理员（直接改 DB 写 role='admin'，避免依赖其他接口）
    from app.db.database import SessionLocal
    from app.models import User
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == admin_username).first()
        u.role = "admin"
        db.commit()
    finally:
        db.close()
    # 重新登录拿到新 token（role 已变）
    r = client.post("/api/auth/login", json={"account": admin_username, "password": "secret123"})
    check(r.status_code == 200, "管理员登录", f"got {r.status_code} {r.text[:120]}")
    admin_token = r.json()["access_token"]

    r = client.get("/api/admin/overview", headers=admin_headers(admin_token))
    check(r.status_code == 200, "管理员访问 /api/admin/overview", f"got {r.status_code} {r.text[:120]}")
    if r.status_code == 200:
        body = r.json()
        # 当前 db 至少有 2 个用户、0 个账本
        check(body["total_users"] >= 2, f"total_users={body['total_users']} >= 2", str(body))
        check(body["admin_users"] == 1, f"admin_users={body['admin_users']} == 1", str(body))
        check("daily_trend" in body, "daily_trend 存在")
        check(len(body["daily_trend"]["dates"]) == 14, "daily_trend 含 14 天")
        check("db_size_bytes" in body and body["db_size_bytes"] > 0,
              f"db_size_bytes={body.get('db_size_bytes')} > 0")

    r = client.get("/api/admin/users", headers=admin_headers(admin_token))
    check(r.status_code == 200, "管理员访问 /api/admin/users", f"got {r.status_code}")
    if r.status_code == 200:
        items = r.json()["items"]
        normal_item = next((i for i in items if i["username"] == normal_username), None)
        check(normal_item is not None, "普通用户在列表中")
        if normal_item:
            check(normal_item["role"] == "user", "普通用户 role='user'")
            check(normal_item["is_active"] is True, "普通用户 is_active=True")

    # ─────────────────────────────────────
    print("\n── 场景 3: 管理员禁用普通用户 -> 普通用户登录 / me 都 403 ──")
    r = client.get("/api/admin/users?q=" + normal_username, headers=admin_headers(admin_token))
    check(r.status_code == 200, "查询普通用户", f"got {r.status_code}")
    normal_item = r.json()["items"][0]
    r = client.patch(f"/api/admin/users/{normal_item['id']}",
                     json={"is_active": False},
                     headers=admin_headers(admin_token))
    check(r.status_code == 200, "禁用普通用户", f"got {r.status_code} {r.text[:120]}")

    # 普通用户重新登录
    r = client.post("/api/auth/login", json={"account": normal_username, "password": "secret123"})
    check(r.status_code == 403, "被禁用用户登录 -> 403", f"got {r.status_code} {r.text[:120]}")

    # 被禁用用户持旧 token 访问 /me
    r = client.get("/api/auth/me", headers=admin_headers(normal_token))
    check(r.status_code == 403, "被禁用用户 /me -> 403", f"got {r.status_code} {r.text[:120]}")

    # 被禁用用户持旧 token 访问同步接口
    r = client.get("/api/sync/pull?since=0", headers=admin_headers(normal_token))
    check(r.status_code == 403, "被禁用用户 /sync/pull -> 403", f"got {r.status_code}")

    # ─────────────────────────────────────
    print("\n── 场景 4: 管理员重置密码 + 重新启用 -> 可用新密码登录 ──")
    new_pw = "newpass123"
    r = client.post(f"/api/admin/users/{normal_item['id']}/reset-password",
                    json={"new_password": new_pw},
                    headers=admin_headers(admin_token))
    check(r.status_code == 200, "重置密码", f"got {r.status_code} {r.text[:120]}")

    # 旧密码登录应 401
    r = client.post("/api/auth/login", json={"account": normal_username, "password": "secret123"})
    check(r.status_code == 401, "旧密码登录 -> 401", f"got {r.status_code}")

    # 重新启用
    r = client.patch(f"/api/admin/users/{normal_item['id']}",
                     json={"is_active": True},
                     headers=admin_headers(admin_token))
    check(r.status_code == 200, "重新启用", f"got {r.status_code} {r.text[:120]}")

    # 新密码登录成功
    r = client.post("/api/auth/login", json={"account": normal_username, "password": new_pw})
    check(r.status_code == 200, "新密码登录成功", f"got {r.status_code} {r.text[:120]}")

    # ─────────────────────────────────────
    print("\n── 场景 5: 管理员尝试禁用 / 删除自己 -> 400 ──")
    r = client.get("/api/admin/users?q=" + admin_username, headers=admin_headers(admin_token))
    admin_item = r.json()["items"][0]
    r = client.patch(f"/api/admin/users/{admin_item['id']}",
                     json={"is_active": False},
                     headers=admin_headers(admin_token))
    check(r.status_code == 400, "禁用自己 -> 400", f"got {r.status_code} {r.text[:120]}")

    r = client.patch(f"/api/admin/users/{admin_item['id']}",
                     json={"role": "user"},
                     headers=admin_headers(admin_token))
    check(r.status_code == 400, "降级自己 -> 400", f"got {r.status_code} {r.text[:120]}")

    r = client.delete(f"/api/admin/users/{admin_item['id']}",
                      headers=admin_headers(admin_token))
    check(r.status_code == 400, "删除自己 -> 400", f"got {r.status_code} {r.text[:120]}")

    # ─────────────────────────────────────
    print("\n── 场景 6: 管理员查询 /ledgers + 删除测试用户 -> 200 ──")
    r = client.get("/api/admin/ledgers", headers=admin_headers(admin_token))
    check(r.status_code == 200, "查询 /api/admin/ledgers", f"got {r.status_code} {r.text[:120]}")
    if r.status_code == 200:
        body = r.json()
        check("items" in body and "total" in body, "ledgers 列表结构完整")

    # 创建一个第三方的「测试用户」用于删除
    test_username = f"testuser_{uuid.uuid4().hex[:8]}"
    test_user, test_token = register_user(test_username)
    test_user_id = test_user["id"]

    # 删除测试用户（他没有任何独占账本，应该正常 200）
    r = client.delete(f"/api/admin/users/{test_user_id}", headers=admin_headers(admin_token))
    check(r.status_code == 200, "删除测试用户 -> 200", f"got {r.status_code} {r.text[:120]}")
    # 再查应该 404
    r = client.get("/api/admin/users?q=" + test_username, headers=admin_headers(admin_token))
    check(r.status_code == 200 and r.json()["total"] == 0,
          "测试用户已被删除（total=0）", f"total={r.json().get('total') if r.status_code == 200 else 'n/a'}")

    # ─────────────────────────────────────
    print("\n── 场景 7: 游客设备 ping + 转正 ──")
    # 先拿一个 baseline
    r = client.get("/api/admin/overview", headers=admin_headers(admin_token))
    baseline_guest_total = r.json()["guest_devices_total"]
    check(r.status_code == 200, "baseline overview 成功")

    # 7.1 匿名 ping（不带 Token）
    dev_id = "smoke_dev_" + uuid.uuid4().hex[:8]
    r = client.post("/api/telemetry/ping", json={"device_id": dev_id, "platform": "mobile"})
    check(r.status_code == 200, "匿名 ping -> 200", f"got {r.status_code} {r.text[:120]}")

    # guest_devices_total 应 +1
    r = client.get("/api/admin/overview", headers=admin_headers(admin_token))
    body = r.json()
    check(body["guest_devices_total"] == baseline_guest_total + 1,
          f"游客 ping 后 guest_devices_total 增 1（{baseline_guest_total} -> {body['guest_devices_total']}）",
          str(body))

    # 7.2 同一 device_id 携带登录 Token 再次 ping -> 自动转正
    r = client.post("/api/telemetry/ping",
                    json={"device_id": dev_id, "platform": "mobile"},
                    headers=admin_headers(normal_token))
    check(r.status_code == 200, "带 Token ping -> 200", f"got {r.status_code} {r.text[:120]}")

    # guest_devices_total 应回落到 baseline（该设备已绑定 user）
    r = client.get("/api/admin/overview", headers=admin_headers(admin_token))
    body = r.json()
    check(body["guest_devices_total"] == baseline_guest_total,
          f"转正后 guest_devices_total 回落（{body['guest_devices_total']} == {baseline_guest_total}）",
          str(body))

    # platform_stats 应反映该设备
    check(body["platform_stats"].get("mobile", 0) >= 1,
          f"platform_stats.mobile >= 1，实际 {body['platform_stats'].get('mobile')}")

    # ─────────────────────────────────────
    print()
    print(f"=== {_passed} passed, {_failed} failed ===")
    if _failed:
        for f in _failures:
            print(f"  [FAIL] {f}")
        return 1
    print("=== ALL PASSED ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
