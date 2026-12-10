"""AI 财务助手 + ASR 语音识别路由（Phase 6C-1）

路由前缀：/api/ai
全部接口均需 Bearer JWT 鉴权，并严格校验 ledger_id 归属当前用户（越权返回 403/404）
"""
import hashlib
import json
import logging
import re
from datetime import datetime, time, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.db.database import get_db
from app.models import User, Ledger, LedgerMember, Category, Account, Transaction, AIAnalysisCache
from app.core.security import get_current_user, decode_token
from app.services.ai_service import get_ai_service
from app.services.asr_service import get_asr_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/ai", tags=["ai"])
bearer = HTTPBearer(auto_error=False)


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def _compute_summary_hash(summary: dict) -> str:
    """计算账单摘要的 SHA-256（用于幂等缓存）。"""
    return hashlib.sha256(json.dumps(summary, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


async def _get_authorized_ledger(
    ledger_id: str,
    cred: Optional[HTTPAuthorizationCredentials],
    db: Session,
) -> Ledger:
    """校验 Bearer Token 并返回用户有权限的账本，越权抛 403/404。"""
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

    # 校验账本存在且用户有权限
    ledger = db.query(Ledger).filter(Ledger.id == ledger_id, Ledger.deleted_at.is_(None)).first()
    if not ledger:
        raise HTTPException(404, "账本不存在")

    member = db.query(LedgerMember).filter(
        LedgerMember.ledger_id == ledger_id,
        LedgerMember.user_id == user.id,
    ).first()
    if not member:
        raise HTTPException(403, "无权访问该账本")

    return ledger


def _get_ledger_categories(db: Session, ledger_id: str) -> list[dict]:
    """获取账本下的有效分类列表。"""
    cats = db.query(Category).filter(
        Category.ledger_id == ledger_id,
        Category.deleted_at.is_(None),
    ).all()
    return [{"id": c.id, "name": c.name, "type": c.type, "icon": c.icon, "color": c.color} for c in cats]


def _get_ledger_accounts(db: Session, ledger_id: str) -> list[dict]:
    """获取账本下的有效账户列表。"""
    accs = db.query(Account).filter(
        Account.ledger_id == ledger_id,
        Account.deleted_at.is_(None),
    ).all()
    return [{"id": a.id, "name": a.name, "type": a.type} for a in accs]


def _aggregate_ledger_summary(db: Session, ledger_id: str, user_id: str, client_date: Optional[str] = None) -> dict:
    """安全聚合账本真实流水生成摘要（用于 AI 分析真实数据驱动）。"""
    # 基础查询：该账本下有效流水
    q = db.query(Transaction).filter(
        Transaction.ledger_id == ledger_id,
        Transaction.deleted_at.is_(None),
    )

    # 可选：按月份过滤（client_date 传 YYYY-MM）
    month_prefix = ""
    if client_date and len(client_date) >= 7:
        month_prefix = client_date[:7]  # YYYY-MM
        q = q.filter(Transaction.occurred_at.like(f"{month_prefix}%"))

    txs = q.all()

    total_income = sum(t.amount for t in txs if t.type == "income")
    total_expense = sum(t.amount for t in txs if t.type == "expense")
    balance = total_income - total_expense

    # 分类支出排行（按 name 聚合，避免逐笔查库）
    cat_ids = list({t.category_id for t in txs if t.category_id})
    cat_name_map = {c.id: c.name for c in db.query(Category).filter(Category.id.in_(cat_ids)).all()} if cat_ids else {}
    cat_expense = {}
    for t in txs:
        if t.type == "expense" and t.category_id:
            name = cat_name_map.get(t.category_id, "未分类")
            cat_expense[name] = cat_expense.get(name, 0) + t.amount

    cat_expense_sorted = sorted(cat_expense.items(), key=lambda x: x[1], reverse=True)[:10]

    # 账户余额
    accounts = db.query(Account).filter(
        Account.ledger_id == ledger_id,
        Account.deleted_at.is_(None),
    ).all()
    account_balances = []
    for acc in accounts:
        acc_txs = db.query(Transaction).filter(
            Transaction.account_id == acc.id,
            Transaction.deleted_at.is_(None),
            Transaction.affects_account.is_(True),
        ).all()
        balance_acc = acc.initial_balance + sum(
            t.amount if t.type == "income" else -t.amount
            for t in acc_txs
        )
        account_balances.append({"id": acc.id, "name": acc.name, "balance": balance_acc})

    # 每日序列（当月 1 日至今，含收入/支出）
    today_local = datetime.now().date()
    if month_prefix:
        today_local = datetime.strptime(month_prefix + "-01", "%Y-%m-%d").date()
    daily_series = []
    day_map = {}
    for t in txs:
        key = t.occurred_at[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", key or ""):
            continue
        d = day_map.setdefault(key, {"income": 0.0, "expense": 0.0})
        if t.type == "income":
            d["income"] += t.amount
        elif t.type == "expense":
            d["expense"] += t.amount
    month_start = datetime(today_local.year, today_local.month, 1).date()
    d = month_start
    while d <= today_local:
        key = d.strftime("%Y-%m-%d")
        entry = day_map.get(key, {"income": 0.0, "expense": 0.0})
        daily_series.append({
            "date": key,
            "income": round(entry["income"], 2),
            "expense": round(entry["expense"], 2),
        })
        d += timedelta(days=1)

    # 本周范围（本周一至今）：供「分析这周支出」类提问使用
    now_local = datetime.now()
    week_start_local = now_local - timedelta(days=now_local.weekday())
    week_start = week_start_local.strftime("%Y-%m-%d")
    week_expense = 0.0
    week_income = 0.0
    for t in txs:
        key = t.occurred_at[:10]
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", key or "") and week_start <= key <= now_local.strftime("%Y-%m-%d"):
            if t.type == "expense":
                week_expense += t.amount
            elif t.type == "income":
                week_income += t.amount

    return {
        "total_income": round(total_income, 2),
        "total_expense": round(total_expense, 2),
        "balance": round(balance, 2),
        "top_categories": [{"name": k, "amount": round(v, 2)} for k, v in cat_expense_sorted],
        "account_balances": account_balances,
        "transaction_count": len(txs),
        "daily_series": daily_series,
        "weekly_expense": round(week_expense, 2),
        "weekly_income": round(week_income, 2),
        "client_date": month_prefix or now_local.strftime("%Y-%m"),
    }


# ─── Schemas ───

class AIStatusOut(BaseModel):
    ai_configured: bool
    ai_model: str
    asr_provider: str
    asr_ready: bool
    asr_model_loaded: bool


class TranscribeOut(BaseModel):
    text: str
    provider: str
    duration_ms: int


class ParseRecordIn(BaseModel):
    ledger_id: str
    text: str
    client_date: Optional[str] = None
    categories: Optional[list[dict]] = None
    accounts: Optional[list[dict]] = None


class ParseRecordOut(BaseModel):
    type: str
    amount: float
    category_id: Optional[str] = None
    category_name: Optional[str] = None
    account_id: Optional[str] = None
    account_name: Optional[str] = None
    date: str
    note: Optional[str] = None
    confidence: float
    raw_text: str


class ChatIn(BaseModel):
    ledger_id: str
    message: str
    client_date: Optional[str] = None
    categories: Optional[list[dict]] = None
    accounts: Optional[list[dict]] = None
    client_summary: Optional[dict] = None
    history: Optional[list[dict]] = None


class ChatOut(BaseModel):
    intent: str  # record / analysis / refuse
    reply: str
    records: Optional[list[ParseRecordOut]] = None
    chart: Optional[dict] = None


class ReportAnalysisIn(BaseModel):
    ledger_id: str
    month: str  # YYYY-MM
    client_summary: Optional[dict] = None
    force_refresh: bool = False


class ReportAnalysisOut(BaseModel):
    month: str
    headline: str
    highlights: list[str]
    suggestion: str
    cached: bool
    generated_at: int


# ─── Routes ───

@router.get("/status", response_model=AIStatusOut)
async def ai_status(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """返回 AI/ASR 配置与就绪状态。"""
    # 仅校验 Token 有效性，不强制 ledger_id
    if not cred or not cred.credentials:
        raise HTTPException(401, "未提供 Bearer Token")
    payload = decode_token(cred.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(401, "Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if not user or not user.is_active:
        raise HTTPException(403, "账号不存在或已被禁用")

    from app.core.config import settings
    asr_service = get_asr_service()

    return AIStatusOut(
        ai_configured=bool(settings.AI_API_KEY.strip()),
        ai_model=settings.AI_MODEL,
        asr_provider=settings.ASR_PROVIDER,
        asr_ready=settings.ASR_PROVIDER != "disabled",
        asr_model_loaded=asr_service._model is not None,
    )


@router.post("/transcribe", response_model=TranscribeOut)
async def transcribe_audio(
    file: UploadFile = File(...),
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """语音转文字（multipart/form-data，字段 file）。"""
    # 校验用户登录态
    if not cred or not cred.credentials:
        raise HTTPException(401, "未提供 Bearer Token")
    payload = decode_token(cred.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(401, "Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if not user or not user.is_active:
        raise HTTPException(403, "账号不存在或已被禁用")

    audio_bytes = await file.read()
    result = await get_asr_service().transcribe_audio(audio_bytes, file.filename, file.content_type)
    return TranscribeOut(**result)


@router.post("/parse-record", response_model=ParseRecordOut)
async def parse_record(
    body: ParseRecordIn,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """记一笔快录解析：自然语言 → 结构化草稿（自动匹配 category_id / account_id）。"""
    ledger = await _get_authorized_ledger(body.ledger_id, cred, db)

    # 获取可用分类/账户（前端传入优先，否则后端查询）
    categories = body.categories or _get_ledger_categories(db, ledger.id)
    accounts = body.accounts or _get_ledger_accounts(db, ledger.id)

    result = await get_ai_service().parse_record(
        ledger_id=ledger.id,
        text=body.text,
        client_date=body.client_date,
        categories=categories,
        accounts=accounts,
    )

    records = result.get("records", [])
    if not records:
        raise HTTPException(503, "AI 解析未返回有效记账草稿")

    # 取第一条记录返回（前端单笔快录场景）
    rec = records[0]
    return ParseRecordOut(**rec)


@router.post("/chat", response_model=ChatOut)
async def ai_chat(
    body: ChatIn,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """AI 财务助理对话：支持 record/analysis/refuse 三种意图。"""
    ledger = await _get_authorized_ledger(body.ledger_id, cred, db)

    categories = body.categories or _get_ledger_categories(db, ledger.id)
    accounts = body.accounts or _get_ledger_accounts(db, ledger.id)
    client_summary = body.client_summary or _aggregate_ledger_summary(db, ledger.id, body.ledger_id, body.client_date)

    result = await get_ai_service().chat(
        ledger_id=ledger.id,
        message=body.message,
        client_date=body.client_date,
        categories=categories,
        accounts=accounts,
        client_summary=client_summary,
        history=body.history or [],
    )

    # 处理 records 字段
    records = None
    if result.get("intent") == "record" and result.get("records"):
        records = [ParseRecordOut(**r) for r in result["records"]]

    return ChatOut(
        intent=result["intent"],
        reply=result["reply"],
        records=records,
        chart=result.get("chart"),
    )


@router.post("/report-analysis", response_model=ReportAnalysisOut)
async def report_analysis(
    body: ReportAnalysisIn,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """报表页 AI 财务分析：按 (user_id, ledger_id, month, summary_hash) 幂等缓存。"""
    ledger = await _get_authorized_ledger(body.ledger_id, cred, db)

    # 获取当前用户 ID
    payload = decode_token(cred.credentials)
    user_id = payload["sub"]

    # 计算摘要哈希
    client_summary = body.client_summary or _aggregate_ledger_summary(db, ledger.id, user_id, body.month)
    summary_hash = _compute_summary_hash(client_summary)

    # 查缓存
    if not body.force_refresh:
        cached = db.query(AIAnalysisCache).filter(
            AIAnalysisCache.user_id == user_id,
            AIAnalysisCache.ledger_id == ledger.id,
            AIAnalysisCache.month == body.month,
            AIAnalysisCache.summary_hash == summary_hash,
        ).first()
        if cached:
            logger.info("[AI] 报表分析命中缓存: user=%s ledger=%s month=%s", user_id, ledger.id, body.month)
            return ReportAnalysisOut(
                month=cached.month,
                headline=cached.headline,
                highlights=json.loads(cached.highlights),
                suggestion=cached.suggestion,
                cached=True,
                generated_at=cached.generated_at,
            )

    # 调用 AI 生成
    result = await get_ai_service().report_analysis(
        ledger_id=ledger.id,
        month=body.month,
        client_summary=client_summary,
        user_id=user_id,
    )

    # 写入缓存（幂等：唯一约束防重复）
    cache_entry = AIAnalysisCache(
        user_id=user_id,
        ledger_id=ledger.id,
        month=body.month,
        summary_hash=summary_hash,
        headline=result["headline"],
        highlights=json.dumps(result["highlights"], ensure_ascii=False),
        suggestion=result["suggestion"],
        generated_at=result["generated_at"],
        cached=True,
    )
    db.add(cache_entry)
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        logger.warning("[AI] 缓存写入失败（可能并发重复）: %s", e)

    return ReportAnalysisOut(
        month=result["month"],
        headline=result["headline"],
        highlights=result["highlights"],
        suggestion=result["suggestion"],
        cached=False,
        generated_at=result["generated_at"],
    )
