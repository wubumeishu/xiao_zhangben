"""ASR 语音识别服务（Phase 6C-1）

双引擎：local_sensevoice（按需懒加载 + 空闲卸载）+ api（OpenAI 兼容转发）
统一入口：transcribe_audio(audio_bytes, filename, content_type) -> dict

红线 4（2GB 服务器防 OOM 守卫）：
- 绝对不可启动常驻模型
- 必须实现：按需懒加载 + 空闲超时自动卸载（默认 300 秒）+ 单并发锁 + 限制推理线程数（默认 2）
"""
import asyncio
import gc
import hashlib
import io
import json
import logging
import os
import time
import wave
from pathlib import Path
from typing import Optional

import httpx
import numpy as np
from fastapi import HTTPException

from app.core.config import settings

logger = logging.getLogger(__name__)

# 音频大小限制：5 MB
MAX_AUDIO_BYTES = 5 * 1024 * 1024

# SenseVoice 控制符正则（清洗输出）
_SENSEVOICE_CTRL_RE = None  # 延迟编译


def _get_sensevoice_ctrl_re():
    """延迟编译 SenseVoice 控制符正则。"""
    global _SENSEVOICE_CTRL_RE
    if _SENSEVOICE_CTRL_RE is None:
        import re
        _SENSEVOICE_CTRL_RE = re.compile(r"<\|[^|]+\|>")
    return _SENSEVOICE_CTRL_RE


class ASRService:
    """ASR 语音识别服务（单例，管理模型生命周期）。"""

    def __init__(self):
        self._model = None
        self._model_loaded_at = 0.0
        self._lock = asyncio.Lock()
        self._semaphore = asyncio.Semaphore(1)  # 单并发锁
        self._idle_task: Optional[asyncio.Task] = None

    async def _load_model(self):
        """懒加载 SenseVoice 模型（local_sensevoice 模式）。"""
        if self._model is not None:
            return

        # 延迟导入 sherpa_onnx，缺依赖时不阻断服务启动
        try:
            import sherpa_onnx
        except ImportError as e:
            logger.warning("[ASR] sherpa-onnx 未安装: %s", e)
            raise HTTPException(
                503,
                "本地语音识别模型未安装（sherpa-onnx），请配置 ASR_PROVIDER=api 或联系管理员部署模型",
            )

        model_dir = Path(settings.ASR_MODEL_DIR)
        model_path = model_dir / "model.int8.onnx"
        tokens_path = model_dir / "tokens.txt"
        manifest_path = model_dir / "manifest.json"

        if not model_path.exists() or not tokens_path.exists():
            raise HTTPException(
                503,
                f"本地语音识别模型文件不存在（{model_path}，{tokens_path}），请先运行下载脚本",
            )

        # 校验 SHA-256（若存在 manifest.json）
        if manifest_path.exists():
            try:
                with open(manifest_path, "r", encoding="utf-8") as f:
                    manifest = json.load(f)
                for fname, expected in manifest.get("files", {}).items():
                    fpath = model_dir / fname
                    if fpath.exists():
                        sha256 = hashlib.sha256(fpath.read_bytes()).hexdigest()
                        if sha256 != expected.get("sha256"):
                            raise HTTPException(
                                503,
                                f"模型文件 {fname} SHA-256 校验失败（期望 {expected.get('sha256')}，实际 {sha256}），拒绝加载",
                            )
                    else:
                        raise HTTPException(
                            503,
                            f"模型文件 {fname} 不存在（manifest 记录中），拒绝加载",
                        )
            except HTTPException:
                raise
            except Exception as e:
                logger.warning("[ASR] manifest 校验异常: %s", e)
                raise HTTPException(503, f"模型校验异常: {e}")

        # 加载 SenseVoice 模型（专用 OfflineRecognizer.from_sense_voice 工厂方法，sherpa-onnx>=2.0.4）
        # 工厂参数名：sample_rate（与 FeatureExtractorConfig.sampling_rate 不同；官方 2.x API 约定）
        # 必须走 from_sense_voice，不得再使用 1.x 旧 API（OfflineRecognizerConfig.sense_voice_config /
        # FeatureExtractorConfig(sampling_rate) 直接构造），否则抛 TypeError。
        recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model_path),
            tokens=str(tokens_path),
            num_threads=settings.ASR_NUM_THREADS,
            sample_rate=16000,
            feature_dim=80,
            use_itn=True,
            language="auto",
            debug=False,
        )
        self._model = recognizer
        self._model_loaded_at = time.monotonic()
        logger.info("[ASR] SenseVoice 模型已加载（线程数=%d）", settings.ASR_NUM_THREADS)

        # 取消之前的空闲卸载任务
        if self._idle_task and not self._idle_task.done():
            self._idle_task.cancel()

    async def _schedule_idle_unload(self):
        """安排空闲超时卸载任务。"""
        if self._idle_task and not self._idle_task.done():
            self._idle_task.cancel()

        async def _idle_unload():
            await asyncio.sleep(settings.ASR_IDLE_UNLOAD_SECONDS)
            async with self._lock:
                if self._model is not None:
                    idle_seconds = time.monotonic() - self._model_loaded_at
                    if idle_seconds >= settings.ASR_IDLE_UNLOAD_SECONDS:
                        logger.info("[ASR] 空闲 %d 秒，卸载 SenseVoice 模型", settings.ASR_IDLE_UNLOAD_SECONDS)
                        self._model = None
                        gc.collect()

        self._idle_task = asyncio.create_task(_idle_unload())

    async def _unload_model(self):
        """显式卸载模型。"""
        if self._model is not None:
            self._model = None
            gc.collect()
            logger.info("[ASR] SenseVoice 模型已显式卸载")

    def _cleanup_sensevoice_text(self, text: str) -> str:
        """清洗 SenseVoice 输出的情感/语种控制符。"""
        return _get_sensevoice_ctrl_re().sub("", text).strip()

    def _resample_audio(self, audio_bytes: bytes, content_type: str) -> np.ndarray:
        """将音频重采样为 16kHz 单声道 WAV（numpy float32 数组）。

        原生支持格式（纯 Python wave + numpy，无额外依赖）：
        - WAV（PCM 16-bit / 8-bit / 32-bit，单声道或多声道，任意采样率自动重采样到 16kHz）

        不支持的格式：
        - MP3 / M4A / AAC：需 ffmpeg 或 pydub 等额外解码库（未在 requirements 引入，保持轻量）。
          若未来需要支持，建议在客户端统一录 16kHz WAV 直传（小程序 6C-2 默认格式），
          或在 Dockerfile 安装 ffmpeg 并扩展本方法。
        """
        try:
            with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
                n_channels = wf.getnchannels()
                sample_width = wf.getsampwidth()
                frame_rate = wf.getframerate()
                n_frames = wf.getnframes()
                raw = wf.readframes(n_frames)

            # 转为 numpy int16
            if sample_width == 2:
                audio = np.frombuffer(raw, dtype=np.int16)
            elif sample_width == 1:
                audio = np.frombuffer(raw, dtype=np.uint8).astype(np.int16) - 128
            elif sample_width == 4:
                audio = np.frombuffer(raw, dtype=np.int32).astype(np.int16)
            else:
                raise ValueError(f"不支持的采样宽度: {sample_width}")

            # 多声道转单声道（取均值）
            if n_channels > 1:
                audio = audio.reshape(-1, n_channels).mean(axis=1).astype(np.int16)

            # 重采样到 16kHz（简单线性插值，生产建议用 librosa/scipy）
            if frame_rate != 16000:
                import math
                ratio = 16000 / frame_rate
                new_len = int(len(audio) * ratio)
                indices = np.linspace(0, len(audio) - 1, new_len)
                audio = np.interp(indices, np.arange(len(audio)), audio).astype(np.int16)

            # 转 float32 [-1, 1]
            audio_float = audio.astype(np.float32) / 32768.0
            return audio_float

        except wave.Error:
            # 非标准 WAV（可能是 mp3/m4a/aac），纯 wave 模块无法解析
            raise HTTPException(
                400,
                "不支持的音频格式（仅原生支持 PCM WAV 16kHz 单声道）。"
                "MP3/M4A/AAC 需客户端先转 WAV 或联系管理员部署 ffmpeg 解码。"
            )

    async def transcribe_audio(self, audio_bytes: bytes, filename: str, content_type: str) -> dict:
        """统一语音识别入口。

        返回: { text, language, duration_ms, provider }
        """
        if len(audio_bytes) > MAX_AUDIO_BYTES:
            raise HTTPException(400, f"音频文件过大（>{MAX_AUDIO_BYTES // 1024 // 1024} MB）")

        provider = settings.ASR_PROVIDER

        if provider == "disabled":
            raise HTTPException(503, "语音识别功能已禁用（ASR_PROVIDER=disabled）")

        if provider == "local_sensevoice":
            return await self._transcribe_local(audio_bytes, content_type)

        if provider == "api":
            return await self._transcribe_api(audio_bytes, filename, content_type)

        raise HTTPException(500, f"未知的 ASR_PROVIDER: {provider}")

    async def _transcribe_local(self, audio_bytes: bytes, content_type: str) -> dict:
        """本地 SenseVoice 识别（懒加载 + 单并发 + 空闲卸载）。"""
        start = time.monotonic()

        # 单并发锁排队
        async with self._semaphore:
            # 懒加载模型
            await self._load_model()

            if self._model is None:
                raise HTTPException(503, "本地语音识别模型加载失败")

            # 重采样音频
            audio_float = self._resample_audio(audio_bytes, content_type)

            # 推理
            stream = self._model.create_stream()
            stream.accept_waveform(16000, audio_float)
            self._model.decode_stream(stream)
            text = stream.result.text

            # 清洗控制符
            text = self._cleanup_sensevoice_text(text)

            # 安排空闲卸载
            await self._schedule_idle_unload()

        duration_ms = int((time.monotonic() - start) * 1000)
        return {
            "text": text,
            "language": "zh",  # SenseVoice 多语种，简化返回 zh
            "duration_ms": duration_ms,
            "provider": "local_sensevoice",
        }

    async def _transcribe_api(self, audio_bytes: bytes, filename: str, content_type: str) -> dict:
        """API 模式：转发至 OpenAI 兼容 /audio/transcriptions。"""
        if not settings.ASR_API_BASE_URL or not settings.ASR_API_KEY:
            raise HTTPException(503, "ASR API 模式未配置（ASR_API_BASE_URL / ASR_API_KEY）")

        start = time.monotonic()

        async with httpx.AsyncClient(timeout=60) as client:
            files = {"file": (filename, audio_bytes, content_type or "audio/wav")}
            data = {"model": settings.ASR_API_MODEL}
            headers = {"Authorization": f"Bearer {settings.ASR_API_KEY}"}

            try:
                resp = await client.post(
                    f"{settings.ASR_API_BASE_URL.rstrip('/')}/audio/transcriptions",
                    files=files,
                    data=data,
                    headers=headers,
                )
                resp.raise_for_status()
                result = resp.json()
            except httpx.HTTPStatusError as e:
                logger.warning("[ASR] API 调用失败: %s %s", e.response.status_code, e.response.text)
                raise HTTPException(503, f"语音识别 API 调用失败: {e.response.status_code}")
            except httpx.RequestError as e:
                logger.warning("[ASR] API 网络异常: %s", e)
                raise HTTPException(503, "语音识别 API 连接失败")

        duration_ms = int((time.monotonic() - start) * 1000)
        return {
            "text": result.get("text", "").strip(),
            "language": result.get("language", "zh"),
            "duration_ms": duration_ms,
            "provider": "api",
        }


# 全局单例
_asr_service: Optional[ASRService] = None


def get_asr_service() -> ASRService:
    """获取 ASR 服务单例（FastAPI 依赖注入用）。"""
    global _asr_service
    if _asr_service is None:
        _asr_service = ASRService()
    return _asr_service
