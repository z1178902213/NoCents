"""Verify an official Gradle archive and extract it to a separate WSL tools folder."""
import hashlib
from pathlib import Path
import re
import sys
import zipfile

archive = Path(sys.argv[1])
checksum = Path(sys.argv[2]).read_text().strip().split()[0]
if not re.fullmatch(r'[a-fA-F0-9]{64}', checksum):
    raise SystemExit('Invalid official checksum')
actual = hashlib.file_digest(archive.open('rb'), 'sha256').hexdigest()
if actual.lower() != checksum.lower():
    raise SystemExit('Gradle checksum mismatch')
target = Path('/opt/jianzhang-gradle')
if target.exists():
    raise SystemExit('Extraction target exists; inspect it before replacing')
target.mkdir()
with zipfile.ZipFile(archive) as bundle:
    for entry in bundle.infolist():
        destination = (target / entry.filename).resolve()
        destination.relative_to(target)
        if entry.is_dir():
            destination.mkdir(parents=True, exist_ok=True)
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(bundle.read(entry))
            mode = entry.external_attr >> 16
            if mode & 0o111:
                destination.chmod(0o755)
print('SHA256 verified:', actual)
print('Gradle installed in', target)
