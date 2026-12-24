import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT = 4198;
const OUT = process.env.HOME + '/workspace/your_files/school/';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 777);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    g.triggerLightning();
  });
  await sleep(1500);
  const shots = [
    ['concrete-classroom.png', -15, 4, -12.6, -15, -19, -0.05],
    ['concrete-corridor.png', 14, 4, -9.7, -14, -9.7, 0],
    ['concrete-stair.png', 26.5, 0, 12.5, 26.5, 2, 0.12],
    ['concrete-courtyard.png', 0, 0, 13, 0, -8, 0.2],
  ];
  for (const [name, x, y, z, tx, tz, pitch] of shots) {
    await page.evaluate(([x, y, z, tx, tz, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z);
      g.yaw = Math.atan2(-(tx - x), -(tz - z));
      g.pitch = pitch;
      g.grounded = true;
    }, [x, y, z, tx, tz, pitch]);
    await sleep(1200);
    await page.screenshot({ path: OUT + name, timeout: 120000 });
    console.log('shot', name);
  }
  await browser.close();
} finally { server.kill(); }
