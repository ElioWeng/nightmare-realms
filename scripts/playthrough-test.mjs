// 完整通关验证：三图 × (主线10把正门 + 分支7把合闸侧门)
// 真实物理移动（waypoint 寻路逐段走）+ 真实交互拾取/读条/逃生，不传送。
// 女鬼停放（通关路线验证，不测躲鬼）；房间门预开（门系统另有专项测试）。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4207;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/dual-exit';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails++;
};

const ROUTE_FN = (route) => {
  const g = window.__game;
  const qa = {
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
          const schoolVoid = g.castle.mapId === 'school' && sy > 0.5 && ((Math.abs(x) < 20.5 && z > -7.5)
            || (x > 22.8 && x < 30.2 && z > 8.8 && z < 15.2) || (x < -22.8 && x > -30.2 && z > 8.8 && z < 15.2)
            || (Math.abs(x) < 4.2 && z < -10.8 && z > -18.2));
          const castleStairVoid = g.castle.mapId === 'castle' && sy > 0.5 && (
            (Math.abs(x) > 26.6 && Math.abs(x) < 34.2 && ((z > -15.6 && z < -7.8) || (z > 0 && z < 7.6)))
            || (Math.abs(x) < 4.8 && z > -15.6 && z < -7.8));
          const hospStairVoid = g.castle.mapId === 'hospital' && sy > 0.5
            && Math.abs(x) > 27.8 && Math.abs(x) < 34.2 && Math.abs(z) > 6.8 && Math.abs(z) < 14.2;
          v = (inVoid || schoolVoid || castleStairVoid || hospStairVoid || (g.castle.mapId === 'hospital' && Math.abs(sy - 8) < 0.8 && x > -7 && x < 7 && z > -3.5 && z < 3.5) || g.collides(x, z, sy)) && !(ix === startIx && iz === startIz) && !(ix === goalIx && iz === goalIz);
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
      const thin = path;
      thin.push({ x: tx, y: ty, z: tz });
      return thin;
    },
    walkTo(tx, ty, tz, opts = {}) {
      const dt = 1 / 30;
      const maxSteps = opts.maxSteps || 90000;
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
        while (pi < pts.length - 1) {
          const dCur = Math.hypot(pts[pi].x - g.player.x, pts[pi].z - g.player.z);
          const dNext = Math.hypot(pts[pi + 1].x - g.player.x, pts[pi + 1].z - g.player.z);
          if (dNext < dCur - 0.05 && Math.abs(pts[pi + 1].y - g.player.y) < 1.15) pi++;
          else break;
        }
        const p = pts[pi];
        const dx = p.x - g.player.x, dz = p.z - g.player.z, dy = p.y - g.player.y;
        const dist = Math.hypot(dx, dz);
        const isFinal = pi === pts.length - 1;
        if (dist < (isFinal ? tol : 1.05) && Math.abs(dy) < 1.15) { pi++; lastDist = Infinity; noProg = 0; continue; }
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
          if (noProg > 180 && steps % 47 === 0 && g.grounded) g.jump();
        }
        const prevY = g.player.y;
        g.movePlayer(dt);
        steps++;
        maxDy = Math.max(maxDy, Math.abs(g.player.y - prevY));
        maxDyUp = Math.max(maxDyUp, g.player.y - prevY);
        if (steps % 3 === 0) maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
        if (dist < lastDist - 0.03) { lastDist = dist; noProg = 0; } else if (++noProg > 420) {
          noProg = 0; lastDist = Infinity; stuckSegs++;
          if (replans < 8) { replans++; recover = 36; pts = plan(); pi = 0; }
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
  };
  const log = [];
  g.setDifficulty('low');
  g.start(0, route.startsWith('main') ? (Number(route.split(':')[1]) || 20261224) : 20261225);
  const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
  park();
  for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
  for (let i = 0; i < 15; i++) g.updateRoomDoorAnim(0.1);

  const FH = g.castle.mapId === 'castle' ? 5.4 : 4;
  const floorOf = (y) => Math.round(y / FH);
  const faceTo2 = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
  const directWalk = (tx, tz, maxSec = 12, tol = 0.45) => {
    for (let i = 0; i < maxSec * 30; i++) {
      if (Math.hypot(tx - g.player.x, tz - g.player.z) < tol) break;
      faceTo2(tx, tz);
      g.setMoveInput(0, 1);
      g.movePlayer(1 / 30);
    }
    g.setMoveInput(0, 0);
  };
  // 楼梯组定义（与楼梯审计同路线，真实物理逐段走）
  const STAIR_GROUPS = {
    school: [
      { x0: -30, x1: -23, entryZ: 15, depth: 5.4, corr: [-21.5, 14] },
      { x0: 23, x1: 30, entryZ: 15, depth: 5.4, corr: [21.5, 14] },
      { x0: -4, x1: 4, entryZ: -11.5, depth: 6.6, corr: [0, -9.75] },
    ],
    castle: [
      { def: 'NW', entryZ: -15.4, uSign: -1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, -16.25], door: [-26.8, -16.25] },
      { def: 'NE', entryZ: -15.4, uSign: -1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, -16.25], door: [26.8, -16.25] },
      { def: 'SW', entryZ: 7.4, uSign: 1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, 8.25], door: [-26.8, 8.25] },
      { def: 'SE', entryZ: 7.4, uSign: 1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, 8.25], door: [26.8, 8.25] },
      { def: 'C', entryZ: -15.4, uSign: -1, vOriginX: -4.6, vSign: 1, width: 9.2, out: [0, -13.2], door: [0, -15.4] },
    ],
    hospital: [
      { sx: -1, sz: -1 }, { sx: 1, sz: -1 }, { sx: -1, sz: 1 }, { sx: 1, sz: 1 },
    ],
  };
  const traverseStair = (up) => {
    const mapId = g.castle.mapId;
    if (mapId === 'school') {
      const s = STAIR_GROUPS.school.slice().sort((a, b) =>
        Math.hypot((a.x0 + a.x1) / 2 - g.player.x, a.entryZ - g.player.z)
        - Math.hypot((b.x0 + b.x1) / 2 - g.player.x, b.entryZ - g.player.z))[0];
      const w = s.x1 - s.x0;
      const ax = s.x0 + w / 4, bx = s.x1 - w / 4;
      qa.walkTo(s.corr[0], g.player.y, s.corr[1], { tol: 0.6 });
      const startX = up ? ax : bx, endX = up ? bx : ax;
      const midX = (s.x0 + s.x1) / 2;
      directWalk(midX, s.corr[1], 8, 0.45);
      directWalk(midX, s.entryZ - 0.8, 8, 0.45);
      directWalk(startX, s.entryZ - 0.8, 8, 0.5);
      directWalk(startX, s.entryZ - s.depth, 12, 0.5);
      directWalk(endX, s.entryZ - s.depth, 8, 0.5);
      directWalk(endX, s.entryZ - 0.8, 12, 0.5);
      directWalk(midX, s.entryZ - 0.8, 8, 0.45);
      directWalk(midX, s.corr[1], 8, 0.45);
      directWalk(s.corr[0], s.corr[1], 8, 0.6);
    } else if (mapId === 'castle') {
      const s = STAIR_GROUPS.castle.slice().sort((a, b) =>
        Math.hypot(a.out[0] - g.player.x, a.out[1] - g.player.z)
        - Math.hypot(b.out[0] - g.player.x, b.out[1] - g.player.z))[0];
      const margin = s.width > 8 ? 0.4 : 0.35;
      const well = s.width > 8 ? 0.8 : 0.7;
      const flightW = (s.width - margin * 2 - well) / 2;
      const aVc = margin + flightW / 2;
      const bVc = margin + flightW + well + flightW / 2;
      const W = (u, v) => [s.vOriginX + s.vSign * v, s.entryZ + s.uSign * u];
      qa.walkTo(s.out[0], g.player.y, s.out[1], { tol: 0.6 });
      const seq = up
        ? [s.door, W(0.85, aVc), W(7.4, aVc), W(7.4, bVc), W(0.85, bVc), s.door, s.out]
        : [s.door, W(0.85, bVc), W(7.4, bVc), W(7.4, aVc), W(0.85, aVc), s.door, s.out];
      for (const [x, z] of seq) directWalk(x, z, 14, 0.45);
    } else {
      const s = STAIR_GROUPS.hospital.slice().sort((a, b) =>
        Math.hypot(a.sx * 25.5 - g.player.x, a.sz * 8 - g.player.z)
        - Math.hypot(b.sx * 25.5 - g.player.x, b.sz * 8 - g.player.z))[0];
      qa.walkTo(s.sx * 25.5, g.player.y, s.sz * 8, { tol: 0.6 });
      const seq = up
        ? [[s.sx * 29.45, s.sz * 7.7], [s.sx * 29.45, s.sz * 13.3], [s.sx * 32.55, s.sz * 13.3], [s.sx * 32.55, s.sz * 7.7], [s.sx * 25.5, s.sz * 8]]
        : [[s.sx * 32.55, s.sz * 7.7], [s.sx * 32.55, s.sz * 13.3], [s.sx * 29.45, s.sz * 13.3], [s.sx * 29.45, s.sz * 7.7], [s.sx * 25.5, s.sz * 8]];
      for (const [x, z] of seq) directWalk(x, z, 14, 0.45);
    }
  };
  const goTo = (tx, ty, tz, tol = 0.55) => {
    let guard = 0;
    while (floorOf(g.player.y) !== floorOf(ty) && guard++ < 6) {
      traverseStair(floorOf(ty) > floorOf(g.player.y));
      park();
    }
    return qa.walkTo(tx, floorOf(ty) * FH, tz, { tol });
  };
  const need = route.startsWith('main') ? 10 : 7;
  const keys = [...g.castle.keys].sort((a, b) => a.floor - b.floor || a.id - b.id).slice(0, need);
  for (const k of keys) {
    park();
    if (k.inWardrobe !== undefined) {
      const w = g.castle.wardrobes[k.inWardrobe];
      for (let attempt = 0; attempt < 4 && !k.taken; attempt++) {
        goTo(w.front.x + w.facing.x * 0.5, w.pos.y, w.front.z + w.facing.z * 0.5, 0.55);
        g.updatePrompt();
        if (g.prompt.includes('打开')) {
          g.interact();
          for (let i = 0; i < 30; i++) g.updateWardrobeAnim(0.1);
        }
        goTo(w.front.x, w.pos.y, w.front.z, 0.45);
        g.updatePrompt(); g.interact();
        for (let i = 0; i < 30; i++) g.updateWardrobeAnim(0.1);
      }
    } else {
      const wr = goTo(k.pos.x, k.floor * FH, k.pos.z, 0.55);
      log.push('walk:' + JSON.stringify(wr));
      g.updatePrompt(); g.interact();
      for (let retry = 0; retry < 3 && !k.taken; retry++) {
        goTo(k.pos.x, k.floor * FH, k.pos.z, 0.35);
        g.updatePrompt(); g.interact();
      }
      const toCenter = Math.hypot(k.pos.x, k.pos.z) || 1;
      const cxOff = -k.pos.x / toCenter * 1.5, czOff = -k.pos.z / toCenter * 1.5;
      for (const [ox, oz] of [[cxOff, czOff], [1.3, 0], [-1.3, 0], [0, 1.3], [0, -1.3], [1, 1], [-1, -1]]) {
        if (k.taken) break;
        goTo(k.pos.x + ox, k.floor * FH, k.pos.z + oz, 0.4);
        g.updatePrompt(); g.interact();
      }
    }
    log.push(`key${k.id}@${k.room}:${k.taken ? 'ok' : 'MISS@' + [g.player.x.toFixed(1), g.player.y.toFixed(1), g.player.z.toFixed(1)].join(',') + ' prompt=' + g.prompt}`);
    if (!k.taken) break;
  }
  const afterKeys = g.getDebugState();
  const out = { log, keys: afterKeys.keys, guide: afterKeys.exitGuide };
  if (route === 'branch') {
    const sp = g.castle.switchPoints.slice().sort((a, b) =>
      Math.hypot(a.pos.x - g.player.x, a.pos.z - g.player.z)
      - Math.hypot(b.pos.x - g.player.x, b.pos.z - g.player.z))[0];
    goTo(sp.pos.x, sp.pos.y, sp.pos.z, 0.9);
    g.updatePrompt();
    for (const [ox, oz] of [[0, -1.4], [0, 1.4], [-1.4, 0], [1.4, 0], [-1, -1], [1, -1]]) {
      if (g.prompt.includes('合闸') || g.prompt.includes('机关') || g.prompt.includes('启动')) break;
      goTo(sp.pos.x + ox, sp.pos.y, sp.pos.z + oz, 0.45);
      g.updatePrompt();
    }
    out.switchPrompt = g.prompt;
    g.setReviveHold(true);
    for (let i = 0; i < 500 && !g.getDebugState().switchUnlocked; i++) g.updateSwitch(1 / 60);
    g.setReviveHold(false);
    out.unlocked = g.getDebugState().switchUnlocked;
    out.alarm = g.getDebugState().alarm;
    const se = g.castle.sideExits.slice().sort((a, b) =>
      Math.hypot(a.pos.x - g.player.x, a.pos.z - g.player.z)
      - Math.hypot(b.pos.x - g.player.x, b.pos.z - g.player.z))[0];
    park();
    goTo(se.pos.x, se.pos.y, se.pos.z, 0.9);
    g.updatePrompt();
    out.exitPrompt = g.prompt;
    g.interact();
  } else {
    const door = g.castle.doorPos;
    park();
    goTo(door.x, 0, door.z - 1.2, 0.6);
    g.updatePrompt();
    out.exitPrompt = g.prompt;
    g.interact();
  }
  const d = g.getDebugState();
  out.phase = d.phase;
  out.escapedExit = d.escapedExit;
  if (d.phase === 'wincine') {
    g.skipWinCine();
    out.phaseAfterSkip = g.getDebugState().phase;
  }
  return out;
};

try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  for (const map of (process.env.MAPS || 'school,castle,hospital').split(',')) {
    await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
    for (const route of (process.env.ROUTES || 'main,branch').split(',')) {
      const r = await page.evaluate(ROUTE_FN, route);
      console.log(map, route, JSON.stringify(r));
      const need = route.startsWith('main') ? 10 : 7;
      check(`${map} ${route} 集齐${need}`, r.keys === need, r.log.join(' '));
      if (route === 'branch') {
        check(`${map} branch 合闸解锁+警报`, r.unlocked && r.alarm, r.switchPrompt);
      }
      check(`${map} ${route} 通关结算`,
        (r.phase === 'wincine' || r.phase === 'win') && r.phaseAfterSkip === 'win' && !!r.escapedExit,
        `${r.escapedExit} prompt=${r.exitPrompt}`);
      await sleep(600);
      await page.screenshot({ timeout: 120000, path: `${OUT}/playthrough-${map}-${route}.png` }).catch(() => {});
    }
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `FAILURES ${fails}`);
process.exit(fails ? 1 : 0);
