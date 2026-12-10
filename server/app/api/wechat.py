"""Phase 6B 微信一键登录 + 双端账号互通 + 头像上传 / 资料更新

路由前缀：/api/auth（与现有认证路由对齐，零 Nginx 改动）

- POST /api/auth/wechat-login       微信一键登录（code → openid → JWT）
- POST /api/auth/wechat-bind         已登录用户绑定当前微信（code）
- POST /api/auth/wechat-bind-existing 已登录微信账号绑定已有网页账号（用户名/邮箱 + 密码）
- POST /api/auth/avatar              上传头像（multipart/form-data，字段名 file）
- GET  /api/auth/avatars/{filename}  读取头像（严格文件名校验）
- PUT  /api/auth/profile             更新 nickname / avatar_url
"""
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import FileResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import (
    create_access_token, create_refresh_token,
    get_current_user, decode_token,
)
from app.db.database import get_db
from app.models import User, Ledger, LedgerMember
from app.models.category import Category
from app.models.account import Account
from app.models.account_type import AccountType
from app.models.transaction import Transaction
from app.schemas.auth import (
    UserOut, WechatLoginRequest, WechatLoginOut,
    WechatBindRequest, WechatBindExistingRequest, WechatBindExistingOut,
    AvatarUploadOut, ProfileUpdateRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["wechat-auth"])

# 微信 jscode2session 端点
_WECHAT_JSCODE2SESSION = "https://api.weixin.qq.com/sns/jscode2session"
# 微信错误码 → 中文说明
_WECHAT_ERR_MESSAGES = {
    40029: "微信授权码无效或已过期，请重新登录",
    45011: "微信接口频率超限，请稍后再试",
    48001: "AppSecret 无效，请联系管理员检查配置",
    40125: "AppID 无效，请联系管理员检查配置",
}


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def _user_to_out(u: User) -> UserOut:
    return UserOut(
        id=u.id, username=u.username, email=u.email, phone=u.phone,
        is_active=u.is_active, role=u.role, is_admin=(u.role == "admin"),
        last_login_at=u.last_login_at, created_at=u.created_at,
        nickname=u.nickname, avatar_url=u.avatar_url,
        wechat_bound=bool(u.wechat_openid),
        theme=getattr(u, "theme", None),
    )


def _ensure_wechat_configured() -> None:
    """未配置微信凭据时返回 503 中文报错，不泄露任何密钥。"""
    if not settings.WECHAT_APPID or not settings.WECHAT_APPSECRET:
        raise HTTPException(
            503,
            "微信凭据未配置（WECHAT_APPID / WECHAT_APPSECRET 未设置），请使用账号密码登录或继续离线记账",
        )


async def _wechat_jscode2session(code: str) -> tuple[str | None, str | None]:
    """调用微信 jscode2session，返回 (openid, unionid)。

    失败时抛 HTTPException（中文报错，不泄露 AppSecret）。
    """
    _ensure_wechat_configured()
    async with httpx.AsyncClient(timeout=10) as client:
        try:
            resp = await client.get(
                _WECHAT_JSCODE2SESSION,
                params={
                    "appid": settings.WECHAT_APPID,
                    "secret": settings.WECHAT_APPSECRET,
                    "js_code": code,
                    "grant_type": "authorization_code",
                },
            )
        except httpx.RequestError as exc:
            logger.warning("[wechat] jscode2session 网络异常: %s", exc)
            raise HTTPException(503, "微信接口连接失败，请检查网络后重试")
    data = resp.json()
    if "errcode" in data and data["errcode"] != 0:
        errcode = data["errcode"]
        msg = _WECHAT_ERR_MESSAGES.get(errcode, f"微信接口错误（errcode={errcode}）")
        logger.warning("[wechat] jscode2session 失败: errcode=%s", errcode)
        raise HTTPException(400, msg)
    return data.get("openid"), data.get("unionid")


def _generate_wechat_username() -> str:
    """生成唯一微信用户 username（wx_<8 位随机短串>）。"""
    return f"wx_{secrets.token_hex(4)}"


def _create_default_ledger(db: Session, user_id: str) -> None:
    """为新用户创建完整默认账本（与小程序端种子数据对齐）：
    - 默认账本 + ledger_members owner
    - 16 个默认收支分类（与 miniapp/src/db/schema.js seedCategories 一致）
    - 3 个默认账户（现金 / 微信零钱 / 支付宝）
    - 5 个默认账户类型
    """
    now = _now_ms()
    ledger_id = str(uuid.uuid4())
    db.add(Ledger(
        id=ledger_id, name="默认账本", icon="💰", is_default=True,
        version=1, updated_at=now, deleted_at=None, updated_by=user_id,
    ))
    db.add(LedgerMember(
        id=str(uuid.uuid4()), ledger_id=ledger_id, user_id=user_id, role="owner",
    ))

    # 默认分类（与小程序端 seedCategories 完全对齐）
    default_categories = [
        ("餐饮", "expense", "🍚", "#F59E0B", 1),
        ("交通", "expense", "🚌", "#3B82F6", 2),
        ("购物", "expense", "🛍", "#EC4899", 3),
        ("居住", "expense", "🏠", "#8B5CF6", 4),
        ("娱乐", "expense", "🎮", "#EF4444", 5),
        ("医疗", "expense", "💊", "#10B981", 6),
        ("教育", "expense", "📚", "#06B6D4", 7),
        ("通讯", "expense", "📱", "#6366F1", 8),
        ("人情", "expense", "🎁", "#F97316", 9),
        ("其他支出", "expense", "•", "#9CA3AF", 99),
        ("工资", "income", "💵", "#10B981", 1),
        ("奖金", "income", "🏆", "#F59E0B", 2),
        ("理财", "income", "📈", "#3B82F6", 3),
        ("兼职", "income", "🧑‍💻", "#8B5CF6", 4),
        ("报销", "income", "🧾", "#06B6D4", 5),
        ("其他收入", "income", "•", "#9CA3AF", 99),
    ]
    for name, ctype, icon, color, sort_order in default_categories:
        db.add(Category(
            id=str(uuid.uuid4()), ledger_id=ledger_id,
            name=name, type=ctype, icon=icon, color=color,
            sort_order=sort_order,
            version=1, updated_at=now, deleted_at=None, updated_by=user_id,
        ))

    # 默认账户
    default_accounts = [
        ("现金", "现金"),
        ("微信零钱", "微信"),
        ("支付宝", "支付宝"),
    ]
    for name, atype in default_accounts:
        db.add(Account(
            id=str(uuid.uuid4()), ledger_id=ledger_id,
            name=name, type=atype, initial_balance=0.0,
            version=1, updated_at=now, deleted_at=None, updated_by=user_id,
        ))

    # 默认账户类型
    default_account_types = [
        ("现金", "💵"),
        ("微信", "💚"),
        ("支付宝", "🔵"),
        ("银行卡", "💳"),
        ("信用卡", "💳"),
    ]
    for name, icon in default_account_types:
        db.add(AccountType(
            id=str(uuid.uuid4()), ledger_id=ledger_id,
            name=name, icon=icon,
            version=1, updated_at=now, deleted_at=None, updated_by=user_id,
        ))


# ─── POST /api/auth/wechat-login ─────────────────────────────────────────────

@router.post("/wechat-login", response_model=WechatLoginOut)
async def wechat_login(
    body: WechatLoginRequest,
    db: Session = Depends(get_db),
):
    """微信一键登录：code → jscode2session → openid → 查/建用户 → 签发 JWT。

    - openid 已存在：直接签发 JWT，is_new_user=False
    - openid 不存在：自动创建新用户（wx_<随机>、随机不可登录密码哈希、
      nickname='微信用户'、绑定 wechat_openid），初始化默认账本，is_new_user=True
    """
    openid, unionid = await _wechat_jscode2session(body.code)
    if not openid:
        raise HTTPException(400, "微信授权失败，未获取到 openid")

    # 查是否已有绑定该 openid 的用户
    user = db.query(User).filter(User.wechat_openid == openid).first()
    is_new_user = user is None

    if user is None:
        # 自动创建新用户
        username = _generate_wechat_username()
        # 确保 username 不冲突（极低概率，但做防御）
        while db.query(User).filter(User.username == username).first():
            username = _generate_wechat_username()
        user = User(
            username=username,
            password_hash=secrets.token_hex(32),  # 随机不可登录密码
            nickname="微信用户",
            wechat_openid=openid,
            wechat_unionid=unionid,
        )
        db.add(user)
        db.flush()
        _create_default_ledger(db, user.id)
        db.commit()
        db.refresh(user)
        logger.info("[wechat-login] 新用户创建: user_id=%s username=%s openid=%s...", user.id, username, openid[:8])
    else:
        # 更新 unionid（若之前为空）
        if unionid and not user.wechat_unionid:
            user.wechat_unionid = unionid
        user.last_login_at = _now_ms()
        user.updated_at = user.last_login_at
        db.commit()
        db.refresh(user)
        logger.info("[wechat-login] 老用户登录: user_id=%s", user.id)

    if not user.is_active:
        raise HTTPException(403, "账号已被禁用，请联系管理员")

    token = create_access_token(user.id)
    return WechatLoginOut(
        token=token,
        user=_user_to_out(user),
        is_new_user=is_new_user,
    )


# ─── POST /api/auth/wechat-bind ───────────────────────────────────────────────

@router.post("/wechat-bind")
async def wechat_bind(
    body: WechatBindRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """已登录网页账号绑定当前微信（uni.login → code → openid）。

    若该 openid 已被其他账号绑定 → 409 中文提示。
    """
    openid, unionid = await _wechat_jscode2session(body.code)
    if not openid:
        raise HTTPException(400, "微信授权失败，未获取到 openid")

    # 查该 openid 是否已被其他账号绑定
    existing = db.query(User).filter(User.wechat_openid == openid).first()
    if existing is not None and existing.id != user.id:
        raise HTTPException(
            409,
            "该微信已绑定其他账号，请先在目标账号中解绑或直接使用该账号登录",
        )

    user.wechat_openid = openid
    if unionid:
        user.wechat_unionid = unionid
    user.updated_at = _now_ms()
    db.commit()
    db.refresh(user)
    logger.info("[wechat-bind] user_id=%s openid=%s...", user.id, openid[:8])
    return {"ok": True, "user": _user_to_out(user)}


# ─── POST /api/auth/wechat-bind-existing ─────────────────────────────────────

@router.post("/wechat-bind-existing", response_model=WechatBindExistingOut)
def wechat_bind_existing(
    body: WechatBindExistingRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """已登录微信账号绑定已有网页账号。

    入参：username（可选，与 password 至少填一个）+ password（必填）。
    校验目标网页账号密码 → 检查目标账号是否已绑定其他微信（409）→
    防丢数据守卫：当前微信账号云端 0 笔有效流水 → 迁移 openid 到目标账号；
    否则 409 提示先导出备份。
    """
    # 1. 查目标网页账号
    target = db.query(User).filter(
        or_(User.username == body.username, User.email == body.username)
    ).first() if body.username else None
    if target is None:
        raise HTTPException(401, "目标账号不存在")

    # 2. 校验密码
    from app.core.security import verify_password
    if not verify_password(body.password, target.password_hash):
        raise HTTPException(401, "目标账号密码错误")

    if not target.is_active:
        raise HTTPException(403, "目标账号已被禁用")

    # 3. 目标账号是否已绑定其他微信
    if target.wechat_openid:
        # 若绑定的是当前微信账号的 openid（重入场景），允许
        if target.wechat_openid != user.wechat_openid:
            raise HTTPException(
                409,
                "目标网页账号已绑定其他微信，请先解绑后再试",
            )

    # 4. 防丢数据守卫：当前微信账号云端是否已有实际流水
    #    查该用户授权账本下的 transactions（deleted_at IS NULL）
    from sqlalchemy import func
    user_authorized_ledgers = db.query(LedgerMember.ledger_id).filter(
        LedgerMember.user_id == user.id
    ).all()
    ledger_ids = [r[0] for r in user_authorized_ledgers]
    if ledger_ids:
        tx_count = db.query(func.count(Transaction.id)).filter(
            Transaction.ledger_id.in_(ledger_ids),
            Transaction.deleted_at.is_(None),
        ).scalar()
        if tx_count and tx_count > 0:
            raise HTTPException(
                409,
                f"当前微信账号云端已有 {tx_count} 笔流水，严禁静默覆盖。"
                "请先导出备份数据，或直接用网页账号密码登录",
            )

    # 5. 迁移 openid 到目标账号（无损）
    if target.wechat_openid and target.wechat_openid != user.wechat_openid:
        raise HTTPException(409, "目标账号已绑定其他微信")

    # 迁移 nickname / avatar_url（若目标账号为空）
    if user.nickname and not target.nickname:
        target.nickname = user.nickname
    if user.avatar_url and not target.avatar_url:
        target.avatar_url = user.avatar_url

    # 先解绑原空壳记录（避免唯一索引冲突），再绑定目标账号
    old_openid = user.wechat_openid
    old_unionid = user.wechat_unionid
    user.wechat_openid = None
    user.wechat_unionid = None
    db.flush()  # 先提交解绑，确保唯一索引无冲突

    target.wechat_openid = old_openid
    if old_unionid and not target.wechat_unionid:
        target.wechat_unionid = old_unionid
    target.updated_at = _now_ms()
    user.updated_at = target.updated_at
    db.commit()
    db.refresh(target)

    logger.info(
        "[wechat-bind-existing] wx_user=%s -> target_web_user=%s",
        user.id, target.id,
    )
    token = create_access_token(target.id)
    return WechatBindExistingOut(token=token, user=_user_to_out(target))


# ─── POST /api/auth/avatar ────────────────────────────────────────────────────

# 允许的图片魔数 → 扩展名 / Content-Type
_ALLOWED_MAGIC = [
    (b"\xff\xd8\xff", ".jpg", "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", ".png", "image/png"),
    (b"RIFF", ".webp", "image/webp"),
]
_MAX_AVATAR_BYTES = 2 * 1024 * 1024  # 2 MB


@router.post("/avatar", response_model=AvatarUploadOut)
async def upload_avatar(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """上传头像：校验大小 + 魔数，落盘到 avatars/，更新 user.avatar_url。

    文件名格式：u{user_id}_{uuid}.{ext}
    """
    data = await file.read()
    if len(data) > _MAX_AVATAR_BYTES:
        raise HTTPException(400, "头像文件不能超过 2 MB")
    if len(data) == 0:
        raise HTTPException(400, "头像文件不能为空")

    # 校验魔数
    ext, content_type = None, None
    for magic, _ext, _ct in _ALLOWED_MAGIC:
        if data[:len(magic)] == magic:
            ext, content_type = _ext, _ct
            break
    if ext is None:
        raise HTTPException(400, "仅支持 JPG / PNG / WebP 格式头像")

    # 落盘
    upload_dir = Path(settings.AVATAR_UPLOAD_DIR)
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = f"u{user.id}_{uuid.uuid4().hex}{ext}"
    filepath = upload_dir / filename
    filepath.write_bytes(data)

    avatar_url = f"/api/auth/avatars/{filename}"
    user.avatar_url = avatar_url
    user.updated_at = _now_ms()
    db.commit()
    db.refresh(user)
    logger.info("[avatar] user_id=%s file=%s", user.id, filename)
    return AvatarUploadOut(avatar_url=avatar_url, user=_user_to_out(user))


# ─── GET /api/auth/avatars/{filename} ────────────────────────────────────────

# 合法文件名：u<user_id>_<uuid>.<ext>，仅允许安全字符（字母数字、短横线、下划线、点）
_AVATAR_FILENAME_RE = re.compile(r"^u[a-f0-9-]+_[a-f0-9]+\.(jpg|jpeg|png|webp)$")


@router.get("/avatars/{filename}")
async def get_avatar(filename: str):
    """读取头像文件；严格校验文件名防路径穿越。"""
    if not _AVATAR_FILENAME_RE.match(filename):
        raise HTTPException(400, "非法文件名")
    filepath = Path(settings.AVATAR_UPLOAD_DIR) / filename
    if not filepath.is_file():
        raise HTTPException(404, "头像不存在")

    # 推断 Content-Type
    ext = filepath.suffix.lower()
    ct_map = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
    content_type = ct_map.get(ext, "application/octet-stream")
    return FileResponse(
        path=str(filepath),
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


# ─── PUT /api/auth/profile ────────────────────────────────────────────────────

# 站内头像路径校验
_AVATAR_URL_RE = re.compile(r"^/api/auth/avatars/[a-f0-9a-z_.-]+\.(jpg|jpeg|png|webp)$")


@router.put("/profile", response_model=UserOut)
def update_profile(
    body: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """更新 nickname（1-30 字，去首尾空格）、可选 avatar_url（站内或置空）、
    可选 theme（Phase 6D，白名单 pure-white / minimalist）。"""
    changed = False

    if body.nickname is not None:
        nickname = body.nickname.strip()
        if len(nickname) < 1:
            raise HTTPException(400, "昵称不能为空")
        if len(nickname) > 30:
            raise HTTPException(400, "昵称最多 30 字")
        if nickname != user.nickname:
            user.nickname = nickname
            changed = True

    if body.avatar_url is not None:
        # 仅允许站内 /api/auth/avatars/... 或置空
        if body.avatar_url:
            if not _AVATAR_URL_RE.match(body.avatar_url):
                raise HTTPException(400, "avatar_url 仅允许站内 /api/auth/avatars/... 路径或置空")
        if body.avatar_url != user.avatar_url:
            user.avatar_url = body.avatar_url or None
            changed = True

    # Phase 6D：主题外观（白名单 pure-white / minimalist；None 不改）
    if body.theme is not None:
        if body.theme not in ("pure-white", "minimalist"):
            raise HTTPException(400, "theme 仅支持 pure-white / minimalist")
        if user.theme != body.theme:
            user.theme = body.theme
            changed = True

    if changed:
        user.updated_at = _now_ms()
        db.commit()
        db.refresh(user)

    return _user_to_out(user)
