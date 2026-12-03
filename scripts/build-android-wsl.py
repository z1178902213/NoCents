"""Build the Android APK with the WSL-local, isolated Android toolchain."""
from pathlib import Path
import os
import re
import hashlib
import shutil
import subprocess
from urllib.parse import urlparse

root = Path(__file__).resolve().parent.parent
android = root / 'web/android'
sdk = Path(os.environ.get('ANDROID_HOME', '/opt/jianzhang-android'))
jdk = Path(os.environ.get('JAVA_HOME', '/opt/jianzhang-jdk'))
env = os.environ.copy()
env.update(JAVA_HOME=str(jdk), ANDROID_HOME=str(sdk), GRADLE_USER_HOME='/opt/jianzhang-gradle-cache')
env['PATH'] = str(jdk / 'bin') + ':' + env.get('PATH', '')
proxy = urlparse(env.get('https_proxy') or env.get('HTTPS_PROXY') or '')
if proxy.hostname and proxy.port:
    env['JAVA_TOOL_OPTIONS'] = env.get('JAVA_TOOL_OPTIONS', '') + f' -Dhttp.proxyHost={proxy.hostname} -Dhttp.proxyPort={proxy.port} -Dhttps.proxyHost={proxy.hostname} -Dhttps.proxyPort={proxy.port}'
(android / 'local.properties').write_text('sdk.dir=' + str(sdk) + '\n')
local_gradle = Path('/opt/jianzhang-gradle/gradle-8.11.1/bin/gradle')
command = [str(local_gradle)] if local_gradle.is_file() else ['bash', 'gradlew']
result = subprocess.run([*command, '--no-daemon', '--console=plain', '--max-workers=2', 'assembleDebug'], cwd=android, env=env)
if result.returncode:
    raise SystemExit(result.returncode)
output = root / 'artifacts'
output.mkdir(exist_ok=True)
version = re.search(r'versionName\s+"([^"]+)"', (android / 'app/build.gradle').read_text()).group(1)
package = output / f'JianZhang-{version}.apk'
shutil.copy2(android / 'app/build/outputs/apk/debug/app-debug.apk', package)
package.with_suffix('.apk.sha256').write_text(hashlib.sha256(package.read_bytes()).hexdigest() + '  ' + package.name + '\n')
print(f'APK copied to {package}', flush=True)
