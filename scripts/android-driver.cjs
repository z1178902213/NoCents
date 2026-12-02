const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('../.tools/browser/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const executable = 'D:/Program Files/NetEase/MuMu/nx_main/adb.exe';
function adb(...args) {
  return execFileSync(executable, ['-s', '127.0.0.1:16384', ...args], { timeout: 20000 });
}
async function connect() {
  const pid = adb('shell', 'pidof', 'cn.jianzhang.app').toString().trim();
  if (!/^\d+$/.test(pid)) throw new Error('Start the Jianzhang Android app first');
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { noDefaults: true });
  const page = browser.contexts()[0]?.pages().find(p => p.url().startsWith('http://localhost'));
  if (!page) throw new Error('Jianzhang WebView not found');
  return { browser, page };
}
function screenshot(name) {
  fs.writeFileSync(path.join(root, 'artifacts/screenshots', name + '.png'), adb('exec-out', 'screencap', '-p'));
}
function dump() {
  try {
    adb('shell', 'uiautomator', 'dump', '/sdcard/jianzhang-window.xml');
  } catch (error) {
    // MuMu can report SIGBUS/SIGSEGV after successfully writing the XML.
    // Accept only these known wrapper exits with an explicit completed-dump message.
    if (![135, 139].includes(error.status) || !String(error.stdout).includes('UI hierchary dumped to:')) throw error;
  }
  adb('pull', '/sdcard/jianzhang-window.xml', path.join(root, 'artifacts/android-window.xml'));
}
module.exports = { adb, connect, screenshot, dump, root };
