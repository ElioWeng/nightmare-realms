import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT=4231, BASE=`http://127.0.0.1:${PORT}`;
const OUT=process.env.HOME+'/workspace/your_files/every-door';
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<40;i++){try{const r=await fetch(BASE+'/');if(r.ok)break}catch{}await sleep(500)}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 for(const [map,code,file] of [['school','107','school-107-open-no-dots.png'],['school','101','school-101-open-no-dots.png'],['school','302','school-steel-door.png']]){
  const page=await browser.newPage({viewport:{width:844,height:390}});
  await page.addInitScript(()=>localStorage.setItem('nightmare-intro-off','1'));
  await page.goto(`${BASE}/?map=${map}`,{waitUntil:'load'});
  await page.waitForFunction(()=>window.__game,null,{timeout:180000});
  await page.evaluate((code)=>{const g=window.__game;g.start(0,20251227);g.ghosts.forEach(x=>{x.waitTimer=99999;x.pos.set(0,-60,0)});g.applyPuzzleSync({...g.puzzle,duty:true});const d=g.castle.roomDoors[g.castle.puzzle.doorIdByCode[code]];if(code!=='302')g.applyRoomDoorState(d.id,true);for(let i=0;i<14;i++)g.updateRoomDoorAnim(0.1);g.player.set(d.x+d.nx*2.9,d.floor*g.floorH,d.z+d.nz*2.9);g.vy=0;g.grounded=true;g.yaw=Math.atan2(-(d.x-g.player.x),-(d.z-g.player.z));g.pitch=-0.05;},code);
  await sleep(1200);
  const spr=await page.evaluate(()=>{const g=window.__game;const out=[];g.scene.traverse(o=>{if(o.isSprite){const v=new (Object.getPrototypeOf(g.player).constructor)();o.getWorldPosition(v);out.push({x:+v.x.toFixed(1),y:+v.y.toFixed(1),z:+v.z.toFixed(1),sx:o.scale.x,op:o.material.opacity})}});return out});
  console.log(code,'sprites',JSON.stringify(spr.slice(0,40)));
  await page.screenshot({path:`${OUT}/${file}`,timeout:120000});await page.close();
 }
 const page=await browser.newPage({viewport:{width:844,height:390}});
 await page.addInitScript(()=>localStorage.setItem('nightmare-intro-off','1'));
 await page.goto(`${BASE}/?map=house`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__game,null,{timeout:180000});
 await page.evaluate(()=>{const g=window.__game;g.start(0,20251227);g.ghosts.forEach(x=>{x.waitTimer=99999;x.pos.set(0,-60,0)});g.player.set(3,4,6.5);g.yaw=Math.PI/2.4;g.pitch=-0.04;});
 await sleep(2200);await page.screenshot({path:`${OUT}/house-living.png`,timeout:120000});
 await browser.close();console.log('shots ok');
}finally{server.kill()}
