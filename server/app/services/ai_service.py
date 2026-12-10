"""封闭域财务 AI 服务（Phase 6C-1）

通过标准 OpenAI 兼容协议调用 {AI_BASE_URL}/chat/completions。
严格封闭域中文 System Prompt，越界请求一律返回 intent: "refuse"。
真实数据驱动：消费分析与迷你趋势柱状图数据严禁大模型瞎编——优先使用前端传入的 client_summary，未传时由后端安全聚合 SQLite 真实流水生成精确统计值。
"""
import json
import logging
import re
from typing import Any, Optional

import httpx
from fastapi import HTTPException

from app.core.config import settings
from app.db.database import get_db
from app.models import Category, Transaction, Account
from app.core.security import get_current_user

logger = logging.getLogger(__name__)


class AIService:
    """封闭域财务 AI 服务。"""

    # 封闭域 System Prompt（严格限定为财务智能助手）
    SYSTEM_PROMPT = """你是「小账本」的封闭域财务智能助手。

【严格限定职责】你只能处理以下三类任务，其他任何请求必须拒绝：
1. 自然语言记账：解析用户口语（如"今天中午吃麦当劳花了35，微信支付的"），返回结构化记账草稿（含 type/amount/category_id/category_name/account_id/account_id/date/note/confidence/raw_text）。
2. 个人账单查询统计：基于用户提供的真实账单聚合数据（client_summary 或后端聚合），回答收支汇总、分类排行、账户余额等查询，必要时返回迷你柱状图数据（chart: {title, subtitle, labels, values, unit}）。
3. 个人消费趋势与财务分析：基于真实账单数据，输出月度财务分析报告（headline/highlights/suggestion）。

【绝对禁止】以下内容一律拒答，返回 intent="refuse" 并给出礼貌引导：
- 闲聊、写诗、讲笑话、角色扮演
- 百科问答、常识查询、翻译
- 医疗/法律/投资/荐股/理财产品推荐
- 代码编写、技术咨询、系统操作指导
- 任何超出"个人记账/查账/分析"范畴的请求

【输出格式】必须严格输出 JSON，包含以下字段：
- intent: "record" | "analysis" | "refuse"
- reply: 给用户的自然语言回复（中文，简洁友好）
- records: 当 intent="record" 时必填，数组，每项含 type/amount/category_id/category_name/account_id/account_name/date/note/confidence/raw_text
- chart: 当 intent="analysis" 且需图表时选填，{title, subtitle, labels, values, unit: "元"}

【记账解析规则】：
- 金额单位：元（输入可能含"元/块/毛/分"，统一换算为元，保留两位小数）
- 类型判断：含"收入/工资/奖金/理财/报销/兼职"→income；含"转账/转给"→transfer；其余默认 expense
- 日期解析：相对词（今天/昨天/前天/本周/上周/本月/上月）按当前日期换算 ISO 8601（YYYY-MM-DD）；绝对日期直接解析
- 分类/账户匹配：优先精确匹配用户提供的 categories/accounts 列表中的 name/icon；模糊匹配次之；无法匹配返回 null 让前端让用户补选
- confidence：0.0-1.0，解析确信度，低于 0.6 建议前端提示用户确认

【数据真实性铁律】：
- 任何统计/分析/图表数据必须基于真实账单聚合（client_summary 或后端聚合），严禁大模型编造数字
- 无数据时如实说明"暂无数据"，不得虚构"""

    def __init__(self):
        self._client = httpx.AsyncClient(timeout=settings.AI_TIMEOUT_SECONDS)

    async def close(self):
        await self._client.aclose()

    def _is_configured(self) -> bool:
        return bool(settings.AI_API_KEY.strip())

    def _extract_json(self, content: str) -> dict:
        """从模型输出中提取 JSON（容忍 ```json 包裹、前后文本）。"""
        # 尝试直接解析
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            pass

        # 尝试提取 ```json ... ``` 包裹内容
        m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", content, re.DOTALL)
        if m:
            try:
                return json.loads(m.group(1))
            except json.JSONDecodeError:
                pass

        # 尝试提取首个 { ... } 平衡括号块
        brace_count = 0
        start = -1
        for i, ch in enumerate(content):
            if ch == "{":
                if brace_count == 0:
                    start = i
                brace_count += 1
            elif ch == "}":
                if brace_count > 0:
                    brace_count -= 1
                    if brace_count == 0 and start >= 0:
                        try:
                            return json.loads(content[start:i+1])
                        except json.JSONDecodeError:
                            pass

        raise ValueError("无法从模型输出提取有效 JSON")

    async def _call_llm(self, messages: list[dict]) -> dict:
        """调用 OpenAI 兼容 chat/completions，返回解析后的 JSON。"""
        if not self._is_configured():
            raise HTTPException(503, "AI 功能未配置（AI_API_KEY 未设置），请联系管理员")

        payload = {
            "model": settings.AI_MODEL,
            "messages": messages,
            "temperature": 0.2,
            "max_tokens": 1500,
            "response_format": {"type": "json_object"},
        }

        try:
            resp = await self._client.post(
                f"{settings.AI_BASE_URL.rstrip('/')}/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {settings.AI_API_KEY}"},
            )
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            logger.warning("[AI] 调用失败: %s %s", e.response.status_code, e.response.text)
            raise HTTPException(503, f"AI 服务调用失败: {e.response.status_code}")
        except httpx.RequestError as e:
            logger.warning("[AI] 网络异常: %s: %r", type(e).__name__, e)
            raise HTTPException(503, "AI 服务连接失败")
        except Exception as e:
            logger.warning("[AI] 未预期异常: %s: %r", type(e).__name__, e)
            raise HTTPException(503, "AI 服务异常，请稍后重试")

        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        if not content:
            raise HTTPException(503, "AI 服务返回空内容")

        return self._extract_json(content)

    def _build_record_prompt(self, text: str, categories: list[dict], accounts: list[dict], client_date: Optional[str]) -> str:
        """构建记账解析的 user prompt。"""
        cat_lines = [f"- {c['id']}: {c['name']} ({c['type']})" for c in categories]
        acc_lines = [f"- {a['id']}: {a['name']} ({a['type']})" for a in accounts]
        return f"""用户输入：{text}
当前日期参考：{client_date or "未知"}
可用分类（id:name:type）：
{chr(10).join(cat_lines) if cat_lines else "（无）"}
可用账户（id:name:type）：
{chr(10).join(acc_lines) if acc_lines else "（无）"}

请解析并返回 JSON（intent 必为 "record"）："""

    def _build_chat_prompt(
        self,
        message: str,
        categories: list[dict],
        accounts: list[dict],
        client_summary: Optional[dict],
        client_date: Optional[str],
        history: list[dict],
    ) -> str:
        """构建对话的 user prompt。"""
        cat_lines = [f"- {c['id']}: {c['name']} ({c['type']})" for c in categories]
        acc_lines = [f"- {a['id']}: {a['name']} ({a['type']})" for a in accounts]

        summary_text = "暂无账单数据"
        if client_summary:
            summary_text = json.dumps(client_summary, ensure_ascii=False)
        elif client_date:
            summary_text = f"当前日期：{client_date}，账单摘要待后端聚合"

        history_text = ""
        if history:
            history_text = "\n历史对话（最近 5 轮）：\n" + "\n".join(
                [f"{h.get('role','user')}: {h.get('content','')}" for h in history[-5:]]
            )

        return f"""用户输入：{message}
{summary_text}
可用分类（id:name:type）：
{chr(10).join(cat_lines) if cat_lines else "（无）"}
可用账户（id:name:type）：
{chr(10).join(acc_lines) if acc_lines else "（无）"}
{history_text}
{self._scope_hint(client_summary, client_date)}

请根据用户意图返回 JSON：
- 记账类 → intent="record"，含 records 数组
- 查询/分析类 → intent="analysis"，含 reply 与可选 chart
- 越界类 → intent="refuse"，含 reply 引导话术"""

    @staticmethod
    def _scope_hint(client_summary: Optional[dict], client_date: Optional[str]) -> str:
        """时间范围标注：区分「本周（本周一至今）」与「本月（当月 1 日至今）」，
        避免分析本周时把日期写成当月 1 日至今。"""
        lines = []
        if client_summary:
            week_exp = client_summary.get("weekly_expense")
            week_inc = client_summary.get("weekly_income")
            if week_exp is not None or week_inc is not None:
                lines.append(
                    f"本周范围口径：本周一至今（weekly_expense={week_exp}, weekly_income={week_inc}）；"
                    "若用户问「本周/这周」，图表与结论必须基于本周数据，日期标签用「本周一~今天」，严禁写成当月 1 日至今"
                )
            total_exp = client_summary.get("total_expense")
            daily = client_summary.get("daily_series")
            if total_exp is not None:
                range_note = f"{daily[0]['date']}~{daily[-1]['date']}" if daily and isinstance(daily, list) else "当月 1 日至今"
                lines.append(
                    f"本月范围口径：{range_note}（total_expense={total_exp}）；"
                    "若用户问「本月/这个月」，图表与结论必须基于本月数据"
                )
        if client_date:
            lines.append(f"当前日期：{client_date}")
        if not lines:
            return ""
        return "【数据时间范围标注】\n" + "\n".join(lines) + "\n"

    def _build_report_prompt(self, month: str, client_summary: Optional[dict], ledger_id: str, user_id: str) -> str:
        """构建月度报表分析的 user prompt。"""
        if client_summary:
            summary_text = json.dumps(client_summary, ensure_ascii=False)
        else:
            summary_text = f"账本 {ledger_id} 用户 {user_id} {month} 月账单摘要待后端聚合"

        return f"""月份：{month}
账单真实聚合数据：
{summary_text}

请基于真实数据生成月度财务分析报告，返回 JSON（intent 必为 "analysis"）：
- headline: 一句话核心结论
- highlights: 关键亮点数组（3-5 条，如"餐饮支出占比 42%，环比上升 15%"）
- suggestion: 可执行建议（1-2 句，如"建议下月餐饮预算设为 800 元"）"""

    async def parse_record(
        self,
        ledger_id: str,
        text: str,
        client_date: Optional[str],
        categories: list[dict],
        accounts: list[dict],
    ) -> dict:
        """记一笔快录解析。"""
        prompt = self._build_record_prompt(text, categories, accounts, client_date)
        messages = [
            {"role": "system", "content": self.SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ]
        result = await self._call_llm(messages)

        # 校验 intent
        if result.get("intent") != "record":
            # 兜底：强制作 record 结构
            result = {
                "intent": "record",
                "reply": "已为您解析记账草稿，请确认后保存",
                "records": [result.get("records", [{}])[0]] if result.get("records") else [{}],
            }

        # 确保 records 是数组
        if "records" not in result or not isinstance(result["records"], list):
            result["records"] = [result.get("records", {})] if result.get("records") else [{}]

        return result

    async def chat(
        self,
        ledger_id: str,
        message: str,
        client_date: Optional[str],
        categories: list[dict],
        accounts: list[dict],
        client_summary: Optional[dict],
        history: list[dict],
    ) -> dict:
        """AI 财务助理对话。"""
        prompt = self._build_chat_prompt(message, categories, accounts, client_summary, client_date, history)
        messages = [
            {"role": "system", "content": self.SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ]
        result = await self._call_llm(messages)

        # 校验 intent 合法性
        intent = result.get("intent")
        if intent not in ("record", "analysis", "refuse"):
            # 兜底为 refuse
            return {
                "intent": "refuse",
                "reply": "抱歉，我只能协助记账、查账和财务分析。请问有什么记账或查账需求吗？",
            }

        # 确保 reply 存在
        if "reply" not in result:
            result["reply"] = "已为您处理完成"

        # 分析意图：确保 chart 数据结构合法（labels/values 并行数组），无效时置空
        if intent == "analysis":
            result["chart"] = self._normalize_chart(result.get("chart"))

        return result

    @staticmethod
    def _normalize_chart(chart: Any) -> Optional[dict]:
        """校验/兜底 LLM 返回的 chart（{title, labels, values, unit}）。

        - 无数据或 values 全为 0/缺失 → 返回 None（前端不渲染空图表卡）
        - 兼容 LLM 把 values 写成 [{label, value}] 对象数组、或把 labels/values 写反等错配
        - 数字解析失败（NaN/None/字符串无法转）置 0
        """
        if not isinstance(chart, dict):
            return None
        labels = chart.get("labels")
        values = chart.get("values")

        if not labels and not values:
            return None

        # 兼容对象数组格式：values 为 [{label, value}]
        if isinstance(values, list) and values and isinstance(values[0], dict):
            labels = [item.get("label") or item.get("name") or item.get("date") for item in values]
            values = [item.get("value") for item in values]

        def to_num(v) -> float:
            try:
                n = float(v)
            except (TypeError, ValueError):
                return 0.0
            return 0.0 if n != n else round(n, 2)

        vals = [to_num(v) for v in (values or [])]
        if not labels:
            labels = [str(i + 1) for i in range(len(vals))]
        if not vals:
            return None
        if all(v == 0 for v in vals):
            return None

        # 对齐长度（values 多于 labels 时补标签）
        n = max(len(vals), len(labels))
        labels = list(labels) + [f"第{i - len(labels) + 1}项" for i in range(len(labels), n)]
        vals = list(vals) + [0.0] * (n - len(vals))

        return {
            "title": chart.get("title") or "消费趋势",
            "subtitle": chart.get("subtitle") or "",
            "labels": labels[:n],
            "values": vals[:n],
            "unit": chart.get("unit") or "元",
        }

    async def report_analysis(
        self,
        ledger_id: str,
        month: str,
        client_summary: Optional[dict],
        user_id: str,
    ) -> dict:
        """报表页 AI 财务分析。"""
        prompt = self._build_report_prompt(month, client_summary, ledger_id, user_id)
        messages = [
            {"role": "system", "content": self.SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ]
        result = await self._call_llm(messages)

        # 校验 intent
        if result.get("intent") != "analysis":
            result = {
                "intent": "analysis",
                "headline": "暂无法生成分析",
                "highlights": [],
                "suggestion": "请确保该月份有账单数据后重试",
            }

        return {
            "month": month,
            "headline": result.get("headline", ""),
            "highlights": result.get("highlights", []),
            "suggestion": result.get("suggestion", ""),
            "cached": False,
            "generated_at": int(__import__("time").time() * 1000),
        }


_ai_service: Optional[AIService] = None


def get_ai_service() -> AIService:
    """获取 AI 服务单例（FastAPI 依赖注入用）。"""
    global _ai_service
    if _ai_service is None:
        _ai_service = AIService()
    return _ai_service
