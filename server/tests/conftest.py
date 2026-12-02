from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415408d763f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082"
)


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("ACCESS_KEY", raising=False)
    monkeypatch.delenv("WEB_DIST", raising=False)
    from server.main import app

    with TestClient(app) as test_client:
        yield test_client


class MockProvider:
    def __init__(self):
        self.requests: list[dict] = []
        self.response_content = json.dumps({"records": []})
        self.failures_remaining = 0
        self.finish_reason = "stop"
        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), self._handler_class())
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    @property
    def url(self) -> str:
        host, port = self._httpd.server_address
        return f"http://{host}:{port}/v1"

    def _handler_class(self):
        provider = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length))
                provider.requests.append({"path": self.path, "body": body})
                if provider.failures_remaining:
                    provider.failures_remaining -= 1
                    self._send(500, {"error": {"message": "temporary mock failure"}})
                    return
                self._send(
                    200,
                    {
                        "id": "chatcmpl-mock",
                        "object": "chat.completion",
                        "created": 1,
                        "model": body.get("model", "vision-mock"),
                        "choices": [
                            {
                                "index": 0,
                                "message": {
                                    "role": "assistant",
                                    "content": provider.response_content,
                                },
                                "finish_reason": provider.finish_reason,
                            }
                        ],
                        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                    },
                )

            def do_GET(self):
                provider.requests.append({"path": self.path, "body": None})
                if self.path.endswith("/models"):
                    self._send(200, {"object": "list", "data": [{"id": "vision-mock", "object": "model", "created": 1, "owned_by": "mock"}]})
                else:
                    self._send(404, {"error": {"message": "not found"}})

            def _send(self, status: int, payload: dict):
                encoded = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def log_message(self, format, *args):
                return

        return Handler

    def close(self):
        self._httpd.shutdown()
        self._httpd.server_close()
        self._thread.join(timeout=2)


@pytest.fixture
def provider():
    mock = MockProvider()
    try:
        yield mock
    finally:
        mock.close()


def make_book(client: TestClient, name: str = "测试账本", currency: str = "CNY") -> dict:
    response = client.post("/api/books", json={"name": name, "currency": currency})
    assert response.status_code == 200, response.text
    return response.json()


def make_account(
    client: TestClient,
    book_id: str,
    name: str = "现金",
    *,
    type: str = "cash",
    currency: str = "CNY",
    opening_balance: str = "0.00",
    credit_limit: str = "0.00",
) -> dict:
    response = client.post(
        f"/api/books/{book_id}/accounts",
        json={
            "name": name,
            "type": type,
            "currency": currency,
            "opening_balance": opening_balance,
            "credit_limit": credit_limit,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def expense_payload(account_id: str | None, **overrides) -> dict:
    payload = {
        "type": "expense",
        "title": "午餐",
        "amount": "20.00",
        "currency": "CNY",
        "date": "2026-11-18",
        "account_id": account_id,
        "to_account_id": None,
        "to_amount": None,
        "category_id": None,
        "tags": [],
        "items": [],
        "images": [],
        "merchant": "",
        "note": "",
        "refund_of": None,
        "source_id": None,
    }
    payload.update(overrides)
    return payload


def wait_task(client: TestClient, book_id: str, task_id: str) -> dict:
    for _ in range(100):
        response = client.get(f"/api/books/{book_id}/tasks/{task_id}")
        assert response.status_code == 200, response.text
        task = response.json()
        if task["status"] in {"done", "failed"}:
            return task
        threading.Event().wait(0.05)
    raise AssertionError("识别任务超时")
