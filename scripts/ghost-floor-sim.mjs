// 女鬼跨楼层真实模拟(Ma 12-27真机:在楼上她不会来抓)
// 场景:合闸后玩家逐层停留(静止不出声),女鬼从1F巡逻,测到达玩家楼层/贴近时间;
// 另测警觉(听见楼上动静 lastKnown 在楼上)上楼抓人。固定步长 updateGhost 真实物理。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const PORT = 4229, BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => { localStorage.setItem('nightmare-intro-off', '1'); window.__TRACE = true; });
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
    // 玩家停留点:各层北走廊中段(207/305/402/501 门前走廊一带)
    const spots = { 2: [10, -9.75], 3: [-10, -9.75], 4: [10, -9.75], 5: [-10, -9.75] };
    for (const floor of [2, 3, 4, 5]) {
      for (const mode of ['patrol', 'alert']) {
        g.setDifficulty('low'); g.start(0, 20251227 + floor);
        g.applyPuzzleSync({ ...g.puzzle, ...FLAGS[floor] });
        const gh = g.ghosts[0];
        // 女鬼放 1F 西翼走廊远端,玩家在目标层走廊静止
        gh.pos.set(-20, 0, -9.75); gh.state = 'patrol'; gh.alert = 0;
        gh.path = []; gh.pathIdx = 0; gh.waitTimer = 0; gh.detour = [];
        const [px, pz] = spots[floor];
        g.player.set(px, (floor - 1) * F, pz);
        g.noiseTier = 0; g.sprinting = false; g.crouched = false;
        if (mode === 'alert') {
          gh.alert = 0.6; gh.lastKnown.copy(g.player);
          g.setMonsterState(gh, 'alert'); g.pathTo(gh, g.player.clone());
        } else {
          g.pickPatrolTarget(gh);
        }
        const dt = 1 / 30;
        const trace = [];
        let tFloor = -1, tNear = -1, maxY = 0;
        const states = {};
        for (let t = 0; t < 240; t += dt) {
          g.elapsed += dt;
          g.updateGhost(gh, dt);
          g.updateRoomDoorAnim(dt);
          states[gh.state] = (states[gh.state] || 0) + dt;
          maxY = Math.max(maxY, gh.pos.y);
          if (tFloor < 0 && Math.abs(gh.pos.y - (floor - 1) * F) < 1.0) tFloor = t;
          if (tNear < 0 && gh.pos.distanceTo(g.player) < 5) tNear = t;
          if (window.__TRACE && mode === 'patrol' && Math.abs(t % 10) < dt / 2) {
            const node = gh.path[gh.pathIdx] !== undefined ? g.castle.waypoints[gh.path[gh.pathIdx]] : null;
            const end = gh.path.length ? g.castle.waypoints[gh.path[gh.path.length - 1]] : null;
            trace.push(`t=${t.toFixed(0)} pos=(${gh.pos.x.toFixed(1)},${gh.pos.y.toFixed(1)},${gh.pos.z.toFixed(1)}) st=${gh.state} path=${gh.pathIdx}/${gh.path.length} node=${node ? `(${node.x},${node.y},${node.z})` : '-'} end=${end ? `(${end.x},${end.y},${end.z})` : '-'} rec=${gh.recoveries} wait=${gh.waitTimer.toFixed(1)}`);
          }
          if (tNear > 0) break;
          if (g.phase !== 'playing') break; // 被抓=到达
        }
        out.push({
          floor, mode,
          tFloor: tFloor < 0 ? null : +tFloor.toFixed(1),
          tNear: tNear < 0 ? null : +tNear.toFixed(1),
          maxY: +maxY.toFixed(2), endY: +gh.pos.y.toFixed(2),
          endDist: +gh.pos.distanceTo(g.player).toFixed(1),
          phase: g.phase,
          trace,
          states: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, Math.round(v)])),
        });
      }
    }
    return out;
  });
  for (const r of res) { const { trace, ...rest } = r; console.log(JSON.stringify(rest)); if (trace?.length) console.log(trace.join('\n')); }
  for (const r of res) {
    if (r.mode === 'alert') {
      check(`警觉上${r.floor}F抓人`, r.tNear !== null && r.tNear <= 90, `到层=${r.tFloor}s 贴近=${r.tNear}s`);
    } else {
      check(`巡逻上${r.floor}F`, r.tFloor !== null && r.tFloor <= 150, `到层=${r.tFloor}s 贴近=${r.tNear}s maxY=${r.maxY}`);
    }
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
