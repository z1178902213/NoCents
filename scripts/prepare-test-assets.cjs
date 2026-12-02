const { chromium } = require('../.tools/browser/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 720, height: 960 }, deviceScaleFactor: 1 });
  fs.mkdirSync(path.join(root, 'artifacts'), { recursive: true });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;background:#fff;color:#202b3b;font:26px/1.5 'Microsoft YaHei',sans-serif;padding:64px}
    h1{font-size:32px;margin:0 0 24px}h2{font-size:48px;margin:40px 0}.row{display:flex;justify-content:space-between;margin:24px 0}.muted{color:#64748b}.line{border-top:2px dashed #ccd3da;margin:32px 0}
  </style><h1>测试收据 · 非真实付款</h1><p class="muted">Synthetic receipt for app testing</p><div class="line"></div><h2>支付成功</h2><div class="row"><span>商品</span><strong>运动鞋</strong></div><div class="row"><span>实付金额</span><strong>¥500.00</strong></div><div class="row"><span>付款方式</span><span>测试银行卡</span></div><div class="row"><span>商家</span><span>测试运动商店</span></div><div class="line"></div><p>付款时间：2026-12-02 10:15:00</p><p>订单号：TEST-JIANZHANG-0001</p>`);
  await page.screenshot({ path: path.join(root, 'artifacts/test-receipt.png') });
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" rx="25" fill="#4568e8"/><path d="M36 24H65Q77 24 77 36V86L68 81L59 86L50 81L41 86L31 81V36Q31 24 36 24Z" fill="white"/><path d="M42 42H64M42 54H59M42 66H52" stroke="#4568e8" stroke-width="5" stroke-linecap="round"/><circle cx="76" cy="73" r="16" fill="#a5dfc5"/><path d="M68 73L74 79L85 67" fill="none" stroke="#1c5d48" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  for (const [density,size] of [['mdpi',48],['hdpi',72],['xhdpi',96],['xxhdpi',144],['xxxhdpi',192]]) {
    await page.setViewportSize({width:size,height:size});
    await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${icon}`);
    const image = await page.screenshot({omitBackground:true});
    const folder = path.join(root,'web/android/app/src/main/res',`mipmap-${density}`);
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,'ic_launcher.png'), image);
    fs.writeFileSync(path.join(folder,'ic_launcher_round.png'), image);
  }
  await browser.close();
  console.log('Prepared synthetic receipt and Android launcher icons');
})().catch(e => { console.error(e); process.exitCode=1; });
