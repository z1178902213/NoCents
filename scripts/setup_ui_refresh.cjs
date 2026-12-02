const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:8317/api';
async function request(endpoint, method = 'GET', body) {
  const res = await fetch(base + endpoint, { method, ...(body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}) });
  assert.ok(res.ok, `${endpoint}: ${res.status}`);
  return res.status === 204 ? null : res.json();
}
(async () => {
  const book = await request('/books', 'POST', {name: '日常账本', currency: 'CNY'});
  fs.writeFileSync(path.join(root, 'artifacts/ui-refresh-session.json'), JSON.stringify({id: book.id, name: book.name}));
  const account = await request(`/books/${book.id}/accounts`, 'POST', {name: '支付宝', type: 'wallet', currency: 'CNY', opening_balance: '2000', credit_limit: '0'});
  await request(`/books/${book.id}/accounts`, 'POST', {name: '招商信用卡', type: 'credit', currency: 'CNY', opening_balance: '0', credit_limit: '20000'});
  const form = new FormData();
  for (const filename of ['coffee.jpg', 'shoes.jpg']) form.append('files', new Blob([fs.readFileSync(path.join(root, 'web/public/demo', filename))], {type:'image/jpeg'}), filename);
  const response = await fetch(`${base}/books/${book.id}/uploads`, {method:'POST', body:form});
  assert.ok(response.ok);
  const upload = await response.json();
  const images = Array.isArray(upload) ? upload : upload.images;
  assert.equal(images.length, 2);
  const date = (offset) => {const day = new Date(); day.setDate(day.getDate() + offset);return `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`;};
  const rows = [
    ['冰拿铁', '18.00', 0, 'food', [images[0]], ['日常']],
    ['牛肉饭', '32.00', 0, 'food', [], ['日常']],
    ['运动鞋', '500.00', -1, 'shoes', [images[1]], ['日常','运动']],
    ['地铁', '5.00', -1, 'transport', [], []],
    ['周末采购', '86.40', -2, 'daily', [], ['日常']],
    ['晚餐', '68.00', -3, 'food', [], []],
    ['电影', '78.00', -4, 'entertainment', [], []],
    ['早餐', '12.50', -5, 'food', [], []],
    ['通勤', '12.00', -6, 'transport', [], []],
  ];
  for (const [title, amount, day, category, photos, tags] of rows) await request(`/books/${book.id}/records`, 'POST', {
    type: 'expense', title, amount, date: date(day), currency:'CNY', account_id:account.id,
    category_id:book.categories.some(item=>item.id===category) ? category : null,
    tags, images:photos, note:'用于本次界面验收的合成记录，非真实消费'
  });
  await request(`/books/${book.id}/records`, 'POST', {type:'income', title:'工资', amount:'8500',date:date(0),currency:'CNY',account_id:account.id,tags:[],images:[],note:'用于本次界面验收的合成记录，非真实收入'});
  console.log('Created isolated visual acceptance book:', book.id);
})().catch(error=>{console.error(error);process.exitCode=1;});
