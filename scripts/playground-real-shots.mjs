import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT=4195, OUT=process.env.HOME+'/workspace/your_files/playground-real/';
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/`);if(r.ok)break;}catch{} await sleep(500);}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const ctx=await browser.newContext({viewport:{width:800,height:450}});
 await ctx.addInitScript(()=>{localStorage.setItem('nightmare-quality3','low');localStorage.setItem('nightmare-fps-cap','120');});
 const page=await ctx.newPage();
 page.on('pageerror',e=>console.log('PAGEERROR',e.message));
 await page.goto(`http://127.0.0.1:${PORT}/?map=school`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__game,null,{timeout:180000});
 const startMap=async(map)=>{await page.evaluate((map)=>{const g=window.__game;g.setMap(map);g.setDifficulty('low');g.start(0,777);g.setQualityMode('low');g.setFpsCap(120);g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});},map);await sleep(1200);};
 const place=async(x,y,z,yaw,pitch=0)=>{await page.evaluate(([x,y,z,yaw,pitch])=>{const g=window.__game;g.player.set(x,y,z);g.yaw=yaw;g.pitch=pitch;g.grounded=true;g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});},[x,y,z,yaw,pitch]);await sleep(700);};
 await startMap('school');
 await place(-6,0,23,Math.PI-0.35,-0.28); await page.screenshot({path:OUT+'playground-overview.png',timeout:120000});
 await place(-19,0,27,Math.PI-0.75,-0.12); await page.screenshot({path:OUT+'playground-court.png',timeout:120000});
 await startMap('hospital');
 await place(-14,0,-7,-Math.PI/2,0); await page.screenshot({path:OUT+'hospital-corridor.png',timeout:120000});
 console.log('HOSP WARDROBES',JSON.stringify(await page.evaluate(()=>window.__game.castle.wardrobes.map(w=>[w.floor,Math.round(w.pos.x),Math.round(w.pos.z)]))));
 const tapTest=async(map)=>{
   await startMap(map);
   return await page.evaluate(async()=>{
     const g=window.__game; const sleep2=ms=>new Promise(r=>setTimeout(r,ms));
     const door=g.castle.roomDoors.find(d=>!g.doorLocked(d.id)&&d.floor===(g.mapId==='house'?1:0));
     const y=door.floor*g.floorH;
     g.player.set(door.x+door.nx*1.6,y,door.z+door.nz*1.6);
     g.yaw=Math.atan2(door.nx,door.nz); g.pitch=0; g.grounded=true;
     await sleep2(250);
     const before=g.roomDoorState.get(door.id)?.open??false;
     const promptBefore=g.prompt;
     const tapped=g.tapDoor(0,0); await sleep2(800);
     const after=g.roomDoorState.get(door.id)?.open??false;
     g.player.set(door.x-door.nx*1.6,y,door.z-door.nz*1.6);
     g.yaw=Math.atan2(-door.nx,-door.nz); await sleep2(200);
     const tapped2=g.tapDoor(0,0); await sleep2(800);
     const after2=g.roomDoorState.get(door.id)?.open??false;
     return {map:g.mapId,doorId:door.id,before,tapped,after,tapped2,after2,promptBefore};
   });
 };
 for(const map of ['school','house','hospital','castle']) console.log('TAPDOOR',JSON.stringify(await tapTest(map)));
 await startMap('school');
 const locked=await page.evaluate(async()=>{
   const g=window.__game; const sleep2=ms=>new Promise(r=>setTimeout(r,ms));
   const id=g.castle.puzzle.doorIdByCode['101']; const door=g.castle.roomDoors[id];
   g.player.set(door.x+door.nx*1.6,0,door.z+door.nz*1.6);
   g.yaw=Math.atan2(door.nx,door.nz); g.pitch=0; await sleep2(250);
   const tapped=g.tapDoor(0,0); await sleep2(500);
   return {tapped,open:g.roomDoorState.get(id)?.open??false,locked:g.doorLocked(id),message:g.message};
 });
 console.log('LOCKED101',JSON.stringify(locked));
 const fpsTest=await page.evaluate(async()=>{
   const g=window.__game; const sleep2=ms=>new Promise(r=>setTimeout(r,ms));
   g.setFpsCap(120); await sleep2(1000); const cap120={fps:g.fpsReal,ms:Math.round(g.frameMsReal)};
   g.setFpsCap(30); await sleep2(1200); const cap30={fps:g.fpsReal,ms:Math.round(g.frameMsReal)};
   const hud30=document.querySelector('[data-fps]')?.textContent?.trim();
   g.setFpsCap(120);
   const stall=setInterval(()=>{const t=performance.now();while(performance.now()-t<90){}},120);
   await sleep2(1200); const stalled={fps:g.fpsReal,ms:Math.round(g.frameMsReal)};
   clearInterval(stall);
   const hudStall=document.querySelector('[data-fps]')?.textContent?.trim();
   return {cap120,cap30,hud30,stalled,hudStall};
 });
 console.log('FPS',JSON.stringify(fpsTest));
 await browser.close();
}finally{server.kill();}
