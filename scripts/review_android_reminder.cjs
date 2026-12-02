const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {connect, adb, dump, screenshot, root} = require('./android-driver.cjs');
const app = 'cn.jianzhang.app';
const api = 'http://127.0.0.1:8317/api';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = path.join(root, 'artifacts/reminder-android.json');
function keys(id) {
  return adb('shell', 'cmd', 'notification', 'list').toString().split(/\r?\n/).filter(line => line.includes(`|${app}|${id}|`));
}
async function waitNotification(id, fireAt) {
  const remaining = fireAt - Date.now();
  if (remaining > 0) await pause(remaining);
  const deadline = Date.now() + 20000;
  do {
    const found = keys(id);
    if (found.length) {
      assert.equal(found.length, 1, 'One notification per reminder ID');
      const key = found[0].trim();
      assert.match(key, /^\d+\|cn\.jianzhang\.app\|\d+\|null\|\d+$/);
      return adb('shell', 'cmd', 'notification', 'get', `'${key}'`).toString();
    }
    await pause(600);
  } while (Date.now() < deadline);
  throw new Error(`Notification ${id} did not arrive`);
}
function tapNode(predicate) {
  dump();
  const xml = fs.readFileSync(path.join(root, 'artifacts/android-window.xml'), 'utf8');
  const node = (xml.match(/<node\b[^>]*>/g) || []).find(predicate);
  if (!node) return false;
  const match = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
  assert.ok(match, 'Native node has tap bounds');
  adb('shell', 'input', 'tap', String(Math.floor((+match[1] + +match[3]) / 2)), String(Math.floor((+match[2] + +match[4]) / 2)));
  return true;
}
async function request(endpoint, method = 'GET', body) {
  const response = await fetch(api + endpoint, {method, ...(body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})});
  assert.ok(response.ok, `${endpoint}: ${response.status}`);
  return response.status === 204 ? null : response.json();
}
(async () => {
  adb('shell','am','start','-n',app+'/.MainActivity');
  dump();
  let connection = await connect();
  let page = connection.page;
  let original;
  let emptyBook;
  const report = {display: {size: adb('shell','wm','size').toString().trim(), density: adb('shell','wm','density').toString().trim()}, checks: {}};
  const call = (method, options = {}) => page.evaluate(({method, options}) => window.Capacitor.nativePromise('DailyReminder', method, options), {method, options});
  const clear = async () => page.evaluate(() => window.Capacitor.nativePromise('LocalNotifications', 'removeDeliveredNotifications', {notifications: [{id:731021}, {id:731022}]}));
  const source = (bookId, serverUrl) => page.evaluate(async ({bookId, serverUrl}) => {
    const preferences = JSON.parse(localStorage.getItem('jianzhang:preferences:v1') || '{}');
    await window.Capacitor.nativePromise('DailyReminder', 'syncSource', {serverUrl: serverUrl ?? preferences.serverUrl, accessKey: serverUrl ? '' : preferences.accessKey || '', bookId, currency:'CNY'});
  }, {bookId, serverUrl});
  const openReminder = async () => {
    await page.reload();
    await page.locator('.bottom-nav').getByRole('button', {name:'设置', exact:true}).click();
    await page.getByRole('button', {name:'每日记账提醒', exact:true}).click();
    await page.locator('.reminder-page').waitFor();
  };
  const background = () => adb('shell','input','keyevent','3');
  const foreground = async () => {
    adb('shell','am','start','-n',app+'/.MainActivity');
    dump();
    await page.locator('.reminder-page').waitFor();
  };
  try {
    original = await call('getStatus');
    const session = JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
    const rows = await request(`/books/${session.id}/records`);
    assert.equal(rows.length,10);
    assert.ok(rows.every(row => row.note.includes('本次界面验收')));
    await openReminder();
    if (!original.enabled) {
      await page.getByRole('switch', {name:'每日记账提醒'}).click();
      tapNode(node => /resource-id="[^"]*:id\/permission_allow_button"/.test(node));
      if (await page.getByRole('button', {name:'去允许', exact:true}).isVisible()) {
        await page.getByRole('button', {name:'去允许', exact:true}).click();
        assert.ok(tapNode(node => /package="com.android.settings"/.test(node) && /checkable="true"/.test(node) && /checked="false"/.test(node)), 'Exact-alarm permission switch available');
        adb('shell','input','keyevent','4');
      }
    }
    await page.getByRole('switch', {name:'每日记账提醒'}).and(page.locator('[aria-checked=true]')).waitFor();
    let status = await call('getStatus');
    assert.equal(status.enabled,true); assert.equal(status.scheduled,true); assert.equal(status.exactAlarm,true);
    report.checks.notificationAndExactPermissions = true;
    await page.getByLabel('提醒时间',{exact:true}).fill('23:58');
    await page.getByRole('button',{name:'保存时间',exact:true}).click();
    await page.getByText('已改为每天 23:58 提醒',{exact:true}).waitFor();
    status = await call('getStatus'); assert.equal(status.time,'23:58');
    await page.getByRole('switch',{name:'每日记账提醒'}).click();
    await page.getByText('每日提醒已关闭',{exact:true}).waitFor();
    status = await call('getStatus'); assert.equal(status.scheduled,false); assert.equal(status.nextTrigger,0);
    report.checks.changeTimeAndDisable = true;
    await clear();
    await source(session.id);
    await page.getByRole('button',{name:'测试提醒',exact:true}).click();
    await page.getByText('测试提醒已交给系统，约 5 秒后发送',{exact:true}).waitFor();
    assert.ok((await page.locator('.toast').boundingBox()).y <= 24);
    await page.evaluate(() => scrollTo(0,0));
    screenshot('ui-refresh/android-reminder-settings');
    background();
    const money = await waitNotification(731022, Date.now()+4500);
    assert.match(money,/今日收入/); assert.match(money,/8,?500\.00/); assert.match(money,/今日支出/); assert.match(money,/50\.00/);
    adb('shell','cmd','statusbar','expand-notifications');
    dump(); screenshot('ui-refresh/android-reminder-money');
    assert.ok(tapNode(node => /text="今日收入/.test(node) || /text="[^" ]*提醒[^" ]*"/.test(node)), 'Our notification is tappable');
    await page.locator('.home-page').waitFor();
    report.checks.dynamicTodayAmountsAndWarmTap = true;
    await openReminder();
    await clear();
    emptyBook = await request('/books','POST',{name:`提醒验收空账本-${Date.now()}`, currency:'CNY'});
    fs.writeFileSync(path.join(root,'artifacts/reminder-empty-session.json'),JSON.stringify({id:emptyBook.id,name:emptyBook.name}));
    await source(emptyBook.id);
    let test = await call('scheduleTest'); background();
    const empty = await waitNotification(731022,test.fireAt);
    assert.match(empty,/今天还没记账，记一笔吧/);
    report.checks.noRecordsMessage = true;
    await foreground(); await clear();
    const cny = await request(`/books/${emptyBook.id}/accounts`,'POST',{name:'提醒验收人民币',type:'wallet',currency:'CNY',opening_balance:'0'});
    const usd = await request(`/books/${emptyBook.id}/accounts`,'POST',{name:'提醒验收美元',type:'wallet',currency:'USD',opening_balance:'0'});
    const today = await page.evaluate(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`});
    for (const [type,amount,currency,account_id] of [['income','12800.005','CNY',cny.id],['refund','1.234','CNY',cny.id],['expense','0.001','USD',usd.id]]) {
      await request(`/books/${emptyBook.id}/records`,'POST',{type,amount,currency,account_id,date:today,title:'提醒精度验收',note:'本次提醒验收的合成记录',tags:[],images:[]});
    }
    await source(emptyBook.id);
    test = await call('scheduleTest'); background();
    const precision = await waitNotification(731022,test.fireAt);
    assert.match(precision,/\+¥12,800\.005/); assert.match(precision,/\+¥1\.234/); assert.match(precision,/−\$0\.001/);
    report.checks.exactFractionsRefundSignAndSeparateCurrencies = true;
    await foreground(); await clear();
    await source(session.id,'http://127.0.0.1:1');
    test = await call('scheduleTest'); background();
    const unavailable = await waitNotification(731022,test.fireAt);
    assert.doesNotMatch(unavailable,/8,?500\.00|50\.00|今日收入|今日支出/);
    assert.match(unavailable,/记|消费/);
    report.checks.networkFallbackWithoutFalseAmounts = true;
    await foreground(); await clear(); await source(session.id);
    // Exercise the real daily alarm, then reclaim the background process without force-stop.
    const now = await page.evaluate(()=>Date.now());
    const fireAt = Math.ceil((now+35000)/60000)*60000;
    const time = await page.evaluate(at=>{const d=new Date(at);return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`},fireAt);
    status = await call('setSchedule',{enabled:true,time});
    assert.ok(Math.abs(status.nextTrigger-fireAt)<1000);
    // Revoke then re-grant exact access outside the app; the system broadcast must restore it.
    await connection.browser.close();
    adb('shell','cmd','appops','set','--uid',app,'SCHEDULE_EXACT_ALARM','ignore');
    adb('shell','am','start','-n',app+'/.MainActivity'); dump();
    connection = await connect(); page = connection.page;
    assert.equal((await call('getStatus')).exactAlarm,false);
    // Grant from the actual Android settings page; shell appops changes alone omit its broadcast.
    adb('shell','am','start','-a','android.settings.REQUEST_SCHEDULE_EXACT_ALARM','-d','package:'+app);
    assert.ok(tapNode(node=>/package="com.android.settings"/.test(node)&&/checkable="true"/.test(node)&&/checked="false"/.test(node)));
    adb('shell','input','keyevent','4'); dump();
    let restored = await call('getStatus');
    const restoreDeadline = Date.now()+8000;
    while (!restored.scheduled && Date.now()<restoreDeadline) { await pause(300); restored = await call('getStatus'); }
    assert.equal(restored.exactAlarm,true);
    assert.equal(restored.scheduled,true,JSON.stringify(restored));
    assert.ok(Date.now()<fireAt-1000,'Process termination must precede the scheduled daily alarm');
    report.checks.externalExactPermissionRegrant = true;
    const pid = adb('shell','pidof',app).toString().trim();
    assert.match(pid,/^\d+$/);
    background(); await connection.browser.close();
    // Only this debug app's process is terminated, using its own UID. Alarms are not force-stopped.
    adb('shell','run-as',app,'kill','-9',pid);
    await pause(500);
    let processGone = false;
    try { processGone = !adb('shell','pidof',app).toString().trim(); } catch { processGone = true; }
    assert.equal(processGone,true,'App process was reclaimed without force-stop');
    const daily = await waitNotification(731021,fireAt);
    assert.match(daily,/今日收入/); assert.match(daily,/8,?500\.00/); assert.match(daily,/50\.00/);
    adb('shell','cmd','statusbar','expand-notifications'); dump(); screenshot('ui-refresh/android-reminder-daily');
    assert.ok(tapNode(node => /text="今日收入/.test(node) || /text="[^" ]*提醒[^" ]*"/.test(node)));
    dump(); connection = await connect(); page = connection.page;
    await page.locator('.home-page').waitFor();
    status = await call('getStatus');
    assert.ok(status.nextTrigger > fireAt+23*60*60*1000, 'Next daily alarm advances to tomorrow');
    report.checks.dailyAlarmAfterProcessReclaimedAndColdTap = true;
    report.checks.nextDayScheduled = true;
    report.dailyTrigger = fireAt;
    console.log('PASS: Android permission flow, daily time/change/off, dynamic income/expense, empty/network fallback, background delivery and warm/cold notification taps.');
  } finally {
    try {
      if (page.isClosed() || !connection.browser.isConnected()) {
        adb('shell','am','start','-n',app+'/.MainActivity'); dump();
        connection = await connect(); page = connection.page;
      }
      if (original) await call('setSchedule',{enabled:original.enabled,time:original.time});
      await clear();
      await page.reload();
      report.settingsRestored = true;
    } catch (error) { report.cleanupError = error.message; }
    if (emptyBook) {
      const books = await request('/books');
      const target = books.find(book=>book.id===emptyBook.id);
      const rows = await request(`/books/${emptyBook.id}/records`);
      assert.equal(target?.name,emptyBook.name);
      assert.ok(rows.length<=3 && rows.every(row=>row.note==='本次提醒验收的合成记录'));
      await request(`/books/${emptyBook.id}`,'DELETE');
      report.emptyTestBookRemoved = true;
    }
    fs.writeFileSync(output,JSON.stringify(report,null,2));
    await connection.browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1});
