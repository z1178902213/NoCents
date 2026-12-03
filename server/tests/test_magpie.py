from __future__ import annotations

import json
from collections.abc import Callable

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


def make_client(
    monkeypatch,
    handler: Callable[[httpx.Request], httpx.Response],
    settings: dict | None = None,
):
    from server import config, magpie

    raw = {
        "magpie_url": "http://magpie.test/v1/",
        "magpie_admin_key": "",
        "magpie_workbuddy_agent": "",
        **(settings or {}),
    }
    monkeypatch.setattr(config, "get_raw_settings", lambda: dict(raw))
    requests: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return handler(request)

    transport = httpx.MockTransport(record)
    app = FastAPI()
    app.include_router(magpie.router, prefix="/api")
    app.dependency_overrides[magpie.get_transport] = lambda: transport
    return TestClient(app), requests


def request_json(request: httpx.Request) -> dict:
    return json.loads(request.content.decode("utf-8"))


def test_status_is_connected_without_claiming_management(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/hello"
        return httpx.Response(200, json={"name": "magpie", "version": "0.1.5306"})

    client, requests = make_client(monkeypatch, upstream)
    response = client.get("/api/magpie/status")

    assert response.status_code == 200
    assert response.json() == {
        "connected": True,
        "version": "0.1.5306",
        "management": False,
        "message": "已连接 Magpie 0.1.5306；未配置管理密钥，仅公共模型接口可用",
        "manager_url": "http://magpie.test",
    }
    assert [(r.method, r.url.path) for r in requests] == [("GET", "/api/hello")]
    assert "authorization" not in requests[0].headers


def test_status_probes_real_management_capability(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/hello":
            return httpx.Response(200, json={"name": "magpie", "version": "0.1.5306"})
        assert request.url.path == "/v1/magpie/admin/providers"
        return httpx.Response(200, json={"providers": [], "plugins": []})

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    assert client.get("/api/magpie/status").json() == {
        "connected": True,
        "version": "0.1.5306",
        "management": True,
        "message": "已连接 Magpie 0.1.5306，管理接口可用",
        "manager_url": "http://magpie.test",
    }
    assert requests[1].headers["authorization"] == "Bearer test-admin"


@pytest.mark.parametrize("identity_path", ["/api/hello", "/v1"])
def test_private_gateway_retries_public_reads_without_granting_management(monkeypatch, identity_path):
    def upstream(request):
        if request.url.path == "/api/hello" and identity_path == "/v1":
            return httpx.Response(404)
        assert request.url.path in {identity_path, "/v1/models"}
        if "authorization" not in request.headers:
            return httpx.Response(401)
        assert request.headers["authorization"] == "Bearer gateway-only"
        data = {"data": [{"id": "vision"}]} if request.url.path == "/v1/models" else {"name": "magpie", "version": "test"}
        return httpx.Response(200, json=data)

    client, calls = make_client(monkeypatch, upstream, {"ai_provider": "magpie", "ai_api_key": "gateway-only"})
    status = client.get("/api/magpie/status").json()
    assert status["connected"] is True
    assert status["management"] is False
    assert client.get("/api/magpie/models").json() == {"models": ["vision"]}
    assert client.get("/api/magpie/providers").status_code == 503
    for path in (identity_path, "/v1/models"):
        assert [r.headers.get("authorization") for r in calls if r.url.path == path] == [None, "Bearer gateway-only"]


@pytest.mark.parametrize("settings", [
    {"ai_provider": "direct", "ai_base_url": "https://other.test/v1"},
    {"ai_provider": "direct", "ai_base_url": "http://magpie.test/v1"},
    {"ai_provider": "magpie", "magpie_url": ""},
])
def test_public_challenge_does_not_reuse_a_key_from_another_source(monkeypatch, settings):
    client, calls = make_client(monkeypatch, lambda _: httpx.Response(401), {**settings, "ai_api_key": "other-key"})
    assert client.get("/api/magpie/status").json()["connected"] is False
    assert client.get("/api/magpie/models").status_code == 503
    assert len(calls) == 2 and all("authorization" not in r.headers for r in calls)


def test_public_read_retry_never_substitutes_gateway_key_for_admin_key(monkeypatch):
    def upstream(request):
        if request.url.path == "/api/hello" and request.headers.get("authorization") == "Bearer gateway-only":
            return httpx.Response(200, json={"name": "magpie"})
        return httpx.Response(401)

    client, calls = make_client(monkeypatch, upstream, {
        "ai_provider": "magpie", "ai_api_key": "gateway-only", "magpie_admin_key": "admin-only",
    })
    status = client.get("/api/magpie/status").json()
    assert status["connected"] is True and status["management"] is False
    assert client.get("/api/magpie/providers").status_code == 503
    admin_calls = [r for r in calls if r.url.path.startswith("/v1/magpie/admin/")]
    assert [r.headers.get("authorization") for r in admin_calls] == ["Bearer admin-only", "Bearer admin-only"]


def test_gateway_challenge_stays_on_its_original_settings_snapshot(monkeypatch):
    from server import config

    first = {"ai_provider": "magpie", "magpie_url": "https://first.test", "ai_api_key": "first-key"}
    second = {**first, "magpie_url": "https://second.test", "ai_api_key": "second-key"}

    def upstream(request):
        assert request.url.host == "first.test"
        if "authorization" not in request.headers:
            monkeypatch.setattr(config, "get_raw_settings", lambda: second)
            return httpx.Response(401)
        assert request.headers["authorization"] == "Bearer first-key"
        return httpx.Response(307, headers={"Location": "https://second.test/v1/models"})

    client, calls = make_client(monkeypatch, upstream, first)
    assert client.get("/api/magpie/models").status_code == 502
    assert len(calls) == 2


def test_status_reports_an_older_version_without_management_endpoint(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/hello":
            return httpx.Response(200, json={"name": "magpie", "version": "old"})
        return httpx.Response(404, json={"detail": "not found"})

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    body = client.get("/api/magpie/status").json()
    assert body["connected"] is True
    assert body["management"] is False
    assert body["message"] == "已连接 Magpie old；当前版本不提供管理 API"


def test_status_does_not_accept_another_http_service_as_magpie(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"name": "another-service", "version": "1.0"})

    client, _ = make_client(monkeypatch, upstream)

    assert client.get("/api/magpie/status").json() == {
        "connected": False,
        "management": False,
        "message": "地址返回的不是 Magpie 服务",
        "manager_url": "http://magpie.test",
    }


def test_models_returns_only_real_upstream_model_ids(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert request.url.path == "/v1/models"
        return httpx.Response(
            200,
            json={
                "object": "list",
                "data": [
                    {"id": "workbuddy/step-5", "object": "model", "created": 0, "owned_by": "workbuddy"},
                    {"id": "deepseek/deepseek-v4-pro", "object": "model", "created": 0, "owned_by": "deepseek"},
                    {"object": "model"},
                    {"id": 42, "object": "model"},
                ],
            },
        )

    client, requests = make_client(monkeypatch, upstream)

    assert client.get("/api/magpie/models").json() == {
        "models": ["workbuddy/step-5", "deepseek/deepseek-v4-pro"]
    }
    assert [(r.method, r.url.path) for r in requests] == [("GET", "/v1/models")]


def test_providers_maps_public_fields_and_detects_workbuddy_plugin(monkeypatch):
    package = "@magpie-community/opencode-workbuddy-auth"

    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/magpie/admin/providers"
        return httpx.Response(
            200,
            json={
                "providers": [
                    {
                        "id": "deepseek",
                        "name": "DeepSeek",
                        "preset": "deepseek",
                        "ready": True,
                        "off": False,
                        "account": None,
                        "key": {"set": True, "masked": "must-not-leak"},
                    },
                    {
                        "id": "workbuddy-plugin",
                        "name": "WorkBuddy",
                        "preset": "workbuddy",
                        "ready": False,
                        "off": True,
                    },
                ],
                "plugins": [
                    {
                        "id": "workbuddy-plugin",
                        "pid": "workbuddy",
                        "name": "WorkBuddy",
                        "spec": package,
                        "methods": [],
                        "signedIn": True,
                        "keys": False,
                        "models": 7,
                        "importable": False,
                        "options": [],
                    }
                ],
            },
        )

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.get("/api/magpie/providers")

    assert response.status_code == 200
    assert response.json() == {
        "providers": [
            {"id": "deepseek", "name": "DeepSeek", "type": "preset", "status": "ready"},
            {"id": "workbuddy-plugin", "name": "WorkBuddy", "type": "plugin", "status": "off"},
        ],
        "workbuddy": {
            "detected": True,
            "agent_id": "workbuddy-plugin",
            "plugin": True,
            "package": package,
        },
    }
    assert "must-not-leak" not in response.text


def test_workbuddy_detection_uses_real_plugin_id_and_spec_without_provider_row(monkeypatch):
    package = "@magpie-community/opencode-workbuddy-auth"

    def upstream(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "providers": [],
                "plugins": [
                    {
                        "id": "workbuddy-plugin",
                        "pid": "workbuddy",
                        "name": "WorkBuddy",
                        "spec": package,
                        "methods": [],
                        "signedIn": False,
                        "keys": False,
                        "models": 0,
                        "importable": False,
                        "options": [],
                    }
                ],
            },
        )

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    assert client.get("/api/magpie/providers").json()["workbuddy"] == {
        "detected": True,
        "agent_id": "workbuddy-plugin",
        "plugin": True,
        "package": package,
    }


def test_providers_requires_configured_admin_key_without_calling_upstream(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        raise AssertionError("upstream must not be called")

    client, requests = make_client(monkeypatch, upstream)
    response = client.get("/api/magpie/providers")

    assert response.status_code == 503
    assert response.json() == {"detail": "未配置 Magpie 管理密钥"}
    assert requests == []


def test_providers_explains_rejected_admin_key(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "admin key required"}})

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "wrong"})
    response = client.get("/api/magpie/providers")

    assert response.status_code == 503
    assert response.json() == {"detail": "Magpie 管理密钥无效，请重新配置并授予管理权限"}


def routing_state() -> dict:
    return {
        "groups": [
            {
                "id": "vision",
                "name": "视觉",
                "members": ["openai/gpt-v:high", "group/backup"],
                "routing": "smart",
                "affinity": "stays",
                "ready": True,
                "memberInfo": [],
                "holds": ["backup"],
                "offers": [],
                "shared": [],
                "patterns": [],
                "ref": "group/vision",
            }
        ],
        "models": [],
        "pools": [],
        "deciders": [],
        "drawers": [],
        "found": False,
        "ofOne": False,
        "skip": [],
        "skippable": [],
        "templates": [],
        "links": {},
        "from": {},
        "accounts": {},
        "gatewayKeys": [],
        "defaults": {"sink": False, "firstToken": 0, "patience": 0},
        "jsRoutings": [],
    }


def test_routes_preserves_the_real_ordered_member_chain(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/magpie/admin/routing-groups"
        return httpx.Response(200, json=routing_state())

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    assert client.get("/api/magpie/routes").json() == {
        "routes": [
            {
                "id": "vision",
                "name": "视觉",
                "model": "openai/gpt-v:high",
                "provider_id": "openai",
                "members": ["openai/gpt-v:high", "group/backup"],
                "routing": "smart",
                "affinity": "stays",
            }
        ]
    }


def test_put_routes_uses_exact_create_and_update_payloads_then_rereads(monkeypatch):
    read_count = 0

    def upstream(request: httpx.Request) -> httpx.Response:
        nonlocal read_count
        path = request.url.path
        if request.method == "POST" and path == "/v1/magpie/admin/routing-groups/update":
            assert request_json(request) == {
                "from": "vision",
                "id": "vision",
                "name": "视觉新",
                "members": ["workbuddy/step-5", "openai/gpt-v"],
                "routing": "fastest",
            }
            return httpx.Response(200, json=routing_state())
        if request.method == "POST" and path == "/v1/magpie/admin/routing-groups/create":
            assert request_json(request) == {
                "id": "mobile",
                "name": "手机",
                "members": ["deepseek/deepseek-v4-pro"],
            }
            return httpx.Response(200, json=routing_state())
        assert request.method == "GET" and path == "/v1/magpie/admin/routing-groups"
        read_count += 1
        if read_count == 1:
            return httpx.Response(200, json=routing_state())
        state = routing_state()
        state["groups"] = [
            {
                **state["groups"][0],
                "name": "视觉新",
                "members": ["workbuddy/step-5", "openai/gpt-v"],
                "routing": "fastest",
            },
            {
                "id": "mobile",
                "name": "手机",
                "members": ["deepseek/deepseek-v4-pro"],
                "ready": True,
                "memberInfo": [],
                "holds": [],
                "offers": [],
                "shared": [],
                "patterns": [],
                "ref": "group/mobile",
            },
        ]
        return httpx.Response(200, json=state)

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.put(
        "/api/magpie/routes",
        json={
            "routes": [
                {
                    "id": "vision",
                    "name": "视觉新",
                    "model": "workbuddy/step-5",
                    "provider_id": "workbuddy",
                    "members": ["workbuddy/step-5", "openai/gpt-v"],
                    "routing": "fastest",
                },
                {
                    "id": "mobile",
                    "name": "手机",
                    "model": "deepseek/deepseek-v4-pro",
                    "provider_id": "deepseek",
                    "members": ["deepseek/deepseek-v4-pro"],
                },
            ]
        },
    )

    assert response.status_code == 200
    assert [route["id"] for route in response.json()["routes"]] == ["vision", "mobile"]
    assert [(r.method, r.url.path) for r in requests] == [
        ("GET", "/v1/magpie/admin/routing-groups"),
        ("POST", "/v1/magpie/admin/routing-groups/update"),
        ("POST", "/v1/magpie/admin/routing-groups/create"),
        ("GET", "/v1/magpie/admin/routing-groups"),
    ]


def test_put_routes_rejects_empty_chain_before_writing(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        raise AssertionError("invalid input must not reach Magpie")

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.put(
        "/api/magpie/routes",
        json={"routes": [{"id": "bad", "name": "无效", "model": "", "provider_id": "", "members": []}]},
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "路由 bad 至少需要一个真实模型成员"}
    assert requests == []


def test_workbuddy_start_without_admin_key_is_honest_and_inert(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        raise AssertionError("authorization must not start without management")

    client, requests = make_client(monkeypatch, upstream)

    assert client.post("/api/magpie/workbuddy/start").json() == {
        "supported": False,
        "message": "未配置 Magpie 管理密钥，无法发起授权",
    }
    assert requests == []


def test_workbuddy_start_detects_installed_plugin_and_does_not_call_private_api(monkeypatch):
    package = "@magpie-community/opencode-workbuddy-auth"

    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/magpie/admin/providers"
        return httpx.Response(
            200,
            json={
                "providers": [
                    {
                        "id": "workbuddy-plugin",
                        "name": "WorkBuddy",
                        "preset": "workbuddy",
                        "ready": True,
                        "off": False,
                        "move": {"package": package, "state": "plugin"},
                    }
                ],
                "plugins": [],
            },
        )

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.post("/api/magpie/workbuddy/start")

    assert response.status_code == 200
    assert response.json() == {
        "supported": False,
        "agent_id": "workbuddy-plugin",
        "message": "检测到 WorkBuddy 插件；当前 Magpie 管理 API 未开放插件授权，请在 Magpie 管理页面登录",
    }
    assert [(r.method, r.url.path) for r in requests] == [("GET", "/v1/magpie/admin/providers")]


def test_workbuddy_start_uses_real_model_provider_fallback_and_exact_signin_payload(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/magpie/admin/providers":
            return httpx.Response(200, json={"providers": [], "plugins": []})
        if request.url.path == "/v1/models":
            return httpx.Response(
                200,
                json={"object": "list", "data": [{"id": "workbuddy/step-5", "object": "model", "created": 0, "owned_by": "workbuddy"}]},
            )
        assert request.method == "POST" and request.url.path == "/v1/magpie/admin/signin"
        assert request_json(request) == {"Agent": "workbuddy", "Site": "", "User": ""}
        return httpx.Response(
            200,
            json={
                "id": "session_1",
                "agent": "workbuddy",
                "url": "https://vendor.example/authorize",
                "code": "ABCD-1234",
                "state": "waiting",
                "pasteCallback": True,
                "pasteCode": False,
                "instructions": "Open the vendor page",
            },
        )

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.post("/api/magpie/workbuddy/start", json={})

    assert response.status_code == 200
    assert response.json() == {
        "supported": True,
        "id": "session_1",
        "agent_id": "workbuddy",
        "url": "https://vendor.example/authorize",
        "code": "ABCD-1234",
        "state": "waiting",
        "paste_callback": True,
        "paste_code": False,
        "instructions": "Open the vendor page",
        "message": "等待用户完成授权",
    }
    assert [(r.method, r.url.path) for r in requests] == [
        ("GET", "/v1/magpie/admin/providers"),
        ("GET", "/v1/models"),
        ("POST", "/v1/magpie/admin/signin"),
    ]


def test_workbuddy_start_honors_explicit_agent_without_hardcoded_builtin(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/magpie/admin/signin"
        assert request_json(request) == {"Agent": "custom-workbuddy", "Site": "alternate", "User": "account-1"}
        return httpx.Response(200, json={"id": "s2", "agent": "custom-workbuddy", "url": "https://vendor.example/auth", "state": "waiting"})

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.post(
        "/api/magpie/workbuddy/start",
        json={"agent_id": "custom-workbuddy", "site": "alternate", "user": "account-1"},
    )

    assert response.json()["supported"] is True
    assert response.json()["agent_id"] == "custom-workbuddy"


def test_workbuddy_start_reports_missing_provider_without_fake_oauth(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/magpie/admin/providers":
            return httpx.Response(200, json={"providers": [], "plugins": []})
        return httpx.Response(200, json={"object": "list", "data": []})

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    assert client.post("/api/magpie/workbuddy/start").json() == {
        "supported": False,
        "message": "未检测到 WorkBuddy provider，请先在 Magpie 安装并启用对应插件",
    }
    assert len(requests) == 2


def test_workbuddy_status_callback_and_cancel_proxy_real_state(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            assert request.url.path == "/v1/magpie/admin/signin/session_1"
            return httpx.Response(
                200,
                json={"id": "session_1", "agent": "workbuddy", "url": "", "state": "done", "user": "masked-user", "plan": "paid"},
            )
        if request.url.path.endswith("/callback"):
            assert request.method == "POST"
            assert request.url.path == "/v1/magpie/admin/signin/session_1/callback"
            assert request_json(request) == {"URL": "https://phone.example/callback?code=not-a-real-code"}
            return httpx.Response(204)
        assert request.method == "POST" and request.url.path == "/v1/magpie/admin/signin/session_1/cancel"
        assert request.content == b""
        return httpx.Response(204)

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})

    assert client.get("/api/magpie/workbuddy/status/session_1").json() == {
        "supported": True,
        "id": "session_1",
        "agent_id": "workbuddy",
        "state": "done",
        "message": "授权已完成",
    }
    assert client.post(
        "/api/magpie/workbuddy/callback/session_1",
        json={"url": "https://phone.example/callback?code=not-a-real-code"},
    ).json() == {"supported": True, "message": "授权回调已提交，请继续查询状态"}
    assert client.post("/api/magpie/workbuddy/cancel/session_1").json() == {
        "supported": True,
        "message": "取消请求已提交",
    }


def test_workbuddy_callback_rejects_non_http_url_before_upstream(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        raise AssertionError("invalid callback must not be proxied")

    client, requests = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.post("/api/magpie/workbuddy/callback/session_1", json={"url": "javascript:alert(1)"})

    assert response.status_code == 400
    assert response.json() == {"detail": "授权回调必须是 HTTP/HTTPS URL"}
    assert requests == []


def test_workbuddy_missing_session_has_uncertain_but_actionable_reason(monkeypatch):
    def upstream(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"detail": "not found"})

    client, _ = make_client(monkeypatch, upstream, {"magpie_admin_key": "test-admin"})
    response = client.get("/api/magpie/workbuddy/status/expired")

    assert response.status_code == 404
    assert response.json() == {"detail": "授权会话不存在或已过期，或当前 Magpie 版本不支持授权接口"}
