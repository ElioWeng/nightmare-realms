// 女鬼正面近照：巡逻姿态 + 追击姿态（游戏内真实模型，手电照亮）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const PORT = 4199;
const OUT = process.env.HOME + '/workspace/your_files';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1170, height: 760 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => { localStorage.setItem('nightmare-intro-off', '1'); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });

  const setup = (state) => page.evaluate((st) => {
    const g = window.__game;
    g.setDifficulty('low');
    g.start(0, 20261224);
    const gh = g.ghosts[0];
    // 玩家站外前庭开阔处面朝北，女鬼在正前方 3.2m 面对玩家
    g.player.set(0, 0, 20);
    g.yaw = 0; g.pitch = -0.04; g.vy = 0; g.grounded = true;
    gh.pos.set(0, 0, 20 - 3.2);
    gh.yaw = Math.PI; // 面对玩家（+z 方向）
    gh.state = st;
    gh.alert = st === 'chase' ? 1 : 0;
    gh.waitTimer = 99999;
    gh.speedNow = 0;
    gh.lastKnown.copy(g.player);
    return { ghost: [gh.pos.x, gh.pos.y, gh.pos.z], player: [g.player.x, g.player.y, g.player.z], state: gh.state };
  }, state);

  console.log('patrol', JSON.stringify(await setup('patrol')));
  await sleep(1600);
  // 巡逻可能飘走：截图前再对位一次
  await page.evaluate(() => {
    const g = window.__game; const gh = g.ghosts[0];
    gh.pos.set(0, 0, 16.8); gh.yaw = Math.PI; gh.state = 'patrol'; gh.waitTimer = 99999; gh.speedNow = 0;
    g.player.set(0, 0, 20); g.yaw = 0; g.pitch = -0.04;
  });
  await sleep(500);
  await page.screenshot({ path: `${OUT}/ghost-now-1.png`, timeout: 120000 });
  console.log('saved ghost-now-1.png (patrol)');

  console.log('chase', JSON.stringify(await setup('chase')));
  await sleep(900);
  await page.evaluate(() => {
    const g = window.__game; const gh = g.ghosts[0];
    gh.pos.set(0.3, 0, 17.1); gh.yaw = Math.PI; gh.state = 'chase'; gh.alert = 1;
    g.player.set(0, 0, 20); g.yaw = 0; g.pitch = -0.04;
  });
  await sleep(450);
  await page.screenshot({ path: `${OUT}/ghost-now-2.png`, timeout: 120000 });
  console.log('saved ghost-now-2.png (chase)');
  await browser.close();
} finally {
  server.kill();
}
