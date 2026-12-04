"""认证相关 Pydantic 模型"""
from pydantic import BaseModel, field_validator
from typing import Optional


class RegisterRequest(BaseModel):
    username: Optional[str] = None
    email: Optional[str] = None
    password: str

    @field_validator("password")
    @classmethod
    def password_min_6(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError("密码至少 6 位")
        return v


class LoginRequest(BaseModel):
    account: str  # 用户名或邮箱
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class UserOut(BaseModel):
    id: str
    username: Optional[str]
    email: Optional[str]
    phone: Optional[str]
    is_active: bool
    role: str  # 'user' / 'admin'
    is_admin: bool  # 兼容投影：role == 'admin'
    last_login_at: Optional[int]
    created_at: int


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    user: UserOut
