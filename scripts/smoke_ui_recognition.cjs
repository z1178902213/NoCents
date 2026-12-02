const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const url = process.argv[2] || 'http://127.0.0.1:8317';
let browser, bookId;
async function api(route, method = 'GET', body) {
  const r = await fetch(url + '/api' + route, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.ok(r.ok, `${r.status}: ${await r.clone().text()}`);
  return r.json();
}
(async () => {
  const book = await api('/books', 'POST', { name: `图片界面验收-${Date.now()}`, currency: 'CNY' });
  bookId = book.id;
  await api(`/books/${bookId}/accounts`, 'POST', { name: '储蓄卡', type: 'bank', currency: 'CNY', opening_balance: '1000' });
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 412, height: 708 } });
  await page.goto(url);
  await page.locator('.book-switcher').click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(book.name) }).click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('.bottom-nav').getByRole('button', {name:'设置',exact:true}).click();
  await page.locator('.nav-add').click();
  const chooser = await chooserPromise;
  assert.equal(chooser.isMultiple(), true);
  await chooser.setFiles([path.join(root, 'artifacts/test-receipt.png'), path.join(root, 'web/public/demo/shoes.jpg')]);
  await page.getByRole('heading', { name: '确认识别结果', exact: true }).waitFor({ timeout: 240000 });
  assert.equal(await page.locator('.candidate-card').count(), 1);
  assert.equal(await page.locator('.candidate-amount').innerText(), '-¥500.00');
  assert.equal(await page.locator('.recognition-thumbnails img').count(), 2, 'Uploaded images must not be duplicated by local previews');
  assert.equal(await page.locator('.recognition-note').getAttribute('open'), null);
  for (const width of [390,360]) {
    await page.setViewportSize({width,height:width===390?844:800});
    await page.screenshot({path:path.join(root,`artifacts/screenshots/ui-refresh/recognition-${width}.png`)});
  }
  await page.locator('.candidate-main').click();
  await page.getByRole('dialog').getByRole('heading',{name:'编辑候选',exact:true}).waitFor();
  await page.getByRole('button',{name:'保存候选',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal((await api(`/books/${bookId}/records`)).length, 0, 'Recognition must not post without confirmation');
  await page.getByRole('button', { name: '提交 1 笔', exact: true }).click();
  await page.getByRole('heading', { name: '明细', exact: true }).waitFor();
  const records = await api(`/books/${bookId}/records`);
  assert.equal(records.length, 1);
  assert.equal(records[0].amount, '500.00');
  assert.equal(records[0].images.length, 2);
  assert.equal((await api(`/books/${bookId}/summary`)).expense, '500.00');
  fs.writeFileSync(path.join(root, 'artifacts/ui-recognition.json'), JSON.stringify({ selection: 'multiple', images: 2, candidates: 1, confirmedRecords: 1, amount: records[0].amount, tags: records[0].tags, category_id: records[0].category_id }, null, 2));
  console.log('PASS: click -> multi-select -> automatic real AI -> one card -> explicit submit -> one 500 CNY record.');
})().catch(async error => {
  console.error(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) { await page.screenshot({ path: path.join(root, 'artifacts/ui-recognition-failure.png'), fullPage: true }); console.error((await page.locator('body').innerText()).slice(-2500)); }
  process.exitCode = 1;
}).finally(async () => { if (bookId) await api(`/books/${bookId}`, 'DELETE'); await browser?.close(); });
