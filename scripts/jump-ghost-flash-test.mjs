// 跳跃穿模 + 女鬼卡住 + 手电常亮专项回归（真实固定步进物理/AI）
// 用法：npm run build && npx vite preview --port 4173 & node scripts/jump-ghost-flash-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../../your_files/', import.meta.url).pathname;
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!cond) fails++;
};

async function loadMap(map) {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    g.start(0, 424242);
    g.phase = 'playing';
  });
  return page;
}

// ---------- 跳跃穿模：胶囊 vs 碰撞盒逐帧最大穿透 ----------
const jumpTest = (page) => page.evaluate(() => {
  const g = window.__game;
  const R = 0.3;
  function maxPen() {
    const y = g.player.y;
    let pen = 0;
    for (const c of g.castle.colliders) {
      if (c.maxY <= y + 0.04 || c.minY >= y + 1.68) continue;
      if (g.grounded && c.maxY <= y + 0.38) continue; // 台阶/支撑家具
      const sh = c.blocksSight ? 0.015 : 0.05;
      const cx = Math.max(c.minX + sh, Math.min(g.player.x, c.maxX - sh));
      const cz = Math.max(c.minZ + sh, Math.min(g.player.z, c.maxZ - sh));
      const dx = g.player.x - cx, dz = g.player.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < R && R - d > pen) { pen = R - d;
        maxPen.worst = { c: [c.minX, c.maxX, c.minZ, c.maxZ, c.minY, c.maxY].map((v) => +v.toFixed(2)),
          at: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)), grounded: g.grounded }; }
    }
    return pen;
  }
  function setup(x, y, z, yaw) {
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0; g.vy = 0;
    g.grounded = true; g.crouched = false; g.hiddenIn = null; g.landStun = 0;
    g.keysDown.clear(); g.joyInput.x = 0; g.joyInput.y = 0;
    g.phase = 'playing';
    for (const gh of g.ghosts) { gh.pos.set(0, -50, 0); gh.alert = 0; gh.state = 'patrol'; }
  }
  function run(keys, seconds, jumpAt = 0) {
    const pen0 = maxPen();
    let pen = 0; let maxY = g.player.y;
    const steps = Math.round(seconds * 60);
    for (const k of keys) g.keysDown.add(k);
    for (let i = 0; i < steps; i++) {
      if (i === jumpAt) g.jump();
      g.movePlayer(1 / 60);
      pen = Math.max(pen, maxPen());
      maxY = Math.max(maxY, g.player.y);
    }
    for (const k of keys) g.keysDown.delete(k);
    return { pen: +pen.toFixed(3), pen0: +pen0.toFixed(3), worst: pen > 0.06 ? maxPen.worst : undefined, maxY: +maxY.toFixed(2),
      end: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)), grounded: g.grounded };
  }
  const results = [];
  const colliders = g.castle.colliders;
  const floorH = g.floorH;
  // 1) 贴墙跳+顶墙 / 斜顶墙
  const walls = colliders.filter((c) => c.tag === 'wall' && c.maxY - c.minY > 2.4
    && Math.max(c.maxX - c.minX, c.maxZ - c.minZ) > 4 && c.minY < 0.1).slice(0, 6);
  walls.forEach((c, i) => {
    const horiz = (c.maxX - c.minX) > (c.maxZ - c.minZ);
    const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    // 站在墙一侧（朝地图中心侧），面向墙跳
    const side = horiz ? (cz > 0 ? -1 : 1) : (cx > 0 ? -1 : 1);
    const px = horiz ? cx : cx + side * ((c.maxX - c.minX) / 2 + 0.45);
    const pz = horiz ? cz + side * ((c.maxZ - c.minZ) / 2 + 0.45) : cz;
    const yaw = horiz ? (side < 0 ? Math.PI : 0) : Math.atan2(-side, 0);
    setup(px, 0, pz, yaw);
    results.push({ name: `贴墙跳${i}`, ...run(i % 2 ? ['KeyW', 'KeyD'] : ['KeyW'], 1.4, 2) });
  });
  // 2) 跳向家具侧面（桌/床/箱/柜台）：应登顶或被挡，不穿身
  const stands = g.castle.standables.filter((st) => {
    const rel = st.topY % floorH;
    return rel > 0.55 && rel < 1.15 && st.hw > 0.35 && st.hd > 0.3;
  }).filter((_, i) => i % 7 === 0).slice(0, 10);
  stands.forEach((st, i) => {
    const baseY = st.topY - (st.topY % floorH);
    const px = st.cx - (st.hw + 0.55), pz = st.cz;
    setup(px, baseY, pz, -Math.PI / 2); // 朝 +x
    const r = run(['KeyW'], 1.6, 4);
    results.push({ name: `跳家具${i}(顶${st.topY.toFixed(2)})`, ...r,
      onTop: Math.abs(g.player.y - st.topY) < 0.25 });
  });
  // 3) 家具边缘半身落下
  stands.slice(0, 5).forEach((st, i) => {
    setup(st.cx + st.hw + 0.1, st.topY + 0.7, st.cz, Math.PI / 2);
    g.grounded = false; g.vy = 0; g.jumpGroundY = st.topY;
    results.push({ name: `家具边缘落${i}`, ...run(['KeyW'], 1.2, -1) });
  });
  // 4) 头顶碰撞：找低净空碰撞体（门框/斜底/吊柜）下跳
  const lintels = colliders.filter((c) => {
    const rel = c.minY % floorH;
    return rel > 1.95 && rel < 2.75 && (c.maxX - c.minX) > 0.7 && (c.maxZ - c.minZ) > 0.5;
  }).slice(0, 5);
  lintels.forEach((c, i) => {
    const baseY = c.minY - (c.minY % floorH);
    setup((c.minX + c.maxX) / 2, baseY, (c.minZ + c.maxZ) / 2, 0);
    const r = run([], 1.2, 0);
    results.push({ name: `头顶撞${i}(底${c.minY.toFixed(2)})`, ...r,
      headOk: r.maxY + 1.72 <= c.minY + 0.06 });
  });
  // 5) 楼梯上跳（航点链中段，向上/向下）
  const stairNodes = g.castle.waypoints.filter((w) => Math.abs(w.y % floorH) > 0.3
    && Math.abs(w.y % floorH) < floorH - 0.3);
  stairNodes.slice(0, 6).forEach((w, i) => {
    setup(w.x, w.y, w.z, i % 2 ? 0 : Math.PI);
    results.push({ name: `楼梯跳${i}`, ...run(['KeyW'], 1.6, 3) });
  });
  // 6) 栏杆翻跳
  const rails = colliders.filter((c) => c.tag === 'rail').slice(0, 4);
  rails.forEach((c, i) => {
    const horiz = (c.maxX - c.minX) > (c.maxZ - c.minZ);
    const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    const px = horiz ? cx : cx - 0.55, pz = horiz ? cz - 0.55 : cz;
    setup(px, c.minY, pz, horiz ? Math.PI : -Math.PI / 2);
    results.push({ name: `栏杆翻跳${i}`, ...run(['KeyW', 'ShiftLeft'], 1.8, 2) });
  });
  // 7) 空中蹲/钻柜被拒
  setup(0, 0, 13.6 * g.worldScale, 0);
  g.jump();
  for (let i = 0; i < 10; i++) g.movePlayer(1 / 60);
  const airY = g.player.y;
  g.toggleCrouch();
  const crouchAir = g.crouched;
  g.toggleHide();
  const hideAir = !!g.hiddenIn;
  for (let i = 0; i < 90; i++) g.movePlayer(1 / 60);
  results.push({ name: '空中状态切换', pen: 0, airY: +airY.toFixed(2),
    crouchAir, hideAir, landed: g.grounded });
  return { results, wallCount: walls.length, standCount: stands.length,
    lintelCount: lintels.length, stairCount: stairNodes.length, railCount: rails.length };
});

// ---------- 女鬼：航点审计 + 长时模拟卡住断言 ----------
const ghostTest = (page) => page.evaluate(() => {
  const g = window.__game;
  // 航点连通审计
  const n = g.castle.waypoints.length;
  const seen = new Set([0]); const q = [0];
  while (q.length) {
    const cur = q.shift();
    for (const nx of g.castle.edges.get(cur) ?? []) {
      if (!seen.has(nx)) { seen.add(nx); q.push(nx); }
    }
  }
  const isolated = [];
  for (let i = 0; i < n; i++) if (!seen.has(i)) isolated.push(i);
  const blockedNodes = g.castle.waypoints
    .filter((w) => g.circleCollides(w.x, w.z, w.y, 0.3)).length;

  function simGhost(ghost, seconds, setupFn, opts = {}) {
    setupFn();
    let anchor = ghost.pos.clone(); let stall = 0; let maxStall = 0;
    let minDist = Infinity;
    const steps = Math.round(seconds * 30);
    for (let i = 0; i < steps; i++) {
      g.elapsed += 1 / 30;
      if (opts.keepChase) { // 持续声源：保持追击目标（跨层听觉半径外靠最后已知位置寻路）
        ghost.alert = 1; ghost.loseTimer = 0; ghost.lastKnown.copy(g.player);
        if (ghost.state !== 'chase') ghost.state = 'chase';
      }
      g.updateGhost(ghost, 1 / 30);
      if (opts.reachDist && ghost.pos.distanceTo(g.player) < opts.reachDist) {
        minDist = Math.min(minDist, ghost.pos.distanceTo(g.player));
        break; // 已贴脸/到达：之后停在玩家处不算卡住
      }
      minDist = Math.min(minDist, ghost.pos.distanceTo(g.player));
      if (ghost.pos.distanceTo(anchor) > 0.6) { anchor = ghost.pos.clone(); stall = 0; }
      else { stall += 1 / 30; if (stall > maxStall) { maxStall = stall; stallPos = [ghost.pos.x, ghost.pos.y, ghost.pos.z].map((v) => +v.toFixed(1)); } }
      if (g.phase !== 'playing') g.phase = 'playing';
    }
    return { maxStall: +maxStall.toFixed(2), minDist: +minDist.toFixed(2),
      stallPos,
      end: [ghost.pos.x, ghost.pos.y, ghost.pos.z].map((v) => +v.toFixed(1)),
      state: ghost.state, recoveries: ghost.recoveries };
  }
  const out = { nodes: n, reachable: seen.size, isolated: isolated.length, blockedNodes };
  const wpNear = (x, y, z) => g.castle.waypoints
    .filter((w) => Math.abs(w.y - y) < 1)
    .reduce((best, w) => {
      const d = Math.hypot(w.x - x, w.z - z);
      return d < best.d ? { w, d } : best;
    }, { w: g.castle.waypoints[0], d: Infinity }).w;
  const S = g.worldScale;
  const ghost = g.ghosts[0];
  // 巡逻 240 秒（玩家躲柜）
  out.patrol = simGhost(ghost, 240, () => {
    const w = g.castle.wardrobes[0];
    g.player.copy(w.pos); g.hiddenIn = w; g.sawEnterWardrobe = false;
    { const w = wpNear(6 * S, ghost.homeFloor * g.floorH, -6 * S); ghost.pos.set(w.x, w.y, w.z); }
    ghost.state = 'patrol'; ghost.alert = 0; ghost.path = []; ghost.pathIdx = 0;
    ghost.waitTimer = 0; ghost.stareT = 5; ghost.recoveries = 0;
    ghost.anchorPos.copy(ghost.pos); ghost.anchorT = 0;
    g.pickPatrolTarget(ghost);
  });
  // 警觉搜寻 90 秒
  out.alert = simGhost(ghost, 90, () => {
    { const w = wpNear(-6 * S, 0, -6 * S); ghost.pos.set(w.x, w.y, w.z); } ghost.state = 'alert'; ghost.alert = 0.6;
    ghost.lastKnown.set(4 * S, 0, 4 * S); ghost.searchLeft = 3; ghost.searching = false;
    ghost.path = []; ghost.pathIdx = 0; ghost.repathTimer = 0; ghost.recoveries = 0;
    ghost.anchorPos.copy(ghost.pos); ghost.anchorT = 0;
  });
  // 跨层追击：女鬼 3F、玩家 1F 奔跑出声（免伤防结算打断）
  out.chaseCross = simGhost(ghost, 90, () => {
    g.hiddenIn = null;
    g.player.set(4.4 * S, 0, 12.5 * S);
    g.noiseTier = 3; g.invuln.set(g.selfId, 9999);
    { const w = wpNear(-8 * S, 2 * g.floorH, -8 * S); ghost.pos.set(w.x, w.y, w.z); }
    ghost.state = 'chase'; ghost.alert = 1;
    ghost.lastKnown.copy(g.player); ghost.path = []; ghost.pathIdx = 0;
    ghost.repathTimer = 0; ghost.recoveries = 0;
    ghost.anchorPos.copy(ghost.pos); ghost.anchorT = 0;
  }, { keepChase: true, reachDist: 1.0 });
  g.noiseTier = 0;
  // 家具上追击：玩家站桌/柜台上，女鬼同层直扑
  const st = g.castle.standables.find((s2) => {
    const rel = s2.topY % g.floorH;
    return rel > 0.6 && rel < 1.1 && Math.abs(s2.topY) < g.floorH;
  });
  if (st) {
    out.chaseFurniture = simGhost(ghost, 45, () => {
      g.hiddenIn = null;
      g.player.set(st.cx, st.topY, st.cz);
      g.invuln.set(g.selfId, 9999);
      { const w = wpNear(st.cx + 7, 0, st.cz + 5); ghost.pos.set(w.x, w.y, w.z); }
      ghost.state = 'chase'; ghost.alert = 1;
      ghost.lastKnown.copy(g.player); ghost.path = []; ghost.pathIdx = 0;
      ghost.repathTimer = 0; ghost.recoveries = 0;
      ghost.anchorPos.copy(ghost.pos); ghost.anchorT = 0;
    }, { reachDist: 1.3 });
  }
  // 房间中间追击（Ma 报卡中间）：女鬼房间中心、玩家对面
  out.chaseMiddle = simGhost(ghost, 45, () => {
    g.hiddenIn = null;
    g.player.set(6 * S, 0, 6 * S);
    g.invuln.set(g.selfId, 9999);
    { const w = wpNear(-6 * S, 0, -6 * S); ghost.pos.set(w.x, w.y, w.z); }
    ghost.state = 'chase'; ghost.alert = 1;
    ghost.lastKnown.copy(g.player); ghost.path = []; ghost.pathIdx = 0;
    ghost.repathTimer = 0; ghost.recoveries = 0;
    ghost.anchorPos.copy(ghost.pos); ghost.anchorT = 0;
  }, { reachDist: 0.8 });
  return out;
});

for (const map of ['castle', 'hospital']) {
  const page = await loadMap(map);
  const jt = await jumpTest(page);
  console.log(`\n== ${map} 跳跃（墙${jt.wallCount} 家具${jt.standCount} 头顶${jt.lintelCount} 楼梯${jt.stairCount} 栏杆${jt.railCount}）==`);
  for (const r of jt.results) {
    console.log(' ', JSON.stringify(r));
    if (r.name === '空中状态切换') {
      check(`${map} 空中不可蹲/钻柜且正常落地`, !r.crouchAir && !r.hideAir && r.landed);
    } else {
      if (r.pen0 > 0.06) { console.log(`  SKIP ${map} ${r.name} 起点在碰撞体内 pen0=${r.pen0}`); continue; }
      check(`${map} ${r.name} 穿透≤0.06`, r.pen <= 0.06, `pen=${r.pen}`);
      if (r.headOk !== undefined) check(`${map} ${r.name} 头不穿`, r.headOk);
    }
  }
  await page.evaluate(() => { // 固定随机种子，卡住可复现
    let a = 1234567;
    Math.random = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  const gt = await ghostTest(page);
  console.log(`\n== ${map} 女鬼 ==`, JSON.stringify(gt, null, 1));
  check(`${map} 航点连通率≥95%`, gt.reachable / gt.nodes >= 0.95,
    `${gt.reachable}/${gt.nodes} 孤立${gt.isolated} 埋家具节点${gt.blockedNodes}`);
  for (const k of ['patrol', 'alert', 'chaseCross', 'chaseFurniture', 'chaseMiddle']) {
    if (!gt[k]) continue;
    check(`${map} 女鬼${k} 无卡住>3.2s`, gt[k].maxStall <= 3.2, `maxStall=${gt[k].maxStall}`);
  }
  check(`${map} 跨层追击到达玩家`, gt.chaseCross.minDist < 2.5, `minDist=${gt.chaseCross.minDist}`);
  if (gt.chaseFurniture) {
    check(`${map} 家具上追击贴近`, gt.chaseFurniture.minDist < 2.2,
      `minDist=${gt.chaseFurniture.minDist}`);
  }
  check(`${map} 中间追击贴脸`, gt.chaseMiddle.minDist < 1.2, `minDist=${gt.chaseMiddle.minDist}`);
  // 手电常亮
  const flash = await page.evaluate(() => {
    const g = window.__game;
    g.hiddenIn = null; g.phase = 'playing';
    const vals = [];
    for (let i = 0; i < 12; i++) {
      g.updateCameraAndFlashlight(0.016, i * 0.7);
      vals.push(g.flashlight.intensity);
    }
    return { vals, hasToggle: typeof g.toggleFlashlight,
      hudFlash: g.flashOn() };
  });
  check(`${map} 手电常亮72且无开关`, flash.vals.every((v) => v === 72)
    && flash.hasToggle === 'undefined' && flash.hudFlash, JSON.stringify(flash.vals.slice(0, 3)));
  await page.close();
}

// 手机 HUD 截图（无手电按钮）
{
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__game.start(0, 424242); });
  await page.waitForTimeout(1200);
  const btns = await page.evaluate(() => [...document.querySelectorAll('button')]
    .map((b) => b.getAttribute('aria-label') || b.textContent.trim()));
  console.log('手机按钮:', JSON.stringify(btns));
  check('手机 HUD 无手电按钮', !btns.some((b) => b.includes('手电')));
  await page.screenshot({ path: OUT + 'flash-always-on-hud.png' });
  await ctx.close();
}

await browser.close();
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAIL`);
process.exit(fails ? 1 : 0);
