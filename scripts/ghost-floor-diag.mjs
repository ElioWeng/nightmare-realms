// 诊断:各层解锁状态下航点图从1F到各层节点的可达率 + 锁门边拦截数
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT = 4231, BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
  await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const res = await page.evaluate(() => {
    const g = window.__game;
    const F = g.floorH;
    const FLAGS = {
      2: { duty: true, uv: true, fuse: true, power: true },
      3: { duty: true, uv: true, fuse: true, power: true, medical: true, safe204: true },
      4: { duty: true, uv: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true },
      5: { duty: true, uv: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true, broadcast: true },
    };
    const out = [];
    for (const floor of [2, 3, 4, 5]) {
      g.setDifficulty('low'); g.start(0, 20251227 + floor);
      g.applyPuzzleSync({ ...g.puzzle, ...FLAGS[floor] });
      const gh = g.ghosts[0];
      gh.pos.set(-20, 0, -9.75);
      const from = g.nearestNode(gh.pos, gh.pos);
      const nodes = g.castle.waypoints;
      const byY = {};
      nodes.forEach((w, i) => {
        const key = Math.round(w.y / 2) * 2;
        byY[key] = byY[key] || { total: 0, reach: 0 };
        byY[key].total++;
        if (g.findPath(from, i).length > 0) byY[key].reach++;
      });
      // 锁着的门清单
      const pz = g.castle.puzzle;
      const lockedCodes = Object.entries(pz.doorIdByCode).filter(([, id]) => g.doorLocked(id)).map(([c]) => c);
      const lockedStair = pz.stairDoorIds.filter((sd) => g.doorLocked(sd.id)).map((sd) => sd.floor);
      out.push({ floor, fromNode: nodes[from], byY, lockedCodes, lockedStair });
    }
    // 卡死点碰撞诊断
    g.setDifficulty('low'); g.start(0, 1);
    g.applyPuzzleSync({ ...g.puzzle, duty: true, uv: true, fuse: true, power: true });
    const pt = { x: -22.6, z: 13.4 };
    const near = g.castle.colliders.filter((c) => c.maxX > pt.x - 2 && c.minX < pt.x + 2 && c.maxZ > pt.z - 2 && c.minZ < pt.z + 2 && c.maxY > 0.25 && c.minY < 1.9)
      .map((c) => ({ x: [c.minX, c.maxX], z: [c.minZ, c.maxZ], y: [c.minY, c.maxY], tag: c.tag }));
    const grid = [];
    for (let dz = -1; dz <= 1.001; dz += 0.25) {
      let row = '';
      for (let dx = -1; dx <= 1.001; dx += 0.25) row += g.circleCollides(pt.x + dx, pt.z + dz, 0, 0.27) ? '#' : '.';
      grid.push(row);
    }
    // 卡死点单步追踪
    const gh = g.ghosts[0];
    gh.pos.set(pt.x, 0, pt.z); gh.state = 'patrol'; gh.alert = 0; gh.detour = [];
    g.player.set(10, 4, -9.75); g.noiseTier = 0;
    g.pickPatrolTarget(gh);
    const steps = [];
    for (let i = 0; i < 180; i++) {
      g.elapsed += 1 / 30;
      g.updateGhost(gh, 1 / 30);
      g.updateRoomDoorAnim(1 / 30);
      if (i % 15 === 0) steps.push({
        i, pos: [gh.pos.x.toFixed(2), gh.pos.y.toFixed(2), gh.pos.z.toFixed(2)],
        path: `${gh.pathIdx}/${gh.path.length}`,
        node: gh.path[gh.pathIdx] !== undefined ? g.castle.waypoints[gh.path[gh.pathIdx]] : null,
        detour: gh.detour.slice(0, 2).map((d) => [d.x.toFixed(2), d.z.toFixed(2)]),
        stuckT: +gh.stuckT.toFixed(2), stallT: +gh.stallT.toFixed(2),
        speedNow: +gh.speedNow.toFixed(2), rec: gh.recoveries, wait: +gh.waitTimer.toFixed(2),
        staring: gh.staring,
      });
    }
    return { out, stuck: { near, grid, collidesSelf: g.circleCollides(pt.x, pt.z, 0, 0.27) }, steps };
  });
  console.log(JSON.stringify(res.steps, null, 1));
  await browser.close();
} finally { server.kill(); }
