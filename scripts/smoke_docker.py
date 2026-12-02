"""Check that this project's container restart preserves records and attachments."""
from pathlib import Path
import subprocess
import time
import uuid

import httpx

root = Path(__file__).resolve().parent.parent
with httpx.Client(base_url='http://127.0.0.1:8317/api', trust_env=False, timeout=20) as client:
    def call(method, path, **kwargs):
        response = client.request(method, path, **kwargs)
        response.raise_for_status()
        return response.json()
    book = call('POST', '/books', json={'name': '重启验收-' + uuid.uuid4().hex[:6], 'currency': 'CNY'})
    prefix = '/books/' + book['id']
    try:
        image = (root / 'artifacts/test-receipt.png').read_bytes()
        images = call('POST', prefix + '/uploads', files=[('files', ('test.png', image, 'image/png'))])['images']
        record = call('POST', prefix + '/records', json={'type': 'expense', 'title': '重启测试记录', 'amount': '19.90', 'date': '2026-12-02', 'currency': 'CNY', 'images': images})
        subprocess.run(['wsl.exe', '-d', 'Ubuntu', '-u', 'root', '--', 'docker', 'compose', '-f', '/mnt/d/Projects/AI_Account/compose.yaml', 'restart', 'jianzhang'], check=True, timeout=45)
        for _ in range(60):
            try:
                if client.get('/health').is_success:
                    break
            except httpx.HTTPError:
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError('Container did not recover after restart')
        after = call('GET', prefix + '/records')
        assert len(after) == 1 and after[0]['id'] == record['id'] and after[0]['amount'] == '19.90'
        result = client.get(images[0].removeprefix('/api'))
        result.raise_for_status()
        assert result.content == image
        print('PASS: Docker restart preserved record, exact amount and image bytes.')
    finally:
        call('DELETE', prefix)
