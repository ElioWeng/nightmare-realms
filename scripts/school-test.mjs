// 学校地图测试：40间全进/3组楼梯1-5上下/10钥匙指定房间拾取逃生/躲藏/门审计/截图
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4196;
const OUT = process.env.HOME + '/workspace/your_files/school';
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
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });

  const res = await page.evaluate(() => {
    const g = window.__game;
    const F = 4;
    const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const faceTo = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
    const walkTo = (tx, tz, maxSec) => {
      let maxPen = 0;
      for (let i = 0; i < maxSec * 60; i++) {
        faceTo(tx, tz); g.setMoveInput(0, 0.9); g.movePlayer(1 / 60);
        if (Math.hypot(tx - g.player.x, tz - g.player.z) < 0.45) break;
      }
      g.setMoveInput(0, 0);
      return maxPen;
    };
    const out = {};
    g.start(0, 777);
    parkGhosts();
    out.spawn = [g.player.x, g.player.y, g.player.z];
    out.rooms = g.castle.rooms.filter((r) => /^\d{3} /.test(r.name)).length;
    out.doors = g.castle.roomDoors.length;
    out.wardrobes = g.castle.wardrobes.length;
    out.keySpots = g.castle.keySpots.length;
    out.keyRooms = [...new Set(g.castle.keySpots.map((s) => s.roomKey))].sort();
    out.layout = g.castle.keys.map((k) => `${k.floor + 1}F:${k.room}`);
    out.waypoints = g.castle.waypoints.length;
    out.ghostSpawns = g.castle.ghostSpawns.length;
    out.ghostSpawnFloors = [...new Set(g.castle.ghostSpawns.map((s) => s.floor))].sort();

    // 40 间全进：开所有门，从门外走进房间中心方向
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
    const roomDoors = g.castle.roomDoors.slice(0, 40);
    out.enterBad = [];
    for (const door of roomDoors) {
      const y = door.floor * F;
      const ax = door.x + door.nx * 1.6, az = door.z + door.nz * 1.6;
      g.player.set(ax, y, az); g.vy = 0; g.grounded = true; g.crouched = false;
      walkTo(door.x - door.nx * 2.2, door.z - door.nz * 2.2, 4);
      const side = (g.player.x - door.x) * door.nx + (g.player.z - door.z) * door.nz;
      if (side > -0.9) out.enterBad.push({ id: door.id, floor: door.floor, x: door.x, z: door.z, side: +side.toFixed(2) });
    }

    // 3 组楼梯 1-5 上下（真实走：入口->折返->上层入口，逐层）
    const stairs = [
      { name: 'west', x0: -30, x1: -23, entryZ: 15, depth: 5.4 },
      { name: 'east', x0: 23, x1: 30, entryZ: 15, depth: 5.4 },
      { name: 'center', x0: -4, x1: 4, entryZ: -11.5, depth: 6.6 },
    ];
    out.stairBad = [];
    for (const s of stairs) {
      const w = s.x1 - s.x0;
      for (const dirUp of [true, false]) {
        for (let f = 0; f < 4; f++) {
          const y0 = dirUp ? f * F : (f + 1) * F;
          const y1 = dirUp ? (f + 1) * F : f * F;
          // A跑在西半，B跑在东半；上行 A->平台->B，下行反之
          const ax = s.x0 + w / 4, bx = s.x1 - w / 4;
          const startX = dirUp ? ax : bx;
          const endX = dirUp ? bx : ax;
          g.player.set(startX, y0, s.entryZ - 0.8);
          g.vy = 0; g.grounded = true; g.crouched = false;
          walkTo(startX, s.entryZ - s.depth, 6);
          walkTo(endX, s.entryZ - s.depth, 4);
          walkTo(endX, s.entryZ - 0.8, 6);
          if (Math.abs(g.player.y - y1) > 0.6) {
            out.stairBad.push({ stair: s.name, dirUp, f, y: +g.player.y.toFixed(2), want: y1 });
          }
        }
      }
    }

    // 10 钥匙拾取 + 逃生
    g.start(0, 888);
    parkGhosts();
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
    out.pickBad = [];
    for (const k of g.castle.keys) {
      const y = k.floor * F;
      g.player.set(k.pos.x, y, k.pos.z + 1.2);
      g.vy = 0; g.grounded = true;
      walkTo(k.pos.x, k.pos.z, 2.5);
      faceTo(k.pos.x, k.pos.z);
      const before = g.keysCollected;
      g.interact();
      if (g.keysCollected !== before + 1) {
        // 换个方向再试
        g.player.set(k.pos.x + 1.2, y, k.pos.z);
        walkTo(k.pos.x, k.pos.z, 2.5);
        faceTo(k.pos.x, k.pos.z);
        g.interact();
      }
      if (g.keysCollected !== before + 1) out.pickBad.push({ room: k.room, floor: k.floor });
    }
    out.keysCollected = g.keysCollected;
    g.player.set(0, 0, 13.2); g.vy = 0; g.grounded = true;
    faceTo(0, 15);
    out.escaped = g.tryDoor();
    out.phase = g.phase;

    // 躲藏点抽查（每层储物柜+讲台+厕所各一）
    g.start(0, 999);
    parkGhosts();
    out.hideBad = [];
    const sample = g.castle.wardrobes.filter((_, i) => i % 7 === 0);
    for (const wd of sample) {
      g.player.set(wd.front.x, wd.pos.y, wd.front.z);
      g.vy = 0; g.grounded = true;
      faceTo(wd.pos.x, wd.pos.z);
      g.toggleHide();
      const inside = !!g.hiddenIn;
      if (inside) g.toggleHide();
      if (!inside || g.hiddenIn) out.hideBad.push({ id: wd.id, floor: wd.floor });
    }
    out.hideSampled = sample.length;
    return out;
  });
  console.log(JSON.stringify(res, null, 1));
  check('school 40间教室', res.rooms === 40, `${res.rooms}`);
  check('school 房间门数量', res.doors === 65, `${res.doors}扇(40教室+15楼梯厕所+10)`);
  check('school 钥匙候选池', res.keySpots >= 24, `${res.keySpots}个`);
  check('school 钥匙指定房间', JSON.stringify(res.keyRooms) === JSON.stringify(['104', '107', '204', '208', '305', '307', '403', '406', '501', '508']), res.keyRooms.join(','));
  check('school 40间全进', res.enterBad.length === 0, JSON.stringify(res.enterBad));
  check('school 3组楼梯1-5上下', res.stairBad.length === 0, JSON.stringify(res.stairBad));
  check('school 10钥匙拾取', res.pickBad.length === 0 && res.keysCollected === 10, JSON.stringify(res.pickBad));
  check('school 校门逃生', res.escaped === true, `phase=${res.phase}`);
  check('school 躲藏抽查', res.hideBad.length === 0, `${res.hideSampled}处 ${JSON.stringify(res.hideBad)}`);
  check('school 女鬼出生池五层', res.ghostSpawnFloors.length === 5, `${res.ghostSpawns}点`);

  // 截图：中庭仰视/教室/走廊/实验室/校长室
  const shots = [
    ['courtyard', 0, 0, 13, 0, 0.35],
    ['classroom', -10, 4, -12.6, 0, 0],
    ['corridor', -18, 8, -9.75, -1.57, 0],
    ['lab', -10, 12, -12.6, 0, 0],
    ['principal', -23, 16, -12.6, 0, 0],
  ];
  for (const [name, x, y, z, yaw, pitch] of shots) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.start(0, 4242);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch;
    }, [x, y, z, yaw, pitch]);
    await sleep(900);
    await page.screenshot({ path: `${OUT}/school-${name}.png`, timeout: 120000 });
    console.log('shot', name);
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAIL: ${failList.join('; ')}`);
process.exit(fails ? 1 : 0);
