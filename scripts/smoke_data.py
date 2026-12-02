"""Exercise backup/restore and local-only legacy preview in a disposable server."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import zipfile

import httpx

root = Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory(prefix='jianzhang-data-check-') as temporary:
    env = {**os.environ, 'DATA_DIR': temporary, 'ACCESS_KEY': '', 'WEB_DIST': ''}
    log_path = root / 'artifacts/data-server.log'
    log = log_path.open('w', encoding='utf-8')
    process = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'server.main:app', '--app-dir', str(root), '--host', '127.0.0.1', '--port', '8320'], env=env, stdout=log, stderr=log)
    try:
        with httpx.Client(base_url='http://127.0.0.1:8320/api', trust_env=False, timeout=30) as client:
            for _ in range(100):
                try:
                    if client.get('/health').is_success:
                        break
                except httpx.ConnectError:
                    pass
                if process.poll() is not None:
                    raise RuntimeError(log_path.read_text(encoding='utf-8', errors='replace')[-2000:])
                time.sleep(0.1)
            else:
                raise RuntimeError('Disposable server did not become ready')
            def call(method, route, **kwargs):
                result = client.request(method, route, **kwargs)
                result.raise_for_status()
                return result.json()
            book = call('POST', '/books', json={'name': '备份验收', 'currency': 'CNY'})
            prefix = '/books/' + book['id']
            receipt = (root / 'artifacts/test-receipt.png').read_bytes()
            uploaded = call('POST', prefix + '/uploads', files=[('files', ('test.png', receipt, 'image/png'))])
            record = call('POST', prefix + '/records', json={'type': 'expense', 'title': '虚构测试', 'amount': '15.20', 'currency': 'CNY', 'date': '2026-12-02', 'tags': ['日常'], 'images': uploaded['images']})
            backup = client.get('/backup')
            backup.raise_for_status()
            with zipfile.ZipFile(io.BytesIO(backup.content)) as archive:
                assert 'account.db' in archive.namelist()
                assert any(x.startswith('images/') for x in archive.namelist())
            call('DELETE', prefix)
            assert call('GET', '/books') == []
            call('POST', '/backup/restore', files={'file': ('test.zip', backup.content, 'application/zip')})
            restored = call('GET', prefix + '/records')
            assert len(restored) == 1 and restored[0]['id'] == record['id']
            image_url = uploaded['images'][0]
            response = client.get(image_url if not image_url.startswith('/api/') else image_url[4:])
            response.raise_for_status()
            assert response.content == receipt
            report = {'backup_restore': 'passed', 'restored_attachments': 1}
            original = root / '我的记账.xlsx'
            if original.exists():
                # This process only sends the workbook to its own localhost server.
                # It never calls recognition or configures an AI provider.
                content = original.read_bytes()
                preview = call('POST', prefix + '/imports/preview', files={'file': (original.name, content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')})
                results = []
                for sheet in preview['sheets']:
                    result = preview if sheet == preview['sheet'] else call('POST', prefix + '/imports/preview', files={'file': (original.name, content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}, data={'sheet': sheet})
                    results.append({'sheet': sheet, 'rows': len(result['rows']), 'warning_count': len(result['warnings']), 'error_count': len(result['errors']), 'error_types': list({item['error'] for item in result['errors']})})
                report['local_excel_preview'] = results
                assert len(call('GET', prefix + '/records')) == 1, 'Preview must not post records'
            (root / 'artifacts/data-smoke.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
            print(json.dumps(report, ensure_ascii=False))
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        log.close()
