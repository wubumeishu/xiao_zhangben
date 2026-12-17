"""账本对账 / 数据体检接口（只读审计）

提供两类能力：
- 余额铁律对账：expected = initial_balance + 所有 affects_account=true 且未删除流水的变动和，
  供客户端/运维核对展示余额是否与流水一致；
- 数据完整性体检：孤儿引用（流水指向不存在的账户/分类/账本）、非法类型/金额、
  transfer 缺目标账户、软删账本下仍有活跃子记录等结构性问题；
- 预算超支检查：当月（或指定 period_month）已用支出 vs 预算金额。

全部只读，不写数据库；仅返回当前用户有权限的账本。
"""
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models import (
    User, Ledger, LedgerMember, Account, Category, Transaction, Budget,
)
from app.core.security import decode_token

router = APIRouter(prefix="/api/audit", tags=["audit"])
bearer = HTTPBearer(auto_error=False)

VALID_TX_TYPES = {"expense", "income", "transfer"}


def _get_current_user(
    cred: Optional[HTTPAuthorizationCredentials],
    db: Session,
) -> User:
    """校验 Bearer access token，返回当前用户（与 sync 模块一致）。"""
    if not cred or not cred.credentials:
        raise HTTPException(401, "未提供 Bearer Token")
    payload = decode_token(cred.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(401, "Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if not user:
        raise HTTPException(404, "用户不存在")
    if not user.is_active:
        raise HTTPException(403, "账号已被禁用")
    return user


def _authorized_ledger_ids(db: Session, user_id: str) -> set[str]:
    """返回当前用户有权限的账本 id 集合。"""
    rows = (
        db.query(LedgerMember.ledger_id)
        .filter(LedgerMember.user_id == user_id)
        .all()
    )
    return {r[0] for r in rows}


def _issue(severity: str, kind: str, message: str, table: str = "", rec_id: str = "") -> dict[str, Any]:
    return {"severity": severity, "kind": kind, "message": message, "ref": {"table": table, "id": rec_id}}


def audit_ledger(db: Session, ledger_id: str) -> dict[str, Any]:
    """对单个账本执行体检，返回结构化审计结果（纯只读）。"""
    ledger = db.query(Ledger).filter(Ledger.id == ledger_id).first()
    if ledger is None:
        raise HTTPException(404, "账本不存在")

    accounts = db.query(Account).filter(Account.ledger_id == ledger_id).all()
    categories = db.query(Category).filter(Category.ledger_id == ledger_id).all()
    transactions = db.query(Transaction).filter(Transaction.ledger_id == ledger_id).all()
    budgets = db.query(Budget).filter(Budget.ledger_id == ledger_id).all()

    active_txs = [t for t in transactions if t.deleted_at is None]
    active_accounts = [a for a in accounts if a.deleted_at is None]
    active_cats = [c for c in categories if c.deleted_at is None]
    active_budgets = [b for b in budgets if b.deleted_at is None]

    issues: list[dict[str, Any]] = []

    # ── 1) 数据完整性：孤儿引用 / 非法值 ──────────────────────────────────
    account_ids = {a.id for a in accounts}
    cat_ids = {c.id for c in categories}
    for t in active_txs:
        if t.type not in VALID_TX_TYPES:
            issues.append(_issue("error", "invalid_type", f"流水类型非法: {t.type!r}", "transactions", t.id))
        if t.amount is None or t.amount <= 0:
            issues.append(_issue("error", "invalid_amount", f"流水金额非法: {t.amount!r}", "transactions", t.id))
        if t.type == "transfer" and not t.target_account_id:
            issues.append(_issue("warning", "transfer_missing_target", "转账流水缺少目标账户", "transactions", t.id))
        if t.account_id and t.account_id not in account_ids:
            issues.append(_issue("error", "orphan_account_ref", f"流水引用不存在的账户 {t.account_id}", "transactions", t.id))
        if t.target_account_id and t.target_account_id not in account_ids:
            issues.append(_issue("error", "orphan_target_account_ref", f"转账目标账户不存在 {t.target_account_id}", "transactions", t.id))
        if t.category_id and t.category_id not in cat_ids:
            issues.append(_issue("error", "orphan_category_ref", f"流水引用不存在的分类 {t.category_id}", "transactions", t.id))

    # ── 2) 软删除账本下仍有活跃子记录 ────────────────────────────────────
    if ledger.deleted_at is not None:
        active_children = len(active_accounts) + len(active_cats) + len(active_txs) + len(active_budgets)
        if active_children > 0:
            issues.append(_issue(
                "error", "soft_deleted_ledger_active_children",
                f"账本已软删除但仍存在 {active_children} 条活跃子记录",
                "ledgers", ledger_id,
            ))

    # ── 3) 余额铁律对账（expected = initial + affects_account 变动和）─────
    deltas: dict[str, float] = {}
    for t in active_txs:
        if not t.affects_account:
            continue
        amt = abs(t.amount) if t.amount is not None else 0.0
        if t.type == "expense":
            if t.account_id:
                deltas[t.account_id] = deltas.get(t.account_id, 0.0) - amt
        elif t.type == "income":
            if t.account_id:
                deltas[t.account_id] = deltas.get(t.account_id, 0.0) + amt
        elif t.type == "transfer":
            if t.account_id and t.target_account_id and t.account_id == t.target_account_id:
                continue  # 自转不改变余额
            if t.account_id:
                deltas[t.account_id] = deltas.get(t.account_id, 0.0) - amt
            if t.target_account_id:
                deltas[t.target_account_id] = deltas.get(t.target_account_id, 0.0) + amt

    account_balances = []
    for a in active_accounts:
        expected = round((a.initial_balance or 0.0) + deltas.get(a.id, 0.0), 4)
        account_balances.append({
            "account_id": a.id,
            "name": a.name,
            "initial_balance": a.initial_balance or 0.0,
            "expected_balance": expected,
            "delta": round(deltas.get(a.id, 0.0), 4),
        })

    # ── 4) 预算超支检查（按 period_month 匹配支出）────────────────────────
    budget_check = []
    for b in active_budgets:
        spent = 0.0
        for t in active_txs:
            if t.type != "expense" or t.occurred_at is None:
                continue
            if not t.occurred_at.startswith(b.period_month):
                continue
            if b.category_id is not None and t.category_id != b.category_id:
                continue
            if t.amount is not None:
                spent += abs(t.amount)
        spent = round(spent, 4)
        budget_check.append({
            "budget_id": b.id,
            "period_month": b.period_month,
            "category_id": b.category_id,
            "amount": b.amount,
            "spent": spent,
            "over": spent > b.amount,
            "usage_percent": round(spent / b.amount * 100, 1) if b.amount else None,
        })

    return {
        "ledger_id": ledger_id,
        "ledger_name": ledger.name,
        "stats": {
            "account_count": len(active_accounts),
            "category_count": len(active_cats),
            "transaction_count": len(active_txs),
            "budget_count": len(active_budgets),
        },
        "account_balances": account_balances,
        "budget_check": budget_check,
        "issues": issues,
    }


@router.get("/ledgers")
def audit_all(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """返回当前用户所有有权限账本的审计摘要（issue 计数 + 超支账本）。"""
    user = _get_current_user(cred, db)
    authorized = _authorized_ledger_ids(db, user.id)
    if not authorized:
        return {"ledgers": [], "total_issues": 0}

    ledgers = (
        db.query(Ledger)
        .filter(Ledger.id.in_(authorized), Ledger.deleted_at.is_(None))
        .all()
    )
    summaries = []
    total_issues = 0
    for ledger in ledgers:
        result = audit_ledger(db, ledger.id)
        err_count = sum(1 for i in result["issues"] if i["severity"] == "error")
        warn_count = sum(1 for i in result["issues"] if i["severity"] == "warning")
        over_budgets = [b for b in result["budget_check"] if b["over"]]
        total_issues += err_count + warn_count
        summaries.append({
            "ledger_id": ledger.id,
            "ledger_name": ledger.name,
            "error_count": err_count,
            "warning_count": warn_count,
            "over_budget": len(over_budgets),
            "transaction_count": result["stats"]["transaction_count"],
        })
    return {"ledgers": summaries, "total_issues": total_issues}


@router.get("/ledgers/{ledger_id}")
def audit_one(
    ledger_id: str,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """返回单账本详细体检结果（余额对账 + 完整性 issues + 预算检查）。"""
    user = _get_current_user(cred, db)
    authorized = _authorized_ledger_ids(db, user.id)
    if ledger_id not in authorized:
        raise HTTPException(403, "无权查看该账本")
    return audit_ledger(db, ledger_id)
