import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const server = spawn('npx',['vite','preview','--port','4184','--host','127.0.0.1'],{cwd:process.cwd(),stdio:'ignore'});
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
for(let i=0;i<40;i++){try{const r=await fetch('http://127.0.0.1:4184/');if(r.ok)break;}catch{} await sleep(500);}
const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
const page=await browser.newPage({viewport:{width:640,height:360}});
await page.goto('http://127.0.0.1:4184/?map=castle',{waitUntil:'load'});
await page.waitForFunction(()=>window.__game,null,{timeout:180000});
await page.evaluate(()=>{
  const g=window.__game; g.start(0,777);
  g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});
  // 收藏室 2F 面朝东门洞（通图书馆），原衣柜堵门位置
  g.player.set(17.2,5.4,-16.6); g.yaw=Math.atan2(-2.8,2.4); g.message=''; g.messageT=0; g.pitch=0; g.grounded=true;
});
await sleep(2500);
await page.screenshot({timeout:120000,path:process.env.HOME+'/workspace/your_files/collection-door-fixed.png'});
await browser.close(); server.kill();
console.log('shot ok');
