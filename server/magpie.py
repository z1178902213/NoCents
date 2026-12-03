from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Path

from . import config

router = APIRouter()
DEFAULT_MAGPIE_URL = "http://127.0.0.1:3425"


def get_transport() -> httpx.BaseTransport | None:
    return None


def _base_url(settings: dict[str, Any]) -> str:
    raw = str(settings.get("magpie_url") or DEFAULT_MAGPIE_URL).strip()
    parts = urlsplit(raw)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        raise ValueError("Magpie 地址必须是有效的 HTTP/HTTPS 地址")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("Magpie 地址不能包含凭证、查询参数或片段")
    path = parts.path.rstrip("/")
    if path.endswith("/v1"):
        path = path[:-3]
    return urlunsplit((parts.scheme, parts.netloc, path, "", "")).rstrip("/")


def _client(transport: httpx.BaseTransport | None, admin_key: str = "") -> httpx.Client:
    headers = {"Authorization": f"Bearer {admin_key}"} if admin_key else None
    return httpx.Client(transport=transport, headers=headers, timeout=4.0, follow_redirects=False)


def _public_get(client: httpx.Client, base: str, path: str, settings: dict[str, Any]) -> httpx.Response:
    response = client.get(base + path)
    if response.status_code != 401 or settings.get("ai_provider") != "magpie" or not settings.get("magpie_url"):
        return response
    # The active Magpie AI endpoint and its token come from the same snapshot as base.
    # Override only this GET's header so a subsequent admin probe keeps its own credential.
    gateway_key = str(settings.get("ai_api_key") or "").strip()
    if gateway_key and client.headers.get("authorization") != f"Bearer {gateway_key}":
        return client.get(base + path, headers={"Authorization": f"Bearer {gateway_key}"})
    return response


def _version(payload: Any) -> str:
    if isinstance(payload, dict) and isinstance(payload.get("version"), str):
        return payload["version"]
    return ""


@router.get("/magpie/status")
def magpie_status(transport: httpx.BaseTransport | None = Depends(get_transport)) -> dict[str, Any]:
    settings = config.get_raw_settings()
    admin_key = str(settings.get("magpie_admin_key") or "").strip()
    try:
        base = _base_url(settings)
    except ValueError as exc:
        return {
            "connected": False,
            "management": False,
            "message": str(exc),
            "manager_url": "",
        }

    try:
        with _client(transport, admin_key) as client:
            response = _public_get(client, base, "/api/hello", settings)
            if response.status_code == 404:
                response = _public_get(client, base, "/v1", settings)
            if response.status_code != 200:
                return {
                    "connected": False,
                    "management": False,
                    "message": f"Magpie 未正常响应（HTTP {response.status_code}）",
                    "manager_url": base,
                }
            payload = response.json()
            if not isinstance(payload, dict) or payload.get("name") != "magpie":
                return {
                    "connected": False,
                    "management": False,
                    "message": "地址返回的不是 Magpie 服务",
                    "manager_url": base,
                }
            version = _version(payload)
            label = f"Magpie {version}" if version else "Magpie"
            if not admin_key:
                message = f"已连接 {label}；未配置管理密钥，仅公共模型接口可用"
                management = False
            else:
                probe = client.get(base + "/v1/magpie/admin/providers")
                if probe.status_code == 200:
                    management = True
                    message = f"已连接 {label}，管理接口可用"
                elif probe.status_code == 404:
                    management = False
                    message = f"已连接 {label}；当前版本不提供管理 API"
                elif probe.status_code == 401:
                    management = False
                    message = f"已连接 {label}；管理密钥无效，请重新配置"
                elif probe.status_code == 403:
                    management = False
                    message = f"已连接 {label}；该密钥没有管理权限或来源受限"
                else:
                    management = False
                    message = f"已连接 {label}；管理接口返回 HTTP {probe.status_code}"
            return {
                "connected": True,
                **({"version": version} if version else {}),
                "management": management,
                "message": message,
                "manager_url": base,
            }
    except (httpx.HTTPError, ValueError):
        return {
            "connected": False,
            "management": False,
            "message": "无法连接 Magpie，请检查地址和网关是否运行",
            "manager_url": base,
        }


def _upstream_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return ""
    if not isinstance(payload, dict):
        return ""
    error = payload.get("error")
    if isinstance(error, dict) and isinstance(error.get("message"), str):
        return error["message"][:300]
    for key in ("detail", "message"):
        if isinstance(payload.get(key), str):
            return payload[key][:300]
    return ""


def _request(
    transport: httpx.BaseTransport | None,
    method: str,
    path: str,
    *,
    admin: bool = False,
    json_body: dict[str, Any] | None = None,
    not_found: tuple[int, str] | None = None,
) -> httpx.Response:
    settings = config.get_raw_settings()
    key = str(settings.get("magpie_admin_key") or "").strip()
    if admin and not key:
        raise HTTPException(503, "未配置 Magpie 管理密钥")
    try:
        base = _base_url(settings)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    try:
        with _client(transport, key) as client:
            if not admin and method == "GET" and path == "/v1/models":
                response = _public_get(client, base, path, settings)
            else:
                response = client.request(method, base + path, json=json_body)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, "无法连接 Magpie，请检查地址和网关是否运行") from exc
    if 200 <= response.status_code < 300:
        return response
    if response.status_code == 401:
        detail = "Magpie 管理密钥无效，请重新配置并授予管理权限" if admin else "Magpie 要求有效的网关密钥"
        raise HTTPException(503, detail)
    if response.status_code == 403:
        raise HTTPException(403, "Magpie 密钥没有管理权限或请求来源受限" if admin else "Magpie 拒绝了此请求")
    if admin and response.status_code in {404, 405, 501}:
        if response.status_code == 404 and not_found:
            raise HTTPException(not_found[0], not_found[1])
        raise HTTPException(501, "当前 Magpie 版本不提供此管理接口")
    if response.status_code == 404:
        raise HTTPException(404, "Magpie 找不到请求的接口或对象")
    upstream = _upstream_message(response)
    detail = f"Magpie 拒绝了操作：{upstream}" if upstream else f"Magpie 返回 HTTP {response.status_code}"
    if response.status_code in {400, 409, 410, 422}:
        raise HTTPException(response.status_code, detail)
    raise HTTPException(502, detail)


def _json(response: httpx.Response) -> dict[str, Any]:
    try:
        payload = response.json()
    except ValueError as exc:
        raise HTTPException(502, "Magpie 返回了无效 JSON") from exc
    if not isinstance(payload, dict):
        raise HTTPException(502, "Magpie 返回了意外的数据结构")
    return payload


def _admin_json(transport: httpx.BaseTransport | None, path: str) -> dict[str, Any]:
    return _json(_request(transport, "GET", "/v1/magpie/admin" + path, admin=True))


def _contains_workbuddy(value: Any) -> bool:
    return isinstance(value, str) and "workbuddy" in value.lower()


def _detect_workbuddy(payload: dict[str, Any]) -> dict[str, Any]:
    providers = payload.get("providers") if isinstance(payload.get("providers"), list) else []
    plugins = payload.get("plugins") if isinstance(payload.get("plugins"), list) else []
    plugin_rows = [row for row in plugins if isinstance(row, dict)]
    for provider in providers:
        if not isinstance(provider, dict):
            continue
        if not any(_contains_workbuddy(provider.get(key)) for key in ("id", "name", "preset")):
            continue
        move = provider.get("move") if isinstance(provider.get("move"), dict) else {}
        related = [
            row for row in plugin_rows
            if any(_contains_workbuddy(row.get(key)) for key in ("id", "pid", "name", "spec", "package", "plugin"))
        ]
        package = move.get("package")
        if not package and related:
            package = related[0].get("spec") or related[0].get("package") or related[0].get("plugin")
        result = {
            "detected": True,
            "agent_id": str(provider.get("id") or ""),
            "plugin": move.get("state") == "plugin" or bool(related),
        }
        if isinstance(package, str) and package:
            result["package"] = package
        return result
    for row in plugin_rows:
        if not any(_contains_workbuddy(row.get(key)) for key in ("id", "pid", "name", "spec", "package", "plugin")):
            continue
        result = {"detected": True, "plugin": True}
        agent_id = row.get("id") or row.get("agent") or row.get("provider")
        package = row.get("spec") or row.get("package") or row.get("plugin")
        if isinstance(agent_id, str) and agent_id:
            result["agent_id"] = agent_id
        if isinstance(package, str) and package:
            result["package"] = package
        return result
    return {"detected": False, "plugin": False}


@router.get("/magpie/models")
def magpie_models(transport: httpx.BaseTransport | None = Depends(get_transport)) -> dict[str, list[str]]:
    payload = _json(_request(transport, "GET", "/v1/models"))
    rows = payload.get("data")
    if not isinstance(rows, list):
        raise HTTPException(502, "Magpie 模型列表缺少 data 数组")
    return {
        "models": [row["id"] for row in rows if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"]]
    }


@router.get("/magpie/providers")
def magpie_providers(transport: httpx.BaseTransport | None = Depends(get_transport)) -> dict[str, Any]:
    payload = _admin_json(transport, "/providers")
    providers = []
    plugin_rows = payload.get("plugins") if isinstance(payload.get("plugins"), list) else []
    plugin_ids = {row.get("id") for row in plugin_rows if isinstance(row, dict) and isinstance(row.get("id"), str)}
    rows = payload.get("providers") if isinstance(payload.get("providers"), list) else []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]:
            continue
        move = row.get("move") if isinstance(row.get("move"), dict) else {}
        if move.get("state") == "plugin" or row["id"] in plugin_ids:
            kind = "plugin"
        elif isinstance(row.get("account"), dict):
            kind = "subscription"
        elif row.get("preset"):
            kind = "preset"
        else:
            kind = "custom"
        if row.get("off") is True:
            status = "off"
        elif row.get("listError"):
            status = "error"
        elif row.get("ready") is True:
            status = "ready"
        else:
            status = "not_ready"
        providers.append({
            "id": row["id"],
            "name": str(row.get("name") or row["id"]),
            "type": kind,
            "status": status,
        })
    return {"providers": providers, "workbuddy": _detect_workbuddy(payload)}


def _route_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
    result = []
    rows = payload.get("groups") if isinstance(payload.get("groups"), list) else []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]:
            continue
        raw_members = row.get("members") if isinstance(row.get("members"), list) else []
        members = [member for member in raw_members if isinstance(member, str) and member]
        first = members[0] if members else ""
        item = {
            "id": row["id"],
            "name": str(row.get("name") or row["id"]),
            "model": first,
            "provider_id": first.split("/", 1)[0] if "/" in first else "",
            "members": members,
        }
        for key in ("routing", "affinity"):
            if isinstance(row.get(key), str) and row[key]:
                item[key] = row[key]
        result.append(item)
    return result


@router.get("/magpie/routes")
def magpie_routes(transport: httpx.BaseTransport | None = Depends(get_transport)) -> dict[str, Any]:
    return {"routes": _route_rows(_admin_json(transport, "/routing-groups"))}


def _validated_routes(payload: dict[str, Any]) -> list[dict[str, Any]]:
    rows = payload.get("routes")
    if not isinstance(rows, list):
        raise HTTPException(400, "routes 必须是数组")
    result = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise HTTPException(400, "每个路由都必须是 JSON 对象")
        route_id = str(row.get("id") or "").strip()
        if not re.fullmatch(r"[a-z0-9.-]+", route_id):
            raise HTTPException(400, "路由 id 只能包含小写字母、数字、点和连字符")
        if route_id in seen:
            raise HTTPException(400, f"路由 {route_id} 重复")
        seen.add(route_id)
        name = str(row.get("name") or "").strip()
        if not name:
            raise HTTPException(400, f"路由 {route_id} 需要名称")
        raw_members = row.get("members")
        if not isinstance(raw_members, list):
            raise HTTPException(400, f"路由 {route_id} 需要 members 模型链")
        members = [member.strip() for member in raw_members if isinstance(member, str) and member.strip()]
        if not members or len(members) != len(raw_members):
            raise HTTPException(400, f"路由 {route_id} 至少需要一个真实模型成员")
        item = {"id": route_id, "name": name, "members": members}
        for key in ("routing", "affinity"):
            if key in row:
                if not isinstance(row[key], str):
                    raise HTTPException(400, f"路由 {route_id} 的 {key} 必须是字符串")
                item[key] = row[key]
        result.append(item)
    return result


@router.put("/magpie/routes")
def magpie_routes_put(
    payload: dict[str, Any] = Body(...),
    transport: httpx.BaseTransport | None = Depends(get_transport),
) -> dict[str, Any]:
    routes = _validated_routes(payload)
    current = _admin_json(transport, "/routing-groups")
    existing = {row["id"] for row in _route_rows(current)}
    for route in routes:
        action = "update" if route["id"] in existing else "create"
        body = dict(route)
        if action == "update":
            body = {"from": route["id"], **body}
        _request(
            transport,
            "POST",
            f"/v1/magpie/admin/routing-groups/{action}",
            admin=True,
            json_body=body,
        )
    return {"routes": _route_rows(_admin_json(transport, "/routing-groups"))}


def _workbuddy_from_models(payload: dict[str, Any]) -> dict[str, Any]:
    rows = payload.get("data") if isinstance(payload.get("data"), list) else []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str):
            continue
        provider_id = row["id"].split("/", 1)[0]
        if _contains_workbuddy(provider_id):
            return {"detected": True, "agent_id": provider_id, "plugin": False}
    return {"detected": False, "plugin": False}


def _auth_message(payload: dict[str, Any]) -> str:
    state = payload.get("state")
    if state == "done":
        return "授权已完成"
    if state == "failed":
        error = payload.get("error")
        return f"授权失败：{str(error)[:300]}" if error else "授权失败"
    if state == "canceled":
        return "授权已取消"
    if state == "installing":
        return "Magpie 正在准备授权环境"
    if state == "waiting":
        return "等待用户完成授权"
    return f"授权状态：{state}"


def _auth_response(payload: dict[str, Any]) -> dict[str, Any]:
    session_id = payload.get("id")
    state = payload.get("state")
    if not isinstance(session_id, str) or not session_id or not isinstance(state, str) or not state:
        return {"supported": False, "message": "Magpie 授权响应缺少会话信息"}
    result: dict[str, Any] = {"supported": True, "id": session_id}
    for source, target in (("agent", "agent_id"), ("url", "url"), ("code", "code"), ("instructions", "instructions"), ("state", "state")):
        value = payload.get(source)
        if isinstance(value, str) and value:
            result[target] = value
    for source, target in (("pasteCallback", "paste_callback"), ("pasteCode", "paste_code")):
        if isinstance(payload.get(source), bool):
            result[target] = payload[source]
    result["message"] = _auth_message(payload)
    return result


def _begin_signin(
    transport: httpx.BaseTransport | None,
    agent_id: str,
    site: str = "",
    user: str = "",
) -> dict[str, Any]:
    try:
        response = _request(
            transport,
            "POST",
            "/v1/magpie/admin/signin",
            admin=True,
            json_body={"Agent": agent_id, "Site": site, "User": user},
        )
        return _auth_response(_json(response))
    except HTTPException as exc:
        return {"supported": False, "agent_id": agent_id, "message": str(exc.detail)}


@router.post("/magpie/workbuddy/start")
def workbuddy_start(
    payload: dict[str, Any] | None = Body(None),
    transport: httpx.BaseTransport | None = Depends(get_transport),
) -> dict[str, Any]:
    body = payload or {}
    settings = config.get_raw_settings()
    if not str(settings.get("magpie_admin_key") or "").strip():
        return {"supported": False, "message": "未配置 Magpie 管理密钥，无法发起授权"}
    values = {}
    for key in ("agent_id", "site", "user"):
        value = body.get(key, "")
        if not isinstance(value, str):
            raise HTTPException(400, f"{key} 必须是字符串")
        values[key] = value.strip()
    agent_id = values["agent_id"] or str(settings.get("magpie_workbuddy_agent") or "").strip()
    if agent_id:
        return _begin_signin(transport, agent_id, values["site"], values["user"])
    try:
        providers = _admin_json(transport, "/providers")
        detected = _detect_workbuddy(providers)
        if not detected["detected"]:
            models = _json(_request(transport, "GET", "/v1/models"))
            detected = _workbuddy_from_models(models)
    except HTTPException as exc:
        return {"supported": False, "message": str(exc.detail)}
    if not detected["detected"]:
        return {"supported": False, "message": "未检测到 WorkBuddy provider，请先在 Magpie 安装并启用对应插件"}
    agent_id = str(detected.get("agent_id") or "")
    if detected.get("plugin"):
        result = {
            "supported": False,
            "message": "检测到 WorkBuddy 插件；当前 Magpie 管理 API 未开放插件授权，请在 Magpie 管理页面登录",
        }
        if agent_id:
            result["agent_id"] = agent_id
        return result
    if not agent_id:
        return {"supported": False, "message": "已检测到 WorkBuddy，但无法确定实际 provider id，请在设置中填写"}
    return _begin_signin(transport, agent_id, values["site"], values["user"])


_SESSION_PATTERN = r"^[A-Za-z0-9_-]{1,128}$"
_SIGNIN_NOT_FOUND = (404, "授权会话不存在或已过期，或当前 Magpie 版本不支持授权接口")


@router.get("/magpie/workbuddy/status/{session_id}")
def workbuddy_status(
    session_id: str = Path(..., pattern=_SESSION_PATTERN),
    transport: httpx.BaseTransport | None = Depends(get_transport),
) -> dict[str, Any]:
    response = _request(
        transport,
        "GET",
        f"/v1/magpie/admin/signin/{session_id}",
        admin=True,
        not_found=_SIGNIN_NOT_FOUND,
    )
    return _auth_response(_json(response))


@router.post("/magpie/workbuddy/callback/{session_id}")
def workbuddy_callback(
    payload: dict[str, Any],
    session_id: str = Path(..., pattern=_SESSION_PATTERN),
    transport: httpx.BaseTransport | None = Depends(get_transport),
) -> dict[str, Any]:
    url = payload.get("url")
    if not isinstance(url, str) or len(url) > 16384:
        raise HTTPException(400, "授权回调必须是 HTTP/HTTPS URL")
    try:
        parts = urlsplit(url)
    except ValueError as exc:
        raise HTTPException(400, "授权回调必须是 HTTP/HTTPS URL") from exc
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        raise HTTPException(400, "授权回调必须是 HTTP/HTTPS URL")
    _request(
        transport,
        "POST",
        f"/v1/magpie/admin/signin/{session_id}/callback",
        admin=True,
        json_body={"URL": url},
        not_found=_SIGNIN_NOT_FOUND,
    )
    return {"supported": True, "message": "授权回调已提交，请继续查询状态"}


@router.post("/magpie/workbuddy/cancel/{session_id}")
def workbuddy_cancel(
    session_id: str = Path(..., pattern=_SESSION_PATTERN),
    transport: httpx.BaseTransport | None = Depends(get_transport),
) -> dict[str, Any]:
    _request(
        transport,
        "POST",
        f"/v1/magpie/admin/signin/{session_id}/cancel",
        admin=True,
        not_found=_SIGNIN_NOT_FOUND,
    )
    return {"supported": True, "message": "取消请求已提交"}
