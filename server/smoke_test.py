"""自动化冒烟脚本：health -> register -> login -> me"""
import sys
import httpx

BASE = "http://127.0.0.1:8096"


def check(status: int, label: str) -> bool:
    ok = status == 200 or status == 201
    mark = "[OK]" if ok else "[FAIL]"
    print(f"  {mark} {label} -> {status}")
    return ok


def main():
    print(f"Smoke test -> {BASE}")
    client = httpx.Client(timeout=10)
    all_ok = True

    # 1) 健康检查
    r = client.get(f"{BASE}/api/health")
    all_ok &= check(r.status_code, "GET /api/health")

    # 2) 注册（唯一用户名）
    import uuid
    uname = f"test_{uuid.uuid4().hex[:8]}"
    r = client.post(f"{BASE}/api/auth/register", json={
        "username": uname,
        "password": "secret123",
    })
    all_ok &= check(r.status_code, f"POST /api/auth/register ({uname})")
    if r.status_code in (200, 201):
        tokens = r.json()
        access = tokens["access_token"]
        refresh = tokens["refresh_token"]
        print(f"    access_token: {access[:40]}...")
        print(f"    refresh_token: {refresh[:40]}...")

        # 3) 登录
        r = client.post(f"{BASE}/api/auth/login", json={
            "account": uname,
            "password": "secret123",
        })
        all_ok &= check(r.status_code, "POST /api/auth/login")

        # 4) /me
        r = client.get(f"{BASE}/api/auth/me", headers={"Authorization": f"Bearer {access}"})
        all_ok &= check(r.status_code, "GET /api/auth/me")
        if r.status_code == 200:
            me = r.json()
            print(f"    me: id={me['id'][:12]}... username={me['username']}")

        # 5) refresh
        r = client.post(f"{BASE}/api/auth/refresh", json={"refresh_token": refresh})
        all_ok &= check(r.status_code, "POST /api/auth/refresh")

    # 6) 唯一性校验（重复用户名应 409）
    r = client.post(f"{BASE}/api/auth/register", json={
        "username": uname,
        "password": "secret123",
    })
    dup_ok = r.status_code == 409
    print(f"  {'[OK]' if dup_ok else '[FAIL]'} 重复注册 -> {r.status_code} (期望 409)")
    all_ok &= dup_ok

    client.close()
    print()
    if all_ok:
        print("=== ALL PASSED ===")
        sys.exit(0)
    else:
        print("=== FAILURES DETECTED ===")
        sys.exit(1)


if __name__ == "__main__":
    main()
