// 房间门测试：两图每扇门 关门挡路 -> 交互开门 -> 真实走过 -> 关门 -> 女鬼推开
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4195;
const OUT = process.env.HOME + '/workspace/your_files/key-random';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const failList = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) { fails++; failList.push(name); }
};
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const map of (process.argv[2] ? [process.argv[2]] : ['castle', 'hospital', 'school'])) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate(() => {
      const g = window.__game;
      const F = g.floorH;
      const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      const faceTo = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
      const walkTo = (tx, tz, maxSec) => {
        for (let i = 0; i < maxSec * 60; i++) {
          faceTo(tx, tz); g.setMoveInput(0, 0.9); g.movePlayer(1 / 60);
          if (Math.hypot(tx - g.player.x, tz - g.player.z) < 0.45) break;
        }
        g.setMoveInput(0, 0);
      };
      const out = { total: g.castle.roomDoors.length, closedInit: 0, halfInit: 0, bad: [] };
      for (const door of g.castle.roomDoors) {
        if (door.initialAnim === 0) out.closedInit++; else out.halfInit++;
        g.start(0, 555);
        parkGhosts();
        // 关门
        g.applyRoomDoorState(door.id, false);
        for (let i = 0; i < 12; i++) g.updateRoomDoorAnim(0.1);
        const y = door.floor * F;
        const ax = door.x + door.nx * 1.45, az = door.z + door.nz * 1.45;
        const bx = door.x - door.nx * 2.1, bz = door.z - door.nz * 2.1;
        g.player.set(ax, y, az); g.vy = 0; g.grounded = true; g.crouched = false;
        walkTo(bx, bz, 3.5);
        const sideAfterClosed = (g.player.x - door.x) * door.nx + (g.player.z - door.z) * door.nz;
        const blocked = sideAfterClosed > 0.15;
        // 回到 A 侧交互开门
        g.player.set(ax, y, az); g.vy = 0; g.grounded = true;
        g.updatePrompt();
        const prompt = g.prompt;
        g.interact();
        for (let i = 0; i < 12; i++) g.updateRoomDoorAnim(0.1);
        const opened = g.roomDoorOpen(door.id);
        let sideAfterOpen = 99;
        for (const lane of [0, 0.55, -0.55]) {
          g.player.set(ax - door.nz * lane, y, az + door.nx * lane);
          g.vy = 0; g.grounded = true;
          walkTo(bx - door.nz * lane, bz + door.nx * lane, 4.5);
          sideAfterOpen = Math.min(sideAfterOpen,
            (g.player.x - door.x) * door.nx + (g.player.z - door.z) * door.nz);
          if (sideAfterOpen < -0.8) break;
        }
        const crossed = sideAfterOpen < -0.8;
        // 关门后女鬼推开
        g.applyRoomDoorState(door.id, false);
        for (let i = 0; i < 12; i++) g.updateRoomDoorAnim(0.1);
        const gh = g.ghosts[0];
        gh.pos.set(ax, y, az);
        g.updateRoomDoorAnim(0.1);
        const ghostOpened = g.roomDoorState.get(door.id)?.open === true;
        parkGhosts();
        if (!blocked || !opened || !crossed || !ghostOpened) {
          out.bad.push({
            id: door.id, floor: door.floor, x: door.x, z: door.z,
            blocked, opened, crossed, ghostOpened, prompt,
            sideClosed: +sideAfterClosed.toFixed(2), sideOpen: +sideAfterOpen.toFixed(2),
          });
        }
      }
      return out;
    });
    console.log(map, JSON.stringify(res));
    check(`${map} 房间门数量`, res.total >= 30, `${res.total}扇 关${res.closedInit}/半开${res.halfInit}`);
    check(`${map} 每扇门关挡/开进/女鬼推开`, res.bad.length === 0,
      res.bad.slice(0, 6).map((b) => `#${b.id}@${b.floor}F(${b.x},${b.z}) blk=${b.blocked} open=${b.opened} cross=${b.crossed} ghost=${b.ghostOpened} prompt=${b.prompt}`).join(' '));
    // 门截图：站一扇关着的门前
    await page.evaluate(() => {
      const g = window.__game;
      localStorage.setItem('nightmare-intro-off', '1');
      g.start(0, 555);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      const door = g.castle.roomDoors.find((d) => d.floor === 0) || g.castle.roomDoors[0];
      g.applyRoomDoorState(door.id, false);
      for (let i = 0; i < 12; i++) g.updateRoomDoorAnim(0.1);
      g.player.set(door.x + door.nx * 2.6, door.floor * g.floorH, door.z + door.nz * 2.6);
      g.yaw = Math.atan2(-(door.x - g.player.x), -(door.z - g.player.z));
      g.pitch = -0.04;
    });
    await sleep(1500);
    await page.screenshot({ path: `${OUT}/${map}-room-door.png`, timeout: 120000 });
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL: ${failList.join('; ')}` : '\nALL PASS');
process.exit(fails ? 1 : 0);
