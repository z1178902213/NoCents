const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {adb,connect,dump,root}=require('./android-driver.cjs');
(async()=>{
 adb('shell','cmd','appops','set','--uid','cn.jianzhang.app','SCHEDULE_EXACT_ALARM','allow');
 let connection=await connect();let page=connection.page;
 const call=(method,options={})=>page.evaluate(({method,options})=>window.Capacitor.nativePromise('DailyReminder',method,options),{method,options});
 try{
  await call('setSchedule',{enabled:true,time:'21:00'});
  await connection.browser.close();
  adb('shell','cmd','appops','set','--uid','cn.jianzhang.app','SCHEDULE_EXACT_ALARM','ignore');
  adb('shell','am','start','-n','cn.jianzhang.app/.MainActivity');dump();
  connection=await connect();page=connection.page;
  await page.reload();
  await page.locator('.bottom-nav').getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:'每日记账提醒',exact:true}).click();
  await page.getByRole('button',{name:'去允许',exact:true}).waitFor();
  await page.getByLabel('提醒时间',{exact:true}).fill('20:45');
  console.log('Before pending save:',await call('getStatus'));
  await page.getByRole('button',{name:'保存时间',exact:true}).click();
  await page.locator('.toast').waitFor();
  console.log('Pending-save feedback:',await page.locator('.toast').innerText());
  assert.equal(await page.locator('.toast-error').count(),1);
  await page.getByRole('button',{name:'去允许',exact:true}).click();dump();
  const xml=fs.readFileSync(path.join(root,'artifacts/android-window.xml'),'utf8');
  const node=(xml.match(/<node\b[^>]*>/g)||[]).find(n=>/package="com.android.settings"/.test(n)&&/checkable="true"/.test(n)&&/checked="false"/.test(n));
  assert.ok(node);
  const b=/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
  adb('shell','input','tap',String(Math.floor((+b[1]+ +b[3])/2)),String(Math.floor((+b[2]+ +b[4])/2)));
  adb('shell','input','keyevent','4');
  await page.locator('.toast-success').waitFor();
  const status=await call('getStatus');
  assert.equal(status.time,'20:45','Permission grant must save the time the user just entered');
  assert.equal(status.scheduled,true);
  fs.writeFileSync(path.join(root,'artifacts/reminder-permissions.json'),JSON.stringify({pendingTimeSurvivesPermissionGrant:true},null,2));
  console.log('PASS: entering a new time while exact permission is absent, then granting it, saves that new time.');
 }finally{
  adb('shell','cmd','appops','set','--uid','cn.jianzhang.app','SCHEDULE_EXACT_ALARM','allow');
  await call('setSchedule',{enabled:false,time:'21:00'});
  await page.reload();await connection.browser.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
