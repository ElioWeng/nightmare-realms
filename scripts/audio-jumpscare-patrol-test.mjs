// 女鬼尖锐声分层 + 突脸调暗 + 两图巡走卡脚统计
// 用法：npm run build && (npx vite preview --port 4173 &) && node scripts/audio-jumpscare-patrol-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../../your_files/', import.meta.url).pathname;
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!cond) fails++;
};

const SKIP_FRONT = !!process.env.SKIP_FRONT;
if (!SKIP_FRONT) {
// ---------- 音频分层 ----------
await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(600);
const audioRes = await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 424242);
  const a = g.audio;
  const out = {};
  const step = (dist, secs, occluded = false, hidden = false, chasing = false) => {
    const n = Math.round(secs / 0.05);
    let best = null;
    for (let i = 0; i < n; i++) {
      a.update(dist, 0.4, chasing, true, 0.05, 0, 0, 0, occluded, hidden);
      const st = a.getScreamState();
      if (!best || st.level > best.level) best = st;
    }
    return best;
  };
  // 远处哼唱
  for (let i = 0; i < 8 && a.getScreamState().humCount === 0; i++) { a.sobTimer = 0; step(20, 0.2); }
  out.hum = a.getScreamState().humCount;
  // 12m：咯咯+刮擦，无尖叫
  a.croakTimer = 0; a.scratchTimer = 0;
  const s12 = step(12, 0.3);
  out.s12 = s12;
  // 6m：尖叫触发（先 0.2s 静默 inhale 再叫）
  a.stopScream();
  const phases = [];
  for (let i = 0; i < 30; i++) { a.update(6, 0.4, false, true, 0.05, 0, 0, 0, false, false); phases.push(a.getScreamState().phase); }
  out.phases6 = [...new Set(phases)];
  out.s6 = step(6, 1.2);
  // 3m 追击：更尖更响
  out.s3 = step(3, 1.2, false, false, true);
  // 1m：尖啸区
  out.s1 = step(1, 1.2, false, false, true);
  // 躲柜闷响 + 刮柜门
  const scratchBefore = a.getScreamState().scratchCount;
  a.scratchTimer = 0;
  out.sHidden = step(2.5, 0.3, true, true);
  out.doorScratch = a.getScreamState().scratchCount - scratchBefore;
  // 隔墙闷响
  out.sOccluded = step(5, 0.3, true, false);
  // jumpscare 爆发频率（劫持 tone 记录）
  const freqs = [];
  const origTone = a.tone.bind(a);
  a.tone = (fa, fb, ...rest) => { freqs.push(fa, fb); return origTone(fa, fb, ...rest); };
  a.jumpscare();
  a.tone = origTone;
  out.jumpMaxFreq = Math.max(...freqs);
  a.stopScream();
  return out;
});
console.log('audio:', JSON.stringify(audioRes, null, 1));
check('远处走调哼唱触发', audioRes.hum >= 1);
check('12m 咯咯声触发', audioRes.s12.croakCount >= 1);
check('12m 指甲刮擦触发', audioRes.s12.scratchCount >= 1);
check('12m 无尖叫', audioRes.s12.phase === 'off' && audioRes.s12.level === 0);
check('6m 先静默再尖叫', audioRes.phases6.includes('inhale') && audioRes.phases6.includes('scream'), audioRes.phases6.join('>'));
check('6m 尖叫频率>1200Hz', audioRes.s6.freq > 1200, `freq=${audioRes.s6.freq.toFixed(0)}`);
check('3m 比6m更尖', audioRes.s3.freq > audioRes.s6.freq, `${audioRes.s6.freq.toFixed(0)}->${audioRes.s3.freq.toFixed(0)}`);
check('3m 比6m更响', audioRes.s3.level > audioRes.s6.level, `${audioRes.s6.level.toFixed(2)}->${audioRes.s3.level.toFixed(2)}`);
check('1m 尖啸区>1900Hz', audioRes.s1.freq > 1900, `freq=${audioRes.s1.freq.toFixed(0)}`);
check('小二度副层存在', Math.abs(audioRes.s1.freq3 / audioRes.s1.freq - 1.059) < 0.02,
  `ratio=${(audioRes.s1.freq3 / audioRes.s1.freq).toFixed(3)}`);
check('峰值限幅0.24', audioRes.s1.peakCap === 0.24 && audioRes.s1.gain <= 0.26, `gain=${audioRes.s1.gain.toFixed(3)}`);
check('躲柜闷响750Hz', audioRes.sHidden.muffleCutoff === 750);
check('躲柜刮柜门触发', audioRes.doorScratch >= 1);
check('隔墙闷响1300Hz', audioRes.sOccluded.muffleCutoff === 1300);
check('jumpscare尖啸>2700Hz', audioRes.jumpMaxFreq > 2700, `max=${audioRes.jumpMaxFreq.toFixed(0)}`);

// ---------- 平时调暗走廊截图 ----------
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 424242); g.flashFaultEnabled = false;
  g.player.set(0, 0, 13.6); g.yaw = 0; g.pitch = 0;
  for (const gh of g.ghosts) { gh.pos.set(-18, gh.homeFloor * 4, -12); gh.alert = 0; gh.state = 'patrol'; }
});
await page.waitForTimeout(900);
await page.screenshot({ path: OUT + 'dark-corridor.png', timeout: 90000 });
const expo = await page.evaluate(() => window.__game.getDebugState().exposure);
check('平时曝光1.08', Math.abs(expo - 1.08) < 0.03, `exposure=${expo.toFixed(2)}`);

// ---------- 突脸流程 ----------
await page.evaluate(() => {
  const g = window.__game;
  g.forceGameOver(true);
});
await page.waitForTimeout(500);
await page.screenshot({ path: OUT + 'jumpscare-dark.png', timeout: 90000 });
const js1 = await page.evaluate(() => window.__game.getDebugState());
check('突脸阶段停留', js1.phase === 'jumpscare', `phase=${js1.phase} t=${js1.jumpscareT.toFixed(2)}`);
check('突脸曝光骤降', js1.exposure < 0.75, `exposure=${js1.exposure.toFixed(2)}`);
// 无头帧率极低、dt 封顶使游戏时间慢于真实时间：固定步进突脸计时验证切结算
await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 40 && g.phase === 'jumpscare'; i++) g.updateJumpscare(0.05); });
const js2 = await page.evaluate(() => window.__game.getDebugState());
check('1.3秒后切GameOver', js2.phase === 'gameover', `phase=${js2.phase}`);
await page.evaluate(() => window.__game.start(0, 777));
await page.waitForTimeout(800);
const js3 = await page.evaluate(() => window.__game.getDebugState());
check('重开恢复playing+曝光', js3.phase === 'playing' && Math.abs(js3.exposure - 1.08) < 0.05,
  `phase=${js3.phase} exposure=${js3.exposure.toFixed(2)}`);

}
// ---------- 巡走卡脚（两图航点图全遍历，真实 movePlayer 物理） ----------
async function patrol(map) {
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(600);
  return page.evaluate(() => {
    const g = window.__game;
    g.start(0, 424242); g.flashFaultEnabled = false;
    const wps = g.castle.waypoints;
    const edges = g.castle.edges;
    // DFS 生成遍历路线（沿航点边走，覆盖走廊+逐房间+楼梯）
    const start = wps.reduce((bi, w, i) =>
      (Math.hypot(w.x - g.player.x, w.z - g.player.z) + Math.abs(w.y - g.player.y) * 3 <
       Math.hypot(wps[bi].x - g.player.x, wps[bi].z - g.player.z) + Math.abs(wps[bi].y - g.player.y) * 3) ? i : bi, 0);
    const route = [];
    const visited = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const cur = stack[stack.length - 1];
      const next = (edges.get(cur) || []).find((n) => !visited.has(n));
      if (next === undefined) { stack.pop(); if (stack.length) route.push(stack[stack.length - 1]); }
      else { visited.add(next); stack.push(next); route.push(next); }
    }
    // 每层可通行网格（0.45m）：A* 绕家具，像真人走路；卡住=绕行也到不了
    const CELL = 0.45, GX0 = -21.6, GZ0 = -15.6;
    const GW = Math.ceil(43.2 / CELL), GH = Math.ceil(31.2 / CELL);
    const grids = [0, 1, 2].map((f) => {
      const grid = new Uint8Array(GW * GH);
      for (let iz = 0; iz < GH; iz++) for (let ix = 0; ix < GW; ix++) {
        const x = GX0 + (ix + 0.5) * CELL, z = GZ0 + (iz + 0.5) * CELL;
        grid[iz * GW + ix] = g.collides(x, z, f * 4) ? 0 : 1;
      }
      return grid;
    });
    const cellOf = (x, z) => [
      Math.max(0, Math.min(GW - 1, Math.floor((x - GX0) / CELL))),
      Math.max(0, Math.min(GH - 1, Math.floor((z - GZ0) / CELL))),
    ];
    function astar(floor, sx, sz, tx, tz) {
      const grid = grids[floor];
      const [six, siz] = cellOf(sx, sz); const [tix, tiz] = cellOf(tx, tz);
      const startI = siz * GW + six;
      let goalI = tiz * GW + tix;
      if (!grid[goalI]) { // 目标点在家具里（房间中心有桌）：取最近可通行格
        let best = -1, bestD = 1e9;
        for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
          const nx = tix + dx, nz = tiz + dz;
          if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue;
          const ni = nz * GW + nx;
          if (grid[ni] && dx * dx + dz * dz < bestD) { bestD = dx * dx + dz * dz; best = ni; }
        }
        if (best < 0) return null;
        goalI = best;
      }
      const came = new Int32Array(GW * GH).fill(-1);
      const gs = new Float32Array(GW * GH).fill(Infinity);
      const closed = new Uint8Array(GW * GH);
      const h = (i) => Math.hypot((i % GW) - tix, Math.floor(i / GW) - tiz);
      // 二叉堆 open 表
      const heap = [startI]; const fscore = new Float32Array(GW * GH).fill(Infinity);
      gs[startI] = 0; fscore[startI] = h(startI);
      const push = (v) => { heap.push(v); let i = heap.length - 1;
        while (i > 0) { const par = (i - 1) >> 1;
          if (fscore[heap[par]] <= fscore[heap[i]]) break;
          [heap[par], heap[i]] = [heap[i], heap[par]]; i = par; } };
      const pop = () => { const top = heap[0]; const last = heap.pop();
        if (heap.length) { heap[0] = last; let i = 0;
          for (;;) { let m = i; const l = 2 * i + 1, r = l + 1;
            if (l < heap.length && fscore[heap[l]] < fscore[heap[m]]) m = l;
            if (r < heap.length && fscore[heap[r]] < fscore[heap[m]]) m = r;
            if (m === i) break;
            [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
        return top; };
      while (heap.length) {
        const cur = pop();
        if (closed[cur]) continue;
        closed[cur] = 1;
        if (cur === goalI) {
          const path = [];
          for (let c = cur; c !== -1; c = came[c]) {
            path.push([GX0 + ((c % GW) + 0.5) * CELL, GZ0 + (Math.floor(c / GW) + 0.5) * CELL]);
          }
          return path.reverse();
        }
        const cx = cur % GW, cz = Math.floor(cur / GW);
        for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
          const nx = cx + dx, nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue;
          const ni = nz * GW + nx;
          if (!grid[ni] || closed[ni]) continue;
          if (dx && dz && (!grid[cz * GW + nx] || !grid[nz * GW + cx])) continue;
          const ng = gs[cur] + Math.hypot(dx, dz);
          if (ng < gs[ni]) { gs[ni] = ng; fscore[ni] = ng + h(ni); came[ni] = cur; push(ni); }
        }
      }
      return null;
    }
    g.player.set(wps[start].x, wps[start].y, wps[start].z);
    g.vy = 0; g.grounded = true; g.crouched = false;
    for (const gh of g.ghosts) { gh.pos.set(0, gh.homeFloor * 4, 0); gh.alert = 0; gh.state = 'patrol'; }
    g.keysDown.clear(); g.keysDown.add('KeyW');
    let stuck = 0; const stuckLegs = [];
    let legs = 0; let totalDist = 0;
    for (const ti of route) {
      const t = wps[ti];
      const d0 = Math.hypot(t.x - g.player.x, t.z - g.player.z) + Math.abs(t.y - g.player.y);
      if (d0 < 0.4) continue;
      legs++;
      // 同层走 A* 绕行路径；跨层（楼梯链）直行。跟随失败自动重规划（最多 4 次）
      let stepsUsed = 0;
      const budget = Math.ceil((d0 * 4) / (3.8 / 20)) + 400;
      for (let attempt = 0; attempt < 4 && stepsUsed < budget; attempt++) {
        let targets = [[t.x, t.z]];
        if (Math.abs(t.y - g.player.y) < 0.6) {
          const path = astar(t.floor, g.player.x, g.player.z, t.x, t.z);
          if (path) targets = [...path, [t.x, t.z]];
        }
        let progressed = false;
        for (const [tx, tz] of targets) {
          let guard = 0;
          while (stepsUsed < budget && guard++ < 120) {
            const dx = tx - g.player.x, dz = tz - g.player.z;
            if (Math.hypot(dx, dz) < 0.24) { progressed = true; break; }
            g.yaw = Math.atan2(-dx, -dz); g.pitch = 0;
            const px = g.player.x, pz = g.player.z;
            g.movePlayer(1 / 20); stepsUsed++;
            totalDist += Math.hypot(g.player.x - px, g.player.z - pz);
          }
          if (stepsUsed >= budget) break;
        }
        if (Math.hypot(t.x - g.player.x, t.z - g.player.z) < 1.25) break;
        if (!progressed && attempt >= 1) break;
      }
      reached = Math.hypot(t.x - g.player.x, t.z - g.player.z) < 1.25
        && Math.abs(t.y - g.player.y) < 1.1;
      if (!reached) {
        stuck++;
        if (stuckLegs.length < 12) stuckLegs.push({
          to: [t.x.toFixed(1), t.y.toFixed(1), t.z.toFixed(1)],
          at: [g.player.x.toFixed(1), g.player.y.toFixed(1), g.player.z.toFixed(1)],
        });
        g.player.set(t.x, t.y, t.z); g.vy = 0; g.grounded = true;
      }
    }
    g.keysDown.clear();
    return { waypoints: wps.length, visited: visited.size, legs, stuck, stuckLegs, totalDist: +totalDist.toFixed(0) };
  });
}
for (const map of (process.env.SKIP_PATROL ? [] : process.argv[2] ? [process.argv[2]] : ['castle', 'hospital'])) {
  const r = await patrol(map);
  console.log(`patrol ${map}:`, JSON.stringify(r));
  check(`${map} 巡走覆盖全部航点`, r.visited === r.waypoints, `${r.visited}/${r.waypoints}`);
  check(`${map} 巡走卡脚=0`, r.stuck === 0, `legs=${r.legs} stuck=${r.stuck} dist=${r.totalDist}m`);
}

await browser.close();
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
