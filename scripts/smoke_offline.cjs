const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const url = process.argv[2] || 'http://127.0.0.1:8317';
let browser, book;
(async () => {
  const response = await fetch(url + '/api/books', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `断线验收-${Date.now()}`, currency: 'CNY' }) });
  assert.ok(response.ok);
  book = await response.json();
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  await page.goto(url);
  await page.locator('.book-switcher').click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(book.name) }).click();
  await page.route('**/api/books/*/recognize', route => route.abort('connectionfailed'));
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '记一笔', exact: true }).click();
  await (await choosing).setFiles([path.join(root, 'artifacts/test-receipt.png'), path.join(root, 'web/public/demo/shoes.jpg')]);
  await page.getByRole('heading', { name: '识别未完成', exact: true }).waitFor();
  assert.equal(await page.locator('.recognition-thumbnails img').count(), 2);
  await page.reload();
  await page.getByRole('button', { name: /图片已保存/ }).click();
  await page.getByRole('heading', { name: '识别未完成', exact: true }).waitFor();
  assert.equal(await page.locator('.recognition-thumbnails img').count(), 2);
  await page.getByRole('button', { name: '重试', exact: true }).waitFor();
  assert.equal((await (await fetch(url + `/api/books/${book.id}/records`)).json()).length, 0);
  console.log('PASS: failed upload keeps both images after reload, offers retry, and creates no record.');
})().catch(async error => {
  console.error(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) { await page.screenshot({ path: path.join(root, 'artifacts/offline-failure.png'), fullPage: true }); console.error((await page.locator('body').innerText()).slice(-2000)); }
  process.exitCode = 1;
}).finally(async () => { if (book) await fetch(url + `/api/books/${book.id}`, { method: 'DELETE' }); await browser?.close(); });
