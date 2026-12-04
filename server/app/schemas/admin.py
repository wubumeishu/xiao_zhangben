"""管理端 Pydantic 模型（Phase 4A-1）"""
from pydantic import BaseModel, field_validator
from typing import Optional


class ResetPasswordRequest(BaseModel):
    new_password: str

    @field_validator("new_password")
    @classmethod
    def _min_6(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError("密码至少 6 位")
        return v


class UpdateUserRequest(BaseModel):
    """PATCH /api/admin/users/{id}：仅支持 is_active / role。"""
    is_active: Optional[bool] = None
    role: Optional[str] = None

    @field_validator("role")
    @classmethod
    def _role(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in ("user", "admin"):
            raise ValueError("role 必须是 'user' 或 'admin'")
        return v


class OverviewOut(BaseModel):
    total_users: int
    active_users: int
    disabled_users: int
    admin_users: int
    total_ledgers: int
    total_transactions: int
    deleted_transactions: int
    db_size_bytes: int
    server_time: int
    daily_trend: dict  # {"dates": [...], "new_users": [...], "new_transactions": [...]}
    # Phase 4A-2：游客设备统计
    guest_devices_total: int
    guest_devices_today: int
    guest_devices_7d: int
    platform_stats: dict  # {"pc": x, "mobile": y}


class UserListItem(BaseModel):
    id: str
    username: Optional[str]
    email: Optional[str]
    phone: Optional[str]
    is_active: bool
    role: str
    is_admin: bool
    ledger_count: int
    transaction_count: int
    created_at: int
    last_login_at: Optional[int]


class UserPageOut(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[UserListItem]


class LedgerListItem(BaseModel):
    id: str
    name: str
    owner_username: Optional[str]
    is_default: bool
    transaction_count: int
    updated_at: int
    deleted_at: Optional[int]


class LedgerPageOut(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[LedgerListItem]


class AdminMutationOut(BaseModel):
    ok: bool
    message: str