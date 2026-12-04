"""PID 1 for the single-container JianZhang + Magpie deployment.

Keep service identities compatible with existing bind mounts: the ledger runs
as uid 1000 and Magpie as uid 65532. If either service dies, terminate the other
and let Docker's restart policy recover the complete application.
"""
from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path


class Supervisor:
    def __init__(self, shutdown_timeout: float = 15):
        self.children: dict[int, subprocess.Popen] = {}
        self.stopping = False
        self.exit_code = 0
        self.shutdown_timeout = shutdown_timeout
        self.deadline = float('inf')

    @staticmethod
    def stop_group(pid: int, sig: int):
        try:
            os.killpg(pid, sig)
        except ProcessLookupError:
            pass

    def request_stop(self, sig: int, frame=None):
        if self.stopping:
            return
        self.stopping = True
        self.deadline = time.monotonic() + self.shutdown_timeout
        for pid in self.children:
            self.stop_group(pid, sig)

    def record_exit(self, pid: int, code: int):
        process = self.children.pop(pid, None)
        if process is None:  # Reap adopted plugin/CLI children too.
            return
        process.returncode = code
        if not self.stopping:
            print(f'[runtime] service {pid} exited ({code}); stopping container', flush=True)
            self.exit_code = 1
            self.request_stop(signal.SIGTERM)

    def enforce_deadline(self):
        if self.stopping and time.monotonic() >= self.deadline:
            for pid in self.children:
                self.stop_group(pid, signal.SIGKILL)

    def run(self, services):
        signal.signal(signal.SIGTERM, self.request_stop)
        signal.signal(signal.SIGINT, self.request_stop)
        try:
            for command, uid, gid, env in services:
                if self.stopping:
                    break
                process = subprocess.Popen(command, user=uid, group=gid,
                                           extra_groups=[], start_new_session=True, env=env)
                self.children[process.pid] = process
                if self.stopping:
                    self.stop_group(process.pid, signal.SIGTERM)
            while self.children:
                try:
                    pid, status = os.waitpid(-1, os.WNOHANG)
                except ChildProcessError:
                    self.children.clear()
                    self.exit_code = 1
                    break
                if pid:
                    self.record_exit(pid, os.waitstatus_to_exitcode(status))
                    continue
                self.enforce_deadline()
                time.sleep(0.1)
        except OSError as error:
            print(f'[runtime] cannot start service: {error}', file=sys.stderr, flush=True)
            self.exit_code = 1
            self.request_stop(signal.SIGTERM)
            for process in list(self.children.values()):
                try:
                    process.wait(timeout=self.shutdown_timeout)
                except subprocess.TimeoutExpired:
                    self.stop_group(process.pid, signal.SIGKILL)
                    process.wait()
        return self.exit_code


def prepare_directory(path: Path, uid: int, gid: int):
    path.mkdir(parents=True, exist_ok=True)
    # Never recursively change ownership on existing user data.
    if path.stat().st_uid == 0:
        os.chown(path, uid, gid)


def service_environments(environ):
    magpie = dict(environ)
    # Keep ledger-only paths and its access key out of Magpie and its plugins.
    for name in ['DATA_DIR', 'WEB_DIST', 'ACCESS_KEY', 'MAGPIE_INTERNAL_URL', 'MAGPIE_WEB_URL']:
        magpie.pop(name, None)
    ledger = dict(environ, HOME=environ.get('DATA_DIR', '/data'))
    return magpie, ledger


def main():
    if os.getuid() != 0:
        print('[runtime] start PID 1 as root; child services drop to their data-directory owners', file=sys.stderr)
        return 1
    prepare_directory(Path(os.environ.get('DATA_DIR', '/data')), 1000, 1000)
    for directory in ['/config', '/config/home', '/config/cache', '/config/data', '/config/state']:
        prepare_directory(Path(directory), 65532, 65532)
    magpie_env, ledger_env = service_environments(os.environ)
    return Supervisor().run([
        (['/magpie', 'web', '--addr', '0.0.0.0:3430', '--no-open'], 65532, 65532, magpie_env),
        ([sys.executable, '-m', 'uvicorn', 'server.main:app', '--host', '0.0.0.0', '--port', '8080'], 1000, 1000, ledger_env),
    ])


if __name__ == '__main__':
    raise SystemExit(main())
