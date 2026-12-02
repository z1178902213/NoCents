const {chromium}=require('../.tools/browser/node_modules/playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const session=JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const failures=[];
 const check=async(name,fn)=>{try{await fn();console.log('PASS:',name);}catch(error){failures.push(name+': '+error.message);console.error('FAIL:',name,error.message);}};
 try{
  const page=await browser.newPage({viewport:{width:390,height:780}});
  await page.addInitScript(p=>localStorage.setItem('jianzhang:preferences:v1',JSON.stringify(p)),{selectedBookId:session.id,serverUrl:'',accessKey:'',theme:'mist-blue',demoMode:false});
  await page.route(`**/api/books/${session.id}/records`,async route=>{
   const response=await route.fetch();const rows=await response.json();
   const expense=rows.find(row=>row.type==='expense');
   rows.push({...expense,id:'zz-foreign-fixture',currency:'USD',amount:'7',title:'美元消费',images:[]});
   await route.fulfill({response,json:rows});
  });
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.record-row').first().waitFor();
  const homeTitles=await page.locator('.record-title-text > strong').allTextContents();
  await check('Mixed currencies each have a separate day subtotal',async()=>{
   const text=await page.locator('.record-day-heading').first().innerText();
   assert.match(text,/CNY/);assert.match(text,/USD/);assert.match(text,/\$7\.00/);assert.match(text,/¥50\.00/);
  });
  await page.locator('.bottom-nav').getByRole('button',{name:'明细',exact:true}).click();
  await check('Home preview order matches Records order',async()=>{
   assert.deepEqual(homeTitles,(await page.locator('.record-title-text > strong').allTextContents()).slice(0,6));
  });
  await page.route('**/__ui/receipt.png',route=>route.fulfill({path:path.join(root,'artifacts/test-receipt.png'),contentType:'image/png'}));
  const receiptBlob=await page.evaluate(async()=>URL.createObjectURL(await(await fetch('/__ui/receipt.png')).blob()));
  const images=[receiptBlob,'/demo/shoes.jpg'];
  await page.route(`**/api/books/${session.id}/recognize`,route=>route.fulfill({json:{id:'visual-inspection-task',book_id:session.id,status:'done',images,note:'',error:null,created_at:new Date().toISOString(),result:[{id:'visual-candidate',source_id:'visual-source',book_id:session.id,type:'expense',title:'运动鞋',amount:'500.00',currency:'CNY',date:'2026-12-02',category_id:'shoes',account_id:null,tags:['日常','运动'],images,note:'浏览器内图片查看夹具',uncertain:['账户']}]}}));
  const chooserPromise=page.waitForEvent('filechooser');
  await page.locator('.nav-add').click();
  await(await chooserPromise).setFiles([path.join(root,'artifacts/test-receipt.png'),path.join(root,'web/public/demo/shoes.jpg')]);
  await page.getByRole('heading',{name:'确认识别结果',exact:true}).waitFor();
  await check('Receipt thumbnails open full image inspection',async()=>{
   assert.equal(await page.locator('.recognition-thumbnails button').count(),2);
   await page.locator('.recognition-thumbnails button').first().click();
   const dialog=page.getByRole('dialog');await dialog.waitFor();
   await dialog.locator('.image-viewer img').evaluate(img=>img.decode());
   const geometry=await dialog.locator('.image-viewer img').evaluate(img=>({width:img.getBoundingClientRect().width,fit:getComputedStyle(img).objectFit}));
   assert.ok(geometry.width>200);assert.equal(geometry.fit,'contain');
   await page.screenshot({path:path.join(root,'artifacts/screenshots/ui-refresh/receipt-inspection-390.png')});
   await dialog.getByRole('button',{name:'下一张',exact:true}).click();
   await dialog.locator('img[alt="识别图片 2"]').waitFor();
   await page.evaluate(()=>window.dispatchEvent(new Event('jianzhang:back',{cancelable:true})));
   await dialog.waitFor({state:'hidden'});
   await page.locator('.candidate-images button').first().click();
   await page.getByRole('dialog').waitFor();
   await page.getByRole('dialog').locator('.image-viewer img').evaluate(img=>img.decode());
   await page.evaluate(()=>window.dispatchEvent(new Event('jianzhang:back',{cancelable:true})));
   await page.getByRole('dialog').waitFor({state:'hidden'});
   for(const width of [390,360]){
    await page.setViewportSize({width,height:width===390?780:740});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:path.join(root,`artifacts/screenshots/ui-refresh/recognition-${width}.png`)});
   }
  });
  assert.deepEqual(failures,[]);
  fs.writeFileSync(path.join(root,'artifacts/mobile-layout-fixes.json'),JSON.stringify({mixedCurrencies:true,consistentOrder:true,receiptViewer:true,fixtures:'Browser responses only, no model call and no ledger writes'},null,2));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
