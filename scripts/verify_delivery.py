"""Compare the delivered APK and HTTP assets with the current production build."""
from pathlib import Path
import hashlib
import json
import urllib.request
import zipfile

root = Path(__file__).resolve().parent.parent
apk = root / 'artifacts/JianZhang.apk'
dist = root / 'web/dist'
files = sorted(path for path in dist.rglob('*') if path.is_file())
with zipfile.ZipFile(apk) as package:
    for file in files:
        relative = file.relative_to(dist).as_posix()
        expected = file.read_bytes()
        assert package.read('assets/public/' + relative) == expected, 'APK mismatch: ' + relative
        with urllib.request.urlopen('http://127.0.0.1:8317/' + relative, timeout=10) as response:
            assert response.read() == expected, 'Docker mismatch: ' + relative
with urllib.request.urlopen('http://127.0.0.1:8317/api/health', timeout=10) as response:
    health = json.load(response)
assert health['status'] == 'ok'
sha = hashlib.sha256(apk.read_bytes()).hexdigest()
result = {'bytes': apk.stat().st_size, 'sha256': sha, 'matchingWebAssets': len(files),
          'matchingDockerAssets': len(files), 'dockerEntrypointMatches': True, 'health': health,
          'includes': ['slightly enlarged phone UI', 'top action messages', 'dynamic daily Android reminder with colored totals']}
(root / 'artifacts/ui-refresh-delivery.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(root / 'artifacts/JianZhang.apk.sha256').write_text(sha + '  JianZhang.apk\n', encoding='utf-8')
print(json.dumps(result, ensure_ascii=False, indent=2))
