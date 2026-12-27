import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT=4191, OUT=process.env.HOME+'/workspace/your_files/max-graphics/';
const server=spawn('npx',['vite','preview','--port',String(PORT),'--host','127.0.0.1'],{cwd:process.env.HOME+'/workspace/horror-castle-escape',stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/`);if(r.ok)break;}catch{} await sleep(500);}
 const browser=await chromium.launch({executablePath:process.env.HOME+'/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const shots=[['school',-8,0,8,0.35,0.02],['castle',3.2,0,-1.5,0.18,0.02],['hospital',0,0,10.5,0,0],['house',-3,4,1,2.6,0]];
 for(const [map,x,y,z,yaw,pitch] of shots){
  for(const mode of ['max']){
   const ctx=await browser.newContext({viewport:{width:960,height:540}});
   await ctx.addInitScript(m=>{localStorage.setItem('nightmare-quality3',m);},mode);
   const page=await ctx.newPage();
   page.on('pageerror',e=>console.log('PAGEERROR',map,mode,e.message));
   await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`,{waitUntil:'load'});
   await page.waitForFunction(()=>window.__game,null,{timeout:180000});
   const info=await page.evaluate(([x,y,z,yaw,pitch,mode])=>{
     const g=window.__game; g.setDifficulty('low'); g.start(0,777); g.setQualityMode(mode);
     g.player.set(x,y,z); g.yaw=yaw; g.pitch=pitch; g.grounded=true;
     g.ghosts.forEach(gh=>{gh.pos.set(0,-60,0);gh.waitTimer=99999;});
     const tex=[]; g.castle.group.traverse(o=>{const m=o.material; const mm=Array.isArray(m)?m[0]:m; if(mm?.map?.image?.width) tex.push(mm.map.image.width);});
     return {mode:g.qualityMode,stage:g.qualityStage,post:g.postEnabled,uMax:g.postMat?.uniforms.uMax.value,
       shadow:g.flashlight.shadow.mapSize.x,pr:g.renderer.getPixelRatio(),
       vol:g.volCone?.visible,texMax:Math.max(...tex,0),env:g.scene.environmentIntensity};
   },[x,y,z,yaw,pitch,mode]);
   await page.waitForTimeout(2500);
   await page.screenshot({path:`${OUT}${map}-${mode}.png`,timeout:120000});
   console.log(map,mode,JSON.stringify(info));
   await ctx.close();
  }
 }
 await browser.close();
}finally{server.kill();}
