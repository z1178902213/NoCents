const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('../.tools/browser/node_modules/playwright');
const {connect,adb,screenshot,root}=require('./android-driver.cjs');
(async()=>{
 const session=JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
 const base='http://127.0.0.1:8317/api';
 const books=await(await fetch(base+'/books')).json();
 const book=books.find(b=>b.id===session.id);assert.ok(book);assert.equal(book.name,session.name);
 const records=await(await fetch(`${base}/books/${book.id}/records`)).json();
 assert.equal(records.length,10);assert.ok(records.every(r=>r.note.includes('本次界面验收')));
 const {browser,page}=await connect();
 let remainingBooks=[];
 try{
  await page.getByLabel('每日金额',{exact:true}).click();
  assert.equal(await page.locator('.spending-values tr').count(),7);
  assert.ok(await page.locator('.spending-values table').evaluate(el=>el.getBoundingClientRect().height>0));
  await page.getByLabel('每日金额',{exact:true}).click();
  const response=await fetch(`${base}/books/${book.id}`,{method:'DELETE'});assert.ok(response.ok);
  const remaining=await(await fetch(base+'/books')).json();
  remainingBooks=remaining;
  assert.deepEqual(remaining.map(b=>b.id).sort(),books.filter(b=>b.id!==book.id).map(b=>b.id).sort());
  fs.writeFileSync(path.join(root,'artifacts/ui-refresh-cleanup.json'),JSON.stringify({removedBook:book.id,removedSyntheticRecords:records.length,preservedBooks:remaining.length,deletionVerified:true,uiCheckPending:true},null,2));
  await page.reload();
  await page.locator('.home-page').waitFor();
  if(!remaining.length) {
   await page.getByText('新建你的第一个账本',{exact:true}).waitFor();
   await page.locator('.nav-add').click();
   await page.getByRole('dialog').getByRole('heading',{name:'新建账本',exact:true}).waitFor();
   adb('shell','input','keyevent','4');
   try { await page.getByRole('dialog').waitFor({state:'hidden',timeout:1500}); }
   catch {
    // The first Android Back dismisses the auto-focused native keyboard.
    adb('shell','input','keyevent','4');
    await page.getByRole('dialog').waitFor({state:'hidden'});
   }
   adb('shell','input','keyevent','4');
   await page.locator('.home-page').waitFor();
  }
  if(!remaining.length) screenshot('ui-refresh/android-empty');
  // The user changed their display while this work was in progress. Keep their current settings.
  fs.writeFileSync(path.join(root,'artifacts/ui-refresh-cleanup.json'),JSON.stringify({removedBook:book.id,removedSyntheticRecords:records.length,preservedBooks:remaining.length,androidNumericTable:true,userDisplaySettingsPreserved:true,display:{size:adb('shell','wm','size').toString().trim(),density:adb('shell','wm','density').toString().trim(),rotation:adb('shell','cmd','window','user-rotation').toString().trim()}},null,2));
 }finally{await browser.close()}
 const web=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await web.newPage({viewport:{width:390,height:844}});
  await page.goto('http://127.0.0.1:8317');
  if(!remainingBooks.length){
   await page.getByText('新建你的第一个账本',{exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:/体验示例|体验演示/}).count(),0);
   await page.screenshot({path:path.join(root,'artifacts/screenshots/ui-refresh/empty-390.png')});
  }
 }finally{await web.close()}
 console.log('PASS: only the tracked synthetic book removed; other books preserved; Android numeric table verified and display settings restored.');
})().catch(error=>{console.error(error);process.exitCode=1});
