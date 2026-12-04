"""The container must never remain up with only one of its two services."""
import signal
from unittest.mock import Mock
from urllib.error import HTTPError, URLError

import pytest

from runtime.supervisor import Supervisor, service_environments
from runtime import healthcheck


def test_child_exit_stops_other_service_and_requests_container_restart():
    other = Mock(pid=202, returncode=None)
    supervisor = Supervisor(shutdown_timeout=0)
    supervisor.children = {101: Mock(pid=101, returncode=None), 202: other}
    supervisor.stop_group = Mock()
    supervisor.record_exit(101, 0)
    assert supervisor.exit_code == 1
    assert supervisor.stopping
    supervisor.stop_group.assert_called_once_with(202, signal.SIGTERM)


def test_requested_stop_signals_both_services_without_restart_error():
    supervisor = Supervisor()
    supervisor.children = {101: Mock(pid=101), 202: Mock(pid=202)}
    supervisor.stop_group = Mock()
    supervisor.request_stop(signal.SIGTERM)
    assert supervisor.exit_code == 0
    assert supervisor.stopping
    assert supervisor.stop_group.call_count == 2


def test_shutdown_deadline_kills_remaining_process_groups(monkeypatch):
    # The supervisor runs on Linux; provide its signal number to Windows unit runs.
    monkeypatch.setattr(signal, 'SIGKILL', 9, raising=False)
    supervisor = Supervisor(shutdown_timeout=0)
    supervisor.children = {101: Mock(pid=101)}
    supervisor.stop_group = Mock()
    supervisor.request_stop(signal.SIGTERM)
    supervisor.enforce_deadline()
    supervisor.stop_group.assert_any_call(101, signal.SIGKILL)


def test_reaped_plugin_child_does_not_stop_main_services():
    supervisor = Supervisor()
    supervisor.children = {101: Mock(pid=101), 202: Mock(pid=202)}
    supervisor.record_exit(303, 0)
    assert not supervisor.stopping
    assert len(supervisor.children) == 2


def test_ledger_data_directory_cannot_override_magpie_login_directory():
    original = {'DATA_DIR':'/data', 'ACCESS_KEY':'ledger-only',
                'MAGPIE_WEB_URL':'http://127.0.0.1:3430',
                'HOME':'/config/home', 'XDG_CONFIG_HOME':'/config', 'MAGPIE_WEB_KEY':'web-secret'}
    magpie, ledger = service_environments(original)
    assert 'DATA_DIR' not in magpie
    assert 'ACCESS_KEY' not in magpie
    assert 'MAGPIE_WEB_URL' not in magpie
    assert magpie['HOME'] == '/config/home' and magpie['XDG_CONFIG_HOME'] == '/config'
    assert magpie['MAGPIE_WEB_KEY'] == 'web-secret'
    assert ledger['DATA_DIR'] == '/data' and ledger['HOME'] == '/data'
    assert original['HOME'] == '/config/home'


def test_health_requires_gateway_and_web_even_when_ledger_is_up(monkeypatch):
    ledger = Mock(status=200)
    ledger.__enter__ = Mock(return_value=ledger)
    ledger.__exit__ = Mock(return_value=False)
    opener = Mock()
    opener.open.side_effect = [ledger, URLError('gateway stopped')]
    monkeypatch.setattr(healthcheck, 'build_opener', lambda _: opener)
    assert healthcheck.main() == 1


def test_health_accepts_protected_magpie_but_not_protected_ledger_health(monkeypatch):
    opener = Mock()
    opener.open.side_effect = HTTPError('http://127.0.0.1:8080/api/health', 401, 'unauthorized', {}, None)
    monkeypatch.setattr(healthcheck, 'build_opener', lambda _: opener)
    assert healthcheck.main() == 1


def test_health_checks_all_three_endpoints(monkeypatch):
    ledger = Mock(status=200)
    ledger.__enter__ = Mock(return_value=ledger)
    ledger.__exit__ = Mock(return_value=False)
    opener = Mock()
    opener.open.side_effect = [ledger,
        HTTPError('http://127.0.0.1:3425/api/hello', 401, 'unauthorized', {}, None),
        HTTPError('http://127.0.0.1:3430/api/hello', 401, 'unauthorized', {}, None)]
    monkeypatch.setattr(healthcheck, 'build_opener', lambda _: opener)
    assert healthcheck.main() == 0
    assert opener.open.call_count == 3
