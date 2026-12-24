// 全图房间入口可达性审计：每层从中央走廊/大厅/庭院/出生点种子按真实玩家碰撞
// (g.collides) 做 0.25m 网格 BFS，断言每间房内部（内缩 0.8m）有可达格。
// 多矩形房间（L 形/薄条带）按「楼层+房名」合并判定：任一矩形可达即房间可达；
// 薄条矩形内缩后为空（total=0）不算堵死，只报告。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort', '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const [map, floorH, seeds] of [
    ['hospital', 4, [[0, -8], [0, 8], [0, 0], [0, 11.5]]],
    ['castle', 5.4, [[0, 10], [0, 0], [0, -6], [0, 22.6], [-14, -4], [14, -4]]],
    ['school', 4, [[0, 6.5], [0, -9.75], [-21.5, 0], [21.5, 0]]],
  ]) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await page.goto(`http://127.0.0.1:4173/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const result = await page.evaluate(([floorH, seeds]) => {
      const g = window.__game;
      g.start(0, 777);
      g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 99999;
      for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
      for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);
      const rooms = g.castle.rooms;
      const step = 0.25;
      const out = [];
      const maxFloor = Math.max(...rooms.map((r) => r.floor));
      for (let f = 0; f <= maxFloor; f++) {
        const y = f * floorH;
        const fr = rooms.filter((r) => r.floor === f);
        const minX = Math.min(...fr.map((r) => r.x0)) - 2;
        const maxX = Math.max(...fr.map((r) => r.x1)) + 2;
        const minZ = Math.min(...fr.map((r) => r.z0)) - 8;
        const maxZ = Math.max(...fr.map((r) => r.z1)) + 8;
        const nx = Math.ceil((maxX - minX) / step);
        const nz = Math.ceil((maxZ - minZ) / step);
        const free = new Uint8Array(nx * nz);
        for (let iz = 0; iz < nz; iz++) {
          for (let ix = 0; ix < nx; ix++) {
            const x = minX + (ix + 0.5) * step;
            const z = minZ + (iz + 0.5) * step;
            free[iz * nx + ix] = g.collides(x, z, y) ? 0 : 1;
          }
        }
        const seen = new Uint8Array(nx * nz);
        const queue = [];
        for (const [sx, sz] of seeds) {
          // 种子点附近找最近自由格
          let best = -1, bestD = 1e9;
          for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
            if (!free[iz * nx + ix]) continue;
            const x = minX + (ix + 0.5) * step, z = minZ + (iz + 0.5) * step;
            const d = (x - sx) ** 2 + (z - sz) ** 2;
            if (d < bestD) { bestD = d; best = iz * nx + ix; }
          }
          if (best >= 0 && !seen[best]) { seen[best] = 1; queue.push(best); }
        }
        while (queue.length) {
          const cur = queue.pop();
          const cx = cur % nx, cz = (cur / nx) | 0;
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ix = cx + dx, iz = cz + dz;
            if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
            const id = iz * nx + ix;
            if (free[id] && !seen[id]) { seen[id] = 1; queue.push(id); }
          }
        }
        for (const r of fr) {
          let reach = 0, total = 0;
          for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
            const x = minX + (ix + 0.5) * step, z = minZ + (iz + 0.5) * step;
            if (x < r.x0 + 0.8 || x > r.x1 - 0.8 || z < r.z0 + 0.8 || z > r.z1 - 0.8) continue;
            total++;
            if (seen[iz * nx + ix]) reach++;
          }
          out.push({ floor: f + 1, name: r.name, reach, total });
        }
      }
      return out;
    }, [floorH, seeds]);
    // 合并判定：同楼层同名多矩形任一可达即通过
    const grouped = new Map();
    for (const r of result) {
      const k = `${r.floor}|${r.name}`;
      const g = grouped.get(k) ?? { floor: r.floor, name: r.name, reach: 0, total: 0, rects: 0 };
      g.reach += r.reach; g.total += r.total; g.rects++;
      grouped.set(k, g);
    }
    const rooms2 = [...grouped.values()];
    const bad = rooms2.filter((r) => r.reach === 0);
    console.log(`${map}: rects=${result.length} rooms=${rooms2.length} unreachable=${bad.length}`);
    for (const r of bad) console.log(`  UNREACHABLE ${r.floor}F ${r.name} (rects=${r.rects} total=${r.total})`);
    const thinRects = result.filter((r) => r.total === 0);
    if (thinRects.length) {
      console.log(`  thin-strip rects (inner empty, grouped verdict): ${thinRects.length}`);
    }
    const thin = rooms2.filter((r) => r.reach > 0 && r.reach < 8);
    for (const r of thin) console.log(`  THIN ${r.floor}F ${r.name} reachCells=${r.reach}/${r.total}`);
    fails += bad.length;
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ENTRANCE AUDIT ALL PASS' : `ENTRANCE AUDIT FAILS=${fails}`);
process.exit(fails ? 1 : 0);
