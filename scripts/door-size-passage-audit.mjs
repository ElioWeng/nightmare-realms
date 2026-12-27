// Ma 12-27晚:门都比较大/过道太窄门一开过不去 -> 四图逐门尺寸+开门走过去审计
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4231, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/door-size';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
const report = {};
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const map of (process.env.MAPS || 'house,school,hospital,castle').split(',')) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
    await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate(() => {
      const g = window.__game;
      g.setDifficulty('low'); g.start(0, 20251227);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      const spawn = { x: g.player.x, y: g.player.y, z: g.player.z, yaw: g.yaw };
      const doors = [];
      for (const d of g.castle.roomDoors) {
        const fy = d.floor * g.floorH;
        // 强制开门(绕锁,只测尺寸/通道)
        g.roomDoorState.set(d.id, { open: true, anim: 0 });
        for (let i = 0; i < 16; i++) g.updateRoomDoorAnim(0.1);
        // 沿门洞法线走过去:两侧1.7m逐0.1测碰撞(中心线)
        // 网格BFS:门两侧1.5m内找真实可走路线(中心线撞家具不算门堵)
        const tx0 = -d.nz, tz0 = d.nx;
        const cell = (a, b) => !g.collides(d.x + d.nx * a + tx0 * b, d.z + d.nz * a + tz0 * b, fy, false);
        const seen = new Set(); const queue = [];
        queue.push([0, 0]); seen.add('0,0'); let reachPos=false, reachNeg=false;
        let reached = false;
        while (queue.length) {
          const [a, b] = queue.shift();
          if (a >= 0.75) reachPos = true; if (a <= -0.75) reachNeg = true; if (reachPos && reachNeg) { reached = true; break; }
          for (const [da, db] of [[0.15,0],[-0.15,0],[0,0.15],[0,-0.15]]) {
            const na = +(a + da).toFixed(2), nb = +(b + db).toFixed(2);
            if (na < -1.5 || na > 1.5 || nb < -1.8 || nb > 1.8) continue;
            const k = `${na},${nb}`; if (seen.has(k)) continue;
            if (!cell(na, nb)) continue;
            seen.add(k); queue.push([na, nb]);
          }
        }
        let blocked = reached ? 0 : 1, firstBlock = reached ? null : 'no-route';
        // 门洞处横向净宽:中心线两侧扫描
        const tx = -d.nz, tz = d.nx;
        let freeL = 0, freeR = 0;
        for (let s = 0.1; s <= 1.2; s += 0.05) { if (!g.collides(d.x + tx * s, d.z + tz * s, fy, false)) freeL = s; else break; }
        for (let s = 0.1; s <= 1.2; s += 0.05) { if (!g.collides(d.x - tx * s, d.z - tz * s, fy, false)) freeR = s; else break; }
        doors.push({
          id: d.id, floor: d.floor, x: +d.x.toFixed(1), z: +d.z.toFixed(1),
          holeW: d.width, leafW: d.leafW, leafH: d.leafH, swing: d.swing,
          blocked, firstBlock, clearW: +(freeL + freeR).toFixed(2),
        });
        g.roomDoorState.set(d.id, { open: false, anim: 1 });
        for (let i = 0; i < 16; i++) g.updateRoomDoorAnim(0.1);
      }
      return { spawn, doors, mapDataFloor: g.getMinimapData?.().player?.floor };
    });
    report[map] = res;
    const badSize = res.doors.filter((d) => d.leafH > 2.4 || (d.leafW > 1.3 && d.holeW <= 1.9));
    const badPass = res.doors.filter((d) => d.blocked > 0);
    check(`${map} 门数`, res.doors.length > 0, `${res.doors.length}扇 leafW ${Math.min(...res.doors.map(d=>d.leafW))}-${Math.max(...res.doors.map(d=>d.leafW))} leafH ${Math.min(...res.doors.map(d=>d.leafH))}-${Math.max(...res.doors.map(d=>d.leafH))}`);
    check(`${map} 尺寸正常`, badSize.length === 0, JSON.stringify(badSize.slice(0, 5)));
    check(`${map} 开门中心线走得过去`, badPass.length === 0, `blocked ${badPass.length} ${JSON.stringify(badPass.slice(0, 8))}`);
    if (map === 'house') {
      check('house 出生玄关1F面朝屋内', res.spawn.y === 4 && Math.abs(res.spawn.yaw) < 0.01, JSON.stringify(res.spawn));
      await page.evaluate(() => { const g = window.__game; g.start(0, 20251227); });
      await sleep(1200);
      await page.screenshot({ path: `${OUT}/house-spawn.png` });
      // 旧宅一扇门开门截图(客厅侧门附近)
      await page.evaluate(() => {
        const g = window.__game;
        const d = g.castle.roomDoors[2];
        g.roomDoorState.set(d.id, { open: true, anim: 0 });
        for (let i = 0; i < 16; i++) g.updateRoomDoorAnim(0.1);
        g.player.set(d.x + d.nx * 2.2, d.floor * g.floorH, d.z + d.nz * 2.2);
        g.yaw = Math.atan2(d.nx, d.nz); g.pitch = 0;
      });
      await sleep(600);
      await page.screenshot({ path: `${OUT}/house-door-open.png` });
    } else {
      await page.evaluate(() => {
        const g = window.__game;
        const d = g.castle.roomDoors.find((x) => x.floor === (g.mapId === 'school' ? 0 : 0)) || g.castle.roomDoors[0];
        g.roomDoorState.set(d.id, { open: true, anim: 0 });
        for (let i = 0; i < 16; i++) g.updateRoomDoorAnim(0.1);
        g.player.set(d.x + d.nx * 2.4, d.floor * g.floorH, d.z + d.nz * 2.4);
        g.yaw = Math.atan2(d.nx, d.nz); g.pitch = 0;
      });
      await sleep(600);
      await page.screenshot({ path: `${OUT}/${map}-door-open.png` });
    }
    await page.close();
  }
  await browser.close();
} finally {
  writeFileSync(`${OUT}/door-size-report.json`, JSON.stringify(report, null, 1));
  server.kill();
}
console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
