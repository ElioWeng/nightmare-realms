// 四图扫描资产重建:出生竖屏/横屏 + 走廊/大厅 最高档截图 + 扫描加载/回归读数
// 用法: npm run build && node scripts/realism3-shots.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = Number(process.env.PORT || 4198);
const OUT = process.env.HOME + '/workspace/your_files/realism3/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// [map, x,y,z, yaw, pitch, label, portrait]
const shots = [
  ['school', null, null, null, null, null, 'spawn-portrait', true],
  ['school', null, null, null, null, null, 'spawn', false],
  ['school', 0, 0, -6, 1.57, 0, 'corridor', false],
  ['castle', null, null, null, null, null, 'spawn-portrait', true],
  ['castle', null, null, null, null, null, 'spawn', false],
  ['castle', 3.2, 0, -1.5, 0.18, 0.02, 'hall', false],
  ['hospital', null, null, null, null, null, 'spawn-portrait', true],
  ['hospital', null, null, null, null, null, 'spawn', false],
  ['hospital', -10, 0, 0, 1.57, 0, 'corridor', false],
  ['house', null, null, null, null, null, 'spawn-portrait', true],
  ['house', null, null, null, null, null, 'spawn', false],
  ['house', -3, 4, 1, 2.6, 0, 'living', false],
];
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const [map, x, y, z, yaw, pitch, label, portrait] of shots.filter(([m,,,,,,l]) => !process.env.ONLY || process.env.ONLY.split(',').includes(m + '-' + l))) {
    const ctx = await browser.newContext({ viewport: portrait ? { width: 390, height: 844 } : { width: 844, height: 390 } });
    await ctx.addInitScript(() => { localStorage.setItem('nightmare-quality3', 'max'); localStorage.setItem('nightmare-intro-off', '1'); });
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('PAGEERROR', map, label, e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const info = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game; g.setDifficulty('low'); g.start(0, 777); g.setQualityMode('max');
      if (x !== null) { g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; } g.grounded = true;
      g.ghosts.forEach(gh => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; }); g.renderer.setPixelRatio(1);
      return { spawn: [g.player.x, g.player.y, g.player.z].map(v => +v.toFixed(2)), yaw: +g.yaw.toFixed(2), pitch: +g.pitch.toFixed(2) };
    }, [x, y, z, yaw, pitch]);
    // 等扫描资产加载完(最高档懒加载),最多 60s
    await page.waitForFunction(() => {
      const s = window.__game.getDebugState().scanned;
      return s.group || s.failed > 0;
    }, null, { timeout: 60000 }).catch(() => console.log('SCANNED TIMEOUT', map, label));
    await page.waitForTimeout(2500);
    const dbg = await page.evaluate(() => window.__game.getDebugState().scanned);
    await page.screenshot({ path: `${OUT}after-${map}-${label}.png`, timeout: 180000, animations: 'allow' });
    console.log(map, label, JSON.stringify(info), 'scanned', JSON.stringify(dbg));
    await ctx.close();
  }
  await browser.close();
} finally { server.kill(); }
