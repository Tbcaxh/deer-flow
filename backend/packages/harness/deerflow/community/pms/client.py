"""PMS open API client.

One entry point, ``POST {base}/``, with a JSON body whose ``action`` field
selects the operation. Verified against the server on 2026-12-08:

- Errors are ``{"detail": "..."}``, not ``message``/``error``.
- ``tasks.query`` requires a project; the server answers 400 without one.
- ``projects.query`` answers 500 for every parameter shape, so nothing here
  depends on it.
- A missing project and an unauthorized project share the same 404, so callers
  cannot tell a typo from a permission problem.
"""

from __future__ import annotations

import http.client
import json
import os
import ssl
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

DEFAULT_BASE_URL = "https://pms-test.soarwhale.com:12006/api/open/v1"
DEFAULT_TIMEOUT = 60
MAX_PAGE_SIZE = 100


class PmsError(RuntimeError):
    """A request that did not produce a usable result."""

    def __init__(self, message: str, status: int | None = None, payload: Any = None):
        super().__init__(message)
        self.status = status
        self.payload = payload


def resolve_token() -> str:
    """Find the API token.

    The file wins over the environment because DeerFlow scrubs ``*TOKEN*``
    variables before a sandboxed command runs; a token that only lives in the
    environment is invisible on one code path and present on another, which is
    the kind of difference that produces confusing 401s.
    """
    for candidate in (
        os.getenv("PMS_TOKEN_FILE"),
        str(Path.home() / ".pms" / "token"),
        str(Path.cwd() / ".pms-token"),
    ):
        if not candidate:
            continue
        path = Path(candidate)
        try:
            if path.is_file():
                token = path.read_text(encoding="utf-8-sig").strip()
                if token:
                    return token
        except OSError:
            continue
    env_token = os.getenv("PMS_TOKEN", "").strip()
    if env_token:
        return env_token
    raise PmsError(
        "缺少 PMS Token：写入 ~/.pms/token，或设置 PMS_TOKEN 环境变量。",
    )


def unwrap(payload: Any) -> Any:
    """Strip the response envelope (``data`` or ``result``)."""
    seen = 0
    while isinstance(payload, dict) and seen < 3:
        for key in ("data", "result", "payload"):
            inner = payload.get(key)
            if isinstance(inner, (dict, list)):
                payload = inner
                seen += 1
                break
        else:
            break
    return payload


def unwrap_tasks(payload: Any) -> list[dict]:
    body = unwrap(payload)
    if isinstance(body, list):
        return [item for item in body if isinstance(item, dict)]
    if isinstance(body, dict):
        for key in ("tasks", "items", "list", "records", "rows", "results"):
            value = body.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
        if "id" in body:
            return [body]
    return []


def unwrap_task(payload: Any) -> dict:
    body = unwrap(payload)
    if isinstance(body, dict):
        for key in ("task", "item"):
            value = body.get(key)
            if isinstance(value, dict):
                return value
        return body
    tasks = unwrap_tasks(payload)
    if tasks:
        return tasks[0]
    raise PmsError(f"响应里没有任务数据: {json.dumps(payload, ensure_ascii=False)[:400]}")


def _error_message(body: Any, status: int) -> str:
    if isinstance(body, dict):
        for key in ("detail", "message", "error", "msg"):
            value = body.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    if isinstance(body, str) and body.strip():
        return body.strip()[:500]
    return f"HTTP {status}"


class PmsClient:
    def __init__(self, token: str | None = None, base_url: str | None = None, timeout: int = DEFAULT_TIMEOUT):
        self.token = token or resolve_token()
        self.base_url = (base_url or os.getenv("PMS_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.timeout = timeout

    def _context(self) -> ssl.SSLContext | None:
        if not self.base_url.startswith("https"):
            return None
        if os.getenv("PMS_INSECURE") in ("1", "true", "yes"):
            context = ssl.create_default_context()
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
            return context
        return ssl.create_default_context()

    def call(self, payload: dict) -> Any:
        parts = urlsplit(self.base_url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise PmsError(f"PMS base_url 不合法: {self.base_url}")
        target = parts.path or "/"
        if parts.query:
            target = f"{target}?{parts.query}"

        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        # Header names are sent as written: urllib would rewrite
        # ``X-PMS-Request`` to ``X-pms-request``, and the vendor documents the
        # former.
        headers = {
            "Authorization": f"Bearer {self.token}",
            "X-PMS-Request": "1",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Content-Length": str(len(data)),
        }
        if parts.scheme == "https":
            connection: http.client.HTTPConnection = http.client.HTTPSConnection(parts.hostname, parts.port, timeout=self.timeout, context=self._context())
        else:
            connection = http.client.HTTPConnection(parts.hostname, parts.port, timeout=self.timeout)

        try:
            connection.putrequest("POST", target)
            for name, value in headers.items():
                connection.putheader(name, value)
            connection.endheaders(data)
            response = connection.getresponse()
            raw = response.read()
            status = response.status
        except ssl.SSLError as exc:
            raise PmsError(f"TLS 握手或证书校验失败: {exc}") from exc
        except TimeoutError as exc:
            raise PmsError(f"PMS 请求超时（{self.timeout}s）") from exc
        except OSError as exc:
            raise PmsError(f"无法连接 PMS（{self.base_url}）: {exc}") from exc
        finally:
            connection.close()

        text = raw.decode("utf-8", errors="replace") if raw else ""
        try:
            body: Any = json.loads(text) if text else {}
        except json.JSONDecodeError:
            body = text

        if 200 <= status < 300:
            if isinstance(body, dict) and body.get("ok") is False:
                raise PmsError(_error_message(body, status), status, body)
            return body
        raise PmsError(_error_message(body, status), status, body)

    # -- operations --------------------------------------------------------

    def query_tasks(
        self,
        project: str | None = None,
        project_id: Any = None,
        task_type: str | None = None,
        filters: dict | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict], int | None]:
        if not project and not project_id:
            raise PmsError("tasks.query 必须指定项目：给完整项目名称，或给 project_id")
        payload: dict[str, Any] = {"action": "tasks.query"}
        if project_id:
            payload["project_id"] = project_id
        if project:
            payload["project"] = project
        if task_type:
            payload["type"] = task_type
        if filters:
            payload["filters"] = filters
        payload["limit"] = max(1, min(int(limit or 50), MAX_PAGE_SIZE))
        if offset:
            payload["offset"] = int(offset)

        body = self.call(payload)
        tasks = unwrap_tasks(body)
        unwrapped = unwrap(body)
        total = None
        for node in (unwrapped, body):
            if isinstance(node, dict):
                for key in ("total", "count", "total_count"):
                    if isinstance(node.get(key), int):
                        total = node[key]
                        break
        return tasks, total

    def get_task(self, task_id: str) -> dict:
        return unwrap_task(self.call({"action": "tasks.get", "task_id": task_id}))

    def create_task(self, project: str, title: str, task_type: str | None = None, changes: dict | None = None) -> Any:
        merged: dict[str, Any] = {"任务标题": title}
        if changes:
            merged.update(changes)
        payload: dict[str, Any] = {"action": "tasks.create", "project": project, "changes": merged}
        if task_type:
            payload["type"] = task_type
        return self.call(payload)

    def update_task(self, task_id: str, changes: dict, expected_version: Any = None) -> Any:
        """Update a task, reading the current version when the caller omits one.

        ``tasks.update`` rejects a stale ``_version`` with 409. Reading first is
        not a convenience: a caller that guesses the version fails whenever
        anyone else touched the task in between.
        """
        if not changes:
            raise PmsError("tasks.update 需要至少一个要修改的属性")
        version = expected_version
        if version is None:
            version = self.get_task(task_id).get("_version")
        return self.call({"action": "tasks.update", "task_id": task_id, "_version": version, "changes": changes})
