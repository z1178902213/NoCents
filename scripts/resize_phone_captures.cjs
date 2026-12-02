const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('../.tools/browser/node_modules/playwright');
(async()=>{
 const folder=path.resolve(__dirname,'../artifacts/screenshots/ui-refresh');
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage();
  const names=fs.readdirSync(folder).filter(name=>name.startsWith('android-')&&name.endsWith('.png')&&!name.endsWith('-phone.png'));
  for(const name of names){
   const input='data:image/png;base64,'+fs.readFileSync(path.join(folder,name)).toString('base64');
   const result=await page.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();const canvas=document.createElement('canvas');canvas.width=412;canvas.height=Math.round(image.height*412/image.width);const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png').split(',')[1]},input);
   fs.writeFileSync(path.join(folder,name.replace(/\.png$/,'-phone.png')),Buffer.from(result,'base64'));
  }
  console.log('Resized '+names.length+' actual Android captures proportionally to 412px.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
