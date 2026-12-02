"""Optional Windows -> WSL bridge for an existing loopback-only Magpie.

Run only on the Windows WSL virtual adapter address, for example:
  python -I scripts/magpie-local-bridge.py --bind 172.25.96.1
The destination is fixed to this machine's Magpie, not an open HTTP proxy.
"""
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener


def make_handler(upstream: str):
    opener = build_opener(ProxyHandler({}))

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def proxy(self):
            path = self.path.split('?', 1)[0]
            if not (path.startswith('/v1/') or path in ('/v1', '/api/hello')):
                self.send_error(404)
                return
            length = int(self.headers.get('Content-Length', '0'))
            if length > 64 * 1024 * 1024:
                self.send_error(413)
                return
            body = self.rfile.read(length) if length else None
            headers = {name: self.headers[name] for name in ('Authorization', 'Content-Type', 'Accept') if name in self.headers}
            req = Request(upstream + self.path, data=body, headers=headers, method=self.command)
            try:
                response = opener.open(req, timeout=180)
            except HTTPError as error:
                response = error
            except (URLError, TimeoutError):
                self.send_error(502, 'Local Magpie is unavailable')
                return
            with response:
                result = response.read()
                self.send_response(response.status)
                self.send_header('Content-Type', response.headers.get('Content-Type', 'application/json'))
                self.send_header('Content-Length', str(len(result)))
                self.end_headers()
                self.wfile.write(result)

        do_GET = proxy
        do_POST = proxy
        do_PUT = proxy
        do_PATCH = proxy
        do_DELETE = proxy

    return Handler


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bind', required=True, help='Windows WSL virtual-adapter IP')
    parser.add_argument('--port', type=int, default=3426)
    parser.add_argument('--upstream', default='http://127.0.0.1:3425')
    args = parser.parse_args()
    if args.bind in ('0.0.0.0', '::'):
        parser.error('Bind a specific private virtual-adapter address, not all interfaces.')
    print(f'Magpie bridge ready on {args.bind}:{args.port}', flush=True)
    ThreadingHTTPServer((args.bind, args.port), make_handler(args.upstream.rstrip('/'))).serve_forever()
