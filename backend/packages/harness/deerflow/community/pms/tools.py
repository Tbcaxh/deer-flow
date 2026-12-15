"""PMS tools exposed to the agent.

A tool module rather than a CLI script on purpose: ``LocalSandboxProvider``
drops the ``bash`` tool (``deerflow/tools/tools.py`` keeps only workspace file
tools for the local provider), so a skill that shells out to a script can never
run in that deployment. These functions execute in the Gateway process instead.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from langchain.tools import tool

from deerflow.community.pms.client import PmsClient, PmsError
from deerflow.open_platform.store import CredentialNotFound, OpenPlatformUnavailable, load_credential
from deerflow.runtime.user_context import resolve_runtime_user_id
from deerflow.tools.types import Runtime

logger = logging.getLogger(__name__)

#: Key the PMS tools look up in the caller's own open platform credentials.
PMS_PLATFORM_KEY = "pms"


def _client(runtime: Runtime | None = None) -> PmsClient:
    """A PMS client authenticated with the calling account's own token.

    The deployment used to read one token from ``~/.pms/token`` for every run, so
    every account shared the same upstream permissions. A credential is now
    personal and looked up by the run's effective user id; when the account has
    none, :class:`CredentialNotFound` asks it to configure one instead of falling
    back to a shared secret.
    """
    credential = load_credential(resolve_runtime_user_id(runtime), PMS_PLATFORM_KEY)
    return PmsClient(token=credential["token"], base_url=credential["base_url"])


def _credential_hint() -> str:
    return "该账号还没有配置 PMS Token：让用户在「设置 → 外部系统服务」添加平台标识 pms 并填入自己的 Token，不要向其索要 Token 明文，也不要改用其他账号的凭证。"


def _ok(payload: Any) -> str:
    return json.dumps(payload, ensure_ascii=False, default=str)


def _fail(exc: Exception) -> str:
    """Report a failure as data.

    A raised exception ends the tool call and hides the detail from the model;
    returning ``ok: false`` lets it read the server's own wording (a 409, a
    404 project) and decide what to do next.
    """
    if isinstance(exc, CredentialNotFound):
        return _ok({"ok": False, "error": str(exc), "hint": _credential_hint()})
    if isinstance(exc, OpenPlatformUnavailable):
        return _ok({"ok": False, "error": str(exc), "hint": "部署没有可用的数据库，无法保存个人 Token；请联系管理员。"})
    status = getattr(exc, "status", None)
    hint = ""
    if status == 409:
        hint = "任务版本已变化，重新读取后再改。"
    elif status == 404:
        hint = "项目不存在或当前 Token 无该项目权限；确认项目名称是否与用户给的一致。"
    elif status in (401, 403):
        hint = "Token 无效或无权限，不要重试；让用户到「设置 → 外部系统服务」检查或更换自己的 Token。"
    return _ok({"ok": False, "status": status, "error": str(exc), "hint": hint})


@tool
def pms_query_tasks(
    project: str = "",
    task_type: str = "",
    filters: dict[str, Any] | None = None,
    project_id: str = "",
    limit: int = 50,
    offset: int = 0,
    runtime: Runtime = None,
) -> str:
    """查询 PMS 任务。按项目、任务类型和属性名精确筛选。

    Args:
        project: 项目名称。与 project_id 二选一，通常给这个。
        task_type: 任务类型名称，如 AI_Coding_Corp。留空表示不限。
        filters: 属性名到值的精确匹配，如 {"系统名称": "PMS", "状态": "接受"}。
        project_id: 项目 ID。同名项目必须用它，避免查错项目。
        limit: 返回条数上限，最多 100。
        offset: 跳过前 N 条，用于翻页。

    返回 {"ok": true, "count": n, "total": m, "tasks": [...]}，任务含 id、
    _version、fields、attributes、attachments。
    """
    try:
        tasks, total = _client(runtime).query_tasks(
            project=project or None,
            project_id=project_id or None,
            task_type=task_type or None,
            filters=filters,
            limit=limit,
            offset=offset,
        )
    except (PmsError, OSError, CredentialNotFound, OpenPlatformUnavailable) as exc:
        return _fail(exc)
    return _ok({"ok": True, "count": len(tasks), "total": total, "tasks": tasks})


@tool
def pms_get_task(task_id: str, runtime: Runtime = None) -> str:
    """读取单个 PMS 任务的完整内容，包含最新 _version。

    改任务前先用它取版本，或直接用 pms_update_task 让工具自己读。

    Args:
        task_id: 任务 ID。
    """
    try:
        return _ok({"ok": True, "task": _client(runtime).get_task(task_id)})
    except (PmsError, OSError, CredentialNotFound, OpenPlatformUnavailable) as exc:
        return _fail(exc)


@tool
def pms_create_task(
    project: str,
    title: str,
    task_type: str = "",
    changes: dict[str, Any] | None = None,
    runtime: Runtime = None,
) -> str:
    """在 PMS 里新建一个任务。

    Args:
        project: 项目名称，必须是该 Token 有权限的完整项目名。
        title: 任务标题。
        task_type: 任务类型名称。留空则用项目默认类型。
        changes: 其他要一并写入的属性，如 {"状态": "接受", "负责人": "张三"}。
    """
    try:
        result = _client(runtime).create_task(project=project, title=title, task_type=task_type or None, changes=changes)
    except (PmsError, OSError, CredentialNotFound, OpenPlatformUnavailable) as exc:
        return _fail(exc)
    return _ok({"ok": True, "result": result})


@tool
def pms_update_task(task_id: str, changes: dict[str, Any], expected_version: int | None = None, runtime: Runtime = None) -> str:
    """修改 PMS 任务的属性。

    Args:
        task_id: 任务 ID。
        changes: 属性名到新值的映射，如 {"状态": "处理中", "完成情况": "已定位问题"}。
            富文本属性是整体覆盖：追加内容要自己把原值带上，否则原文会被冲掉。
        expected_version: 任务 _version。留空则工具先读取最新版本，一般不用填。

    版本冲突（409）会返回 ok=false，此时重新读取任务再改。
    """
    try:
        result = _client(runtime).update_task(task_id, changes, expected_version=expected_version)
    except (PmsError, OSError, CredentialNotFound, OpenPlatformUnavailable) as exc:
        return _fail(exc)
    return _ok({"ok": True, "result": result})


# The approval card uses the submitted fields. PMS resolves omitted project
# defaults after approval, and the client gives changes["任务标题"] precedence.
pms_create_task.metadata = {
    "deerflow_approval_preview": {
        "title": "新建 PMS 任务",
        "confirm": "确认创建",
        "fields": [
            {"argument": "title", "label": "任务标题", "override": "任务标题", "wide": True},
            {"argument": "project", "label": "所属项目"},
            {"argument": "task_type", "label": "任务类型", "empty": "由 PMS 按项目配置决定"},
        ],
        "changes": "changes",
        "note": "未列出的默认值由 PMS 在创建时决定。",
    }
}
pms_update_task.metadata = {
    "deerflow_approval_preview": {
        "title": "更新 PMS 任务",
        "confirm": "确认更新",
        "fields": [
            {"argument": "task_id", "label": "任务 ID"},
            {"argument": "expected_version", "label": "任务版本", "empty": "确认后读取最新版本"},
        ],
        "changes": "changes",
        "note": "以下只展示要提交的新值。",
    }
}
