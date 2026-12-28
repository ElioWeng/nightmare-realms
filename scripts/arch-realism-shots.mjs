// 建筑本体真实化截图：四图走廊/大厅竖屏 + realism 统计
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4225;
const OUT = process.env.HOME + '/workspace/your_files/arch-realism/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAPS = (process.env.ONLY ? process.env.ONLY.split(',') : null) ? [
  ['school', -19, 4, -9.7, -Math.PI / 2 + 0.12, -0.02],
  ['castle', 0, 0, 5.6, 0, 0.02],
  ['hospital', -24, 0, -8, -Math.PI / 2, 0],
  ['house', 2.65, 4, 2.6, 0, -0.05],
].filter(([m]) => process.env.ONLY.split(',').includes(m)) : [
  ['school', -19, 4, -9.7, -Math.PI / 2 + 0.12, -0.02],
  ['castle', 0, 0, 5.6, 0, 0.02],
  ['hospital', -24, 0, -8, -Math.PI / 2, 0],
  ['house', 2.65, 4, 2.6, 0, -0.05],
];
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  for (const [map, x, y, z, yaw, pitch] of MAPS) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const stats = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.setQualityMode?.('max');
      g.setDifficulty('low'); g.start(0, 4242);
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      let s = null;
      g.castle.group.traverse((o) => { if (o.name === 'realism-pass') s = o.userData.stats; });
      return s;
    }, [x, y, z, yaw, pitch]);
    console.log(map, 'stats', JSON.stringify(stats));
    await page.waitForTimeout(2500);
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}${map}-arch-portrait.png`, timeout: 120000 });
    console.log('shot', map);
    await page.close();
  }
  await browser.close();
} finally { server.kill(); }
