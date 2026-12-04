"""一键初始化管理员：python create_admin.py [--username X] [--password P] [--email E]

- 用户名不存在：新建 role='admin' / is_active=True。
- 用户名已存在：直接提升为 role='admin'；传 --password 时顺带重置密码。
- 老库（缺 role / last_login_at 列）会自动跑 ensure_user_schema 幂等补列。

本地开发 / 服务器部署都能一条命令完成。
"""
import argparse
import sys
from datetime import datetime, timezone

# 允许从 server/ 目录直接运行：把 server/ 加进 sys.path，让 app.* 可导入
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.db.database import engine, Base, ensure_user_schema, SessionLocal
from app.models import User
from app.core.security import hash_password


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def main() -> int:
    parser = argparse.ArgumentParser(description="一键初始化管理员")
    parser.add_argument("--username", required=True, help="管理员用户名")
    parser.add_argument("--password", default=None, help="管理员密码（已存在用户可选：不传则不重置）")
    parser.add_argument("--email", default=None, help="管理员邮箱（可选）")
    args = parser.parse_args()

    username = args.username.strip()
    if not username:
        print("[ERR] --username 不能为空", file=sys.stderr)
        return 2
    if args.password is not None and len(args.password) < 6:
        print("[ERR] 密码至少 6 位", file=sys.stderr)
        return 2

    # 1) 建表 + 幂等迁移（老库补 role / last_login_at）
    Base.metadata.create_all(bind=engine)
    migrated = ensure_user_schema()
    if migrated:
        print(f"[迁移] 老库补齐 {len(migrated)} 列：")
        for s in migrated:
            print(f"  - {s}")

    # 2) 创建 / 提升
    db = SessionLocal()
    try:
        existing = db.query(User).filter(User.username == username).first()
        now = _now_ms()
        if existing:
            before_role = existing.role
            existing.role = "admin"
            existing.is_active = True
            if args.email and existing.email != args.email:
                existing.email = args.email
            if args.password:
                existing.password_hash = hash_password(args.password)
            existing._sync_is_admin()
            existing.updated_at = now
            db.commit()
            print(f"[OK] 用户 {username} 已存在 -> 提升为 admin"
                  + (f"（密码已重置）" if args.password else "（密码未改动）"))
            if before_role != "admin":
                print(f"     role: {before_role!r} -> 'admin'")
        else:
            user = User(
                username=username,
                email=(args.email.strip() if args.email else None),
                password_hash=hash_password(args.password or ""),
                role="admin",
                is_admin=True,
                is_active=True,
            )
            db.add(user)
            db.commit()
            print(f"[OK] 已创建管理员 {username}（role='admin', is_active=True）")
            if not args.password:
                print(f"     [WARN] 未传 --password，新账号 password_hash 为空串哈希（请尽快重置）")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
