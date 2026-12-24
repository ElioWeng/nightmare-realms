#!/usr/bin/env node
/** 修复后问题点复走复截：古堡衣柜全进出、酒窖钥匙拾取、庭院回廊悬空地毯、窗光束、瓶子；医院手术灯；手机 HUD */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/qa-walk/';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({
  executablePath: exe,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const fails = [];
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails.push(name); };

async function openMap(map) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto(map === 'hospital' ? `${BASE}/?map=hospital` : `${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 4242);
    cancelAnimationFrame(g.raf);
    for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.state = 'patrol'; gh.alert = 0; }
  });
  await page.waitForTimeout(400);
  return page;
}
async function shot(page, name) {
  const data = await page.evaluate(() => {
    const g = window.__game;
    g.updateCulling();
    g.updateCameraAndFlashlight(0.016, performance.now() / 1000);
    g.renderer.render(g.scene, g.camera);
    return g.renderer.domElement.toDataURL('image/jpeg', 0.88);
  });
  writeFileSync(OUT + name, Buffer.from(data.split(',')[1], 'base64'));
  console.log('shot', name);
}

// ---- 古堡 ----
{
  const page = await openMap('castle');
  const ward = await page.evaluate(() => {
    const g = window.__game;
    return g.castle.wardrobes.map((w) => {
      g.player.set(w.front.x, w.front.y, w.front.z);
      g.phase = 'playing'; g.hiddenIn = null; g.crouched = false; g.grounded = true;
      const dist = Math.hypot(w.front.x - w.pos.x, w.front.z - w.pos.z);
      g.toggleHide();
      const hidden = !!g.hiddenIn;
      const inPos = [g.player.x, g.player.y, g.player.z];
      g.toggleHide();
      const exitErr = Math.hypot(g.player.x - w.front.x, g.player.z - w.front.z);
      return { id: w.id, dist: +dist.toFixed(2), hidden, exitErr: +exitErr.toFixed(2), inPos: inPos.map((v) => +v.toFixed(1)) };
    });
  });
  console.log('wardrobes', JSON.stringify(ward));
  check('古堡12衣柜全可进出', ward.every((w) => w.hidden && w.dist < 2 && w.exitErr < 0.6));
  const key1 = await page.evaluate(() => {
    const g = window.__game;
    const k = g.castle.keys[1];
    g.player.set(k.pos.x, 0, k.pos.z + 1.1);
    g.phase = 'playing'; g.hiddenIn = null;
    const before = g.keysCollected;
    g.interact();
    return { pos: [k.pos.x, k.pos.y, k.pos.z].map((v) => +v.toFixed(2)), picked: g.keysCollected > before, room: k.room };
  });
  console.log('key1', JSON.stringify(key1));
  check('古堡酒窖钥匙地面可拾', key1.picked, key1.room);
  // 庭院回廊 2F/3F 俯瞰（悬空地毯复查）+ 1F 庭院
  for (const [name, y] of [['recheck-castle-courtyard-1f.jpg', 0], ['recheck-castle-gallery-2f.jpg', 5.4], ['recheck-castle-gallery-3f.jpg', 10.8]]) {
    await page.evaluate((yy) => {
      const g = window.__game;
      g.player.set(8.5, yy, 11.6); g.yaw = 0; g.pitch = -0.32; g.phase = 'playing'; g.hiddenIn = null;
    }, y);
    await page.waitForTimeout(250);
    await shot(page, name);
  }
  // 酒窖（瓶子+钥匙架）与厨房（窗光束）
  await page.evaluate(() => {
    const g = window.__game;
    const k = g.castle.keys[1];
    g.player.set(k.pos.x + 2.2, 0, k.pos.z + 3.4);
    g.yaw = Math.atan2(-(k.pos.x - g.player.x), -(k.pos.z - g.player.z)); g.pitch = -0.05;
    g.phase = 'playing';
  });
  await page.waitForTimeout(250);
  await shot(page, 'recheck-castle-cellar.jpg');
  await page.close();
}
// ---- 医院手术室灯 ----
{
  const page = await openMap('hospital');
  await page.evaluate(() => {
    const g = window.__game;
    g.player.set(13.5, 0, -11.5); g.yaw = Math.atan2(-(16 - 13.5), -(-13 + 11.5)); g.pitch = 0.18;
    g.phase = 'playing';
  });
  await page.waitForTimeout(250);
  await shot(page, 'recheck-hospital-surgery.jpg');
  await page.close();
}
// ---- 手机 HUD ----
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => { window.__game.start(0, 777); });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: OUT + 'recheck-hud-mobile.png', timeout: 120000 });
  console.log('shot recheck-hud-mobile.png');
  await page.close();
}
await browser.close();
console.log(`QA RECHECK DONE fails=${fails.length} ${fails.join(',')}`);
