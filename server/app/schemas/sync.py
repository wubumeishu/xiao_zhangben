"""增量同步协议 Pydantic 模型（Phase 3A）

铁律：严禁 LWW 静默覆盖。发现版本冲突时拒绝写入，
并将云端完整快照返回给客户端，由客户端生成差异清单让用户逐条三选一。
"""
from pydantic import BaseModel, ConfigDict, Field
from typing import Optional, Any


class SyncRecord(BaseModel):
    """单条推送记录：客户端本地数据 + 同步元字段。

    模型开启 extra='allow'：未声明的业务字段（name/amount/ledger_id 等）
    会被保留在 record.extra 里，由路由按表白名单提取。
    """
    model_config = ConfigDict(extra="allow")

    id: str
    base_version: int = 0
    deleted_at: Optional[int] = None


class SyncPushRequest(BaseModel):
    """推送请求体：按表分组的变更列表。

    覆盖 6 张业务表：ledgers / accounts / categories / transactions / budgets / account_types
    """
    changes: dict[str, list[SyncRecord]] = Field(default_factory=dict)


class SyncAccepted(BaseModel):
    table: str
    id: str
    new_version: int
    updated_at: int


class SyncConflict(BaseModel):
    table: str
    id: str
    client_record: dict[str, Any]
    cloud_record: dict[str, Any]


class SyncPushResponse(BaseModel):
    accepted: list[SyncAccepted] = Field(default_factory=list)
    conflicts: list[SyncConflict] = Field(default_factory=list)
    server_time: int


class SyncPullResponse(BaseModel):
    records: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)
    server_time: int
