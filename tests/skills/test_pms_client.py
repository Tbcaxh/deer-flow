"""Exercise the PMS skill CLI against a local mock of the open API.

The real endpoint needs a token and a live task, so these tests assert the wire
contract instead: which payload reaches the server, how a 409 is reported, and
that multipart bodies carry the payload part before the file part.
"""

import importlib.util
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[2]
    / "skills"
    / "custom"
    / "pms"
    / "scripts"
    / "pms.py"
)

if not SCRIPT.is_file():
    # skills/custom/ is gitignored, so the skill is absent on a fresh clone and
    # in CI. Skipping keeps this suite green there without losing local cover.
    pytest.skip(
        "skills/custom/pms is a local, gitignored skill; not present here",
        allow_module_level=True,
    )


def load_module():
    spec = importlib.util.spec_from_file_location("pms_skill", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["pms_skill"] = module
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


pms = load_module()


class Recorder(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):  # noqa: N802 - http.server API
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length)
        self.server.requests.append(
            {"headers": dict(self.headers), "body": body, "path": self.path}
        )
        status, content_type, payload = self.server.responses.pop(0)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):  # keep pytest output clean
        return


@pytest.fixture
def server():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Recorder)
    httpd.requests = []
    httpd.responses = []
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    httpd.base_url = f"http://127.0.0.1:{httpd.server_address[1]}/api/open/v1"
    try:
        yield httpd
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)


def json_response(payload, status=200):
    return (status, "application/json", json.dumps(payload).encode("utf-8"))


def run(server, *argv):
    return pms.main(["--base-url", server.base_url, "--token", "T0KEN", *argv])


def test_query_sends_filters_and_headers(server, capsys):
    server.responses.append(
        json_response({"data": {"tasks": [{"id": "T1", "_version": 2}]}})
    )

    assert (
        run(
            server,
            "query",
            "--project",
            "信息决策方案部",
            "--type",
            "AI_Coding_Corp",
            "--filter",
            "系统名称=PMS",
            "--filter",
            "状态=接受",
            "--limit",
            "50",
        )
        == 0
    )

    request = server.requests[0]
    assert request["headers"]["Authorization"] == "Bearer T0KEN"
    assert request["headers"]["X-PMS-Request"] == "1"
    assert request["headers"]["Content-Type"] == "application/json"
    payload = json.loads(request["body"])
    assert payload == {
        "action": "tasks.query",
        "project": "信息决策方案部",
        "type": "AI_Coding_Corp",
        "filters": {"系统名称": "PMS", "状态": "接受"},
        "limit": 50,
    }
    assert json.loads(capsys.readouterr().out) == [{"id": "T1", "_version": 2}]


def test_version_conflict_exits_with_conflict_code(server, capsys):
    server.responses.append(json_response({"message": "版本冲突"}, status=409))

    assert (
        run(
            server,
            "update",
            "--task-id",
            "T1",
            "--version",
            "3",
            "--change",
            "状态=处理中",
        )
        == pms.EXIT_CONFLICT
    )

    stderr = capsys.readouterr().err
    assert "版本冲突" in stderr
    assert "_version" in stderr


def test_auth_failure_exits_with_auth_code(server, capsys):
    server.responses.append(json_response({"message": "invalid token"}, status=401))

    assert run(server, "projects") == pms.EXIT_AUTH
    assert "invalid token" in capsys.readouterr().err


def test_missing_token_is_a_usage_error(monkeypatch, capsys):
    monkeypatch.delenv("PMS_TOKEN", raising=False)
    monkeypatch.setenv("PMS_TOKEN_FILE", str(Path("/nonexistent/token")))
    monkeypatch.setattr(Path, "home", lambda: Path("/nonexistent"))

    assert pms.main(["projects"]) == pms.EXIT_USAGE
    assert "缺少 Token" in capsys.readouterr().err


def test_multipart_upload_carries_payload_and_file(server, tmp_path, capsys):
    server.responses.append(json_response({"id": "A1", "name": "报告.pdf"}))
    target = tmp_path / "报告.pdf"
    target.write_bytes(b"%PDF-1.4 payload")

    assert run(server, "upload", "--task-id", "T1", "--file", str(target)) == 0

    request = server.requests[0]
    assert request["headers"]["Content-Type"].startswith(
        "multipart/form-data; boundary="
    )
    body = request["body"]
    assert b'name="payload"' in body
    assert json.loads(
        body.split(b'name="payload"')[1].split(b"\r\n\r\n", 1)[1].split(b"\r\n--", 1)[0]
    ) == {"action": "attachments.upload", "task_id": "T1"}
    assert b"%PDF-1.4 payload" in body
    assert "filename*=UTF-8''" in body.decode("utf-8", "replace")
    assert json.loads(capsys.readouterr().out)["id"] == "A1"


def json_payload(request):
    """Return the JSON body of a request, skipping multipart uploads."""
    content_type = request["headers"].get("Content-Type", "")
    assert content_type.startswith("application/json")
    return json.loads(request["body"])


def test_image_upload_appends_to_rich_text_with_fresh_version(server, tmp_path, capsys):
    server.responses.append(
        json_response({"data": {"id": "I1", "url": "https://pms/img/1.png"}})
    )
    server.responses.append(
        json_response(
            {
                "data": {
                    "id": "T1",
                    "_version": 7,
                    "attributes": {"完成情况": "<p>已完成</p>"},
                }
            }
        )
    )
    server.responses.append(json_response({"data": {"id": "T1", "_version": 8}}))
    target = tmp_path / "shot.png"
    target.write_bytes(b"\x89PNG\r\n")

    assert (
        run(
            server,
            "image-upload",
            "--task-id",
            "T1",
            "--file",
            str(target),
            "--alt",
            "验收截图",
        )
        == 0
    )

    assert server.requests[0]["headers"]["Content-Type"].startswith(
        "multipart/form-data"
    )
    actions = [json_payload(r)["action"] for r in server.requests[1:]]
    assert actions == ["tasks.get", "tasks.update"]
    update = json_payload(server.requests[2])
    assert update["_version"] == 7
    assert (
        update["changes"]["完成情况"]
        == '<p>已完成</p><img src="https://pms/img/1.png" alt="验收截图">'
    )
    assert json.loads(capsys.readouterr().out)["append"]["changed"] is True


def test_query_all_follows_pages(server, capsys):
    server.responses.append(
        json_response({"data": {"tasks": [{"id": "T1"}, {"id": "T2"}], "total": 3}})
    )
    server.responses.append(
        json_response({"data": {"tasks": [{"id": "T3"}], "total": 3}})
    )

    assert run(server, "query", "--project", "P", "--limit", "2", "--all") == 0

    assert json.loads(capsys.readouterr().out) == [
        {"id": "T1"},
        {"id": "T2"},
        {"id": "T3"},
    ]
    offsets = [json.loads(r["body"]).get("offset") for r in server.requests]
    assert offsets == [0, 2]


def test_query_without_project_fails_before_sending(server, capsys):
    """The server requires a project; failing locally saves a dead round trip."""

    assert run(server, "query", "--limit", "5") == pms.EXIT_USAGE
    assert server.requests == []
    assert "必须指定项目" in capsys.readouterr().err


def test_ping_treats_missing_probe_task_as_healthy(server, capsys):
    server.responses.append(json_response({"detail": "记录不存在"}, status=404))

    assert run(server, "ping") == 0

    report = json.loads(capsys.readouterr().out)
    assert report["ok"] is True
    assert json_payload(server.requests[0])["action"] == "tasks.get"


def test_ping_reports_a_dead_token(server, capsys):
    server.responses.append(
        json_response({"detail": "请提供有效的 Bearer Token"}, status=401)
    )

    assert run(server, "ping") == 0

    report = json.loads(capsys.readouterr().out)
    assert report["ok"] is False


def test_change_values_keep_json_types(server):
    server.responses.append(json_response({"data": {"id": "T1", "_version": 3}}))

    assert (
        run(
            server,
            "update",
            "--task-id",
            "T1",
            "--version",
            "3",
            "--change",
            "预估工时=8",
            "--change",
            "任务标题=123",
        )
        == 0
    )

    changes = json.loads(server.requests[0]["body"])["changes"]
    assert changes == {"预估工时": 8, "任务标题": 123}
