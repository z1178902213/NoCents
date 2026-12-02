const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const url = process.argv[2] || 'http://127.0.0.1:5173';
const api = process.argv[3] || 'http://127.0.0.1:8317/api';
let browser, bookId;
const errors = [];
async function json(route, options) {
  const response = await fetch(api + route, options);
  assert.ok(response.ok, `${response.status} ${route}: ${await response.clone().text()}`);
  return response.status === 204 ? null : response.json();
}
(async () => {
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '账本管理', exact: true }).click();
  await page.getByRole('button', { name: '新建账本', exact: true }).first().click();
  const name = `浏览器验收-${Date.now()}`;
  await page.getByLabel('账本名称').fill(name);
  await page.getByRole('button', { name: '创建账本', exact: true }).click();
  await page.getByText(name, { exact: true }).waitFor();
  bookId = (await json('/books')).find(x => x.name === name).id;
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '首页', exact: true }).click();
  await page.getByRole('button', { name: '更多记账方式' }).click();
  await page.getByRole('button', { name: /^手工记账/ }).click();
  await page.getByLabel('名称', { exact: true }).fill('浏览器测试咖啡');
  await page.getByLabel(/^金额/).fill('12.34');
  await page.getByRole('button', { name: '保存记录', exact: true }).click();
  await page.getByText('浏览器测试咖啡', { exact: true }).waitFor();
  let records = await json(`/books/${bookId}/records`);
  assert.equal(records.length, 1);
  assert.equal(records[0].amount, '12.34');
  await page.getByText('浏览器测试咖啡', { exact: true }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel(/^金额/).fill('10.50');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  records = await json(`/books/${bookId}/records`);
  assert.equal(records[0].amount, '10.50');
  await page.getByRole('button', { name: '退款', exact: true }).click();
  await page.getByLabel(/^金额/).fill('2.50');
  await page.getByRole('button', { name: '保存记录', exact: true }).click();
  await page.getByText('退款 · 浏览器测试咖啡', { exact: true }).waitFor();
  const summary = await json(`/books/${bookId}/summary`);
  assert.equal(summary.expense, '8.00');
  const post = (route, body) => json(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const split = await post(`/books/${bookId}/records`, { type: 'expense', title: '商品拆分改价测试', amount: '500.00', currency: 'CNY', date: '2026-12-02', items: [{ title: '运动鞋', amount: '500.00' }] });
  await page.reload();
  await page.getByText('商品拆分改价测试', { exact: true }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel(/^金额/).fill('450.00');
  await page.getByText('金额已修改，商品拆分已取消', { exact: true }).waitFor();
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  records = await json(`/books/${bookId}/records`);
  assert.equal(records.find(x => x.id === split.id).amount, '450.00');
  assert.deepEqual(records.find(x => x.id === split.id).items, []);
  const accountA = await post(`/books/${bookId}/accounts`, { name: '测试账户甲', type: 'bank', currency: 'CNY', opening_balance: '1000' });
  const accountB = await post(`/books/${bookId}/accounts`, { name: '测试账户乙', type: 'bank', currency: 'CNY', opening_balance: '0' });
  const transfer = await post(`/books/${bookId}/records`, { type: 'transfer', title: '切换类型测试', amount: '20', currency: 'CNY', date: '2026-12-02', account_id: accountA.id, to_account_id: accountB.id, to_amount: '20' });
  await page.reload();
  await page.getByText('切换类型测试', { exact: true }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '支出', exact: true }).click();
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  records = await json(`/books/${bookId}/records`);
  const changed = records.find(x => x.id === transfer.id);
  assert.equal(changed.type, 'expense');
  assert.equal(changed.to_account_id, null);
  assert.equal(changed.to_amount, null);
  await page.reload();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '主题色', exact: true }).click();
  const themeResults = [];
  for (const color of ['浅蓝', '浅黄', '浅绿', '黄', '红', '绿', '紫', '黑', '白']) {
    await page.getByRole('button', { name: color, exact: true }).click();
    const state = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, background: getComputedStyle(document.querySelector('.app-shell')).backgroundColor, width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
    assert.equal(state.background, 'rgb(244, 245, 247)');
    assert.equal(state.width, state.scrollWidth);
    themeResults.push(state);
  }
  fs.writeFileSync(path.join(root, 'artifacts/browser-smoke.json'), JSON.stringify({ errors, bookCreated: true, created: '12.34', edited: '10.50', refund: '2.50', netExpense: summary.expense, themes: themeResults }, null, 2));
  assert.deepEqual(errors, []);
  console.log('Browser flow passed: create book, record, edit, refund, nine light themes.');
})().catch(async error => {
  console.error(error);
  if (browser) {
    const page = browser.contexts()[0]?.pages()[0];
    if (page) { await page.screenshot({ path: path.join(root, 'artifacts/browser-failure.png') }); console.error((await page.locator('body').innerText()).slice(-4000)); }
  }
  process.exitCode = 1;
}).finally(async () => {
  if (bookId) await json(`/books/${bookId}`, { method: 'DELETE' });
  await browser?.close();
});
