from server import config, ai
import httpx


def test_models_can_be_listed_before_selecting_model(client, provider):
    client.put('/api/settings', json={'ai_base_url': provider.url, 'ai_model': ''})
    response = client.get('/api/ai/models')
    assert response.status_code == 200, response.text
    assert response.json()['models'] == ['vision-mock']


def test_bundled_connection_is_server_owned(client, monkeypatch):
    monkeypatch.setenv('MAGPIE_INTERNAL_URL', 'http://magpie:3425')
    monkeypatch.setenv('MAGPIE_GATEWAY_KEY', 'private-gateway-key')
    monkeypatch.setenv('MAGPIE_WEB_URL', 'http://magpie:3430')
    monkeypatch.setenv('MAGPIE_WEB_KEY', 'private-web-key')
    result = client.put('/api/settings', json={'ai_provider':'magpie','magpie_url':'http://wrong.invalid', 'ai_api_key':'wrong'})
    assert result.status_code == 200
    public = result.json()
    assert public['magpie_bundled'] is True
    assert public['magpie_web_available'] is True
    assert public['magpie_network_available'] is True
    assert 'private-' not in result.text
    raw = config.get_raw_settings()
    assert raw['magpie_url'] == 'http://magpie:3425'
    assert raw['ai_api_key'] == 'private-gateway-key'
    client.put('/api/settings', json={'ai_provider':'direct','ai_api_key':'direct-key','ai_base_url':'http://direct.invalid'})
    assert config.get_raw_settings()['ai_api_key'] == 'direct-key'


def test_web_handoff_is_authenticated_one_use_and_proxies_without_key_leak(client, monkeypatch):
    from server import magpie_web
    from server.main import app
    monkeypatch.setenv('ACCESS_KEY', 'ledger-secret')
    monkeypatch.setenv('MAGPIE_WEB_URL', 'http://magpie:3430')
    monkeypatch.setenv('MAGPIE_WEB_KEY', 'private-web-key')
    monkeypatch.setattr(magpie_web, '_upstream_cookies', None)
    calls = []
    def upstream(req):
        calls.append(req)
        if req.url.params.get('k'):
            assert req.url.params['k'] == 'private-web-key'
            return httpx.Response(200, headers={'set-cookie': 'magpie_web_3430=upstream-only; Path=/'}, text='<head></head>')
        assert req.headers['cookie'] == 'magpie_web_3430=upstream-only'
        assert 'x-access-key' not in req.headers
        if req.url.path == '/':
            return httpx.Response(200, headers={'content-type':'text/html'}, text='<html><head></head><script src="app.js"></script></html>')
        return httpx.Response(200, json={'ok': True})
    app.dependency_overrides[magpie_web.get_web_transport] = lambda: httpx.MockTransport(upstream)
    try:
        assert client.get('/magpie/').status_code == 401
        assert client.post('/api/magpie/web-session').status_code == 401
        result = client.post('/api/magpie/web-session', headers={'X-Access-Key':'ledger-secret'})
        assert result.status_code == 200
        assert 'secret' not in result.text and 'private-web-key' not in result.text
        url = result.json()['url']
        launch = client.get(url, follow_redirects=False)
        # Android opens this from a different site. A direct HTTP redirect
        # would continue the cross-site navigation and omit the strict cookie.
        assert launch.status_code == 200
        assert 'location' not in launch.headers
        assert launch.headers['content-type'].startswith('text/html')
        assert 'location.replace("/magpie/?view=providers")' in launch.text
        assert 'href="/magpie/?view=providers"' in launch.text
        assert 'ticket=' not in launch.text and 'private-web-key' not in launch.text
        assert launch.headers['referrer-policy'] == 'no-referrer'
        assert launch.headers['cache-control'] == 'no-store'
        assert 'SameSite=strict' in launch.headers['set-cookie']
        assert 'Path=/magpie' in launch.headers['set-cookie']
        assert 'HttpOnly' in launch.headers['set-cookie']
        assert client.get(url).status_code == 401
        page = client.get('/magpie/')
        assert page.status_code == 200 and '/magpie' in page.text
        assert 'upstream-only' not in page.text and 'private-web-key' not in page.text
        assert client.get('/magpie/api/state').json() == {'ok': True}
        assert client.post('/magpie/api/save', headers={'origin':'http://evil.invalid'}).status_code == 403
    finally:
        app.dependency_overrides.pop(magpie_web.get_web_transport, None)


def test_network_entry_is_bound_to_one_authenticated_ticket(client, monkeypatch):
    monkeypatch.setenv('ACCESS_KEY', 'ledger-secret')
    monkeypatch.setenv('MAGPIE_WEB_URL', 'http://magpie:3430')
    headers = {'X-Access-Key': 'ledger-secret'}
    endpoint = '/api/magpie/web-session'
    assert client.post(endpoint + '?target=network').status_code == 401
    assert client.post(endpoint, params={'target': 'https://example.org'}, headers=headers).status_code == 422
    response = client.post(endpoint + '?target=network', headers=headers)
    assert response.status_code == 200
    url = response.json()['url']
    launch = client.get(url + '&target=providers', follow_redirects=False)
    assert launch.status_code == 200
    assert 'location.replace("/magpie/?view=settings&tab=network")' in launch.text
    assert 'href="/magpie/?view=settings&amp;tab=network"' in launch.text
    assert 'ticket=' not in launch.text and 'providers' not in launch.text
    assert 'SameSite=strict' in launch.headers['set-cookie']
    assert client.get(url).status_code == 401
