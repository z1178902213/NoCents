const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {connect,adb,screenshot,dump,root}=require('./android-driver.cjs');
(async()=>{
 const {browser,page}=await connect();
 try {
  const session=JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.locator('.home-page').waitFor();
  await page.locator('.book-switcher').click();
  await page.getByRole('dialog').getByRole('button',{name:new RegExp(session.name)}).click();
  await page.locator('.record-thumbnail').first().waitFor();
  await page.locator('.record-thumbnail').first().evaluate(img=>img.decode());
  await page.locator('.monthly-spend-value strong').getByText('555.00',{exact:true}).waitFor();
  const layout=await page.evaluate(()=>{
   const nav=document.querySelector('.bottom-nav').getBoundingClientRect();
   const rows=[...document.querySelectorAll('.record-row')];
   return {width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,native:window.Capacitor.getPlatform(),
    fullRows:rows.filter(row=>row.getBoundingClientRect().bottom<=nav.top).length,
    visiblePhotos:[...document.querySelectorAll('.record-thumbnail')].filter(el=>el.getBoundingClientRect().bottom<=nav.top).length,
    navRows:[...document.querySelectorAll('.bottom-nav button')].map(el=>el.getBoundingClientRect().top),
    titleSize:getComputedStyle(document.querySelector('.record-title-text strong')).fontSize,
    amountSize:getComputedStyle(document.querySelector('.record-amount')).fontSize,
    photoWidth:document.querySelector('.record-thumbnail').getBoundingClientRect().width,
    chartFollowsLedger:document.querySelector('.spending-strip').getBoundingClientRect().top>=document.querySelector('.home-recent').getBoundingClientRect().bottom};
  });
  assert.equal(layout.native,'android');assert.equal(layout.width,layout.scrollWidth);
  assert.ok(layout.fullRows>=3,JSON.stringify(layout));assert.ok(layout.visiblePhotos>=1);
  assert.equal(layout.navRows.length,5);assert.equal(new Set(layout.navRows).size,1);
  assert.equal(layout.titleSize,'21px');assert.equal(layout.amountSize,'26px');assert.equal(layout.photoWidth,76);
  assert.equal(layout.chartFollowsLedger,true);assert.equal(await page.locator('.record-fab-area').count(),0);
  screenshot('ui-refresh/android-home');
  await page.locator('.spending-day').nth(5).click();
  assert.match(await page.locator('.spending-day-amount').innerText(),/505\.00/);
  await page.locator('.spending-day-amount').click();
  assert.equal(await page.locator('.record-row').count(),2);
  await page.getByRole('button',{name:'查看整月',exact:true}).click();
  assert.equal(await page.locator('.record-row').count(),5);
  screenshot('ui-refresh/android-records');
  const pickerTabs=[];
  for(const [label,selector] of [['首页','.home-page'],['明细','.records-page'],['分析','.report-page'],['设置','.settings-page']]){
   await page.locator('.bottom-nav').getByRole('button',{name:label,exact:true}).click();
   await page.locator(selector).waitFor();
   assert.equal(await page.locator('.bottom-nav + input[type=file]').getAttribute('multiple'),'');
   await page.locator('.nav-add').click();
   dump();
   const activity=adb('shell','dumpsys','activity','activities').toString();
   const resumed=activity.split('\n').filter(line=>/(?:mResumedActivity:|topResumedActivity=)/.test(line)).join('\n');
   assert.match(resumed,/PhotoPicker|photopicker|PickImages|picker/i);
   if(label==='首页')screenshot('ui-refresh/android-picker');
   adb('shell','input','keyevent','4');
   await page.locator(selector).waitFor();
   dump(); // Wait for the native picker dismissal before screenshots or the next tab.
   pickerTabs.push(label);
  }
  screenshot('ui-refresh/android-settings');
  adb('shell','input','keyevent','4');await page.locator('.home-page').waitFor();
  await page.getByRole('button',{name:'更多记账方式',exact:true}).click();
  await page.getByRole('dialog').waitFor();
  assert.equal(await page.getByRole('dialog').locator('.action-list > button').count(),4);
  screenshot('ui-refresh/android-more');
  adb('shell','input','keyevent','4');await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByLabel('每日金额',{exact:true}).click();
  assert.equal(await page.locator('.spending-values tr').count(),7);
  await page.getByLabel('每日金额',{exact:true}).click();
  await page.evaluate(()=>scrollTo(0,0));
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'artifacts/ui-refresh-android.json'),JSON.stringify({layout,dayFilter:true,monthReset:true,hardwareBack:true,nativePickerTabs:pickerTabs,numericTable:true,pageErrors:errors},null,2));
  console.log('PASS: actual Android mobile layout, enlarged ledger, single bottom bar, system gallery on all four tabs, date filters, Back and numeric table.',layout);
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
