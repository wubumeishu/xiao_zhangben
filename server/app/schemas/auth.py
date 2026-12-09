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
    # Phase 6B 微信互通（不暴露原始 openid）
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None
    wechat_bound: bool = False


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    user: UserOut


# Phase 6B 微信一键登录
class WechatLoginRequest(BaseModel):
    code: str


class WechatLoginOut(BaseModel):
    token: str
    user: UserOut
    is_new_user: bool


# Phase 6B 微信绑定（已有账号）
class WechatBindRequest(BaseModel):
    code: str


# Phase 6B 微信绑定已有网页账号
class WechatBindExistingRequest(BaseModel):
    username: Optional[str] = None
    password: str


class WechatBindExistingOut(BaseModel):
    token: str
    user: UserOut


# Phase 6B 头像上传
class AvatarUploadOut(BaseModel):
    avatar_url: str
    user: UserOut


# Phase 6B 资料更新
class ProfileUpdateRequest(BaseModel):
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None

    @field_validator("nickname")
    @classmethod
    def nickname_max_30(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            v = v.strip()
            if len(v) < 1:
                raise ValueError("昵称不能为空")
            if len(v) > 30:
                raise ValueError("昵称最多 30 字")
        return v

