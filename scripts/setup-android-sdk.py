"""Run inside WSL after installing the separate JDK and command-line tools."""
import os
from pathlib import Path
import subprocess
from urllib.parse import urlparse

sdk = Path('/opt/jianzhang-android')
env = os.environ.copy()
env['JAVA_HOME'] = '/opt/jianzhang-jdk'
env['PATH'] = '/opt/jianzhang-jdk/bin:' + env.get('PATH', '')
command = [str(sdk / 'cmdline-tools/latest/bin/sdkmanager'), '--sdk_root=' + str(sdk)]
proxy = urlparse(env.get('https_proxy') or env.get('HTTPS_PROXY') or '')
if proxy.hostname and proxy.port:
    command += ['--proxy=http', '--proxy_host=' + proxy.hostname, '--proxy_port=' + str(proxy.port)]
for name, args, answer in [
    ('licenses', ['--licenses'], 'y\n' * 100),
    ('packages', ['platforms;android-35', 'build-tools;34.0.0', 'build-tools;35.0.0', 'platform-tools'], None),
]:
    log = sdk / (name + '.log')
    with log.open('w') as output:
        result = subprocess.run(command + args, env=env, input=answer, text=True, stdout=output, stderr=subprocess.STDOUT)
    print(name, 'exit', result.returncode, flush=True)
    if result.returncode:
        print('\n'.join(log.read_text(errors='replace').splitlines()[-20:]))
        raise SystemExit(result.returncode)
print('Android SDK 35 is ready', flush=True)
