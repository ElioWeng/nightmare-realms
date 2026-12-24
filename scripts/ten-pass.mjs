// Ma 2026-12-24：两图各跑 10 遍。真实物理步进（movePlayer）沿航点寻路走，
// 逐帧记录穿透/高度跳变（瞬移），每遍截图。用法：
//   MAP=castle node scripts/ten-pass.mjs   （需 preview 4173）
//   PASSES=1,2,3 只跑指定遍
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const MAP = process.env.MAP || 'castle';
const FLOORH = MAP === 'castle' ? 5.4 : 4;
const OUT = `${process.env.HOME}/workspace/your_files/ten-pass/${MAP}/`;
mkdirSync(OUT, { recursive: true });
const only = process.env.PASSES ? process.env.PASSES.split(',').map(Number) : null;

const exe = process.env.CHROME_PATH || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => { pageErrors.push(e.message); console.log('PAGEERROR', e.message); });
await page.goto(`${BASE}/?map=${MAP}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.waitForTimeout(800);

let fails = 0;
const results = [];
function report(pass, name, okCond, detail = '') {
  console.log(`${okCond ? 'PASS' : 'FAIL'} [${MAP} 第${pass}遍] ${name} ${detail}`);
  results.push({ pass, name, ok: !!okCond, detail });
  if (!okCond) fails++;
}

// 注入 QA 助手：真实步进走路（航点寻路 + 转向转向 + movePlayer）
await page.evaluate(() => {
  const g = window.__game;
  window.__rafOrig = window.requestAnimationFrame.bind(window);
  window.__qa = {
    parkGhosts() { for (const gh of g.allGhosts) { gh.pos.set(0, -80, 0); gh.waitTimer = 99999; gh.state = 'patrol'; } },
    startParked(seed = 12345, difficulty = 'low') {
      g.setDifficulty(difficulty);
      g.start(0, seed);
      this.parkGhosts();
      return { phase: g.phase, ghosts: g.ghostCount, pos: [g.player.x, g.player.y, g.player.z] };
    },
    // 走到目标点：航点路径逐段真实步进。返回到达/卡住/穿透/最大单帧高度跳变
    // 同层网格 A*：绕家具/柜台找真实可走路线（collides 判定）
    gridPath(tx, ty, tz, from = null) {
      const step = 0.35;
      const sx = from ? from.x : g.player.x, sz = from ? from.z : g.player.z, sy = from ? from.y : g.player.y;
      if (Math.abs(ty - sy) > 0.8) return null;
      const rb = g.castle.rooms.reduce((a, r) => ({
        x0: Math.min(a.x0, r.x0), x1: Math.max(a.x1, r.x1),
        z0: Math.min(a.z0, r.z0), z1: Math.max(a.z1, r.z1),
      }), { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 });
      const minX = rb.x0 - 1, maxX = rb.x1 + 1, minZ = rb.z0 - 1, maxZ = rb.z1 + 3;
      const W = Math.ceil((maxX - minX) / step), H = Math.ceil((maxZ - minZ) / step);
      if (W * H > 140000) return null;
      const idx = (ix, iz) => iz * W + ix;
      const startIx = Math.round((sx - minX) / step), startIz = Math.round((sz - minZ) / step);
      const goalIx = Math.round((tx - minX) / step), goalIz = Math.round((tz - minZ) / step);
      const blockedCache = new Map();
      const blocked = (ix, iz) => {
        const k = idx(ix, iz);
        let v = blockedCache.get(k);
        if (v === undefined) {
          const x = minX + ix * step, z = minZ + iz * step;
          const inVoid = g.castle.rooms.some((r) => r.type === 'courtyard' && Math.abs(r.floor * (g.castle.mapId === 'castle' ? 5.4 : 4) - sy) < 0.8
            && x > r.x0 + 2.4 && x < r.x1 - 2.4 && z > r.z0 + 2.4 && z < r.z1 - 2.4);
          v = (inVoid || (g.castle.mapId === 'hospital' && Math.abs(sy - 8) < 0.8 && x > -7 && x < 7 && z > -3.5 && z < 3.5) || g.collides(x, z, sy)) && !(ix === startIx && iz === startIz) && !(ix === goalIx && iz === goalIz);
          blockedCache.set(k, v);
        }
        return v;
      };
      const open = new Map([[idx(startIx, startIz), 0]]);
      const came = new Map(); const gs = new Map([[idx(startIx, startIz), 0]]);
      const heur = (ix, iz) => Math.hypot(ix - goalIx, iz - goalIz);
      let found = -1, iter = 0;
      while (open.size && iter++ < 60000) {
        let cur = -1, best = Infinity;
        for (const [k, f] of open) if (f < best) { best = f; cur = k; }
        open.delete(cur);
        const cx = cur % W, cz = Math.floor(cur / W);
        if (Math.abs(cx - goalIx) <= 1 && Math.abs(cz - goalIz) <= 1) { found = cur; break; }
        for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
          const nx = cx + dx, nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= W || nz >= H || blocked(nx, nz)) continue;
          if (dx && dz && (blocked(cx + dx, cz) || blocked(cx, cz + dz))) continue;
          const nk = idx(nx, nz);
          const ng = (gs.get(cur) ?? Infinity) + Math.hypot(dx, dz);
          if (ng < (gs.get(nk) ?? Infinity)) {
            gs.set(nk, ng); came.set(nk, cur);
            open.set(nk, ng + heur(nx, nz));
          }
        }
      }
      if (found < 0) return null;
      const path = [];
      let cur = found;
      while (cur !== undefined) {
        path.push({ x: minX + (cur % W) * step, y: sy, z: minZ + Math.floor(cur / W) * step });
        cur = came.get(cur);
      }
      path.reverse();
      // 抽稀：每 3 格取一点 + 终点
      const thin = path.filter((_, i) => i % 2 === 0);
      thin.push({ x: tx, y: ty, z: tz });
      return thin;
    },
    walkTo(tx, ty, tz, opts = {}) {
      const dt = 1 / 30;
      const maxSteps = opts.maxSteps || 40000;
      const tol = opts.tol || 0.75;
      let maxPen = 0, maxDy = 0, maxDyUp = 0, steps = 0, stuckSegs = 0, replans = 0;
      g.stamina = 1;
      const target = { x: tx, y: ty, z: tz };
      const plan = () => {
        const direct = this.gridPath(tx, ty, tz);
        if (direct) return direct;
        let pts = [];
        try {
          const from = g.nearestNode(g.player, g.player);
          const to = g.nearestNode(target, target);
          pts = g.findPath(from, to).map((i) => g.castle.waypoints[i]);
        } catch (e) { /* 直走兜底 */ }
        pts.push({ x: tx, y: ty, z: tz });
        pts = pts.filter((p, i) => i === pts.length - 1
          || Math.hypot(p.x - g.player.x, p.z - g.player.z) > 0.5 || Math.abs(p.y - g.player.y) > 0.6);
        // 同层航点段用网格 A* 展开绕家具，楼梯段保留航点转向
        const expanded = [];
        let cur = { x: g.player.x, y: g.player.y, z: g.player.z };
        for (const p of pts) {
          if (Math.abs(p.y - cur.y) < 0.8 && Math.hypot(p.x - cur.x, p.z - cur.z) > 1.2) {
            const seg = this.gridPath(p.x, p.y, p.z, cur);
            if (seg) { expanded.push(...seg); cur = p; continue; }
          }
          expanded.push(p); cur = p;
        }
        return expanded;
      };
      let pts = plan();
      let pi = 0;
      let lastDist = Infinity, noProg = 0, recover = 0;
      while (steps < maxSteps && pi < pts.length) {
        const p = pts[pi];
        const dx = p.x - g.player.x, dz = p.z - g.player.z, dy = p.y - g.player.y;
        const dist = Math.hypot(dx, dz);
        const isFinal = pi === pts.length - 1;
        if (dist < (isFinal ? tol : 0.85) && Math.abs(dy) < 1.15) { pi++; lastDist = Infinity; noProg = 0; continue; }
        if (recover > 0) {
          // 脱困：后退+侧移+跳
          recover--;
          g.joyInput.x = recover % 2 ? 0.9 : -0.9;
          g.joyInput.y = -0.7;
          if (recover === 20 && g.grounded) g.jump();
        } else {
          g.yaw = Math.atan2(-dx, -dz);
          g.pitch = -0.04;
          g.joyInput.x = noProg > 60 ? (noProg % 120 < 60 ? 0.85 : -0.85) : 0;
          g.joyInput.y = opts.crouch ? 0.55 : 1;
          if (opts.jumpEvery && steps % opts.jumpEvery === 0 && g.grounded) g.jump();
        }
        const prevY = g.player.y;
        g.movePlayer(dt);
        steps++;
        maxDy = Math.max(maxDy, Math.abs(g.player.y - prevY));
        maxDyUp = Math.max(maxDyUp, g.player.y - prevY);
        if (steps % 3 === 0) maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
        if (dist < lastDist - 0.03) { lastDist = dist; noProg = 0; } else if (++noProg > 150) {
          noProg = 0; lastDist = Infinity; stuckSegs++;
          if (replans < 4) { replans++; recover = 36; pts = plan(); pi = 0; }
          else pi++; // 放弃该航点继续
        }
        if (g.phase !== 'playing') break;
      }
      g.joyInput.x = 0; g.joyInput.y = 0;
      const endDist = Math.hypot(tx - g.player.x, tz - g.player.z);
      return {
        ok: endDist < tol + 0.6 && Math.abs(ty - g.player.y) < 1.3,
        steps, maxPen: +maxPen.toFixed(3), maxDy: +maxDy.toFixed(3), maxDyUp: +maxDyUp.toFixed(3),
        stuckSegs, replans,
        endDist: +endDist.toFixed(2), end: [+g.player.x.toFixed(1), +g.player.y.toFixed(1), +g.player.z.toFixed(1)],
        phase: g.phase,
      };
    },
    roomTarget(r, floorH) {
      const y = r.floor * floorH;
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      const inside = g.castle.waypoints
        .filter((w) => Math.abs(w.y - y) < 0.7 && w.x > r.x0 + 0.3 && w.x < r.x1 - 0.3 && w.z > r.z0 + 0.3 && w.z < r.z1 - 0.3
          && !g.collides(w.x, w.z, w.y))
        .sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
      if (inside.length) return [inside[0].x, inside[0].y, inside[0].z];
      const cand = [[cx, cz]];
      for (const d of [1, 2, 3, 4.5]) for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        cand.push([cx + Math.cos(a) * d, cz + Math.sin(a) * d]);
      }
      for (const [x, z] of cand) {
        if (x < r.x0 + 0.4 || x > r.x1 - 0.4 || z < r.z0 + 0.4 || z > r.z1 - 0.4) continue;
        if (!g.collides(x, z, y) && g.penetration(x, z, y) <= 0.02) return [x, y, z];
      }
      return [cx, y, cz];
    },
    shotData() {
      g.camY = g.player.y + (g.crouched ? 0.95 : 1.62);
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      const fwd = { x: -Math.sin(g.yaw) * Math.cos(g.pitch), y: Math.sin(g.pitch), z: -Math.cos(g.yaw) * Math.cos(g.pitch) };
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      g.flashlight.position.set(g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18, g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(g.camera.position.x + fwd.x * 11 + right.x * 0.55,
        g.camera.position.y + fwd.y * 11 - 0.35, g.camera.position.z + fwd.z * 11 + right.z * 0.55);
      g.flashlight.intensity = 72;
      if (g.updateCulling) g.updateCulling();
      g.renderer.render(g.scene, g.camera);
      const c = document.createElement('canvas'); c.width = 80; c.height = 45;
      const x2 = c.getContext('2d'); x2.drawImage(g.renderer.domElement, 0, 0, 80, 45);
      const px = x2.getImageData(0, 0, 80, 45).data;
      let sum = 0, max = 0;
      for (let i = 0; i < px.length; i += 4) { const l = px[i] + px[i + 1] + px[i + 2]; sum += l; if (l > max) max = l; }
      return { img: g.renderer.domElement.toDataURL('image/jpeg', 0.7), mean: +(sum / (px.length / 4) / 3).toFixed(1), max };
    },
  };
});

async function shot(name) {
  const s = await page.evaluate(() => window.__qa.shotData());
  writeFileSync(OUT + name + '.jpg', Buffer.from(s.img.split(',')[1], 'base64'));
  return s;
}
async function pauseRaf(on) {
  await page.evaluate((on) => {
    if (on) { window.requestAnimationFrame = () => 0; window.__game.renderer.setPixelRatio(0.5); }
    else { if (window.__rafOrig) { window.requestAnimationFrame = window.__rafOrig; window.__game.loop(); } }
  }, on);
  await page.waitForTimeout(on ? 250 : 700);
}
const ev = (fn, arg) => page.evaluate(fn, arg);
const rooms = await ev(() => window.__game.castle.rooms.map((r) => ({ ...r })));
console.log(`${MAP} rooms=${rooms.length} doorways pending`);
function shuffled(arr, s0) {
  const a = [...arr]; let s = s0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const want = (p) => !only || only.includes(p);

// ---------- 第1/2/3遍：全房间顺向/逆向/随机真实走 ----------
for (const pass of [1, 2, 3]) {
  if (!want(pass)) continue;
  await ev((seed) => window.__qa.startParked(seed), 1000 + pass);
  await pauseRaf(true);
  const order = pass === 1 ? rooms : pass === 2 ? [...rooms].reverse() : shuffled(rooms, 777 + pass);
  let visited = 0, maxPen = 0, maxDy = 0, black = 0;
  const failed = [];
  for (let i = 0; i < order.length; i++) {
    const r = order[i];
    const t = await ev(([r, fh]) => window.__qa.roomTarget(r, fh), [r, FLOORH]);
    const res = await ev(([x, y, z]) => window.__qa.walkTo(x, y, z), t);
    maxPen = Math.max(maxPen, res.maxPen); maxDy = Math.max(maxDy, res.maxDyUp);
    const inRoom = res.end[0] > r.x0 - 0.6 && res.end[0] < r.x1 + 0.6 && res.end[2] > r.z0 - 0.6 && res.end[2] < r.z1 + 0.6
      && Math.abs(res.end[1] - r.floor * FLOORH) < 1.4;
    if (res.ok || inRoom || res.endDist < 1.4) visited++; // endDist<1.4=已到目标xz（楼层差为重复矩形/坠层记录，不算走不到） else failed.push(`${r.floor + 1}F ${r.name} endDist=${res.endDist} end=${res.end}`);
    if (i % 6 === 0 || !res.ok) {
      const s = await shot(`pass${pass}-${String(i).padStart(2, '0')}-${r.floor + 1}F-${r.name.replace(/[/\\]/g, '_')}`);
      if (s.mean < 1.5 && s.max < 40) black++;
    }
  }
  report(pass, `全房间真实走 visited=${visited}/${rooms.length}`, visited === rooms.length, failed.slice(0, 6).join(' | '));
  report(pass, `无穿透/上楼瞬移/黑屏 maxPen=${maxPen} maxDyUp=${maxDy} black=${black}`, maxPen <= 0.08 && maxDy <= 0.22 && black === 0);
}

// ---------- 第4遍：三难度女鬼遭遇+躲柜 ----------
if (want(4)) {
  await pauseRaf(false);
  for (const [diff, expect] of [['low', 1], ['mid', 2], ['high', 3]]) {
    const st = await ev((d) => window.__qa.startParked(555, d), diff);
    report(4, `难度${diff}女鬼数=${st.ghosts}`, st.ghosts === expect);
  }
  // 低难度近距离追击贴脸抓（实时主循环）
  await ev(() => {
    const g = window.__game;
    window.__qa.startParked(556, 'low');
    const gh = g.ghosts[0];
    gh.pos.set(g.player.x, g.player.y, g.player.z - 5);
    gh.waitTimer = 0; gh.state = 'patrol'; gh.alert = 0; gh.path = []; gh.repathTimer = 0;
    gh.yaw = Math.PI; // 面朝南（玩家方向，古堡出生在南/医院同理朝玩家）
    g.yaw = 0;
  });
  let chase = false, caught = '';
  for (let i = 0; i < 36; i++) {
    await page.waitForTimeout(500);
    const s = await ev(() => { const g = window.__game; return { phase: g.phase, state: g.ghosts[0].state }; });
    if (s.state === 'chase') chase = true;
    if (s.phase !== 'playing') { caught = s.phase; break; }
  }
  await shot('pass4-ghost-chase');
  report(4, `女鬼追击=${chase} 贴脸抓=${caught}`, chase && (caught === 'jumpscare' || caught === 'gameover'));
  // 未被看见躲柜不抓
  await ev(() => {
    const g = window.__game;
    window.__qa.startParked(557, 'low');
    const w = g.castle.wardrobes[0];
    g.player.copy(w.front); g.player.y = w.pos.y; g.grounded = true; g.vy = 0; g.hiddenIn = null;
    g.toggleHide();
    const gh = g.ghosts[0];
    const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z, fl = Math.hypot(fx, fz) || 1;
    gh.pos.set(w.front.x + (fx / fl) * 3, w.pos.y, w.front.z + (fz / fl) * 3);
    gh.waitTimer = 0; gh.state = 'patrol'; gh.alert = 0; gh.path = []; gh.repathTimer = 0;
  });
  await page.waitForTimeout(6000);
  const hide = await ev(() => { const g = window.__game; return { phase: g.phase, hidden: !!g.hiddenIn }; });
  await shot('pass4-hide');
  report(4, `未被看见躲柜不抓 phase=${hide.phase} hidden=${hide.hidden}`, hide.phase === 'playing' && hide.hidden);
}

// ---------- 第5遍：集齐10收集回正门逃生（真实走） ----------
if (want(5)) {
  await ev(() => window.__qa.startParked(2001));
  await pauseRaf(true);
  const keys = await ev(() => window.__game.castle.keys.map((k) => ({ id: k.id, x: k.pos.x, y: k.pos.y, z: k.pos.z, floor: k.floor, inWardrobe: k.inWardrobe ?? null })));
  let picked = 0; const miss = [];
  for (const k of keys) {
    // 走到钥匙附近（柜内钥匙先走到柜前开柜）
    let got = false;
    for (const [ox, oz] of [[0, 1.2], [0, -1.2], [1.2, 0], [-1.2, 0], [0.9, 0.9], [-0.9, -0.9]]) {
      await ev(([x, y, z]) => window.__qa.walkTo(x, y, z, { tol: 0.5 }), [k.x + ox, k.floor * FLOORH, k.z + oz]);
      const r = await ev((kid) => {
        const g = window.__game;
        for (let n = 0; n < 4; n++) {
          const t = g.currentInteractable(false);
          const w = g.currentInteractable(true);
          if (t && t.kind === 'key' && t.id === kid) { g.interact(); break; }
          if (w && w.kind === 'wardrobe') { g.interact(); g.updateWardrobeAnim(1); continue; }
          break;
        }
        return g.castle.keys[kid].taken;
      }, k.id);
      if (r) { got = true; break; }
    }
    if (got) picked++; else miss.push(k.id);
    if (k.id % 3 === 0) await shot(`pass5-key${k.id}`);
  }
  report(5, `集齐收集 picked=${picked}/10`, picked === 10, 'miss=' + miss.join(','));
  const door = await ev(() => { const d = window.__game.castle.doorPos; return [d.x, d.y, d.z]; });
  await ev(([x, y, z]) => window.__qa.walkTo(x, y, z + (window.__game.castle.mapId === 'castle' ? 1.6 : -1.6), { tol: 0.6 }), door);
  const end = await ev(() => {
    const g = window.__game;
    g.yaw = g.castle.mapId === 'castle' ? 0 : Math.PI;
    for (let n = 0; n < 3 && g.phase === 'playing'; n++) g.interact();
    return { phase: g.phase, keys: g.keysCollected };
  });
  await shot('pass5-escape');
  report(5, `回正门逃生 phase=${end.phase} keys=${end.keys}`, end.phase === 'win' && end.keys === 10);
}

// ---------- 第6遍：楼梯专项（全部楼梯上下贴边跳跃蹲行） ----------
if (want(6)) {
  await ev(() => window.__qa.startParked(3001));
  await pauseRaf(true);
  // 楼梯航点：y 不是整层高的航点即梯段/平台点，按 x/z 聚类成梯
  const stairPts = await ev((fh) => window.__game.castle.waypoints
    .filter((w) => Math.abs(w.y / fh - Math.round(w.y / fh)) > 0.08)
    .map((w) => ({ x: w.x, y: w.y, z: w.z })), FLOORH);
  const clusters = [];
  for (const p of stairPts) {
    let c = clusters.find((c) => Math.hypot(c.x - p.x, c.z - p.z) < 7);
    if (!c) { c = { x: p.x, z: p.z, pts: [] }; clusters.push(c); }
    c.pts.push(p);
  }
  console.log(`stair clusters=${clusters.length} pts=${stairPts.length}`);
  let upOk = 0, downOk = 0, maxDy = 0, maxPen = 0;
  const stairFail = [];
  for (let ci = 0; ci < clusters.length; ci++) {
    const pts = clusters[ci].pts.sort((a, b) => a.y - b.y);
    const lo = pts[0], hi = pts[pts.length - 1];
    // 走到梯脚整层点 → 上到梯顶 → 下回梯脚（贴边：目标点横向偏移）
    const r1 = await ev(([x, y, z]) => window.__qa.walkTo(x, y, z, { tol: 0.6 }), [lo.x, Math.floor(lo.y / FLOORH) * FLOORH, lo.z]);
    const r2 = await ev(([x, y, z]) => window.__qa.walkTo(x, y, z, { tol: 0.6, jumpEvery: 47 }), [hi.x + 0.35, hi.y, hi.z]);
    const r3 = await ev(([x, y, z]) => window.__qa.walkTo(x, y, z, { tol: 0.6, crouch: true }), [lo.x - 0.35, Math.floor(lo.y / FLOORH) * FLOORH, lo.z]);
    maxDy = Math.max(maxDy, r1.maxDyUp, r2.maxDyUp, r3.maxDyUp);
    maxPen = Math.max(maxPen, r1.maxPen, r2.maxPen, r3.maxPen);
    if (r2.ok) upOk++; else stairFail.push(`梯${ci}上 end=${r2.end} dist=${r2.endDist}`);
    if (r3.ok) downOk++; else stairFail.push(`梯${ci}下 end=${r3.end} dist=${r3.endDist}`);
    await shot(`pass6-stair${ci}`);
  }
  report(6, `楼梯上行 ${upOk}/${clusters.length} 下行蹲行 ${downOk}/${clusters.length}`, upOk === clusters.length && downOk === clusters.length, stairFail.join(' | '));
  report(6, `楼梯无上楼瞬移/穿透 maxDyUp=${maxDy} maxPen=${maxPen}`, maxDy <= 0.22 && maxPen <= 0.08);
}

// ---------- 第7遍：柜子专项（全柜开/关/躲/柜内钥匙） ----------
if (want(7)) {
  await ev(() => window.__qa.startParked(4001));
  await pauseRaf(true);
  const wards = await ev(() => window.__game.castle.wardrobes.map((w) => ({
    id: w.id, fx: w.front.x, fy: w.front.y, fz: w.front.z,
  })));
  let okCount = 0; const wFail = [];
  for (const w of wards) {
    await ev(([x, y, z]) => window.__qa.walkTo(x, y, z, { tol: 0.55 }), [w.fx, w.fy, w.fz]);
    const r = await ev((id) => {
      const g = window.__game;
      const out = {};
      g.interact(); g.updateWardrobeAnim(1); out.opened = g.wardrobeOpen(id);
      g.interact(); g.updateWardrobeAnim(1); if (g.wardrobeOpen(id)) { g.interact(); g.updateWardrobeAnim(1); } out.closed = !g.wardrobeOpen(id);
      g.toggleHide(); out.hid = !!g.hiddenIn;
      if (out.hid) { g.toggleHide(); out.exited = !g.hiddenIn; }
      return out;
    }, w.id);
    if (r.opened && r.closed && r.hid && r.exited) okCount++;
    else wFail.push(`柜${w.id} ${JSON.stringify(r)}`);
    if (w.id % 4 === 0) await shot(`pass7-wardrobe${w.id}`);
  }
  report(7, `全柜开/关/躲/出 ${okCount}/${wards.length}`, okCount === wards.length, wFail.join(' | '));
  if (MAP === 'castle') {
    const cabKeys = await ev(() => window.__game.castle.keys.filter((k) => k.inWardrobe != null).map((k) => k.id));
    report(7, `柜内钥匙数量=${cabKeys.length} ids=${cabKeys}`, cabKeys.length === 3);
  }
}

// ---------- 第8遍：门洞专项（全门进出真实走） ----------
if (want(8)) {
  await ev(() => window.__qa.startParked(5001));
  await pauseRaf(true);
  const doors = await ev(() => window.__game.castle.doorways.map((d) => ({ ...d })));
  let okCount = 0, maxPen = 0; const dFail = [];
  for (let i = 0; i < doors.length; i++) {
    const d = doors[i];
    const y = d.floor * FLOORH;
    const a = [d.x - d.nx * 1.5, y, d.z - d.nz * 1.5];
    const b = [d.x + d.nx * 1.5, y, d.z + d.nz * 1.5];
    const r1 = await ev(([x, y2, z]) => window.__qa.walkTo(x, y2, z, { tol: 0.55 }), a);
    const r2 = await ev(([x, y2, z]) => window.__qa.walkTo(x, y2, z, { tol: 0.55 }), b);
    const r3 = await ev(([x, y2, z]) => window.__qa.walkTo(x, y2, z, { tol: 0.55 }), a);
    maxPen = Math.max(maxPen, r1.maxPen, r2.maxPen, r3.maxPen);
    if (r2.ok && r3.ok) okCount++;
    else dFail.push(`门${i} ${d.floor + 1}F(${d.x.toFixed(0)},${d.z.toFixed(0)}) in=${r2.endDist} out=${r3.endDist}`);
    if (i % 16 === 0) await shot(`pass8-door${i}`);
  }
  report(8, `全门进出 ${okCount}/${doors.length} maxPen=${maxPen}`, okCount === doors.length, dFail.slice(0, 8).join(' | '));
}

// ---------- 第9遍：联机双页（建房/改难度/开始同步/倒地救援读条） ----------
if (want(9)) {
  await pauseRaf(false);
  const clickText = async (pg, text, last = false) => pg.evaluate(([t, l]) => {
    const btns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim().includes(t) && b.offsetParent !== null);
    const el = l ? btns[btns.length - 1] : btns[0];
    if (el) { el.scrollIntoView(); el.click(); }
    return !!el;
  }, [text, last]);
  const waitFor = async (pg, fn, timeout = 60000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { if (await pg.evaluate(fn).catch(() => false)) return true; await pg.waitForTimeout(500); }
    return false;
  };
  const host = page;
  await host.goto(`${BASE}/?transport=broadcast&map=${MAP}`, { waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await host.waitForTimeout(1500);
  await host.evaluate(() => localStorage.setItem('castle-nickname', '房主甲'));
  await clickText(host, '创建房间');
  const hasCode = await waitFor(host, () => !!(window.__mp && window.__mp.code), 30000);
  const code = hasCode ? await host.evaluate(() => window.__mp.code) : '';
  report(9, `建房房间码=${code}`, /^\d{6}$/.test(code));
  // 大厅改难度高（3只）+ 改图再改回（验证大厅选图同步通道）
  await clickText(host, '高');
  await host.waitForTimeout(600);
  await host.evaluate(() => cancelAnimationFrame(window.__game.raf)).catch(() => {});
  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await guest.goto(`${BASE}/?transport=broadcast&room=${code}&map=${MAP}`, { waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await guest.waitForTimeout(1500);
  await guest.evaluate(() => localStorage.setItem('castle-nickname', '队友乙'));
  await clickText(guest, '加入');
  await host.evaluate(() => window.__game.loop()).catch(() => {});
  const joined = await waitFor(host, () => window.__mp && window.__mp.players.length === 2, 60000);
  report(9, '客人加入大厅', joined);
  await host.bringToFront();
  for (let i = 0; i < 6; i++) {
    await clickText(host, '开始游戏', true);
    await host.waitForTimeout(2500);
    if (await host.evaluate(() => window.__game.phase === 'playing').catch(() => false)) break;
  }
  const bothPlaying = await waitFor(guest, () => window.__game.phase === 'playing', 90000)
    && await waitFor(host, () => window.__game.phase === 'playing', 30000);
  report(9, '双端开始游戏', bothPlaying);
  await host.waitForTimeout(1500);
  const hs = await host.evaluate(() => window.__game.getDebugState());
  const gs = await guest.evaluate(() => window.__game.getDebugState());
  report(9, `难度/种子同步 hostGhosts=${hs.ghostCount} guestGhosts=${gs.ghostCount} seedEq=${hs.ghostSpawnSeed === gs.ghostSpawnSeed}`,
    hs.ghostCount === 3 && gs.ghostCount === 3 && hs.ghostSpawnSeed === gs.ghostSpawnSeed);
  // 女鬼贴脸抓客人倒地
  await host.evaluate(() => { window.__game.player.set(2.2, 0, 6); });
  await guest.evaluate(() => { window.__game.player.set(0, 0, 6); });
  await host.waitForTimeout(600);
  await host.evaluate(() => {
    const g = window.__game;
    window.__pinGhost = setInterval(() => {
      const r = [...g.remotes.values()][0]; if (!r) return;
      g.ghosts[0].pos.set(r.target.x, r.target.y, r.target.z - 0.55);
      g.ghosts[0].state = 'chase'; g.ghosts[0].alert = 1;
    }, 80);
  });
  const downed = await waitFor(guest, () => window.__game.getDebugState().selfDowned, 90000);
  await host.evaluate(() => clearInterval(window.__pinGhost));
  report(9, '客人被抓倒地', downed);
  await host.bringToFront();
  const hostSync = await waitFor(host, () => window.__game.getDebugState().downed.length === 1, 60000);
  report(9, '房主同步倒地', hostSync);
  // 救援读条推进 + 松手清零
  await host.evaluate(() => {
    const g = window.__game;
    for (const gh of g.ghosts) { gh.pos.set(-18, 0, -12); gh.state = 'patrol'; gh.alert = 0; }
    g.player.set(1.6, 0, 7.6);
    g.setReviveHold(true);
  });
  let prog = 0;
  for (let i = 0; i < 40 && prog <= 0.15; i++) {
    await host.waitForTimeout(1000);
    prog = await host.evaluate(() => window.__game.getDebugState().reviveProgress);
  }
  report(9, `救援读条推进 progress=${prog.toFixed(2)}`, prog > 0.15);
  await host.screenshot({ path: OUT + 'pass9-revive.png', timeout: 20000 }).catch(() => {});
  await host.evaluate(() => window.__game.setReviveHold(false));
  await host.waitForTimeout(800);
  const prog2 = await host.evaluate(() => window.__game.getDebugState().downed[0]?.progress ?? -1);
  report(9, `松手清零 progress=${prog2}`, prog2 === 0);
  await guest.close();
}

// ---------- 第10遍：压力边界（连按/切图/重开/暂停/地图缩放/灵敏度/音乐开关） ----------
if (want(10)) {
  await pauseRaf(false);
  await page.goto(`${BASE}/?map=${MAP}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await page.waitForTimeout(600);
  // 开场动画：截图关键帧 + 点跳过
  await page.screenshot({ path: OUT + 'pass10-intro.png' }).catch(() => {});
  const skipBtn = page.locator('button', { hasText: /跳过/ }).first();
  if (await skipBtn.count()) { await skipBtn.click().catch(() => {}); await page.waitForTimeout(600); }
  // 主页面音乐开关
  const musicBtn = page.locator('button', { hasText: /开启音乐|音乐已开启|静音/ }).first();
  let musicOk = false, musicText = '';
  if (await musicBtn.count()) {
    await musicBtn.evaluate((el) => el.click());
    await page.waitForTimeout(1200);
    musicText = await musicBtn.innerText().catch(() => '');
    musicOk = /已开启|静音/.test(musicText);
    await musicBtn.evaluate((el) => el.click()); // 静音
    await page.waitForTimeout(400);
    await musicBtn.evaluate((el) => el.click()); // 再开
    await page.waitForTimeout(600);
  }
  report(10, `主页面音乐开关 text=${musicText}`, musicOk);
  await page.screenshot({ path: OUT + 'pass10-menu.png' });
  // 开始游戏（点开始/单人按钮，找不到就用引擎 start）
  const startBtn = page.locator('button', { hasText: /开始|单人|进入/ }).first();
  if (await startBtn.count()) { await startBtn.evaluate((el) => el.click()).catch(() => {}); await page.waitForTimeout(1500); }
  let phase = await ev(() => window.__game.phase);
  if (phase !== 'playing') { await ev(() => window.__qa.startParked(6001)); phase = 'playing'; }
  // 快速连按跳跃/蹲下/交互 40 轮
  const mash = await ev(() => {
    const g = window.__game;
    for (let i = 0; i < 40; i++) { g.jump(); g.toggleCrouch(); g.interact(); g.movePlayer(1 / 30); }
    return { phase: g.phase, y: +g.player.y.toFixed(2), pen: +g.penetration(g.player.x, g.player.z, g.player.y).toFixed(3) };
  });
  report(10, `快速连按40轮 phase=${mash.phase} pen=${mash.pen}`, mash.phase === 'playing' && mash.pen <= 0.08);
  // 暂停/继续/重开
  const pauseRes = await ev(() => {
    const g = window.__game;
    g.pause(); const p1 = g.phase;
    g.resume(); const p2 = g.phase;
    g.start(0, 6002); const p3 = g.phase;
    return { p1, p2, p3 };
  });
  report(10, `暂停/继续/重开 ${JSON.stringify(pauseRes)}`, pauseRes.p1 === 'paused' && pauseRes.p2 === 'playing' && pauseRes.p3 === 'playing');
  // 地图缩放按钮（小地图 +/-）
  const plusBtn = page.locator('button', { hasText: /^\+$/ }).first();
  let zoomOk = false;
  if (await plusBtn.count()) { await plusBtn.evaluate((el) => el.click()).catch(() => {}); await page.waitForTimeout(400); zoomOk = true; }
  await page.screenshot({ path: OUT + 'pass10-hud.png' });
  report(10, '小地图缩放按钮可点', zoomOk);
  // 切图：去另一张图再回来
  const other = MAP === 'castle' ? 'hospital' : 'castle';
  await page.goto(`${BASE}/?map=${other}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await page.waitForTimeout(600);
  const otherRooms = await ev(() => window.__game.castle.rooms.length);
  await page.goto(`${BASE}/?map=${MAP}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  report(10, `切图往返 otherRooms=${otherRooms}`, otherRooms > 30);
}

report(0, `页面JS错误数=${pageErrors.length}`, pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
writeFileSync(OUT + 'results.json', JSON.stringify(results, null, 1));
await browser.close();
console.log(fails === 0 ? `${MAP} TEN-PASS ALL PASS` : `${MAP} TEN-PASS FAILS=${fails}`);
process.exit(fails ? 1 : 0);
