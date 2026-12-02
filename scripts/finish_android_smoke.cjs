const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {connect, adb, screenshot, root} = require('./android-driver.cjs');
let browser;
(async () => {
  const session = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/android-session.json'), 'utf8'));
  assert.ok(session.name.startsWith('安卓验收-'));
  const base = 'http://127.0.0.1:8317/api';
  const books = await (await fetch(base + '/books')).json();
  assert.equal(books.find(book => book.id === session.id)?.name, session.name);
  const records = await (await fetch(`${base}/books/${session.id}/records`)).json();
  assert.equal(records.length, 1);
  assert.equal(records[0].amount, '500.00');
  assert.equal(records[0].images.length, 4, 'Second share added two images to the same record');
  const response = await fetch(`${base}/books/${session.id}`, {method: 'DELETE'});
  assert.ok(response.ok);
  const remaining = await (await fetch(base + '/books')).json();
  assert.ok(!remaining.some(book => book.id === session.id));
  const linked = await connect();
  browser = linked.browser;
  const page = linked.page;
  await page.reload();
  await page.getByRole('button', {name: '首页', exact: true}).waitFor();
  screenshot('android-ready');
  // Restore only the emulator display settings changed for this session.
  adb('shell', 'wm', 'density', 'reset');
  adb('shell', 'wm', 'user-rotation', 'free');
  const health = await (await fetch(base + '/health')).json();
  fs.writeFileSync(path.join(root, 'artifacts/final-state.json'), JSON.stringify({
    health, androidTestBookRemoved: true, otherBooksPreserved: remaining.length,
    attachedImages: 4, expenseBeforeCleanup: '500.00',
    emulatorDensityRestored: true, emulatorRotationRestored: true
  }, null, 2));
  console.log('PASS: repeated sharing kept one record with four images; test book removed; app ready; emulator display settings restored.');
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {await browser?.close();});
