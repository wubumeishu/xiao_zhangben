"""认证接口：/api/auth/*

Phase 4A-1：
- 登录 / me / refresh 都校验 user.is_active，被禁用用户一律 403「账号已被禁用」。
- 登录成功更新 user.last_login_at（毫秒时间戳）。
- /me 返回体补 role / last_login_at / is_admin（兼容投影）。
"""
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session
from sqlalchemy import or_

from app.db.database import get_db
from app.models.user import User
from app.core.security import (
    hash_password, verify_password,
    create_access_token, create_refresh_token, decode_token,
)
from app.schemas.auth import RegisterRequest, LoginRequest, RefreshRequest, TokenOut, UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])
bearer = HTTPBearer(auto_error=False)


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def user_to_out(u: User) -> UserOut:
    return UserOut(
        id=u.id, username=u.username, email=u.email, phone=u.phone,
        is_active=u.is_active, role=u.role, is_admin=u.role == "admin",
        last_login_at=u.last_login_at, created_at=u.created_at,
        nickname=u.nickname, avatar_url=u.avatar_url,
        wechat_bound=bool(u.wechat_openid),
        theme=getattr(u, "theme", None),
    )


@router.post("/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    # 强制校验：username 和 email 至少填一个
    if not body.username and not body.email:
        raise HTTPException(400, "username 和 email 至少填一个")

    # 唯一性校验
    if body.username:
        exists = db.query(User).filter(User.username == body.username).first()
        if exists:
            raise HTTPException(409, "用户名已被注册")
    if body.email:
        exists = db.query(User).filter(User.email == body.email).first()
        if exists:
            raise HTTPException(409, "邮箱已被注册")

    user = User(
        username=body.username.strip() if body.username else None,
        email=body.email.strip() if body.email else None,
        password_hash=hash_password(body.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return TokenOut(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        user=user_to_out(user),
    )


import logging
logger = logging.getLogger(__name__)


@router.post("/login", response_model=TokenOut)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    # account 支持用户名或邮箱
    user = db.query(User).filter(
        or_(User.username == body.account, User.email == body.account)
    ).first()

    if user is None:
        # 诊断日志：用户不存在（区分于密码错 / 已禁用，方便定位）
        logger.warning("[login] 用户不存在: account=%r（既不是 username 也不是 email）", body.account)
        raise HTTPException(401, "账号或密码错误")

    if not verify_password(body.password, user.password_hash):
        # 诊断日志：密码不匹配（哈希或密码本身有问题）
        logger.warning(
            "[login] 密码不匹配: account=%r user_id=%s hash_prefix=%s... hash_len=%d",
            body.account, user.id, (user.password_hash or "")[:10], len(user.password_hash or ""),
        )
        raise HTTPException(401, "账号或密码错误")

    if not user.is_active:
        # 诊断日志：账号被禁用
        logger.warning("[login] 账号已被禁用: account=%r user_id=%s", body.account, user.id)
        raise HTTPException(403, "账号已被禁用")

    # 登录成功：更新 last_login_at（毫秒时间戳）
    # 注意：只改 last_login_at / updated_at，绝不碰 password_hash / role / is_active
    user.last_login_at = _now_ms()
    user.updated_at = user.last_login_at
    db.commit()
    db.refresh(user)
    logger.info("[login] 成功: account=%r user_id=%s role=%s", body.account, user.id, user.role)

    return TokenOut(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        user=user_to_out(user),
    )


@router.post("/refresh")
def refresh(body: RefreshRequest, db: Session = Depends(get_db)):
    payload = decode_token(body.refresh_token)
    if not payload or payload.get("type") != "refresh":
        raise HTTPException(401, "Refresh Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if not user:
        raise HTTPException(404, "用户不存在")
    if not user.is_active:
        raise HTTPException(403, "账号已被禁用")

    return {"access_token": create_access_token(user.id)}


@router.get("/me", response_model=UserOut)
def me(
    cred: HTTPAuthorizationCredentials = Depends(bearer),
    db: Session = Depends(get_db),
):
    if not cred:
        raise HTTPException(401, "未提供 Bearer Token")
    payload = decode_token(cred.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(401, "Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if not user:
        raise HTTPException(404, "用户不存在")
    if not user.is_active:
        raise HTTPException(403, "账号已被禁用")
    return user_to_out(user)
