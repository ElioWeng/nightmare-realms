import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT=4199;
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
mkdirSync(process.env.HOME+'/workspace/your_files/fps-floor-fix',{recursive:true});
try{
 for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/`);if(r.ok)break;}catch{} await sleep(500);}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const ctx=await browser.newContext({viewport:{width:854,height:480}});
 await ctx.addInitScript(()=>{localStorage.setItem('nightmare-quality3','low');});
 const page=await ctx.newPage();
 page.on('pageerror',e=>console.log('PAGEERROR',e.message));
 await page.goto(`http://127.0.0.1:${PORT}/?map=school`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__game,null,{timeout:180000});
 const sample=async(tag)=>{
   const s=await page.evaluate(()=>({hud:document.querySelector('[data-fps]')?.textContent?.trim(),
     aria:document.querySelector('[data-fps]')?.getAttribute('aria-label'),
     engineFps:window.__game.fpsReal,renderCount:window.__game.renderCount,
     floorHud:[...document.querySelectorAll('*')].map(e=>e.children.length===0?e.textContent:'').find(t=>/^[1-5]F$/.test((t||'').trim())),
     minimapFloor:window.__game.getMinimapData().player.floor,
     elapsed:[...document.querySelectorAll('span')].map(e=>e.textContent).find(t=>/^\d+:\d\d$/.test(t||''))}));
   console.log(tag,JSON.stringify(s)); return s;
 };
 await sleep(2500); await sample('menu');
 await page.evaluate(()=>{const g=window.__game;g.setDifficulty('low');g.start(0,777);g.setQualityMode('low');
   g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});
   // 缩小渲染分辨率让 swiftshader 能跑出可分辨帧率(只影响本测试)
   g.renderer.setPixelRatio(0.35); g.renderer.setSize(854,480,false);});
 await sleep(3000); const spawnS=await sample('school-spawn');
 await page.screenshot({path:process.env.HOME+'/workspace/your_files/fps-floor-fix/courtyard-spawn.png'});
 // 限帧对比
 // 显示跟随渲染帧数:注入60/s与30/s计数增量(swiftshader真实帧~1fps,证明显示管线不冻)
 await page.evaluate(()=>{window.__sim=setInterval(()=>{window.__game.renderCount+=3;},50);});
 await sleep(2500); await sample('sim60');
 await page.evaluate(()=>{clearInterval(window.__sim);window.__sim=setInterval(()=>{window.__game.renderCount+=3;},100);});
 await sleep(2500); await sample('sim30');
 await page.evaluate(()=>clearInterval(window.__sim));
 // 楼层:逐层传送等HUD推送
 for(const y of [4,8,12,16,0]){
   await page.evaluate((yy)=>{const g=window.__game;g.player.set(0,yy,-12);g.grounded=true;},y);
   await sleep(1600); await sample('floor-y'+y);
 }
 await page.evaluate(()=>{const g=window.__game;g.player.set(0,0,11);g.yaw=Math.PI;g.pitch=-0.12;});
 await sleep(2500); await sample('courtyard-north');
 await page.screenshot({path:process.env.HOME+'/workspace/your_files/fps-floor-fix/courtyard-north.png'});
 // 点门回归:101锁门点不开,普通门点开/关
 const door=await page.evaluate(async()=>{
   const g=window.__game; const sleep2=ms=>new Promise(r=>setTimeout(r,ms));
   const id=g.castle.puzzle.doorIdByCode['101']; const d=g.castle.roomDoors[id];
   g.player.set(d.x+d.nx*1.6,0,d.z+d.nz*1.6); g.yaw=Math.atan2(d.nx,d.nz); g.pitch=0; await sleep2(400);
   const locked={tapped:g.tapDoor(0,0),open:g.roomDoorState.get(id)?.open??false};
   const d2=g.castle.roomDoors.find(x=>!g.doorLocked(x.id)&&x.floor===0);
   g.player.set(d2.x+d2.nx*1.6,0,d2.z+d2.nz*1.6); g.yaw=Math.atan2(d2.nx,d2.nz); await sleep2(400);
   const b=g.roomDoorState.get(d2.id)?.open??false; g.tapDoor(0,0);
   const a=g.roomDoorState.get(d2.id)?.open??false; g.tapDoor(0,0);
   const a2=g.roomDoorState.get(d2.id)?.open??false;
   return {locked,normal:{before:b,after:a,after2:a2}};
 });
 console.log('door',JSON.stringify(door));
 await page.screenshot({path:process.env.HOME+'/workspace/your_files/fps-floor-fix/fps-hud.png'});
 await browser.close();
}finally{server.kill();}
