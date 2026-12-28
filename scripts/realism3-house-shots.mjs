// 旧宅写实第三轮截图：出生竖屏/横屏(不传送,真实出生构图)+客厅+女儿房，最高画质。
// 用法: npx vite build --outDir /tmp/house-dist && node scripts/realism3-house-shots.mjs
// 单页面复用（只建一次游戏，改视口/传送换机位），无头软渲染下省时。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 5193;
const OUT = process.env.HOME + '/workspace/your_files/realism3/';
mkdirSync(OUT, { recursive: true });
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', '/tmp/house-dist', '--bind', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// [名, 宽, 高, 传送x,y,z,yaw,pitch | null=真实出生]
const SHOTS = [
  ['after-house-spawn-portrait', 390, 844, null],
  ['after-house-spawn-landscape', 844, 390, null],
  ['after-house-living', 960, 540, [-2.15, 4, -0.85, 1.86, -0.04]],
  ['after-house-daughter', 960, 540, [-3.85, 8, -2.45, 0.78, -0.04]],
];
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await ctx.addInitScript(() => { localStorage.setItem('nightmare-quality3', 'high'); localStorage.setItem('nightmare-intro-off', '1'); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=house`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__game, null, { timeout: 600000, polling: 1000 });
  const info = await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 777); g.setQualityMode('max'); g.renderer.setPixelRatio(1);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; }); g.messageTimer = 0;
    return { player: [g.player.x, g.player.y, g.player.z], yaw: g.yaw, pitch: g.pitch };
  });
  console.log('spawn', JSON.stringify(info));
  await page.waitForFunction(() => {
    const s = window.__game.getDebugState().scanned;
    return s.group && s.placements > 0;
  }, null, { timeout: 300000, polling: 1000 }).catch(() => console.log('SCAN TIMEOUT'));
  for (const [name, w, h, tp] of SHOTS) {
    await page.setViewportSize({ width: w, height: h });
    if (tp) {
      await page.evaluate((tp) => {
        const g = window.__game;
        g.player.set(tp[0], tp[1], tp[2]); g.yaw = tp[3]; g.pitch = tp[4]; g.grounded = true;
        g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      }, tp);
    }
    await page.evaluate(() => { window.__game.messageTimer = 0; });
    await page.waitForTimeout(4000);
    const dbg = await page.evaluate(() => window.__game.getDebugState().scanned);
    await page.screenshot({ path: `${OUT}${name}.png`, timeout: 180000 });
    console.log(name, 'scanned', JSON.stringify(dbg));
  }
  await browser.close();
} finally { server.kill(); }
