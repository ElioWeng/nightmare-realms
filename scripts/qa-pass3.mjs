#!/usr/bin/env node
/** 第3遍压力/边界补充：切图来回资源、快速连按、桌面 HUD、帧率采样 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/qa-walk3/';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({
  executablePath: exe,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!c) fails++; };

// 切图来回 4 次：几何/纹理/堆内存不持续涨
const page = await browser.newPage({ viewport: { width: 900, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const samples = [];
for (let i = 0; i < 4; i++) {
  const map = i % 2 ? 'hospital' : 'castle';
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await page.evaluate(() => { window.__game.start(0, 777); });
  await page.waitForTimeout(900);
  samples.push(await page.evaluate((m) => {
    const g = window.__game;
    return {
      map: m,
      geos: g.renderer.info.memory.geometries,
      texs: g.renderer.info.memory.textures,
      heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1,
      colliders: g.castle.colliders.length,
    };
  }, map));
  console.log('switch', JSON.stringify(samples[i]));
}
check('切图4次无页面错误', errors.length === 0, errors.join(';'));
check('切图几何数不持续增长', samples[3].geos <= samples[1].geos * 1.15 + 20,
  `${samples[1].geos}->${samples[3].geos}`);

// 快速连按：躲藏/蹲/跳/交互/暂停各 40 次
const rapid = await page.evaluate(() => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  g.start(0, 31337); g.phase = 'playing';
  for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.alert = 0; }
  let err = '';
  try {
    for (let i = 0; i < 40; i++) {
      g.toggleCrouch(); g.jump(); g.interact(); g.toggleHide();
      for (let s = 0; s < 6; s++) g.movePlayer(1 / 60);
    }
  } catch (e) { err = String(e); }
  return { err, phase: g.phase, y: +g.player.y.toFixed(2), hidden: !!g.hiddenIn, crouched: g.crouched };
});
console.log('rapid', JSON.stringify(rapid));
check('快速连按40轮无异常', !rapid.err && rapid.phase === 'playing');

// 角落挤+贴墙跳：四角各跳 10 次不穿墙出界
const corners = await page.evaluate(() => {
  const g = window.__game, S = g.mapId === 'castle' ? 1.45 : 1;
  const out = [];
  for (const [x, z] of [[-21, -15], [21, -15], [-21, 15], [21, 15]]) {
    g.player.set(x * S * 0.97, 0, z * S * 0.97); g.vy = 0; g.grounded = true; g.hiddenIn = null;
    g.yaw = Math.atan2(x, z);
    g.keysDown.clear(); g.keysDown.add('KeyW');
    for (let i = 0; i < 10; i++) {
      g.jump();
      for (let s = 0; s < 50; s++) g.movePlayer(1 / 60);
    }
    g.keysDown.clear();
    out.push({ x: +g.player.x.toFixed(1), z: +g.player.z.toFixed(1), y: +g.player.y.toFixed(2) });
  }
  return out;
});
console.log('corners', JSON.stringify(corners));
check('四角贴墙跳不掉层', corners.every((c) => c.y >= 0 && c.y < 2));

// 桌面 HUD 截图（停 RAF 后截，快）
await page.evaluate(() => { const g = window.__game; g.start(0, 20261223); cancelAnimationFrame(g.raf); });
await page.waitForTimeout(700);
await page.screenshot({ path: `${OUT}pass3-desktop-hud.png`, timeout: 120000 });
await page.close();
await browser.close();
console.log(fails ? `FAILS=${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
