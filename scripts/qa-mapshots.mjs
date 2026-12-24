#!/usr/bin/env node
/** 地图清晰度实拍：手机横屏小地图 + 竖屏全屏大图，两图。用法 node scripts/qa-mapshots.mjs before|after */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/qa-walk3/';
mkdirSync(OUT, { recursive: true });
const tag = process.argv[2] || 'before';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({
  executablePath: exe,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
for (const map of ['castle', 'hospital']) {
  // 横屏 844x390：小地图 + 场景明暗
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 20261223);
    for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.alert = 0; }
    cancelAnimationFrame(g.raf); // 停渲染循环，整页截图快很多；小地图 Canvas 定时器不受影响
  });
  await page.waitForTimeout(1400);
  const mini = await page.evaluate(() => {
    const r = document.querySelector('[data-minimap]')?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
  });
  console.log(map, 'minimap rect', JSON.stringify(mini));
  await page.screenshot({ path: `${OUT}map-${tag}-${map}-minimap-landscape.png`, timeout: 120000 });
  // 点开大图（横屏）
  await page.evaluate(() => document.querySelector('[data-minimap]')?.click());
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}map-${tag}-${map}-fullmap-landscape.png`, timeout: 120000 });
  await ctx.close();

  // 竖屏 390x844：大图可读性（最苛刻）
  const ctx2 = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await p2.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await p2.evaluate(() => {
    const g = window.__game;
    g.start(0, 20261223);
    for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.alert = 0; }
    cancelAnimationFrame(g.raf); // 停渲染循环，整页截图快很多；小地图 Canvas 定时器不受影响
  });
  await p2.waitForTimeout(1200);
  await p2.screenshot({ path: `${OUT}map-${tag}-${map}-portrait-hud.png`, timeout: 120000 });
  await p2.evaluate(() => document.querySelector('[data-minimap]')?.click());
  await p2.waitForTimeout(700);
  await p2.screenshot({ path: `${OUT}map-${tag}-${map}-fullmap-portrait.png`, timeout: 120000 });
  await ctx2.close();
  console.log(map, 'done');
}
await browser.close();
console.log('MAPSHOTS DONE', tag);
