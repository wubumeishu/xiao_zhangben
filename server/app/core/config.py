"""环境变量配置（.env 读取）

Phase 4A-2 修复：默认 DATABASE_URL 改为**绝对路径**（基于本文件 __file__ 推导），
固定指向 server/dev.db。无论 uvicorn / create_admin.py 在哪个 CWD 启动，
100% 读写同一个数据库文件，避免相对路径 ./dev.db 在不同 CWD 下解析到不同文件
（导致「密码正确却偶发密码错误、重跑 create_admin 又能登录」的幽灵 bug）。

Phase 4B 生产加固：
- ENV（development / production）：生产模式强制检查 SECRET_KEY 强度
- SECRET_KEY：JWT 签名密钥（生产必须 >= 32 字符且非默认值）
- CORS_ORIGINS：逗号分隔的域名白名单（生产收紧跨域）

Phase 6B 微信互通：
- WECHAT_APPID / WECHAT_APPSECRET：微信公众平台 AppID/AppSecret（仅环境变量，严禁硬编码）
- AVATAR_UPLOAD_DIR：头像上传落盘目录（默认与数据库同级 avatars/）
"""
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

# 本文件位于 server/app/core/config.py -> 上 3 级是 server/ 目录
_SERVER_DIR = Path(__file__).resolve().parent.parent.parent
_DEFAULT_DEV_DB = _SERVER_DIR / "dev.db"
_DEFAULT_DATABASE_URL = f"sqlite:///{_DEFAULT_DEV_DB.as_posix()}"

_DEV_DEFAULT_SECRET = "dev-secret-change-in-production"

class Settings:
    ENV: str = os.getenv("ENV", "development")  # development | production
    DATABASE_URL: str = os.getenv("DATABASE_URL", _DEFAULT_DATABASE_URL)
    SECRET_KEY: str = os.getenv("SECRET_KEY", _DEV_DEFAULT_SECRET)
    JWT_SECRET: str = os.getenv("JWT_SECRET", os.getenv("SECRET_KEY", _DEV_DEFAULT_SECRET))
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_HOURS: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_HOURS", "2"))
    REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "30"))
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "8096"))
    CORS_ORIGINS: str = os.getenv(
        "CORS_ORIGINS",
        "https://ledger.aiyuechuan.cn,https://aiyuechuan.cn,http://localhost:5173,http://localhost:5175,http://127.0.0.1:5173,http://127.0.0.1:5175"
    )
    # Phase 6B 微信互通
    WECHAT_APPID: str = os.getenv("WECHAT_APPID", "")
    WECHAT_APPSECRET: str = os.getenv("WECHAT_APPSECRET", "")
    AVATAR_UPLOAD_DIR: str = os.getenv(
        "AVATAR_UPLOAD_DIR",
        str(_SERVER_DIR / "avatars"),
    )

    # Phase 6C-1 AI 财务助手 + ASR 语音识别
    # AI 大模型（默认对齐 Agnes agnes-3.0-flash，标准 OpenAI 兼容协议）
    AI_BASE_URL: str = os.getenv("AI_BASE_URL", "https://apihub.agnes-ai.com/v1")
    AI_API_KEY: str = os.getenv("AI_API_KEY", "")
    AI_MODEL: str = os.getenv("AI_MODEL", "agnes-3.0-flash")
    AI_TIMEOUT_SECONDS: int = int(os.getenv("AI_TIMEOUT_SECONDS", "45"))

    # 可切换 ASR 语音识别引擎
    ASR_PROVIDER: str = os.getenv("ASR_PROVIDER", "local_sensevoice")  # local_sensevoice / api / disabled
    ASR_MODEL_DIR: str = os.getenv("ASR_MODEL_DIR", "/app/data/models/sensevoice")
    ASR_IDLE_UNLOAD_SECONDS: int = int(os.getenv("ASR_IDLE_UNLOAD_SECONDS", "300"))
    ASR_NUM_THREADS: int = int(os.getenv("ASR_NUM_THREADS", "2"))
    # ASR API 模式配置（ASR_PROVIDER=api 时使用，OpenAI 兼容 /audio/transcriptions）
    ASR_API_BASE_URL: str = os.getenv("ASR_API_BASE_URL", "")
    ASR_API_KEY: str = os.getenv("ASR_API_KEY", "")
    ASR_API_MODEL: str = os.getenv("ASR_API_MODEL", "whisper-1")

settings = Settings()

def _validate_production():
    """生产模式启动校验：弱密钥直接拒绝运行。"""
    if settings.ENV != "production":
        return
    if settings.SECRET_KEY == _DEV_DEFAULT_SECRET:
        raise RuntimeError(
            "生产模式禁止使用默认 SECRET_KEY。请设置环境变量 SECRET_KEY（>= 32 字符强随机值）。"
        )
    if len(settings.SECRET_KEY) < 32:
        raise RuntimeError(
            f"生产模式 SECRET_KEY 长度不足（当前 {len(settings.SECRET_KEY)} 位，要求 >= 32）。"
        )

_validate_production()
