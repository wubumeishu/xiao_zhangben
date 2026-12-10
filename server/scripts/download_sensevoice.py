#!/usr/bin/env python3
"""SenseVoice 模型下载与校验脚本（Phase 6C-1）

一键下载 sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17（int8 版）至 ASR_MODEL_DIR。
支持国内镜像源参数（--mirror ModelScope/hf-mirror），下载完成后自动计算并写入 manifest.json（文件大小 + SHA-256），支持 --verify-only 离线复验。

用法：
  python server/scripts/download_sensevoice.py                    # 默认源下载
  python server/scripts/download_sensevoice.py --mirror modelscope  # ModelScope 镜像
  python server/scripts/download_sensevoice.py --mirror hf-mirror   # hf-mirror 镜像
  python server/scripts/download_sensevoice.py --verify-only        # 仅校验已下载文件
"""
import argparse
import hashlib
import json
import logging
import os
import shutil
import sys
from pathlib import Path
from urllib.request import urlopen, Request

# 将 server/ 目录加入 sys.path 以便导入 config
SERVER_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SERVER_DIR))

from app.core.config import settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

# 模型信息
MODEL_NAME = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
MODEL_FILES = {
    "model.int8.onnx": {
        "urls": {
            "default": f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL_NAME}.tar.bz2",
            "modelscope": f"https://modelscope.cn/api/v1/models/iic/sensevoice_onnx/repo?Revision=master&FilePath={MODEL_NAME}/model.int8.onnx",
            "hf-mirror": f"https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx",
        },
        "in_archive": f"{MODEL_NAME}/model.int8.onnx",
    },
    "tokens.txt": {
        "urls": {
            "default": f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL_NAME}.tar.bz2",
            "modelscope": f"https://modelscope.cn/api/v1/models/iic/sensevoice_onnx/repo?Revision=master&FilePath={MODEL_NAME}/tokens.txt",
            "hf-mirror": f"https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt",
        },
        "in_archive": f"{MODEL_NAME}/tokens.txt",
    },
}

# 预期文件大小（字节，用于快速校验）
EXPECTED_SIZES = {
    "model.int8.onnx": 122_000_000,  # ~122 MB
    "tokens.txt": 5_000,  # ~5 KB
}


def download_file(url: str, dest: Path, desc: str) -> None:
    """下载文件（带进度显示）。"""
    logger.info("[下载] %s -> %s", desc, dest)
    req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(req, timeout=300) as resp:
        total = int(resp.headers.get("Content-Length", 0))
        downloaded = 0
        dest.parent.mkdir(parents=True, exist_ok=True)
        with open(dest, "wb") as f:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                f.write(chunk)
                downloaded += len(chunk)
                if total:
                    pct = downloaded * 100 // total
                    print(f"\r  {desc}: {pct}% ({downloaded // 1024 // 1024} MB / {total // 1024 // 1024} MB)", end="", flush=True)
        print()  # 换行
    logger.info("[完成] %s (%d 字节)", desc, downloaded)


def extract_tar_bz2(archive_path: Path, extract_dir: Path, members: list[str]) -> None:
    """解压 tar.bz2 归档中的指定成员。"""
    import tarfile
    logger.info("[解压] %s -> %s", archive_path, extract_dir)
    with tarfile.open(archive_path, "r:bz2") as tf:
        for member in members:
            m = tf.getmember(member)
            m.name = Path(member).name  # 只保留文件名，去掉目录前缀
            tf.extract(m, extract_dir)
            logger.info("  解出: %s", m.name)


def compute_sha256(filepath: Path) -> str:
    """计算文件 SHA-256。"""
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write_manifest(model_dir: Path, files: dict) -> None:
    """写入 manifest.json（文件大小 + SHA-256）。"""
    manifest = {"model": MODEL_NAME, "files": {}}
    for fname, info in files.items():
        fpath = model_dir / fname
        if fpath.exists():
            size = fpath.stat().st_size
            sha256 = compute_sha256(fpath)
            manifest["files"][fname] = {"size": size, "sha256": sha256}
            logger.info("[校验] %s: size=%d, sha256=%s", fname, size, sha256)
    manifest_path = model_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    logger.info("[写入] manifest.json -> %s", manifest_path)


def verify_manifest(model_dir: Path) -> bool:
    """校验 manifest.json 与实际文件。"""
    manifest_path = model_dir / "manifest.json"
    if not manifest_path.exists():
        logger.error("manifest.json 不存在: %s", manifest_path)
        return False

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    all_ok = True
    for fname, expected in manifest.get("files", {}).items():
        fpath = model_dir / fname
        if not fpath.exists():
            logger.error("文件缺失: %s", fname)
            all_ok = False
            continue
        size = fpath.stat().st_size
        sha256 = compute_sha256(fpath)
        if size != expected.get("size"):
            logger.error("大小不匹配 %s: 期望 %d, 实际 %d", fname, expected.get("size"), size)
            all_ok = False
        if sha256 != expected.get("sha256"):
            logger.error("SHA-256 不匹配 %s: 期望 %s, 实际 %s", fname, expected.get("sha256"), sha256)
            all_ok = False
        else:
            logger.info("[通过] %s: size=%d, sha256=%s", fname, size, sha256)

    return all_ok


def download_from_hf_mirror(model_dir: Path) -> None:
    """从 hf-mirror 直接下载两个文件。"""
    for fname, info in MODEL_FILES.items():
        url = info["urls"]["hf-mirror"]
        dest = model_dir / fname
        download_file(url, dest, fname)


def download_from_modelscope(model_dir: Path) -> None:
    """从 ModelScope 直接下载两个文件。"""
    for fname, info in MODEL_FILES.items():
        url = info["urls"]["modelscope"]
        dest = model_dir / fname
        download_file(url, dest, fname)


def download_from_github(model_dir: Path) -> None:
    """从 GitHub Releases 下载 tar.bz2 归档并解压。"""
    archive_url = MODEL_FILES["model.int8.onnx"]["urls"]["default"]
    archive_path = model_dir / f"{MODEL_NAME}.tar.bz2"

    download_file(archive_url, archive_path, f"{MODEL_NAME}.tar.bz2")

    members = [
        MODEL_FILES["model.int8.onnx"]["in_archive"],
        MODEL_FILES["tokens.txt"]["in_archive"],
    ]
    extract_tar_bz2(archive_path, model_dir, members)

    # 清理归档文件
    archive_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="SenseVoice 模型下载与校验脚本")
    parser.add_argument(
        "--mirror",
        choices=["default", "modelscope", "hf-mirror"],
        default="default",
        help="下载镜像源（default=GitHub Releases, modelscope=ModelScope, hf-mirror=hf-mirror.com）",
    )
    parser.add_argument(
        "--model-dir",
        type=Path,
        default=Path(settings.ASR_MODEL_DIR),
        help=f"模型目录（默认: {settings.ASR_MODEL_DIR}）",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="仅校验已下载文件（不下载）",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="强制重新下载（覆盖已有文件）",
    )
    args = parser.parse_args()

    model_dir = args.model_dir
    model_dir.mkdir(parents=True, exist_ok=True)

    logger.info("模型目录: %s", model_dir)
    logger.info("镜像源: %s", args.mirror)

    if args.verify_only:
        ok = verify_manifest(model_dir)
        if ok:
            logger.info("✅ 所有文件校验通过")
            sys.exit(0)
        else:
            logger.error("❌ 校验失败")
            sys.exit(1)

    # 检查是否已存在完整文件
    model_path = model_dir / "model.int8.onnx"
    tokens_path = model_dir / "tokens.txt"
    manifest_path = model_dir / "manifest.json"

    if not args.force and model_path.exists() and tokens_path.exists() and manifest_path.exists():
        logger.info("文件已存在，跳过下载（使用 --force 强制重下）")
        ok = verify_manifest(model_dir)
        if ok:
            logger.info("✅ 校验通过")
        else:
            logger.warning("⚠️ 校验失败，建议使用 --force 重新下载")
        return

    # 下载
    try:
        if args.mirror == "hf-mirror":
            download_from_hf_mirror(model_dir)
        elif args.mirror == "modelscope":
            download_from_modelscope(model_dir)
        else:
            download_from_github(model_dir)

        # 写入 manifest
        write_manifest(model_dir, MODEL_FILES)
        logger.info("✅ 下载并校验完成")

    except Exception as e:
        logger.error("❌ 下载失败: %s", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
