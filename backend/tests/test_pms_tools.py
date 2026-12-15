"""Exercise the PMS tools without touching the network.

The tools are thin wrappers over ``PmsClient.call``, so these tests replace that
one method and assert the payload the tool builds plus the JSON it reports back.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from _approval_test_helpers import StateAwareToolModel
from langchain.agents import create_agent
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

from deerflow.approvals.middleware import ToolApprovalMiddleware
from deerflow.community.pms import tools as pms_tools
from deerflow.community.pms.client import PmsClient, PmsError, unwrap_task, unwrap_tasks
from deerflow.config.app_config import AppConfig
from deerflow.config.hitl_approval_config import HitlApprovalConfig
from deerflow.open_platform.store import CredentialNotFound


class Recorder:
    def __init__(self, *responses: Any):
        self.responses = list(responses)
        self.calls: list[dict] = []

    def __call__(self, payload: dict) -> Any:
        self.calls.append(payload)
        if not self.responses:
            raise AssertionError(f"unexpected call: {payload}")
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


@pytest.fixture
def client(monkeypatch):
    recorder = Recorder()
    monkeypatch.setattr(PmsClient, "call", lambda self, payload: recorder(payload))
    monkeypatch.setattr(PmsClient, "__init__", lambda self, *a, **k: None)
    # Token resolution is the deployed user's own open platform credential, not
    # the retired deployment-wide file; these tests only exercise the payloads.
    monkeypatch.setattr(
        pms_tools,
        "load_credential",
        lambda owner, key: {"platform_key": key, "display_name": key, "base_url": None, "token": "test-token"},
    )
    return recorder


def test_query_sends_filters_and_reports_count(client):
    client.responses.append({"data": {"tasks": [{"id": "T1", "_version": 2}], "total": 1}})

    result = json.loads(pms_tools.pms_query_tasks.invoke({"project": "信息决策方案部", "task_type": "AI_Coding_Corp", "filters": {"状态": "接受"}, "limit": 20}))

    assert client.calls[0] == {
        "action": "tasks.query",
        "project": "信息决策方案部",
        "type": "AI_Coding_Corp",
        "filters": {"状态": "接受"},
        "limit": 20,
    }
    assert result == {"ok": True, "count": 1, "total": 1, "tasks": [{"id": "T1", "_version": 2}]}


def test_query_without_project_fails_before_the_request(client):
    result = json.loads(pms_tools.pms_query_tasks.invoke({"limit": 5}))

    assert client.calls == []
    assert result["ok"] is False
    assert "必须指定项目" in result["error"]


def test_query_caps_limit_at_the_server_maximum(client):
    client.responses.append({"data": {"tasks": []}})

    pms_tools.pms_query_tasks.invoke({"project": "P", "limit": 500})

    assert client.calls[0]["limit"] == 100


def test_create_puts_the_title_in_changes(client):
    client.responses.append({"data": {"id": "T9"}})

    result = json.loads(pms_tools.pms_create_task.invoke({"project": "P", "title": "test"}))

    assert client.calls[0] == {
        "action": "tasks.create",
        "project": "P",
        "changes": {"任务标题": "test"},
    }
    assert result["ok"] is True


def test_update_reads_the_current_version_when_omitted(client):
    client.responses.append({"data": {"id": "T1", "_version": 7}})
    client.responses.append({"data": {"id": "T1", "_version": 8}})

    result = json.loads(pms_tools.pms_update_task.invoke({"task_id": "T1", "changes": {"状态": "处理中"}}))

    assert [call["action"] for call in client.calls] == ["tasks.get", "tasks.update"]
    assert client.calls[1]["_version"] == 7
    assert result["ok"] is True


def test_conflict_is_reported_with_a_recovery_hint(client):
    client.responses.append(PmsError("版本冲突", status=409))

    result = json.loads(pms_tools.pms_update_task.invoke({"task_id": "T1", "changes": {"状态": "处理中"}, "expected_version": 3}))

    assert result["ok"] is False
    assert result["status"] == 409
    assert "重新读取" in result["hint"]


def test_missing_project_is_reported_with_the_server_wording(client):
    client.responses.append(PmsError("项目不存在或无访问权限", status=404))

    result = json.loads(pms_tools.pms_query_tasks.invoke({"project": "不存在"}))

    assert result["error"] == "项目不存在或无访问权限"
    assert "项目名称" in result["hint"]


def test_missing_credential_points_at_settings(client, monkeypatch):
    def missing(owner, key):
        raise CredentialNotFound("未配置平台 pms 的 Token")

    monkeypatch.setattr(pms_tools, "load_credential", missing)

    result = json.loads(pms_tools.pms_query_tasks.invoke({"project": "P"}))

    assert client.calls == []
    assert result["ok"] is False
    assert "设置 → 外部系统服务" in result["hint"]


@pytest.mark.asyncio
@pytest.mark.parametrize("decision", ["approve", "reject", "edit"])
@pytest.mark.parametrize(
    ("tool", "arguments", "expected"),
    [
        (
            pms_tools.pms_create_task,
            {"project": "111", "title": "test3", "changes": {"任务标题": "最终标题", "负责人": "张三"}},
            {"action": "tasks.create", "project": "111", "changes": {"任务标题": "最终标题", "负责人": "张三"}},
        ),
        (
            pms_tools.pms_update_task,
            {"task_id": "T1", "expected_version": 3, "changes": {"状态": "处理中"}},
            {"action": "tasks.update", "task_id": "T1", "_version": 3, "changes": {"状态": "处理中"}},
        ),
    ],
)
async def test_pms_writes_wait_for_confirmation(client, tool, arguments, expected, decision):
    policy = HitlApprovalConfig(
        enabled=True,
        allowed_modes=["ask", "auto", "full"],
        default_mode="full",
        review_unknown_tools=False,
        always_ask_tools=["pms_create_task", "pms_update_task"],
    )
    app = AppConfig(sandbox={"use": "deerflow.sandbox.local:LocalSandboxProvider"}, hitl_approval=policy)
    model = StateAwareToolModel(responses=[], calls=[{"name": tool.name, "id": "pms-write", "args": arguments}])
    graph = create_agent(model, tools=[tool], middleware=[ToolApprovalMiddleware(policy, app_config=app)], checkpointer=InMemorySaver())
    config = {"configurable": {"thread_id": "pms-approval"}}

    paused = await graph.ainvoke({"messages": [("user", "Change a PMS task")]}, config)
    action = paused["__interrupt__"][0].value["actions"][0]
    assert action["args"] == arguments
    assert action["preview"]["changes"] == "changes"
    assert action["grant_allowed"] is False
    assert client.calls == []

    client.responses.append({"data": {"id": "T1"}})
    answer = {"request_id": action["request_id"], "tool_call_id": action["tool_call_id"], "option_id": decision}
    if decision == "edit":
        answer["args"] = {**arguments, "changes": {"任务标题": "未经预览的标题"}}
    result = await graph.ainvoke(Command(resume={"responses": [answer]}), config)

    if decision == "approve":
        assert client.calls == [expected]
    else:
        assert client.calls == []
        assert result["messages"][-2].status == "error"


def test_unwrap_handles_both_envelopes():
    assert unwrap_tasks({"data": {"tasks": [{"id": "T1"}]}}) == [{"id": "T1"}]
    assert unwrap_tasks({"result": [{"id": "T2"}]}) == [{"id": "T2"}]
    assert unwrap_tasks({"id": "T3"}) == [{"id": "T3"}]
    assert unwrap_tasks({"data": {"items": []}}) == []
    assert unwrap_task({"data": {"task": {"id": "T4"}}}) == {"id": "T4"}
