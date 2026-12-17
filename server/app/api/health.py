"""健康检查"""
from fastapi import APIRouter

from app.core.config import settings

router = APIRouter(tags=["health"])


@router.get("/api/health")
def health():
    # 附带关键能力配置状态，方便部署后一眼确认 env 是否配齐（只返回布尔值，不泄露密钥）。
    return {
        "status": "ok",
        "wechat_configured": bool(settings.WECHAT_APPID and settings.WECHAT_APPSECRET),
        "ai_configured": bool(settings.AI_API_KEY),
    }
