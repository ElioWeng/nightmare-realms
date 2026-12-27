import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT=4197;
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/`);if(r.ok)break;}catch{} await sleep(500);}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const ctx=await browser.newContext({viewport:{width:480,height:270}});
 await ctx.addInitScript(()=>{localStorage.setItem('nightmare-quality3','low');});
 const page=await ctx.newPage();
 page.on('pageerror',e=>console.log('PAGEERROR',e.message));
 await page.goto(`http://127.0.0.1:${PORT}/?map=school`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__game,null,{timeout:180000});
 const out=await page.evaluate(async()=>{
   const g=window.__game; const sleep2=ms=>new Promise(r=>setTimeout(r,ms));
   g.setDifficulty('low'); g.start(0,777); g.setQualityMode('low');
   g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});
   await sleep2(600);
   const res={};
   // 锁门101点不开
   const id=g.castle.puzzle.doorIdByCode['101']; const door=g.castle.roomDoors[id];
   g.player.set(door.x+door.nx*1.6,0,door.z+door.nz*1.6);
   g.yaw=Math.atan2(door.nx,door.nz); g.pitch=0; g.grounded=true;
   await sleep2(300);
   res.locked={tapped:g.tapDoor(0,0),open:g.roomDoorState.get(id)?.open??false,locked:g.doorLocked(id),message:g.message,prompt:g.prompt};
   // 普通门点开/点关（状态即时翻转）
   const d2=g.castle.roomDoors.find(d=>!g.doorLocked(d.id)&&d.floor===0);
   g.player.set(d2.x+d2.nx*1.6,0,d2.z+d2.nz*1.6); g.yaw=Math.atan2(d2.nx,d2.nz);
   await sleep2(300);
   const b=g.roomDoorState.get(d2.id)?.open??false;
   const t1=g.tapDoor(0,0); const a=g.roomDoorState.get(d2.id)?.open??false;
   const t2=g.tapDoor(0,0); const a2=g.roomDoorState.get(d2.id)?.open??false;
   res.normal={id:d2.id,before:b,t1,after:a,t2,after2:a2,prompt:g.prompt};
   // FPS: 真实渲染计数（swiftshader帧率低，正好证明不造假60）
   g.setFpsCap(120); await sleep2(1500);
   res.fps120={fps:g.fpsReal,ms:Math.round(g.frameMsReal),hud:document.querySelector('[data-fps]')?.textContent?.trim()};
   g.setFpsCap(30); await sleep2(1500);
   res.fps30={fps:g.fpsReal,ms:Math.round(g.frameMsReal),hud:document.querySelector('[data-fps]')?.textContent?.trim()};
   return res;
 });
 console.log(JSON.stringify(out,null,1));
 await browser.close();
}finally{server.kill();}
