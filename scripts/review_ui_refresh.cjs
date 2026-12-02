const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const session = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/ui-refresh-session.json')));
const out = path.join(root, 'artifacts/screenshots/ui-refresh');
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:5173');
    await page.locator('.book-switcher').click();
    await page.getByRole('dialog').getByRole('button', {name:new RegExp(session.name)}).click();
    await page.locator('.record-row').first().waitFor();
    await page.locator('.record-thumbnail').first().evaluate(img => img.decode());
    for (const width of [390,360,412]) {
      await page.setViewportSize({ width, height: width === 412 ? 708 : width === 360 ? 740 : 780 });
      await page.screenshot({path:path.join(out, `home-${width}.png`)});
      await page.screenshot({path:path.join(out, `home-${width}-full.png`),fullPage:true});
    }
    const geometry = await page.evaluate(() => ['.month-overview','.monthly-spend','.monthly-support','.spending-strip','.home-recent','.record-row'].map(selector => {const el = document.querySelector(selector); const r=el.getBoundingClientRect();return {selector,y:r.y,height:r.height};}));
    console.log(JSON.stringify(geometry));
    await page.setViewportSize({width:390,height:844});
    const day = page.locator('.spending-day').nth(5);
    await day.click();
    assert.equal(await day.getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('.spending-day-amount').innerText(), /505\.00/);
    await page.locator('.spending-day-amount').click();
    assert.equal(await page.locator('.record-row').count(),2);
    assert.equal(await page.getByRole('button',{name:'查看整月',exact:true}).count(),1,'Date drilldown must show its scope');
    await page.screenshot({path:path.join(out,'records-day-390.png')});
    await page.getByRole('button',{name:'查看整月',exact:true}).click();
    assert.equal(await page.locator('.record-row').count(),5);
    await page.screenshot({path:path.join(out,'records-390.png')});
    await page.locator('.bottom-nav').getByRole('button',{name:'分析',exact:true}).click();
    await page.getByText('正在更新统计',{exact:true}).waitFor({state:'hidden'});
    await page.locator('.report-summary').getByText('¥555.00',{exact:true}).waitFor();
    await page.screenshot({path:path.join(out,'report-390.png')});
    await page.locator('.bottom-nav').getByRole('button',{name:'设置',exact:true}).click();
    await page.screenshot({path:path.join(out,'settings-390.png')});
    await page.screenshot({path:path.join(out,'settings-390-full.png'),fullPage:true});
    assert.equal(await page.getByRole('button',{name:/体验示例|体验演示/}).count(),0);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(root,'artifacts/ui-refresh-browser.json'),JSON.stringify({daySelection:true,dayRecords:2,pageErrors:errors,geometry},null,2));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
