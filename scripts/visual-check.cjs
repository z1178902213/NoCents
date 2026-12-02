const { chromium } = require('../.tools/browser/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const url = process.argv[2] || 'http://127.0.0.1:5173';
let browser;
(async () => {
  browser = await chromium.launch({headless:true,channel:'msedge'});
  const page = await browser.newPage({viewport:{width:412,height:915},deviceScaleFactor:1});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const target=path.join(root,'artifacts/screenshots'); fs.mkdirSync(target,{recursive:true});
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const demo=page.getByRole('button',{name:'体验示例',exact:true});
  await demo.waitFor({state:'visible',timeout:15000});
  await demo.click();
  await page.getByText('示例账本',{exact:true}).first().waitFor();
  await page.getByText('本月支出',{exact:true}).waitFor();
  await page.screenshot({path:path.join(target,'home-412.png')});
  await page.screenshot({path:path.join(target,'home-full.png'),fullPage:true});
  for(const [label,name] of [['明细','records'],['分析','analysis'],['设置','settings']]){
    await page.getByRole('button',{name:label,exact:true}).click();
    await page.screenshot({path:path.join(target,name+'.png')});
  }
  await page.getByRole('button',{name:'首页',exact:true}).click();
  await page.setViewportSize({width:360,height:800});
  await page.screenshot({path:path.join(target,'home-360.png')});
  const layout=await page.evaluate(()=>{
    const small=[];
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    let text;
    while(text=walker.nextNode()){
      if(!text.textContent.trim() || !text.parentElement) continue;
      const el=text.parentElement, r=el.getBoundingClientRect(), s=getComputedStyle(el);
      if(r.width>0 && r.height>0 && r.top<innerHeight && r.bottom>0 && parseFloat(s.fontSize)<16)
        small.push({text:text.textContent.trim().slice(0,30),size:s.fontSize});
    }
    return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,smallText:small};
  });
  console.log(JSON.stringify({errors,layout,screenshots:target},null,2));
  fs.writeFileSync(path.join(root,'artifacts/visual-check.json'),JSON.stringify({errors,layout},null,2));
  await browser.close();
  if(errors.length || layout.scrollWidth>layout.width) process.exitCode=1;
})().catch(async e=>{console.error(e);await browser?.close();process.exitCode=1;});
