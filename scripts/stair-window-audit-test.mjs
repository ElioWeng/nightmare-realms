// 三图全部楼梯逐组逐层真实物理上下 + 窗户跳撞封死审计 + 每组楼梯截图
// 学校3组×4层间 / 古堡5组×2层间 / 医院4组×2层间
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4199;
const OUT = process.env.HOME + '/workspace/your_files/stair-window';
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

// 页面内通用 helpers（字符串注入，避免重复）
const HELPERS = `
  const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
  const faceTo = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
  var maxDy = 0, lastY = null;
  const walkTo = (tx, tz, maxSec = 10) => {
    let maxPen = 0;
    for (let i = 0; i < maxSec * 60; i++) {
      faceTo(tx, tz); g.setMoveInput(0, 0.9); g.movePlayer(1 / 60);
      if (lastY !== null) maxDy = Math.max(maxDy, Math.abs(g.player.y - lastY));
      lastY = g.player.y;
      maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
      if (Math.hypot(tx - g.player.x, tz - g.player.z) < 0.4) break;
    }
    g.setMoveInput(0, 0);
    return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2),
      dist: +Math.hypot(tx - g.player.x, tz - g.player.z).toFixed(2), maxPen: +maxPen.toFixed(3) };
  };
  const place = (x, y, z) => {
    g.player.set(x, y, z); g.grounded = true; g.vy = 0; g.jumpGroundY = y;
    g.hiddenIn = null; g.crouched = false; g.landStun = 0; lastY = y;
  };
  // 跳+前推撞窗：返回是否越过窗平面
  const jumpAtWindow = (x, y, z, tx, tz, plane) => {
    place(x, y, z); faceTo(tx, tz);
    g.setMoveInput(0, 1);
    for (let i = 0; i < 20; i++) g.movePlayer(1 / 60);
    g.jump();
    let crossed = false;
    for (let i = 0; i < 150; i++) {
      faceTo(tx, tz); g.setMoveInput(0, 1); g.movePlayer(1 / 60);
      if (plane.axis === 'x' && Math.sign(g.player.x - plane.v) === plane.out) crossed = true;
      if (plane.axis === 'z' && Math.sign(g.player.z - plane.v) === plane.out) crossed = true;
    }
    g.setMoveInput(0, 0);
    return { crossed, x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
  };
`;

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

  const shot = async (map, name, x, y, z, tx, tz) => {
    await page.evaluate(([x, y, z, tx, tz]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.grounded = true; g.vy = 0;
      g.yaw = Math.atan2(-(tx - x), -(tz - z)); g.pitch = -0.06;
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    }, [x, y, z, tx, tz]);
    await sleep(900);
    await page.screenshot({ timeout: 120000, path: `${OUT}/${map}-${name}.png` });
  };

  // ================= 学校 =================
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const school = await page.evaluate((HELPERS) => {
    const g = window.__game;
    eval(HELPERS.replaceAll('const ', 'var '));
    g.setDifficulty('low'); g.start(0, 777); parkGhosts();
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
    const F = 4;
    const stairs = [
      { name: 'west', x0: -30, x1: -23, entryZ: 15, depth: 5.4 },
      { name: 'east', x0: 23, x1: 30, entryZ: 15, depth: 5.4 },
      { name: 'center', x0: -4, x1: 4, entryZ: -11.5, depth: 6.6 },
    ];
    const bad = [];
    for (const s of stairs) {
      const w = s.x1 - s.x0;
      for (const dirUp of [true, false]) {
        for (let f = 0; f < 4; f++) {
          const y0 = dirUp ? f * F : (f + 1) * F;
          const y1 = dirUp ? (f + 1) * F : f * F;
          const ax = s.x0 + w / 4, bx = s.x1 - w / 4;
          const startX = dirUp ? ax : bx;
          const endX = dirUp ? bx : ax;
          place(startX, y0, s.entryZ - 0.8);
          maxDy = 0;
          walkTo(startX, s.entryZ - s.depth, 8);
          walkTo(endX, s.entryZ - s.depth, 5);
          const end = walkTo(endX, s.entryZ - 0.8, 8);
          if (Math.abs(g.player.y - y1) > 0.6 || end.maxPen > 0.06 || maxDy > 0.3) {
            bad.push({ stair: s.name, dirUp, f, y: +g.player.y.toFixed(2), want: y1, maxPen: end.maxPen, maxDy: +maxDy.toFixed(3) });
          }
        }
      }
    }
    // 窗户跳撞：东翼5F走廊窗 / 西翼4F / 北走廊5F / 东翼1F外窗(实墙) / 北教室外窗
    const wins = [
      { name: 'east-facade-5F', r: jumpAtWindow(21.6, 16, 12, 19, 12, { axis: 'x', v: 20, out: -1 }) },
      { name: 'west-facade-4F', r: jumpAtWindow(-21.6, 12, 1, -19, 1, { axis: 'x', v: -20, out: 1 }) },
      { name: 'north-facade-5F', r: jumpAtWindow(2.5, 16, -9.6, 2.5, -6, { axis: 'z', v: -8, out: 1 }) },
      { name: 'east-outer-3F', r: jumpAtWindow(28.6, 8, 5.5, 31, 5.5, { axis: 'x', v: 30, out: 1 }) },
      { name: 'north-outer-2F', r: jumpAtWindow(-15, 4, -17.6, -15, -20, { axis: 'z', v: -19, out: -1 }) },
    ];
    return { bad, wins };
  }, HELPERS);
  check('学校3组楼梯×4层间上下', school.bad.length === 0, JSON.stringify(school.bad));
  for (const w of school.wins) check(`学校窗封死 ${w.name}`, !w.r.crossed, JSON.stringify(w.r));
  await shot('school', 'stair-east', 24.75, 0, 14.2, 24.75, 9.6);
  await shot('school', 'stair-west', -28.25, 4, 14.2, -28.25, 9.6);
  await shot('school', 'stair-center', -2, 0, -12.3, -2, -18.4);

  // ================= 古堡 =================
  await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const castle = await page.evaluate((HELPERS) => {
    const g = window.__game;
    eval(HELPERS.replaceAll('const ', 'var '));
    g.setDifficulty('low'); g.start(0, 888); parkGhosts();
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
    const defs = [
      { name: 'NW', entryZ: -15.4, uSign: -1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, -16.25], door: [-26.8, -16.25] },
      { name: 'NE', entryZ: -15.4, uSign: -1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, -16.25], door: [26.8, -16.25] },
      { name: 'SW', entryZ: 7.4, uSign: 1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, 8.25], door: [-26.8, 8.25] },
      { name: 'SE', entryZ: 7.4, uSign: 1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, 8.25], door: [26.8, 8.25] },
      { name: 'C', entryZ: -15.4, uSign: -1, vOriginX: -4.6, vSign: 1, width: 9.2, out: [0, -13.2], door: [0, -15.4] },
    ];
    const bad = [];
    for (const s of defs) {
      const margin = s.width > 8 ? 0.4 : 0.35;
      const well = s.width > 8 ? 0.8 : 0.7;
      const flightW = (s.width - margin * 2 - well) / 2;
      const aVc = margin + flightW / 2;
      const bVc = margin + flightW + well + flightW / 2;
      const W = (u, v) => [s.vOriginX + s.vSign * v, s.entryZ + s.uSign * u];
      place(s.out[0], 0, s.out[1]);
      maxDy = 0;
      for (let seg = 0; seg < 2; seg++) {
        walkTo(s.door[0], s.door[1]);
        walkTo(...W(0.85, aVc)); walkTo(...W(7.4, aVc));
        walkTo(...W(7.4, bVc)); walkTo(...W(0.85, bVc));
        walkTo(s.door[0], s.door[1]); walkTo(s.out[0], s.out[1]);
      }
      const upY = g.player.y;
      for (let seg = 0; seg < 2; seg++) {
        walkTo(s.door[0], s.door[1]);
        walkTo(...W(0.85, bVc)); walkTo(...W(7.4, bVc));
        walkTo(...W(7.4, aVc)); walkTo(...W(0.85, aVc));
        walkTo(s.door[0], s.door[1]); walkTo(s.out[0], s.out[1]);
      }
      if (upY < 10.2 || g.player.y > 0.6 || maxDy > 0.3) {
        bad.push({ stair: s.name, upY: +upY.toFixed(2), downY: +g.player.y.toFixed(2), maxDy: +maxDy.toFixed(3) });
      }
    }
    const wins = [
      { name: 'south-2F', r: jumpAtWindow(11, 5.4, 14.2, 11, 17, { axis: 'z', v: 16, out: 1 }) },
      { name: 'north-2F', r: jumpAtWindow(11, 5.4, -22.4, 11, -25, { axis: 'z', v: -24, out: -1 }) },
      { name: 'east-3F', r: jumpAtWindow(32.4, 10.8, -3.5, 35, -3.5, { axis: 'x', v: 34, out: 1 }) },
    ];
    return { bad, wins };
  }, HELPERS);
  check('古堡5组楼梯上下', castle.bad.length === 0, JSON.stringify(castle.bad));
  for (const w of castle.wins) check(`古堡窗封死 ${w.name}`, !w.r.crossed, JSON.stringify(w.r));
  await shot('castle', 'stair-SE', -30.5, 0, 8.25, -30.5, 14.5);
  await shot('castle', 'stair-center', -2.3, 0, -16.2, -2.3, -22.5);

  // ================= 医院 =================
  await page.goto(`http://127.0.0.1:${PORT}/?map=hospital`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const hosp = await page.evaluate((HELPERS) => {
    const g = window.__game;
    eval(HELPERS.replaceAll('const ', 'var '));
    g.setDifficulty('low'); g.start(0, 999); parkGhosts();
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
    const bad = [];
    for (const [name, sx, sz] of [['NW', -1, -1], ['NE', 1, -1], ['SW', -1, 1], ['SE', 1, 1]]) {
      place(sx * 25.5, 0, sz * 8);
      maxDy = 0;
      for (let seg = 0; seg < 2; seg++) {
        walkTo(sx * 29.45, sz * 7.7); walkTo(sx * 29.45, sz * 13.3);
        walkTo(sx * 32.55, sz * 13.3); walkTo(sx * 32.55, sz * 7.7);
        walkTo(sx * 25.5, sz * 8);
      }
      const upY = g.player.y;
      for (let seg = 0; seg < 2; seg++) {
        walkTo(sx * 32.55, sz * 7.7); walkTo(sx * 32.55, sz * 13.3);
        walkTo(sx * 29.45, sz * 13.3); walkTo(sx * 29.45, sz * 7.7);
        walkTo(sx * 25.5, sz * 8);
      }
      if (upY < 7.6 || g.player.y > 0.4 || maxDy > 0.3) {
        bad.push({ stair: name, upY: +upY.toFixed(2), downY: +g.player.y.toFixed(2), maxDy: +maxDy.toFixed(3) });
      }
    }
    const wins = [
      { name: 'north-3F', r: jumpAtWindow(10, 8, -12.4, 10, -15, { axis: 'z', v: -14, out: -1 }) },
      { name: 'south-2F', r: jumpAtWindow(-10, 4, 12.4, -10, 15, { axis: 'z', v: 14, out: 1 }) },
      { name: 'east-2F', r: jumpAtWindow(32.4, 4, 0, 35, 0, { axis: 'x', v: 34, out: 1 }) },
    ];
    return { bad, wins };
  }, HELPERS);
  check('医院4组楼梯上下', hosp.bad.length === 0, JSON.stringify(hosp.bad));
  for (const w of hosp.wins) check(`医院窗封死 ${w.name}`, !w.r.crossed, JSON.stringify(w.r));
  await shot('hospital', 'stair-SE', 29.45, 0, 7.2, 29.45, 13.5);
  await shot('hospital', 'stair-NW', -32.55, 4, -7.2, -32.55, -13.5);

  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `FAILURES: ${failList.join(', ')}`);
process.exit(fails ? 1 : 0);
