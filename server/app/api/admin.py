"""管理端路由 /api/admin/*（Phase 4A-1）

所有接口必须受 Depends(require_admin) 保护：
- 仅 role=='admin' 放行，普通用户一律 403「需要管理员权限」。
- 被禁用（is_active=False）的管理员持旧 Token 也一律 403「账号已被禁用」。

防呆保护：
- PATCH /users/{id} 与 DELETE /users/{id}：禁止禁用 / 删除 / 降级自己。
- DELETE /users/{id}：禁止删除其他管理员账号。

数据完整性：删除测试用户会彻底清理：
1. ledger_members 中该用户的所有会员关系；
2. 该用户独占（仅其一人是 owner）的账本下的 accounts / categories /
   transactions / budgets / account_types；
3. 该用户独占账本本身 + 关联的 ledger_members（此时 owner 已删，剩余成员
   保留）。
"""
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.db.database import get_db, db_size_bytes, engine
from app.models import (
    User, Ledger, LedgerMember,
    Account, Category, Transaction, Budget, AccountType,
    ClientDevice,
)
from app.core.security import get_current_user, require_admin, hash_password
from app.schemas.admin import (
    OverviewOut, UserListItem, UserPageOut,
    LedgerListItem, LedgerPageOut,
    UpdateUserRequest, ResetPasswordRequest, AdminMutationOut,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def _user_item(db: Session, u: User) -> dict[str, Any]:
    """组装 UserListItem：附带 ledger_count / transaction_count。"""
    ledger_ids = [r[0] for r in db.query(LedgerMember.ledger_id).filter(LedgerMember.user_id == u.id).all()]
    ledger_count = (
        db.query(func.count(Ledger.id))
        .filter(Ledger.id.in_(ledger_ids), Ledger.deleted_at.is_(None))
        .scalar()
        if ledger_ids else 0
    )
    tx_ids = [r[0] for r in db.query(Transaction.id).filter(Transaction.ledger_id.in_(ledger_ids)).all()] if ledger_ids else []
    transaction_count = (
        db.query(func.count(Transaction.id))
        .filter(Transaction.id.in_(tx_ids), Transaction.deleted_at.is_(None))
        .scalar()
        if tx_ids else 0
    )
    return {
        "id": u.id,
        "username": u.username,
        "email": u.email,
        "phone": u.phone,
        "is_active": u.is_active,
        "role": u.role,
        "is_admin": u.role == "admin",
        "ledger_count": int(ledger_count or 0),
        "transaction_count": int(transaction_count or 0),
        "created_at": u.created_at,
        "last_login_at": u.last_login_at,
    }


# ───────────────────────────────────────────────────────────
# 1. GET /api/admin/overview：全站统计
# ───────────────────────────────────────────────────────────
@router.get("/overview", response_model=OverviewOut)
def overview(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    total_users = db.query(func.count(User.id)).scalar() or 0
    active_users = db.query(func.count(User.id)).filter(User.is_active.is_(True)).scalar() or 0
    disabled_users = db.query(func.count(User.id)).filter(User.is_active.is_(False)).scalar() or 0
    admin_users = db.query(func.count(User.id)).filter(User.role == "admin").scalar() or 0

    total_ledgers = db.query(func.count(Ledger.id)).filter(Ledger.deleted_at.is_(None)).scalar() or 0
    total_transactions = (
        db.query(func.count(Transaction.id)).filter(Transaction.deleted_at.is_(None)).scalar() or 0
    )
    deleted_transactions = (
        db.query(func.count(Transaction.id)).filter(Transaction.deleted_at.isnot(None)).scalar() or 0
    )

    # 近 14 天每日新增用户 / 流水（按 created_at / updated_at 的 UTC 日期）
    days = 14
    tz_offset = timedelta(days=0)
    start_ms = _now_ms() - days * 24 * 3600 * 1000
    today = datetime.now(timezone.utc).date()
    dates: list[str] = []
    new_users_by_day: list[int] = []
    new_tx_by_day: list[int] = []

    # 用户：created_at >= start_ms
    users_rows = db.query(User.created_at).filter(User.created_at >= start_ms).all()
    user_by_day: dict[str, int] = {d.isoformat(): 0 for d in [(today - timedelta(days=i)) for i in range(days)]}
    for (ts,) in users_rows:
        day = datetime.fromtimestamp(ts / 1000, tz=timezone.utc).date().isoformat()
        if day in user_by_day:
            user_by_day[day] += 1

    # 流水：updated_at >= start_ms 且 deleted_at IS NULL
    tx_rows = db.query(Transaction.updated_at).filter(
        Transaction.updated_at >= start_ms,
        Transaction.deleted_at.is_(None),
    ).all()
    tx_by_day: dict[str, int] = {k: 0 for k in user_by_day}
    for (ts,) in tx_rows:
        day = datetime.fromtimestamp(ts / 1000, tz=timezone.utc).date().isoformat()
        if day in tx_by_day:
            tx_by_day[day] += 1

    for i in range(days - 1, -1, -1):
        d = (today - timedelta(days=i)).isoformat()
        dates.append(d)
        new_users_by_day.append(user_by_day[d])
        new_tx_by_day.append(tx_by_day[d])

    # 游客设备统计（user_id IS NULL 且 last_seen_at 在窗口内）
    today_dt = datetime.now(timezone.utc)
    today_start_ms = int(datetime(today_dt.year, today_dt.month, today_dt.day, tzinfo=timezone.utc).timestamp() * 1000)
    seven_days_ago_ms = _now_ms() - 7 * 24 * 3600 * 1000

    guest_total = (
        db.query(func.count(ClientDevice.device_id))
        .filter(ClientDevice.user_id.is_(None))
        .scalar() or 0
    )
    guest_today = (
        db.query(func.count(ClientDevice.device_id))
        .filter(ClientDevice.user_id.is_(None), ClientDevice.last_seen_at >= today_start_ms)
        .scalar() or 0
    )
    guest_7d = (
        db.query(func.count(ClientDevice.device_id))
        .filter(ClientDevice.user_id.is_(None), ClientDevice.last_seen_at >= seven_days_ago_ms)
        .scalar() or 0
    )

    # 终端分布（全部设备，不分游客/登录）
    plat_rows = (
        db.query(ClientDevice.platform, func.count(ClientDevice.device_id))
        .group_by(ClientDevice.platform)
        .all()
    )
    platform_stats = {"pc": 0, "mobile": 0}
    for plat, cnt in plat_rows:
        if plat in platform_stats:
            platform_stats[plat] = int(cnt)

    return OverviewOut(
        total_users=int(total_users),
        active_users=int(active_users),
        disabled_users=int(disabled_users),
        admin_users=int(admin_users),
        total_ledgers=int(total_ledgers),
        total_transactions=int(total_transactions),
        deleted_transactions=int(deleted_transactions),
        db_size_bytes=db_size_bytes(),
        server_time=_now_ms(),
        daily_trend={
            "dates": dates,
            "new_users": new_users_by_day,
            "new_transactions": new_tx_by_day,
        },
        guest_devices_total=int(guest_total),
        guest_devices_today=int(guest_today),
        guest_devices_7d=int(guest_7d),
        platform_stats=platform_stats,
    )


# ───────────────────────────────────────────────────────────
# 2. GET /api/admin/users：用户列表（q / status / page / page_size）
# ───────────────────────────────────────────────────────────
@router.get("/users", response_model=UserPageOut)
def list_users(
    q: Optional[str] = Query(None, max_length=64),
    status: str = Query("all", pattern="^(all|active|disabled)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=200),
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    base = db.query(User)
    if q:
        like = f"%{q.strip()}%"
        base = base.filter(or_(User.username.like(like), User.email.like(like)))
    if status == "active":
        base = base.filter(User.is_active.is_(True))
    elif status == "disabled":
        base = base.filter(User.is_active.is_(False))

    total = base.count()
    rows = base.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    items = [_user_item(db, u) for u in rows]
    return UserPageOut(total=total, page=page, page_size=page_size, items=items)


def _get_user_or_404(db: Session, user_id: str) -> User:
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(404, "用户不存在")
    return u


def _check_self_or_admin(db: Session, admin: User, target: User, *, action_label: str) -> None:
    """防呆：禁止管理员对「自己」或「其他管理员」执行破坏性操作。"""
    if admin.id == target.id:
        raise HTTPException(400, f"不能对当前登录的管理员执行 {action_label}")
    if target.role == "admin":
        raise HTTPException(400, f"不能对其他管理员账号执行 {action_label}")


# ───────────────────────────────────────────────────────────
# 3. PATCH /api/admin/users/{user_id}：启用/禁用、改 role
# ───────────────────────────────────────────────────────────
@router.patch("/users/{user_id}", response_model=AdminMutationOut)
def update_user(
    user_id: str,
    body: UpdateUserRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = _get_user_or_404(db, user_id)

    # 防呆：禁止管理员禁用 / 降级自己
    if admin.id == target.id:
        if body.is_active is False or (body.role is not None and body.role != "admin"):
            raise HTTPException(400, "不能禁用或降级当前登录的管理员")
        # 允许「激活自己 / 保持 admin 角色」之类的无害 no-op
    elif target.role == "admin":
        # 也禁止把其他管理员禁用 / 降级（保护多管理员场景）
        if body.is_active is False or (body.role is not None and body.role != "admin"):
            raise HTTPException(400, "不能禁用或降级其他管理员账号")

    changed = False
    if body.is_active is not None and body.is_active != target.is_active:
        target.is_active = body.is_active
        changed = True
    if body.role is not None and body.role != target.role:
        target.role = body.role
        changed = True

    if changed:
        target._sync_is_admin()
        target.updated_at = _now_ms()
        db.commit()
        db.refresh(target)
    return AdminMutationOut(ok=True, message="更新成功" if changed else "无变更")


# ───────────────────────────────────────────────────────────
# 4. POST /api/admin/users/{user_id}/reset-password
# ───────────────────────────────────────────────────────────
@router.post("/users/{user_id}/reset-password", response_model=AdminMutationOut)
def reset_password(
    user_id: str,
    body: ResetPasswordRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = _get_user_or_404(db, user_id)
    target.password_hash = hash_password(body.new_password)
    target.updated_at = _now_ms()
    db.commit()
    return AdminMutationOut(ok=True, message="密码已重置")


# ───────────────────────────────────────────────────────────
# 5. DELETE /api/admin/users/{user_id}：彻底删除测试用户
# ───────────────────────────────────────────────────────────
@router.delete("/users/{user_id}", response_model=AdminMutationOut)
def delete_user(
    user_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = _get_user_or_404(db, user_id)
    _check_self_or_admin(db, admin, target, action_label="删除")

    # 1) 删除该用户的所有 ledger_members
    db.query(LedgerMember).filter(LedgerMember.user_id == target.id).delete(
        synchronize_session=False,
    )

    # 2) 找出该用户独占（仅其一人是 owner）的账本
    owned_ledgers = (
        db.query(Ledger)
        .join(LedgerMember, LedgerMember.ledger_id == Ledger.id)
        .filter(LedgerMember.user_id == target.id, LedgerMember.role == "owner")
        .all()
    )
    removed_ledger_ids: list[str] = []
    for led in owned_ledgers:
        member_count = (
            db.query(func.count(LedgerMember.id))
            .filter(LedgerMember.ledger_id == led.id)
            .scalar() or 0
        )
        if member_count <= 1:
            # 独占账本：级联删除其下数据
            db.query(Account).filter(Account.ledger_id == led.id).delete(synchronize_session=False)
            db.query(Category).filter(Category.ledger_id == led.id).delete(synchronize_session=False)
            db.query(Transaction).filter(Transaction.ledger_id == led.id).delete(synchronize_session=False)
            db.query(Budget).filter(Budget.ledger_id == led.id).delete(synchronize_session=False)
            db.query(AccountType).filter(AccountType.ledger_id == led.id).delete(synchronize_session=False)
            db.query(LedgerMember).filter(LedgerMember.ledger_id == led.id).delete(synchronize_session=False)
            db.delete(led)
            removed_ledger_ids.append(led.id)

    # 3) 删除用户本身
    db.delete(target)
    db.commit()
    return AdminMutationOut(
        ok=True,
        message=f"已删除用户 {target.username or target.email}（连带清理 {len(removed_ledger_ids)} 个独占账本）",
    )


# ───────────────────────────────────────────────────────────
# 6. GET /api/admin/ledgers：账本列表（q 搜账本名 / 归属用户名）
# ───────────────────────────────────────────────────────────
@router.get("/ledgers", response_model=LedgerPageOut)
def list_ledgers(
    q: Optional[str] = Query(None, max_length=64),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=200),
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    # 先查出 owner 用户名（取 ledger_members 中 role='owner' 的用户名）
    owner_map: dict[str, Optional[str]] = {}
    owner_rows = (
        db.query(LedgerMember.ledger_id, User.username, User.email)
        .join(User, User.id == LedgerMember.user_id)
        .filter(LedgerMember.role == "owner")
        .all()
    )
    for lid, uname, email in owner_rows:
        owner_map[lid] = uname or email

    base = db.query(Ledger)
    if q:
        like = f"%{q.strip()}%"
        # 账本名匹配 OR 归属用户名匹配（先取 owner_map 再筛 ledger id）
        matching_owner_ledger_ids = [
            lid for lid, uname in owner_map.items()
            if (uname and (like.replace("%", "").lower() in uname.lower()))
        ]
        cond = Ledger.name.like(like)
        if matching_owner_ledger_ids:
            cond = or_(cond, Ledger.id.in_(matching_owner_ledger_ids))
        base = base.filter(cond)

    total = base.count()
    rows = base.order_by(Ledger.updated_at.desc()).offset((page - 1) * page_size).limit(page_size).all()

    # 流水计数（排除软删除）
    ledger_tx_counts: dict[str, int] = {}
    if rows:
        tx_rows = (
            db.query(Transaction.ledger_id, func.count(Transaction.id))
            .filter(Transaction.ledger_id.in_([r.id for r in rows]), Transaction.deleted_at.is_(None))
            .group_by(Transaction.ledger_id)
            .all()
        )
        ledger_tx_counts = {lid: int(c) for lid, c in tx_rows}

    items = [
        LedgerListItem(
            id=r.id,
            name=r.name,
            owner_username=owner_map.get(r.id),
            is_default=r.is_default,
            transaction_count=ledger_tx_counts.get(r.id, 0),
            updated_at=r.updated_at,
            deleted_at=r.deleted_at,
        )
        for r in rows
    ]
    return LedgerPageOut(total=total, page=page, page_size=page_size, items=items)
