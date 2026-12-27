// SHE MUST LIVE 蓝图旧宅验证：截图 + 逐门/躲藏/窗户/保险丝驱魔/铁门通关/楼梯真实移动
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4211;
const OUT = process.env.HOME + '/workspace/your_files/house-blueprint/';
mkdirSync(OUT, { recursive: true });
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
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=house`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 4242);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
  });
  await page.waitForTimeout(3000);
  const shots = [
    ['foyer', 0, 4, -3.75, 0, -0.03],
    ['living-altar', -2.6, 4, -1.2, 0.65, -0.08],
    ['study-cctv', -6, 4, 3.1, Math.PI, -0.08],
    ['kitchen', 6, 4, 1.9, Math.PI, -0.06],
    ['daughter', -3.9, 8, -2.4, 0.85, -0.08],
    ['basement', 3.4, 0, 3.4, 2.4, -0.05],
    ['yard-gate', 0, 4, -15.5, 0, 0.02],
  ];
  for (const [name, x, y, z, yaw, pitch] of shots) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.landStun = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}${name}.png`, timeout: 120000 });
    console.log('shot', name);
  }
  const result = await page.evaluate(() => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    const out = {};
    out.doors = g.castle.roomDoors.length;
    out.doorways = g.castle.doorways.length;
    out.rooms = g.castle.rooms.map((r) => r.name);
    out.hidePerFloor = [0, 1, 2].map((f) => g.castle.wardrobes.filter((w) => w.floor === f).length);
    out.bedHides = g.castle.wardrobes.filter((w) => w.kind === 'bed').length;
    out.windows = (g.castle.houseWindows ?? []).length;
    // 窗户开关
    g.questAction('win2', true);
    out.winOpen = g.houseQ.windows.includes(2);
    out.sashY = +(g.castle.houseWindows.find((w) => w.id === 2).sash.position.y).toFixed(2);
    g.questAction('win2', true);
    out.winClosed = !g.houseQ.windows.includes(2);
    // 假人影实体
    g.houseQ.illusion = 'figure'; g.houseQ.events = 1; g.applyQuestVisuals();
    out.figureVisible = g.houseFigure?.visible === true;
    g.questAction('monitor', true);
    out.monitorClears = g.houseQ.illusion === '';
    // 补给/安抚
    const s0 = g.houseQ.sanity; g.houseQ.sanity = 50;
    g.questAction('supply', true); out.supplySanity = g.houseQ.sanity;
    g.questAction('daughter', true); out.daughterSanity = g.houseQ.sanity;
    // 保险丝 -> 驱魔长按
    g.questAction('fuse', true); out.fuse = g.houseQ.fuse;
    g.player.set(-5.2, 4, -3.6); g.reviveHoldLocal = true;
    g.updateQuest(5.2);
    out.exorcised = g.houseQ.exorcised;
    // 06:00 铁门长按通关
    g.houseQ.stage = 6;
    g.player.set(0, 4, -20.2);
    g.updateQuest(4.2);
    out.gateOpen = g.houseQ.gateOpen;
    out.phase = g.phase;
    g.reviveHoldLocal = false;
    // 楼梯真实移动：1F大厅 -> 2F（朝北走上楼梯），再 B1 楼梯下行
    g.start(0, 4242);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    const walk = (x, y, z, yaw, secs) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0; g.grounded = true; g.vy = 0;
      g.setMoveInput(0, 1);
      for (let i = 0; i < secs * 20; i++) g.movePlayer(1 / 20);
      g.setMoveInput(0, 0);
      return [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)];
    };
    out.stairUp = walk(2.65, 4, 0.6, 0, 4); // 朝 -z 上楼
    out.stairDownB1 = walk(7.3, 4, 5.6, Math.PI / 2, 5); // 朝 -x 下 B1（yaw=pi/2 面向 -x?）
    return out;
  });
  console.log('HOUSE_BLUEPRINT', JSON.stringify(result, null, 1));
  await browser.close();
} finally {
  server.kill();
}
