import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT = 4197;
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
  });
  await sleep(1500);
  // yaw: faceTo formula yaw=atan2(-(tx-x),-(tz-z)); pitch>0 look up?
  const shots = [
    ['courtyard-look-up.png', 0, 0, 14, 0, -8],   // look west wing
    ['facade-east.png', 8, 0, 4, 20, 4],    // look east wing
    ['facade-north.png', 0, 0, 10, 0, -8],  // look north
    ['facade-courtyard-wide.png', 0, 0, 13, 0, -8],
  ];
  for (const [name, x, y, z, tx, tz] of shots) {
    await page.evaluate(([x, y, z, tx, tz]) => {
      const g = window.__game;
      g.player.set(x, y, z);
      g.yaw = Math.atan2(-(tx - x), -(tz - z));
      g.pitch = 0.42;
      g.grounded = true;
    }, [x, y, z, tx, tz]);
    await sleep(1200);
    await page.screenshot({ path: OUT + name, timeout: 120000 });
    console.log('shot', name);
  }
  const probe = await page.evaluate(() => {
    const g = window.__game;
    const walk = (x,y,z,tx,tz,sec=4) => {
      g.player.set(x,y,z); g.grounded = true;
      for (let i=0;i<sec*60;i++){ g.yaw=Math.atan2(-(tx-g.player.x),-(tz-g.player.z)); g.pitch=0; g.setMoveInput(0,0.9); g.movePlayer(1/60); if (Math.hypot(tx-g.player.x,tz-g.player.z)<0.45) break; }
      g.setMoveInput(0,0);
      return [g.player.x.toFixed(2), g.player.y.toFixed(2), g.player.z.toFixed(2)];
    };
    return {
      westArchIn: walk(-16,0,4,-21.5,4),      // 1F 西拱廊进走廊
      eastArchIn: walk(16,0,4,21.5,4),
      westRail2F: walk(-21.5,4,4,-16,4),      // 2F 护栏应挡住不坠中庭
      eastRail2F: walk(21.5,4,4,16,4),
    };
  });
  console.log('PROBE', JSON.stringify(probe));
  await browser.close();
} finally { server.kill(); }
