import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT=4199, OUT=process.env.HOME+'/workspace/your_files/school/';
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/`);if(r.ok)break;}catch{} await sleep(500);}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const page=await browser.newPage({viewport:{width:844,height:390}});
 page.on('pageerror',e=>console.log('PAGEERROR',e.message));
 await page.goto(`http://127.0.0.1:${PORT}/?map=school`,{waitUntil:'load'});
 await page.waitForFunction(()=>window.__game,null,{timeout:180000});
 await page.evaluate(()=>{const g=window.__game;g.start(0,777);g.ghosts.forEach(gh=>{gh.waitTimer=99999;gh.pos.set(0,-60,0);});});
 await sleep(1000);
 // courtyard look-up shot first
 await page.evaluate(()=>{const g=window.__game;g.player.set(0,0,14);g.yaw=0;g.pitch=0.42;g.grounded=true;});
 await sleep(1500);
 await page.screenshot({path:OUT+'courtyard-look-up.png',timeout:120000});
 console.log('shot courtyard-look-up');
 const STAIRS=[
  ['west',-28.25,-24.75,14.6,10.0],
  ['east',24.75,28.25,14.6,10.0],
  ['center',-2,2,-12.2,-18.0],
 ];
 for(const [name,ax,bx,ez,lz] of STAIRS){
  const res=await page.evaluate(([ax,bx,ez,lz])=>{
   const g=window.__game;
   const floors=[];
   const walkTo=(tx,tz,maxSec=14)=>{
     for(let i=0;i<maxSec*60;i++){
       const dx=tx-g.player.x,dz=tz-g.player.z;
       if(Math.hypot(dx,dz)<0.35)break;
       g.yaw=Math.atan2(-dx,-dz);g.pitch=0.05;g.setMoveInput(0,0.85);g.movePlayer(1/60);
     }
     g.setMoveInput(0,0);
   };
   g.player.set(ax,0,ez);g.grounded=true;g.velY=0;
   floors.push(Math.round(g.player.y/4)+1);
   for(let f=0;f<4;f++){
     walkTo(ax,ez); walkTo(ax,lz); // cross platform then A flight
     walkTo(bx,lz);            // cross landing
     walkTo(bx,ez);            // B flight up to next floor entry
     floors.push(Math.round(g.player.y/4)+1);
   }
   const topY=g.player.y;
   for(let f=0;f<4;f++){
     walkTo(bx,lz); walkTo(ax,lz); walkTo(ax,ez);
     floors.push(Math.round(g.player.y/4)+1);
   }
   return {floors,topY:+topY.toFixed(2),endY:+g.player.y.toFixed(2),end:[+g.player.x.toFixed(1),+g.player.z.toFixed(1)]};
  },[ax,bx,ez,lz]);
  console.log(name,JSON.stringify(res));
  // mid-stair screenshot: place on A flight 2F
  await page.evaluate(([ax,ez,lz])=>{const g=window.__game;g.player.set(ax,6,(ez+lz)/2);g.yaw=ez>lz?0:Math.PI;g.pitch=0.12;g.grounded=true;},[ax,ez,lz]);
  await sleep(1200);
  await page.screenshot({path:OUT+`stair-${name}-walk.png`,timeout:120000});
  console.log('shot stair-'+name);
 }
 await browser.close();
}finally{server.kill();}
