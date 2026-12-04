"""设备心跳统计（Phase 4A-2）

POST /api/telemetry/ping：匿名游客设备上报。
- 不带 Token 或 Token 失效：按匿名游客记录（user_id=NULL）。
- 带有效 Bearer Token：解析出 user_id 并绑定到该设备（游客转正）。
- 全程静默：不抛 4xx/5xx，永远返回 { "ok": true }。
"""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.models import ClientDevice, User
from app.core.security import decode_token


class PingRequest(BaseModel):
    device_id: str
    platform: str = "pc"  # pc / mobile


router = APIRouter(prefix="/api/telemetry", tags=["telemetry"])
bearer = HTTPBearer(auto_error=False)


def _now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


@router.post("/ping")
def ping(
    body: PingRequest,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
):
    """按 device_id upsert；带有效 Token 时回填 user_id（游客转正）。"""
    now = _now_ms()
    platform = "pc" if body.platform not in ("pc", "mobile") else body.platform

    # 可选鉴权：解析 Bearer Token；无效/缺失不报错，按游客处理
    user_id: Optional[str] = None
    if cred and cred.credentials:
        payload = decode_token(cred.credentials)
        if payload and payload.get("type") == "access":
            u = db.query(User).filter(User.id == payload.get("sub")).first()
            if u and u.is_active:
                user_id = u.id

    device = db.query(ClientDevice).filter(ClientDevice.device_id == body.device_id).first()
    if device is None:
        device = ClientDevice(device_id=body.device_id, user_id=user_id, platform=platform)
        db.add(device)
    else:
        device.last_seen_at = now
        device.visit_count = (device.visit_count or 0) + 1
        if platform:
            device.platform = platform
        # 游客转正：仅当传入有效 user_id 且当前为 NULL 时回填，不覆盖已有绑定
        if user_id and device.user_id is None:
            device.user_id = user_id

    db.commit()
    return {"ok": True}