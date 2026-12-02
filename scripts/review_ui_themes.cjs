const { chromium } = require('../.tools/browser/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root=path.resolve(__dirname,'..');
const session=JSON.parse(fs.readFileSync(path.join(root,'artifacts/ui-refresh-session.json')));
const themes=['mist-blue','mist-yellow','mist-green','yellow','red','green','purple','black','white'];
function luminance(c){const a=c.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return a[0]*.2126+a[1]*.7152+a[2]*.0722}
function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.goto('http://127.0.0.1:5173');
  const results=[];
  for(const theme of themes){
   await page.evaluate(p=>localStorage.setItem('jianzhang:preferences:v1',JSON.stringify(p)),{theme,selectedBookId:session.id,serverUrl:'',accessKey:'',demoMode:false});
   await page.reload();await page.locator('.record-row').first().waitFor();
   const style=await page.evaluate(()=>{const button=getComputedStyle(document.querySelector('.nav-add-icon')),strip=getComputedStyle(document.querySelector('.spending-strip'));return {theme:document.documentElement.dataset.theme,page:getComputedStyle(document.querySelector('.page')).backgroundColor,ground:getComputedStyle(document.querySelector('.app-shell')).backgroundColor,bg:button.backgroundColor,fg:button.color,chartBg:strip.backgroundColor,chartBar:getComputedStyle(document.querySelector('.spending-day:not(.is-selected) .spending-bar')).backgroundColor,barOpacity:getComputedStyle(document.querySelector('.spending-day:not(.is-selected) .spending-bar')).opacity,overflow:document.documentElement.scrollWidth>innerWidth}});
   assert.equal(style.theme,theme);assert.equal(style.ground,'rgb(244, 245, 247)');assert.equal(style.overflow,false);assert.ok(contrast(style.bg,style.fg)>=4.5,`${theme} primary contrast`);
   const rgb=c=>c.match(/[\d.]+/g).slice(0,3).map(Number);
   const ink=rgb(style.chartBar),paper=rgb(style.chartBg),opacity=Number(style.barOpacity);
   const blended=`rgb(${ink.map((v,i)=>v*opacity+paper[i]*(1-opacity)).join(',')})`;
   assert.ok(contrast(blended,style.chartBg)>=3,`${theme} chart contrast ${contrast(blended,style.chartBg)}`);
   await page.screenshot({path:path.join(root,`artifacts/screenshots/ui-refresh/theme-${theme}.png`)});
   results.push({...style,primaryContrast:contrast(style.bg,style.fg)});
  }
  await page.setViewportSize({width:844,height:390});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(root,'artifacts/screenshots/ui-refresh/landscape.png')});
  fs.writeFileSync(path.join(root,'artifacts/ui-refresh-themes.json'),JSON.stringify(results,null,2));
  console.log('PASS: nine themes preserve grey/white surfaces, primary text contrast >=4.5, no horizontal overflow; landscape layout.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
