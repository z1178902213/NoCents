const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {connect, adb, screenshot, root} = require('./android-driver.cjs');
let browser;
(async () => {
  const linked = await connect();
  browser = linked.browser;
  const page = linked.page;
  await page.getByRole('button', {name: '导出当前账本', exact: true}).click();
  await page.getByRole('button', {name: /Excel 工作簿/}).click();
  // Wait for the real Android system share activity before pressing Back.
  let opened = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    const activities = adb('shell', 'dumpsys', 'activity', 'activities').toString();
    if (/(?:mResumedActivity:|topResumedActivity=).*(ChooserActivity|ResolverActivity)/.test(activities)) {
      opened = true;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(opened, 'System share activity opened');
  screenshot('android-export-share');
  adb('shell', 'input', 'keyevent', '4');
  await page.getByText('文件已保存到文档目录的“简账”文件夹。', {exact: true}).waitFor();
  assert.equal(await page.getByText('Share canceled', {exact: true}).count(), 0);
  screenshot('android-export-saved');
  const session = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/android-session.json'), 'utf8'));
  const files = adb('shell', 'ls', '/sdcard/Documents/简账').toString().split(/\r?\n/);
  const filename = files.find(name => name.startsWith(session.name + '-') && name.endsWith('.xlsx'));
  assert.ok(filename);
  adb('pull', '/sdcard/Documents/简账/' + filename, path.join(root, 'artifacts/android-export.xlsx'));
  fs.writeFileSync(path.join(root, 'artifacts/android-export.json'), JSON.stringify({systemShareOpened: true, cancelledShareKeptSavedFile: true, deviceFile: '/sdcard/Documents/简账/' + filename}, null, 2));
  console.log('PASS: Android saved XLSX, opened system share, cancellation reported saved file and exported file was pulled.');
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {await browser?.close();});
