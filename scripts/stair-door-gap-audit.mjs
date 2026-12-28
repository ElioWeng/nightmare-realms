// 楼梯出口挡路 + 关门缝隙透视 整类审计（Ma 12-28 12:28/12:29 真机截图）
// 楼梯：真实物理步进 movePlayer(1/60) 转向行走，旧宅双梯多路线双向 + 三图抽查
// 门缝：四图每扇门关门后双面射线网格（直射+斜射）穿门洞检测，漏光=bad
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4231, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.OUT || (process.env.HOME + '/workspace/your_files/stair-door-gap');
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
const report = { stairs: {}, doors: {} };

// 路线: [名, 起点[x,y,z], 航点[[x,z]...], 期望y(±0.35), 期望终点附近[x,z]半径]
const ROUTES = {
  house: [
    ['up2F-east', [2.65, 4, 0.8], [[2.65, -5.6], [5.5, -5.6], [5.5, -3.0]], 8, [5.5, -3.0]],
    ['up2F-west', [2.65, 4, 0.8], [[2.65, -5.6], [-0.5, -5.6], [-0.5, -3.0]], 8, [-0.5, -3.0]],
    ['up2F-diagEast', [2.65, 5.6, -2.2], [[5.5, -4.2]], 8, [5.5, -4.2]],
    ['up2F-diagWest', [2.65, 5.6, -2.2], [[-0.8, -4.2]], 8, [-0.8, -4.2]],
    ['up2F-hugEast', [3.15, 4, 0.8], [[3.15, -5.7], [5.5, -5.7]], 8, [5.5, -5.7]],
    ['up2F-hugWest', [2.15, 4, 0.8], [[2.15, -5.7], [-0.5, -5.7]], 8, [-0.5, -5.7]],
    ['down1F-fromEast', [5.5, 8, -5.6], [[2.65, -5.6], [2.65, 0.8]], 4, [2.65, 0.8]],
    ['down1F-fromWest', [-0.5, 8, -5.6], [[2.65, -5.6], [2.65, 0.8]], 4, [2.65, 0.8]],
    ['down1F-diag', [5.5, 8, -3.4], [[2.65, 0.8]], 4, [2.65, 0.8]],
    ['downB1', [7.3, 4, 4.3], [[7.3, 5.6], [2.0, 5.6], [2.0, 4.2]], 0, [2.0, 4.2]],
    ['upB1', [2.0, 0.2, 5.6], [[7.3, 5.6], [7.3, 4.0]], 4, [7.3, 4.0]],
    ['upB1-diag', [2.0, 0.2, 5.6], [[6.8, 3.9]], 4, [6.8, 3.9]],
    ['downB1-hugSouth', [7.3, 4, 4.3], [[7.3, 5.9], [2.0, 5.9], [1.7, 4.3]], 0, [1.7, 4.3]],
    ['upB1-hugNorth', [2.0, 0.2, 5.25], [[7.3, 5.25], [7.3, 4.0]], 4, [7.3, 4.0]],
    ['spawn-to-stair', [0, 4, -4.35], [[0, -0.5], [2.65, 0.8]], 4, [2.65, 0.8]],
  ],
  school: [
    ['west-up', [-28.25, 0, 14.6], [[-28.25, 10.0], [-24.75, 10.0], [-24.75, 14.6]], 4, [-24.75, 14.6]],
    ['west-down', [-24.75, 4, 14.6], [[-24.75, 10.0], [-28.25, 10.0], [-28.25, 14.6]], 0, [-28.25, 14.6]],
    ['east-up', [24.75, 0, 14.6], [[24.75, 10.0], [28.25, 10.0], [28.25, 14.6]], 4, [28.25, 14.6]],
    ['center-up', [-2, 0, -12.2], [[-2, -18.0], [2, -18.0], [2, -12.2]], 4, [2, -12.2]],
    ['center-down', [2, 4, -12.2], [[2, -18.0], [-2, -18.0], [-2, -12.2]], 0, [-2, -12.2]],
  ],
  hospital: [
    ['se-up', [29.5, 0, 7.7], [[29.5, 12.8], [32.5, 12.8], [32.5, 7.7]], 4, [32.5, 7.7]],
    ['se-down', [32.5, 4, 7.7], [[32.5, 12.8], [29.5, 12.8], [29.5, 7.7]], 0, [29.5, 7.7]],
    ['nw-up', [-29.5, 0, -7.7], [[-29.5, -12.8], [-32.5, -12.8], [-32.5, -7.7]], 4, [-32.5, -7.7]],
  ],
  castle: [
    ['nw-up', [-32.2, 0, -16.2], [[-32.2, -23.0], [-28.6, -23.0], [-28.6, -16.2]], 5.4, [-28.6, -16.2]],
    ['nw-down', [-28.6, 5.4, -16.2], [[-28.6, -23.0], [-32.2, -23.0], [-32.2, -16.2]], 0, [-32.2, -16.2]],
    ['se-up', [32.2, 0, 8.2], [[32.2, 15.0], [28.6, 15.0], [28.6, 8.2]], 5.4, [28.6, 8.2]],
  ],
};

try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  for (const map of (process.env.MAPS || 'house,school,hospital,castle').split(',')) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
    await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => {
      const g = window.__game;
      g.setDifficulty('low'); g.start(0, 20251228);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      cancelAnimationFrame(g.raf);
    });
    // ---- 楼梯路线（真实物理）----
    const stairRes = await page.evaluate((routes) => {
      const g = window.__game;
      const out = [];
      for (const [name, start, wps, wantY, wantXZ] of routes) {
        g.player.set(start[0], start[1], start[2]); g.grounded = true; g.vy = 0; g.pitch = 0;
        let minY = start[1], maxY = start[1], stuckSec = 0;
        for (const [tx, tz] of wps) {
          let lastX = g.player.x, lastZ = g.player.z, still = 0;
          for (let i = 0; i < 20 * 60; i++) {
            const dx = tx - g.player.x, dz = tz - g.player.z;
            if (Math.hypot(dx, dz) < 0.32) break;
            g.yaw = Math.atan2(-dx, -dz);
            g.setMoveInput(0, 0.85); g.movePlayer(1 / 60);
            minY = Math.min(minY, g.player.y); maxY = Math.max(maxY, g.player.y);
            if (i % 60 === 59) {
              if (Math.hypot(g.player.x - lastX, g.player.z - lastZ) < 0.05) { still++; stuckSec++; } else still = 0;
              lastX = g.player.x; lastZ = g.player.z;
              if (still >= 4) break; // 卡死 4 秒放弃该航点
            }
          }
          g.setMoveInput(0, 0);
        }
        const end = [g.player.x, g.player.y, g.player.z];
        const ok = Math.abs(end[1] - wantY) < 0.35
          && Math.hypot(end[0] - wantXZ[0], end[1 + 1] - wantXZ[1]) < 0.9;
        out.push({ name, ok, end: end.map((v) => +v.toFixed(2)),
          minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), stuckSec });
      }
      return out;
    }, ROUTES[map]);
    report.stairs[map] = stairRes;
    for (const r of stairRes) check(`${map} stair ${r.name}`, r.ok, JSON.stringify(r));

    // ---- 关门缝隙射线审计 ----
    const doorRes = await page.evaluate(() => {
      const g = window.__game; const THREE = window.__THREE;
      for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, false);
      for (let i = 0; i < 20; i++) g.updateRoomDoorAnim(0.1);
      g.castle.group.updateMatrixWorld(true);
      const holeH = g.mapId === 'house' ? 2.2 : g.mapId === 'school' ? 2.5
        : g.mapId === 'castle' ? 2.8 : 2.45;
      const rc = new THREE.Raycaster();
      const meshes = [];
      g.castle.group.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
        meshes.push({ o, bb });
      });
      const bad = [];
      let leakRays = 0, totalRays = 0;
      for (const d of g.castle.roomDoors) {
        const tx = -d.nz, tz = d.nx;
        const y0 = d.floor * g.floorH;
        let leaks = 0; const examples = [];
        const near = meshes.filter(({ bb }) =>
          bb.max.x > d.x - 3 && bb.min.x < d.x + 3
          && bb.max.z > d.z - 3 && bb.min.z < d.z + 3
          && bb.max.y > y0 - 0.5 && bb.min.y < y0 + holeH + 0.5).map(({ o }) => o);
        for (const side of [1, -1]) {
          for (let t = -d.width / 2 + 0.04; t <= d.width / 2 - 0.03; t += 0.09) {
            for (const h of [0.15, 0.6, 1.1, 1.6, 2.0, holeH - 0.1]) {
              if (h >= holeH) continue;
              for (const dl of [-0.4, 0, 0.4]) {
                if (Math.abs(t + dl) > d.width / 2 - 0.02) continue; // 目标点须落在门洞内,防墙端拐角误报
                const ox = d.x + tx * t + d.nx * side * 0.85;
                const oz = d.z + tz * t + d.nz * side * 0.85;
                if (g.collides(ox, oz, y0)) continue; // 起点在家具/墙里跳过
                const px = d.x + tx * (t + dl), pz = d.z + tz * (t + dl);
                const dir = new THREE.Vector3(px - ox, 0, pz - oz).normalize();
                rc.set(new THREE.Vector3(ox, y0 + h, oz), dir);
                rc.far = 0.85 + 0.8;
                totalRays++;
                const hits = rc.intersectObjects(near, false);
                if (!hits.length) {
                  leaks++; leakRays++;
                  if (examples.length < 3) examples.push(
                    { side, t: +t.toFixed(2), h: +h.toFixed(2), dl });
                }
              }
            }
          }
        }
        if (leaks) bad.push({ id: d.id, floor: d.floor, x: +d.x.toFixed(1),
          z: +d.z.toFixed(1), width: d.width, leaks, examples });
      }
      return { total: g.castle.roomDoors.length, badCount: bad.length, leakRays, totalRays, bad: bad.slice(0, 12) };
    });
    report.doors[map] = doorRes;
    check(`${map} doors sealed`, doorRes.badCount === 0,
      `total=${doorRes.total} bad=${doorRes.badCount} leakRays=${doorRes.leakRays}/${doorRes.totalRays} `
      + JSON.stringify(doorRes.bad.slice(0, 3)));
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  console.log('REPORT', `${OUT}/report.json`, 'fails=', fails);
}
process.exit(fails ? 1 : 0);
