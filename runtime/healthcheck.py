"""A healthy container needs the ledger, gateway, and configuration Web UI."""
from urllib.error import HTTPError
from urllib.request import ProxyHandler, build_opener


def main():
    opener = build_opener(ProxyHandler({}))
    for url in ['http://127.0.0.1:8080/api/health',
                'http://127.0.0.1:3425/api/hello',
                'http://127.0.0.1:3430/api/hello']:
        try:
            with opener.open(url, timeout=2) as response:
                if response.status != 200:
                    return 1
        except HTTPError as error:
            if error.code != 401 or ':8080/' in url:
                return 1
        except OSError:
            return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
