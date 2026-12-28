// 四图写实第二轮:同机位改前/改后对比 + FPS/楼层/点门/医院走廊柜回归
// 用法: PREFIX=before node scripts/realism2-shots.mjs  (需先 npm run build)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = Number(process.env.PORT || 4197), PREFIX = process.env.PREFIX || 'after';
const OUT = process.env.HOME + '/workspace/your_files/realism2/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// [map, x,y,z, yaw, pitch, label] 室内/走廊/出生点
const shots = [
  ['school', null, null, null, null, null, 'spawn'],
  ['school', 0, 0, -6, 1.57, 0, 'corridor'],
  ['castle', null, null, null, null, null, 'spawn'],
  ['castle', 3.2, 0, -1.5, 0.18, 0.02, 'hall'],
  ['hospital', null, null, null, null, null, 'spawn'],
  ['hospital', -10, 0, 0, 1.57, 0, 'corridor'],
  ['house', null, null, null, null, null, 'spawn'],
  ['house', -3, 4, 1, 2.6, 0, 'living'],
];
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const [map, x, y, z, yaw, pitch, label] of shots.filter(([m,,,,,,l]) => !process.env.ONLY || process.env.ONLY.split(',').includes(m+'-'+l))) {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
    await ctx.addInitScript(() => { localStorage.setItem('nightmare-quality3', 'max'); localStorage.setItem('nightmare-intro-off','1'); });
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('PAGEERROR', map, label, e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const info = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game; g.setDifficulty('low'); g.start(0, 777); g.setQualityMode('max');
      if (x !== null) { g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; } g.grounded = true;
      g.ghosts.forEach(gh => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; }); g.renderer.setPixelRatio(1);
      let meshes = 0; g.castle.group.traverse(o => { if (o.isMesh) meshes++; });
      const rp=g.castle.group.children.find(c=>c.name==='realism-pass'); return { meshes, env: g.scene.environmentIntensity, fog: g.scene.fog?.density, realism: rp?.userData.stats };
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}${PREFIX}-${map}-${label}.png`, timeout: 180000, animations: 'allow' });
    console.log(PREFIX, map, label, JSON.stringify(info));
    await ctx.close();
  }
  if (!process.env.SKIP_REG) {
  // 回归: FPS HUD 真实数字 + 切语言后仍跳动 + 点门/锁门 + 医院走廊无柜
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const reg = await page.evaluate(async () => {
    const g = window.__game; g.setDifficulty('low'); g.start(0, 777);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    await sleep(1500);
    const hud1 = document.body.innerText.match(/(\d+|--)\s*FPS[^\n]*/)?.[0] || 'none';
    const rc1 = g.renderCount ?? -1;
    await sleep(1500);
    const hud2 = document.body.innerText.match(/(\d+|--)\s*FPS[^\n]*/)?.[0] || 'none';
    // 点门: 普通门开/关, 101 锁门不开 (走 tapDoor 同路径若暴露)
    let tap = 'no-api';
    if (typeof g.tapDoorAt === 'function') tap = 'tapDoorAt';
    const doors = g.castle.roomDoors.length;
    const locked = g.castle.roomDoors.filter(d => d.lockMesh?.visible).length;
    return { hud1, hud2, rc1, rc2: g.renderCount ?? -1, tap, doors, lockedVisible: locked };
  });
  console.log('REGRESSION school', JSON.stringify(reg));
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const p2 = await ctx2.newPage();
  await p2.goto(`http://127.0.0.1:${PORT}/?map=hospital`, { waitUntil: 'load' });
  await p2.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const hosp = await p2.evaluate(() => {
    const g = window.__game; g.setDifficulty('low'); g.start(0, 777);
    const w = g.castle.wardrobes || [];
    return { wardrobes: w.length, pos: w.map(x => [Math.round(x.pos.x), Math.round(x.pos.y), Math.round(x.pos.z)]) };
  });
  console.log('REGRESSION hospital', JSON.stringify(hosp));
  await ctx2.close();
  }
  await browser.close();
} finally { server.kill(); }
