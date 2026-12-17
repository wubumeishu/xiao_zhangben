"""增量同步协议 + 显式冲突检测（Phase 3A）

铁律：严禁 LWW 静默覆盖。发现版本冲突时拒绝写入云端，
将该条记录写入 conflicts[] 并返回云端完整快照（含最新 version / deleted_at），
由客户端生成差异清单让用户逐条三选一。

权限隔离：所有接口校验 Bearer Token，仅允许同步当前用户在
ledger_members 中有权限的账本（owner / editor / viewer）。
新建账本时自动将创建者写入 ledger_members 且 role='owner'。
"""
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models import (
    User, Ledger, LedgerMember,
    Account, Category, Transaction, Budget, AccountType,
)
from app.core.security import decode_token
from app.schemas.sync import (
    SyncRecord, SyncPushRequest,
    SyncAccepted, SyncConflict, SyncPushResponse,
    SyncPullResponse,
)

router = APIRouter(prefix="/api/sync", tags=["sync"])
bearer = HTTPBearer(auto_error=False)


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


# 6 张业务表 -> 模型映射（顺序与 SPEC 一致）
TABLE_MODELS: dict[str, type] = {
    "ledgers": Ledger,
    "accounts": Account,
    "categories": Category,
    "transactions": Transaction,
    "budgets": Budget,
    "account_types": AccountType,
}
SYNC_TABLES = set(TABLE_MODELS.keys())

# 每张表允许写入的业务字段白名单（排除同步元字段 version / updated_at / updated_by / id）
TABLE_FIELD_WHITELIST: dict[str, list[str]] = {
    "ledgers": ["name", "icon", "is_default"],
    "accounts": ["ledger_id", "name", "type", "initial_balance"],
    "categories": ["ledger_id", "name", "type", "icon", "color", "sort_order"],
    "transactions": [
        "ledger_id", "account_id", "target_account_id", "category_id",
        "type", "amount", "affects_account", "note", "occurred_at",
    ],
    "budgets": ["ledger_id", "category_id", "amount", "period_month"],
    "account_types": ["ledger_id", "name", "icon"],
}


def _get_current_user(
    cred: Optional[HTTPAuthorizationCredentials],
    db: Session,
) -> User:
    """校验 Bearer access token，返回当前用户。

    Phase 4A-1：被禁用用户（is_active=False）持旧 Token 请求同步接口 -> 403
    「账号已被禁用」，与 /api/auth/me 行为一致。"""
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


def _extract_fields(table: str, record: SyncRecord) -> dict[str, Any]:
    """从 SyncRecord.extra 提取该表白名单内的业务字段。"""
    allowed = TABLE_FIELD_WHITELIST.get(table, [])
    extra = (record.model_extra or {})
    out: dict[str, Any] = {}
    for f in allowed:
        if f in extra:
            out[f] = extra[f]
    return out


def _business_fields_identical(table: str, record: SyncRecord, existing: Any, fields: dict[str, Any]) -> bool:
    """判断客户端推送记录与云端现有记录的所有业务字段是否完全一致（幂等判定）。

    仅比较该表白名单内的业务字段 + 软删除标记 deleted_at。
    一致则视为「无实质变更」，可幂等接受、不制造冲突。
    数值型字段做宽松比较（0 == 0.0）。
    """
    def _norm(v: Any) -> Any:
        if isinstance(v, bool):
            return v
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return float(v)
        return v

    # 客户端侧：白名单字段
    for f, cv in fields.items():
        ev = getattr(existing, f, None)
        # 两边都空（None / ''）视为一致
        if (cv in (None, "") and ev in (None, "")):
            continue
        if _norm(cv) != _norm(ev):
            return False
    # 软删除标记一致性（客户端 deleted_at 非空 <=> 云端 deleted_at 非空）
    client_deleted = bool(record.deleted_at)
    cloud_deleted = bool(getattr(existing, "deleted_at", None))
    if client_deleted != cloud_deleted:
        return False
    return True


def _ensure_ledger_member(db: Session, ledger_id: str, user_id: str) -> None:
    """幂等地确保用户在 ledger_members 中拥有该账本（缺失时补 owner）。"""
    existing = (
        db.query(LedgerMember)
        .filter(LedgerMember.ledger_id == ledger_id, LedgerMember.user_id == user_id)
        .first()
    )
    if existing is None:
        db.add(LedgerMember(ledger_id=ledger_id, user_id=user_id, role="owner"))


def _authorize_existing_ledger(db: Session, ledger_id: str, user_id: str) -> None:
    """对已存在的账本做归属校验（防止通过推送记录抢占/写入他人账本）。

    - 账本已有成员且当前用户不在其中 -> 403
    - 账本没有任何成员（早期遗留孤儿账本）-> 幂等补 owner 放行
    """
    member_ids = {
        row[0]
        for row in db.query(LedgerMember.user_id)
        .filter(LedgerMember.ledger_id == ledger_id)
        .all()
    }
    if member_ids and user_id not in member_ids:
        raise HTTPException(403, f"无权操作账本 {ledger_id}（不在 ledger_members 中）")
    _ensure_ledger_member(db, ledger_id, user_id)


def _record_snapshot(model: Any) -> dict[str, Any]:
    """云端记录的完整快照（含同步元字段），用于冲突返回。"""
    return {
        "id": model.id,
        "version": model.version,
        "updated_at": model.updated_at,
        "deleted_at": model.deleted_at,
        "updated_by": model.updated_by,
        **_extract_fields_by_model(model),
    }


def _extract_fields_by_model(model: Any) -> dict[str, Any]:
    """根据模型类名提取业务字段（不含同步元字段与 id）。"""
    sync_fields = {"id", "version", "updated_at", "deleted_at", "updated_by"}
    out = {}
    for col in model.__table__.columns:  # type: ignore[attr-defined]
        name = col.name
        if name in sync_fields:
            continue
        out[name] = getattr(model, name)
    return out


def _client_record_dict(table: str, record: SyncRecord) -> dict[str, Any]:
    """客户端推送记录的结构化表示（用于冲突返回）。"""
    fields = _extract_fields(table, record)
    return {
        "id": record.id,
        "base_version": record.base_version,
        "deleted_at": record.deleted_at,
        **fields,
    }


def _process_record(
    db: Session,
    table: str,
    record: SyncRecord,
    user: User,
    authorized_ledgers: set[str],
    now: int,
    new_ledger_ids: Optional[set[str]] = None,
) -> tuple[Optional[SyncAccepted], Optional[SyncConflict]]:
    """处理单条推送记录，返回 (accepted, conflict)。

    铁律：
    - 云端不存在 -> 插入，version=1
    - 云端存在 且 cloud.version == base_version -> 无冲突更新，version+=1
    - 云端存在 且 cloud.version != base_version -> 冲突，拒绝写入，返回云端快照

    权限：新建账本（base_version=0）自动授权 owner；对带 ledger_id 的表，
    校验该账本在「用户既有授权集合 ∪ 本批次新建账本 id」内。
    """
    model_cls = TABLE_MODELS[table]

    # 权限隔离：带 ledger_id 的表校验账本在授权集合（含本批次新建账本）内
    if table != "ledgers":
        ledger_id = ((record.model_extra or {})).get("ledger_id")
        allowed = authorized_ledgers | (new_ledger_ids or set())
        if ledger_id is not None and ledger_id not in allowed:
            raise HTTPException(
                403,
                f"无权操作账本 {ledger_id}（不在 ledger_members 中）",
            )

    fields = _extract_fields(table, record)

    existing = db.query(model_cls).filter(model_cls.id == record.id).first()

    if existing is None:
        # 单默认防线：新建账本若 is_default=True，且该用户已有未删除的默认账本 -> 降级为 False
        # 数据库层面杜绝多默认账本
        if table == "ledgers" and fields.get("is_default") is True:
            has_default = (
                db.query(Ledger)
                .filter(Ledger.is_default.is_(True), Ledger.deleted_at.is_(None))
                .filter(Ledger.id.in_(authorized_ledgers))
                .first()
            )
            if has_default is not None:
                fields = dict(fields)
                fields["is_default"] = False
        # 云端不存在：校验通过后插入，version=1
        new_obj = model_cls(id=record.id, **fields)
        new_obj.version = 1
        new_obj.deleted_at = record.deleted_at
        new_obj.updated_at = now
        new_obj.updated_by = user.id
        db.add(new_obj)

        # 新建账本：自动将创建者写入 ledger_members 且 role='owner'
        if table == "ledgers":
            db.add(LedgerMember(
                ledger_id=record.id,
                user_id=user.id,
                role="owner",
            ))

        db.flush()  # 让 version / updated_at 生效，但暂不 commit
        return SyncAccepted(
            table=table,
            id=record.id,
            new_version=1,
            updated_at=now,
        ), None

    # 云端已存在
    if table == "ledgers":
        # 归属校验：已存在的账本仅成员本人可写；遗留孤儿账本（无任何成员）幂等补 owner
        _authorize_existing_ledger(db, record.id, user.id)

    # ── 幂等免冲突保护：删账本会级联推上千条软删除，绝大多数云端已是同状态 ──
    # 1) 两边均已软删除 -> 幂等成功，直接接受（对齐云端 version），不再制造冲突
    client_deleted = bool(record.deleted_at)
    cloud_deleted = bool(getattr(existing, "deleted_at", None))
    if client_deleted and cloud_deleted:
        return SyncAccepted(
            table=table,
            id=record.id,
            new_version=existing.version,  # 保持不变，仅确认幂等
            updated_at=existing.updated_at,
        ), None
    # 2) 所有业务字段完全一致（含软删除标记一致）且仅 version 落后 -> 幂等对齐，免冲突
    if _business_fields_identical(table, record, existing, fields):
        # 云端 version 可能比本地 base_version 新（被另一端推过），把本地对齐到云端 version
        if existing.version > record.base_version:
            record.base_version = existing.version
        return SyncAccepted(
            table=table,
            id=record.id,
            new_version=existing.version,
            updated_at=existing.updated_at,
        ), None

    if existing.version == record.base_version:
        # 无冲突：更新业务字段 + 软删除标记
        for k, v in fields.items():
            setattr(existing, k, v)
        existing.deleted_at = record.deleted_at
        existing.version = existing.version + 1
        existing.updated_at = now
        existing.updated_by = user.id
        db.flush()
        return SyncAccepted(
            table=table,
            id=record.id,
            new_version=existing.version,
            updated_at=now,
        ), None

    # 版本冲突：拒绝覆盖云端，返回云端完整快照
    return None, SyncConflict(
        table=table,
        id=record.id,
        client_record=_client_record_dict(table, record),
        cloud_record=_record_snapshot(existing),
    )


@router.post("/push", response_model=SyncPushResponse)
def push(
    body: SyncPushRequest,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    user = _get_current_user(cred, db)
    authorized = _authorized_ledger_ids(db, user.id)
    now = _now_ms()

    accepted: list[SyncAccepted] = []
    conflicts: list[SyncConflict] = []

    # 两遍处理：先识别本批次涉及的所有账本 id（新建 + 更新 + 云端已存在），
    # 这些账本都属于当前用户（创建者/所有者），据此放行带 ledger_id 的记录。
    new_ledger_ids: set[str] = set()
    for rec in body.changes.get("ledgers", []):
        # 凡是本次批次里出现的账本（无论新建 base_version=0 还是更新），都视为用户自己的账本
        if rec.id not in authorized:
            existing_ledger = db.query(Ledger).filter(Ledger.id == rec.id).first()
            if existing_ledger is not None:
                # 已存在的账本：非成员直接 403，孤儿账本补 owner；不能仅凭出现在批次里就放行
                _authorize_existing_ledger(db, rec.id, user.id)
        new_ledger_ids.add(rec.id)
    # 兜底：若批次里没有 ledgers 但带了 transactions/accounts 等（孤儿/补推场景），
    # 仅对「云端不存在 / 无成员孤儿 / 本人已授权」的账本幂等补 owner，避免 403 死锁；
    # 已属于他人的账本一律 403，杜绝越权写入。
    for table in ("accounts", "categories", "transactions", "budgets", "account_types"):
        for rec in body.changes.get(table, []):
            lid = getattr(rec, "model_extra", None) or {}
            lid = lid.get("ledger_id")
            if lid is not None and lid not in authorized:
                existing_ledger = db.query(Ledger).filter(Ledger.id == lid).first()
                if existing_ledger is not None:
                    _authorize_existing_ledger(db, lid, user.id)
                else:
                    # 账本记录尚未上云（补推场景）：保留原行为，幂等补 owner
                    _ensure_ledger_member(db, lid, user.id)
                new_ledger_ids.add(lid)

    for table, records in body.changes.items():
        if table not in SYNC_TABLES:
            raise HTTPException(400, f"未知同步表：{table}")
        for record in records:
            acc, conf = _process_record(
                db, table, record, user, authorized, now, new_ledger_ids
            )
            if acc is not None:
                accepted.append(acc)
            if conf is not None:
                conflicts.append(conf)

    db.commit()

    return SyncPushResponse(
        accepted=accepted,
        conflicts=conflicts,
        server_time=now,
    )


@router.get("/pull", response_model=SyncPullResponse)
def pull(
    since: int = Query(0, ge=0),
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """拉取：返回当前用户有权限的所有业务表中 updated_at > since 的记录。

    必须包含 deleted_at 不为空的软删除记录，使客户端能感知另一端删除。
    """
    user = _get_current_user(cred, db)
    authorized = _authorized_ledger_ids(db, user.id)

    records: dict[str, list[dict[str, Any]]] = {}
    for table, model_cls in TABLE_MODELS.items():
        q = db.query(model_cls).filter(model_cls.updated_at > since)
        if table != "ledgers":
            q = q.filter(model_cls.ledger_id.in_(authorized))
        else:
            q = q.filter(model_cls.id.in_(authorized))
        rows = q.all()
        records[table] = [_record_snapshot(r) for r in rows]

    return SyncPullResponse(records=records, server_time=_now_ms())
