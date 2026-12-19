"""Authenticated same-origin access to the bundled Magpie configuration UI."""
from __future__ import annotations

import hashlib
import html
import hmac
import json
import os
import secrets
import time
from typing import Literal
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, Response, StreamingResponse

router = APIRouter()
_secret = secrets.token_bytes(32)
WebTarget = Literal['providers', 'network']
_tickets: dict[str, tuple[float, WebTarget]] = {}
_upstream_cookies: tuple[str, str, str] | None = None
COOKIE = 'jianzhang_magpie_session'

def get_web_transport():
    return None


def _base() -> str:
    value = os.environ.get('MAGPIE_WEB_URL', '').rstrip('/')
    if not value:
        raise HTTPException(503, '当前部署未启用 Magpie 配置网页')
    return value


def _session() -> str:
    expires = str(int(time.time()) + 8 * 3600)
    nonce = secrets.token_urlsafe(16)
    message = expires + '.' + nonce
    return message + '.' + hmac.new(_secret, message.encode(), hashlib.sha256).hexdigest()


def _authorized(request: Request) -> bool:
    token = request.cookies.get(COOKIE, '')
    try:
        expires, nonce, signature = token.split('.')
        expected = hmac.new(_secret, (expires + '.' + nonce).encode(), hashlib.sha256).hexdigest()
        return int(expires) > time.time() and hmac.compare_digest(signature, expected)
    except (ValueError, TypeError):
        return False


@router.post('/api/magpie/web-session')
def web_session(target: WebTarget = 'providers'):
    _base()
    now = time.time()
    for ticket, (expiry, _) in list(_tickets.items()):
        if expiry <= now:
            _tickets.pop(ticket, None)
    ticket = secrets.token_urlsafe(32)
    _tickets[ticket] = (now + 60, target)
    return {'url': '/magpie/launch?' + urlencode({'ticket': ticket})}


@router.get('/magpie/launch')
def launch(request: Request, ticket: str = ''):
    entry = _tickets.pop(ticket, None)
    if not entry or entry[0] <= time.time():
        raise HTTPException(401, '入口已过期，请返回智账「我的 → AI 图片识别」重新打开')
    if entry[1] == 'network':
        destination, label = '/magpie/?view=settings&tab=network', '网络代理'
    else:
        destination, label = '/magpie/?view=providers', '供应商'
    # A 303 from the external app continues a cross-site navigation, which
    # omits SameSite=Strict cookies. Commit a same-site document first.
    nonce = secrets.token_urlsafe(18)
    response = HTMLResponse(f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>智账 · Magpie</title></head><body>
<a href="{html.escape(destination)}">打开 Magpie {label}</a>
<script nonce="{nonce}">location.replace({json.dumps(destination)})</script>
</body></html>""")
    response.headers['Content-Security-Policy'] = (
        f"default-src 'none'; script-src 'nonce-{nonce}'; base-uri 'none'; frame-ancestors 'none'"
    )
    response.set_cookie(COOKIE, _session(), max_age=8 * 3600, httponly=True,
                        secure=request.url.scheme == 'https', samesite='strict', path='/magpie')
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Referrer-Policy'] = 'no-referrer'
    return response


# Magpie's assets are relative; its native bridge calls absolute /api/ URLs.
# Map only same-origin requests so vendor OAuth and model endpoints keep their URLs.
_BRIDGE = b'''<script>(function(){
function mapped(input){try{var u=new URL(input,location.href);if(u.origin===location.origin&&u.pathname.startsWith('/api/')){u.pathname='/magpie'+u.pathname;return u.href;}}catch(e){}return input;}
var original=window.fetch;window.fetch=function(input,init){return original.call(this,input instanceof Request?new Request(mapped(input.url),input):mapped(input),init);};
var open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url){var args=Array.from(arguments);args[1]=mapped(url);return open.apply(this,args);};
if(window.EventSource){var Source=window.EventSource;window.EventSource=function(url,options){return new Source(mapped(url),options);};window.EventSource.prototype=Source.prototype;}
})();</script>'''


@router.api_route('/magpie/{path:path}', methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])
async def proxy(request: Request, path: str, transport=Depends(get_web_transport)):
    global _upstream_cookies
    if not _authorized(request):
        return Response('网页会话不可用。请允许本站使用 Cookie，再回到智账「我的 → AI 图片识别」重新打开相应设置。', status_code=401,
                        media_type='text/plain', headers={'Cache-Control': 'no-store'})
    if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
        origin = request.headers.get('origin')
        if origin and origin != str(request.base_url).rstrip('/'):
            raise HTTPException(403, '配置请求来源无效')
    base = _base()
    if '..' in path.split('/') or path.startswith('/'):
        raise HTTPException(400, '配置路径无效')
    key = os.environ.get('MAGPIE_WEB_KEY', '')
    client = httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(60, read=300), follow_redirects=False, trust_env=False)
    try:
        if key:
            if not _upstream_cookies or _upstream_cookies[:2] != (base, key):
                await client.get(base + '/', params={'k': key}, follow_redirects=True)
                cookies = '; '.join(f'{k}={v}' for k, v in client.cookies.items())
                if not cookies:
                    raise HTTPException(502, 'Magpie 网页登录失败')
                _upstream_cookies = (base, key, cookies)
            cookie = _upstream_cookies[2]
        else:
            cookie = ''
        headers = {'accept-encoding': 'identity'}
        for name in ['content-type', 'accept', 'last-event-id', 'range']:
            if name in request.headers:
                headers[name] = request.headers[name]
        if cookie:
            headers['cookie'] = cookie
        # Upstream's CSRF check sees its own origin, after our origin check above.
        headers['origin'] = base
        upstream = await client.send(client.build_request(request.method, base + '/' + path,
                                     params=request.query_params, headers=headers, content=await request.body()), stream=True)
        response_headers = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}
        for name in ['content-type', 'content-disposition', 'content-range', 'accept-ranges']:
            if name in upstream.headers:
                response_headers[name] = upstream.headers[name]
        if upstream.status_code == 401:
            _upstream_cookies = None
        if 'location' in upstream.headers:
            location = upstream.headers['location']
            if location.startswith(base):
                location = '/magpie/' + location[len(base):].lstrip('/')
            elif location.startswith('/') and not location.startswith('//'):
                location = '/magpie' + location
            response_headers['location'] = location
        if 'text/event-stream' not in upstream.headers.get('content-type', ''):
            data = await upstream.aread()
            if 'text/html' in upstream.headers.get('content-type', ''):
                data = data.replace(b'<head>', b'<head>' + _BRIDGE, 1)
            if 'javascript' in upstream.headers.get('content-type', '') or 'text/css' in upstream.headers.get('content-type', ''):
                # Official Web assets construct icon/link URLs as well as fetch URLs.
                # Keep those inside the protected mount too, without touching remote origins.
                for quote in (b'"', b"'", b'`', b'('):
                    data = data.replace(quote + b'/api/', quote + b'/magpie/api/')
            await upstream.aclose(); await client.aclose()
            return Response(data, status_code=upstream.status_code, headers=response_headers)
        async def stream():
            try:
                async for chunk in upstream.aiter_raw():
                    yield chunk
            finally:
                await upstream.aclose()
                await client.aclose()
        return StreamingResponse(stream(), status_code=upstream.status_code, headers=response_headers)
    except (httpx.HTTPError, HTTPException) as error:
        await client.aclose()
        if isinstance(error, HTTPException):
            raise
        raise HTTPException(503, 'Magpie 配置网页暂不可用，请稍后重试') from None
