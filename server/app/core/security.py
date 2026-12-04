"""密码哈希 + JWT 签发/校验 + 通用鉴权依赖（get_current_user / require_admin）

Phase 4A-1：get_current_user 校验 access token；被禁用（is_active=False）用户持旧
Token 请求（含 /api/sync、/api/admin）一律 403「账号已被禁用」。
require_admin 在 get_current_user 之上要求 user.role == 'admin'，否则 403「需要管理员权限」。

密码哈希直接用 bcrypt 库（passlib 与 bcrypt>=4.1 不兼容，会报 72 字节限制）。
"""
import bcrypt
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import jwt, JWTError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.database import get_db
from app.models.user import User

_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """bcrypt 哈希（密码 >72 字节时先截断，避免 bcrypt 报错）。"""
    pw = password.encode("utf-8")[:72]
    return bcrypt.hashpw(pw, bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    """bcrypt 校验；哈希格式错误时返回 False（不抛异常）。"""
    try:
        return bcrypt.checkpw(plain.encode("utf-8")[:72], hashed.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def create_access_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=settings.ACCESS_TOKEN_EXPIRE_HOURS)
    payload = {"sub": user_id, "type": "access", "exp": expire}
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    payload = {"sub": user_id, "type": "refresh", "exp": expire}
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def decode_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
        return payload
    except JWTError:
        return None


def get_current_user(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    """通用鉴权依赖：校验 Bearer access token，返回当前用户。

    禁用用户（is_active=False）持旧 Token 请求 -> 403「账号已被禁用」（非 401）。
    """
    if not cred or not cred.credentials:
        raise HTTPException(401, "未提供 Bearer Token")
    payload = decode_token(cred.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(401, "Token 无效或已过期")
    user = db.query(User).filter(User.id == payload["sub"]).first()
    if user is None:
        raise HTTPException(404, "用户不存在")
    if not user.is_active:
        raise HTTPException(403, "账号已被禁用")
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    """管理员守卫：仅 role == 'admin' 放行，否则 403「需要管理员权限」。"""
    if user.role != "admin":
        raise HTTPException(403, "需要管理员权限")
    return user
