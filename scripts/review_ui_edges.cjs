const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const session = JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
const out = path.join(root,'artifacts/screenshots/ui-refresh');
const prefs = {selectedBookId:session.id,serverUrl:'',accessKey:'',theme:'mist-blue',demoMode:false};
(async()=>{
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'});
  await page.addInitScript(p=>localStorage.setItem('jianzhang:preferences:v1',JSON.stringify(p)),prefs);
  await page.route(`**/api/books/${session.id}/records`,async route=>{
   const response = await route.fetch(); const rows = await response.json();
   rows[0] = {...rows[0],amount:'123456789.12',title:'小屏长金额与很长名称的布局验收记录'};
   const expense = rows.find(r=>r.type==='expense');
   rows.push({...expense,id:'visual-refund-fixture',type:'refund',amount:'100',title:'退款视觉验收',images:[]});
   for (let i=0;i<2;i++) rows.push({...expense,id:`visual-extra-${i}`,type:'expense',amount:'13',title:'额外消费',images:[]});
   await route.fulfill({response,json:rows});
  });
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.record-row').first().waitFor();
  for (const width of [320,360,390]) {
   await page.setViewportSize({width,height:800});
   await page.screenshot({path:path.join(out,`edge-${width}.png`)});
   const boxes = await page.locator('.record-row.has-long-amount').first().evaluate(row=>{const r=row.getBoundingClientRect(),a=row.querySelector('.record-amount').getBoundingClientRect(),t=row.querySelector('.record-title-text > strong').getBoundingClientRect(); return {rowLeft:r.left,rowRight:r.right,amountLeft:a.left,amountRight:a.right,titleWidth:t.width}});
   assert.ok(boxes.amountLeft>=boxes.rowLeft && boxes.amountRight<=boxes.rowRight,`Amount spills at ${width}: ${JSON.stringify(boxes)}`);
   assert.ok(boxes.titleWidth>=60,`Title squeezed at ${width}: ${JSON.stringify(boxes)}`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  assert.match(await page.locator('.record-day-heading').first().innerText(), /-¥24\.00/, 'Home day totals must include records beyond the six-row preview');
  const refund = page.locator('.spending-day.is-refund');
  await refund.click();
  assert.match(await page.locator('.spending-day-amount').innerText(),/-¥24\.00/);
  const geometry = await refund.evaluate(el=>{const bar=el.querySelector('.spending-bar'),space=el.querySelector('.spending-bar-space');return {barTop:bar.getBoundingClientRect().top,axis:space.getBoundingClientRect().top+18,animation:getComputedStyle(bar).transitionDuration}});
  assert.ok(geometry.barTop>=geometry.axis,'Refund must extend below zero');
  assert.ok(parseFloat(geometry.animation)<=0.001,'Reduced motion must finish immediately');
  await page.getByLabel('每日金额',{exact:true}).click();
  assert.equal(await page.locator('.spending-values tr').count(),7);
  await page.screenshot({path:path.join(out,'refund-values-390.png')});
  fs.writeFileSync(path.join(root,'artifacts/ui-refresh-edges.json'),JSON.stringify({fixtures:'Browser response only; no ledger writes',widths:[320,360,390],refund:geometry,completePreviewTotals:true,passed:true},null,2));
  console.log('PASS: long amount, readable title, negative bars, numeric table, reduced motion.');
 } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
