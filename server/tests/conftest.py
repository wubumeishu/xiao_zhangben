import os

import pytest


@pytest.fixture(scope="session", autouse=True)
def _sanitize_proxy_env():
    """移除 NO_PROXY 中的方括号 IPv6 条目（如 [::1]）。

    httpx 0.28.1 在解析该条目时会抛 InvalidURL: Invalid port: ':1]'，
    导致测试进程内任何 httpx.AsyncClient 构造失败（与业务代码无关）。
    只清理测试进程环境变量，不改生产代码。
    """
    for key in ("NO_PROXY", "no_proxy"):
        raw = os.environ.get(key)
        if not raw:
            continue
        parts = [p.strip() for p in raw.split(",") if p.strip()]
        cleaned = [p for p in parts if not (p.startswith("[") and p.endswith("]"))]
        os.environ[key] = ",".join(cleaned)
    yield
