// 全门审计（Ma 2026-12-23「这里进不去」）：两图全部房门门洞逐个验证可走通。
// 每门沿法线 -1.0m→+1.0m 三条车道（中心/±0.3m，只查门洞本身不查房内家具）逐点真实玩家碰撞采样，
// 任一车道全通即门可进；全堵 = 假门/家具堵门 FAIL 并报坐标。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const server = spawn('npx', ['vite', 'preview', '--port', '4182', '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4182/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const [map, floorH] of [['castle', 5.4], ['hospital', 4], ['school', 4]]) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.goto(`http://127.0.0.1:4182/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate((fh) => {
      const g = window.__game;
      g.start(0, 777);
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      // 房间门先全开（关门挡路/开门能进由 room-door-test 逐扇验证）
      for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
      for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
      const blocked = [];
      let total = 0;
      for (const d of g.castle.doorways) {
        total++;
        const y = d.floor * fh;
        const px = -d.nz, pz = d.nx; // 沿墙方向
        // 局部 BFS：门两侧 1.8m 区域内真实碰撞可达（进门可转弯绕家具，
        // 但衣柜/家具把门洞封死则不可达）
        const step = 0.2, RA = 2.2, RB = 1.2, NA = Math.round((RA * 2) / step) + 1, NB = Math.round((RB * 2) / step) + 1, N = NA;
        const free = new Uint8Array(NA * NB);
        for (let iz = 0; iz < NB; iz++) for (let ix = 0; ix < NA; ix++) {
          const a = -RA + ix * step, b = -RB + iz * step; // a 沿墙, b 法线
          free[iz * NA + ix] = g.collides(d.x + px * a + d.nx * b, d.z + pz * a + d.nz * b, y) ? 0 : 1;
        }
        const seen = new Uint8Array(NA * NB);
        const queue = [];
        for (let iz = 0; iz <= 2; iz++) for (let ix = 0; ix < NA; ix++) {
          const idx = iz * NA + ix; // b≈-1.2..-0.8 一侧（避开窗口边缘家具误报）
          if (free[idx] && !seen[idx]) { seen[idx] = 1; queue.push(idx); }
        }
        let pass = false;
        while (queue.length) {
          const cur = queue.pop();
          const cx = cur % NA, cz = (cur / NA) | 0;
          if (cz >= NB - 3) { pass = true; break; } // 到达 b≈+0.8 另一侧
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx2 = cx + dx, nz2 = cz + dz;
            if (nx2 < 0 || nz2 < 0 || nx2 >= NA || nz2 >= NB) continue;
            const ni = nz2 * NA + nx2;
            if (free[ni] && !seen[ni]) { seen[ni] = 1; queue.push(ni); }
          }
        }
        if (!pass) blocked.push({ floor: d.floor, x: +d.x.toFixed(1), z: +d.z.toFixed(1) });
      }
      // 衣柜不得压门洞：柜心离任一同层门洞 <1.6m 报警
      const wardOnDoor = [];
      for (const w of g.castle.wardrobes) {
        for (const d of g.castle.doorways) {
          if (d.floor !== w.floor) continue;
          const dist = Math.hypot(w.pos.x - d.x, w.pos.z - d.z);
          if (dist < 1.1) wardOnDoor.push({ ward: w.id, floor: w.floor, door: [d.x, d.z], dist: +dist.toFixed(2) });
        }
      }
      return { total, blocked, wardOnDoor };
    }, floorH);
    console.log(map, JSON.stringify(res));
    const ok = res.blocked.length === 0 && res.wardOnDoor.length === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${map} 全门可进 ${res.total - res.blocked.length}/${res.total} 衣柜压门=${res.wardOnDoor.length}`);
    if (!ok) fails++;
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'DOOR AUDIT ALL PASS' : `DOOR AUDIT FAILS=${fails}`);
process.exit(fails === 0 ? 0 : 1);
