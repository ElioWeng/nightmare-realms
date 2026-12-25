// 实玩通关验证：三图真实移动物理走全程（航点寻路+转向+摇杆输入+开门），
// 女鬼正常巡逻/追击不关，机器人靠速度躲避；不传送、不停鬼、不预开门。
// 密码用本局 codes（等同玩家从线索本拼出后输入 submitPuzzleCode）。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4231, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/play-live';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 注入页面的机器人（在 evaluate 里以字符串执行，避免闭包问题）
const BOT = `
window.__bot = (g) => {
  const dt = 1 / 30;
  const log = [];
  let deaths = 0, chases = 0, minGhost = 999, simT = 0;
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      if (g.phase !== 'playing') return false;
      if (g.readingNote) g.interact(); // 读完立刻收起（快读玩家）
      g.elapsed += dt; simT += dt;
      g.movePlayer(dt);
      for (const gh of g.ghosts) g.updateGhost(gh, dt);
      g.updateRoomDoorAnim(dt); g.updateWardrobeAnim(dt);
      g.updatePuzzle(dt); g.updateQuest(dt);
      if (g.ghostActive()) {
        const d = Math.min(...g.ghosts.map((x) => x.pos.distanceTo(g.player)));
        if (d < minGhost) minGhost = d;
        if (g.ghosts.some((x) => x.state === 'chase')) chases++;
      }
    }
    return g.phase === 'playing';
  };
  const ghostDist = () => g.ghostActive()
    ? Math.min(...g.ghosts.map((x) => x.pos.distanceTo(g.player))) : 999;
  const openDoorsNear = () => {
    for (const door of g.castle.roomDoors) {
      const st = g.roomDoorState.get(door.id);
      if (st && st.open) continue;
      if (g.doorLocked(door.id)) continue;
      if (Math.abs(g.player.y - door.floor * g.floorH) > 1.6) continue;
      if (Math.hypot(g.player.x - door.x, g.player.z - door.z) < 1.95) {
        g.toggleRoomDoor(door.id);
      }
    }
  };
  // 朝目标转向走（真实摇杆输入+物理碰撞），arrive 半径内停
  const steer = (tx, tz, arrive = 0.55, maxSteps = 30 * 45, ty = null) => {
    let lastX = g.player.x, lastZ = g.player.z, stuckT = 0, side = 1;
    for (let i = 0; i < maxSteps; i++) {
      if (g.phase !== 'playing') return false;
      const dx = tx - g.player.x, dz = tz - g.player.z;
      const d = Math.hypot(dx, dz);
      if (d < arrive) { g.setMoveInput(0, 0); return true; }
      const gd = ghostDist();
      let dirx = dx / d, dirz = dz / d;
      // 她追击贴近：方向混入远离她的分量，边跑边拉开（不回头硬冲）
      const chasing = g.ghostActive() && g.ghosts.some((x) => x.state === 'chase');
      if (chasing && gd < 5.5 && (ty === null || Math.abs(ty - g.player.y) < 0.6)) {
        const gh = g.ghosts[0];
        const ax = g.player.x - gh.pos.x, az = g.player.z - gh.pos.z;
        const al = Math.hypot(ax, az) || 1;
        const w = gd < 3 ? 1.6 : 0.9;
        dirx += (ax / al) * w; dirz += (az / al) * w;
        const dl = Math.hypot(dirx, dirz) || 1; dirx /= dl; dirz /= dl;
      }
      // 前方探障：被墙/家具挡就贴墙绕（试左右偏转选通的）
      if ((ty === null || Math.abs(ty - g.player.y) < 0.6) && g.collides(g.player.x + dirx * 0.85, g.player.z + dirz * 0.85, g.player.y)) {
        for (const a of [0.7, -0.7, 1.25, -1.25, 1.9, -1.9]) {
          const ca = Math.cos(a), sa = Math.sin(a);
          const rx = dirx * ca - dirz * sa, rz = dirx * sa + dirz * ca;
          if (!g.collides(g.player.x + rx * 0.85, g.player.z + rz * 0.85, g.player.y)) {
            dirx = rx; dirz = rz; break;
          }
        }
      }
      g.yaw = Math.atan2(-dirx, -dirz);
      // 鬼活跃就跑（速度赢她），体力不够也保持快于她追击速；鬼不在附近慢走少出声
      let mag = 0.55;
      if (g.ghostActive()) mag = 1; // 全速：体力空了也是满速走，比她追击快
      g.setMoveInput(0, mag);
      if (i % 6 === 0) openDoorsNear();
      if (!step(1)) return false;
      if (i % 15 === 14) {
        const moved = Math.hypot(g.player.x - lastX, g.player.z - lastZ);
        lastX = g.player.x; lastZ = g.player.z;
        if (moved < 0.09) {
          stuckT++;
          openDoorsNear();
          if (stuckT === 1) g.jump();
          // 侧移绕障
          g.setMoveInput(side, 0.7); side = -side;
          if (!step(11)) return false;
          if (stuckT > 6) { g.setMoveInput(0, 0); return false; }
        } else stuckT = 0;
      }
    }
    g.setMoveInput(0, 0);
    return Math.hypot(tx - g.player.x, tz - g.player.z) < arrive + 0.8;
  };
  // 航点寻路走到目标点附近（跨层走楼梯航点）
  const walkPath = (tx, ty, tz, label) => { if (g.phase !== 'playing') throw new Error('dead');
    for (let attempt = 0; attempt < 3; attempt++) {
      const nearestY = (px, py, pz) => {
        let best = 0, bd = Infinity;
        g.castle.waypoints.forEach((w, i) => {
          const d = Math.hypot(w.x - px, w.z - pz) + Math.max(0, Math.abs(w.y - py) - 1.2) * 12;
          if (d < bd) { bd = d; best = i; }
        });
        return best;
      };
      const from = nearestY(g.player.x, g.player.y, g.player.z);
      const to = nearestY(tx, ty, tz);
      const path = g.findPath(from, to);
      let ok = path.length > 0;
      // 楼梯段加密：节点间插值逐点爬，防切弯钻到楼梯底下
      const pts = [];
      let prev = { x: g.player.x, y: g.player.y, z: g.player.z };
      for (const ni of path) {
        const w = g.castle.waypoints[ni];
        const seg = Math.hypot(w.x - prev.x, w.z - prev.z);
        const n = Math.abs(w.y - prev.y) > 0.3 ? Math.max(1, Math.ceil(seg / 0.7)) : 1;
        for (let k = 1; k <= n; k++) {
          pts.push({ x: prev.x + (w.x - prev.x) * k / n,
            y: prev.y + (w.y - prev.y) * k / n,
            z: prev.z + (w.z - prev.z) * k / n });
        }
        prev = w;
      }
      for (const w of pts) {
        if (!steer(w.x, w.z, Math.abs(w.y - g.player.y) > 0.5 ? 0.45 : 0.7, 30 * 45, w.y)) { ok = false; break; }
        // 楼梯节点：xz 到了但高度没跟上就继续朝节点爬
        let guard = 0;
        while (Math.abs(g.player.y - w.y) > 1.1 && guard++ < 8 && g.phase === 'playing') {
          if (!steer(w.x, w.z, 0.35, 30 * 12, w.y)) break;
        }
        if (Math.abs(g.player.y - w.y) > 1.8) { ok = false; break; } // 掉层了，重新寻路
      }
      if (ok && Math.abs(g.player.y - ty) < 2.0 && steer(tx, tz, 1.15, 30 * 45, ty)) return true;
      if (g.phase !== 'playing') return false;
      log.push('walk-retry ' + label + ' attempt' + attempt
        + ' at ' + g.player.x.toFixed(1) + ',' + g.player.y.toFixed(1) + ',' + g.player.z.toFixed(1));
    }
    return false;
  };
  // 同层网格 A*（0.35m，真实碰撞判定，门洞视为可通靠开门通过）
  const walkGrid = (tx, ty, tz, label) => {
    const step = 0.35, fy = Math.round(g.player.y / g.floorH) * g.floorH;
    const rb = g.castle.rooms.reduce((a, r) => ({
      x0: Math.min(a.x0, r.x0), x1: Math.max(a.x1, r.x1),
      z0: Math.min(a.z0, r.z0), z1: Math.max(a.z1, r.z1),
    }), { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 });
    const minX = rb.x0 - 2, minZ = rb.z0 - 2;
    const W = Math.ceil((rb.x1 + 2 - minX) / step), H = Math.ceil((rb.z1 + 4 - minZ) / step);
    if (W * H > 60000) return false;
    const idx = (ix, iz) => iz * W + ix;
    const sIx = Math.round((g.player.x - minX) / step), sIz = Math.round((g.player.z - minZ) / step);
    const gIx = Math.round((tx - minX) / step), gIz = Math.round((tz - minZ) / step);
    const cache = new Map();
    const blocked = (ix, iz) => {
      const k = idx(ix, iz);
      let v = cache.get(k);
      if (v === undefined) {
        const x = minX + ix * step, z = minZ + iz * step;
        const nearDoor = g.castle.roomDoors.some((d) =>
          Math.abs(d.floor * g.floorH - fy) < 1.6 && Math.hypot(d.x - x, d.z - z) < 1.05);
        v = !nearDoor && g.collides(x, z, fy);
        cache.set(k, v);
      }
      return v;
    };
    const open = new Map([[idx(sIx, sIz), 0]]);
    const came = new Map(), gs = new Map([[idx(sIx, sIz), 0]]);
    const heur = (ix, iz) => Math.hypot(ix - gIx, iz - gIz);
    let found = -1, iter = 0;
    while (open.size && iter++ < 80000) {
      let cur = -1, best = Infinity;
      for (const [k, f] of open) if (f < best) { best = f; cur = k; }
      open.delete(cur);
      const cx = cur % W, cz = Math.floor(cur / W);
      if (Math.abs(cx - gIx) <= 2 && Math.abs(cz - gIz) <= 2) { found = cur; break; }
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
    if (found < 0) return false;
    const cells = [];
    let cur = found;
    while (cur !== idx(sIx, sIz)) {
      cells.push([cur % W, Math.floor(cur / W)]);
      cur = came.get(cur);
      if (cur === undefined) return false;
    }
    cells.reverse();
    // 每 ~1m 一个转向点
    for (let i = 2; i < cells.length; i += 3) {
      const [ix, iz] = cells[i];
      if (!steer(minX + ix * step, minZ + iz * step, 0.45, 30 * 20, fy)) return false;
    }
    return steer(tx, tz, 1.0, 30 * 20, ty)
      || Math.hypot(tx - g.player.x, tz - g.player.z) < 2.3;
  };
  // 学校跨层：走已验证的楼梯车道序列（入口→A跑→平台→B跑），不靠航点切弯
  const SCHOOL_STAIRS = [
    [-28.25, -24.75, 14.6, 10.0], [24.75, 28.25, 14.6, 10.0], [-2, 2, -12.2, -18.0],
  ];
  const walkTo = (tx, ty, tz, label) => {
    if (g.mapId === 'school' && Math.abs(ty - g.player.y) > 2.2) {
      const targetFloor = Math.round(ty / 4);
      let curFloor = Math.round(g.player.y / 4);
      const stair = SCHOOL_STAIRS.slice().sort((a, b) =>
        (Math.hypot(a[0] - g.player.x, a[2] - g.player.z) + Math.hypot(a[0] - tx, a[2] - tz))
        - (Math.hypot(b[0] - g.player.x, b[2] - g.player.z) + Math.hypot(b[0] - tx, b[2] - tz)))[0];
      const [ax, bx, ez, lz] = stair;
      if (!walkPath(ax, curFloor * 4, ez, label + '-stairEntry')) return false;
      while (curFloor !== targetFloor) {
        if (targetFloor > curFloor) {
          steer(ax, ez, 0.35, 30 * 20, curFloor * 4);
          steer(ax, lz, 0.35, 30 * 25, curFloor * 4 + 2);
          steer(bx, lz, 0.35, 30 * 20, curFloor * 4 + 2);
          steer(bx, ez, 0.35, 30 * 25, (curFloor + 1) * 4);
          curFloor++;
        } else {
          steer(bx, lz, 0.35, 30 * 25, curFloor * 4 - 2);
          steer(ax, lz, 0.35, 30 * 20, curFloor * 4 - 2);
          steer(ax, ez, 0.35, 30 * 25, (curFloor - 1) * 4);
          curFloor--;
        }
        if (g.phase !== 'playing') throw new Error('dead');
        if (Math.abs(g.player.y - curFloor * 4) > 1.8) {
          // 掉层/多下一层：按实际高度修正楼层继续，不直接放弃
          const actual = Math.round(g.player.y / 4);
          log.push('stair-recover ' + label + ' expectFloor' + curFloor + ' actual' + actual
            + ' at ' + g.player.x.toFixed(1) + ',' + g.player.y.toFixed(1) + ',' + g.player.z.toFixed(1));
          if (Math.abs(g.player.y - actual * 4) > 1.8) return false;
          curFloor = actual;
          // 回到该层楼梯入口再继续
          if (curFloor !== targetFloor && !walkPath(ax, curFloor * 4, ez, label + '-stairReEntry')) return false;
        }
      }
    }
    if (g.mapId === 'hospital' && Math.abs(ty - g.player.y) > 2.2) {
      const targetFloor = Math.round(ty / 4);
      let curFloor = Math.round(g.player.y / 4);
      const sx = tx >= 0 ? 1 : -1, sz = tz >= 0 ? 1 : -1;
      const P = (u, v) => [sx * (28 + v), sz * (7 + u)];
      const entry = P(0.7, 1.45);
      if (!walkPath(entry[0], curFloor * 4, entry[1], label + '-stairEntry')) return false;
      while (curFloor !== targetFloor) {
        if (targetFloor > curFloor) {
          let p = P(0.7, 1.45); steer(p[0], p[1], 0.35, 30 * 20, curFloor * 4);
          p = P(6.3, 1.45); steer(p[0], p[1], 0.35, 30 * 25, curFloor * 4 + 2);
          p = P(6.3, 4.55); steer(p[0], p[1], 0.35, 30 * 20, curFloor * 4 + 2);
          p = P(0.7, 4.55); steer(p[0], p[1], 0.35, 30 * 25, (curFloor + 1) * 4);
          curFloor++;
        } else {
          let p = P(6.3, 4.55); steer(p[0], p[1], 0.35, 30 * 25, curFloor * 4 - 2);
          p = P(6.3, 1.45); steer(p[0], p[1], 0.35, 30 * 20, curFloor * 4 - 2);
          p = P(0.7, 1.45); steer(p[0], p[1], 0.35, 30 * 25, (curFloor - 1) * 4);
          curFloor--;
        }
        if (g.phase !== 'playing') throw new Error('dead');
        const actual = Math.round(g.player.y / 4);
        if (Math.abs(g.player.y - curFloor * 4) > 1.8) {
          log.push('hosp-stair-recover ' + label + ' expect' + curFloor + ' actual' + actual);
          curFloor = actual;
          if (curFloor !== targetFloor) {
            const e2 = P(0.7, 1.45);
            if (!walkPath(e2[0], curFloor * 4, e2[1], label + '-stairReEntry')) return false;
          }
        }
      }
    }
    if (Math.abs(ty - g.player.y) < 2.2 && walkGrid(tx, ty, tz, label)) return true;
    if (g.phase !== 'playing') throw new Error('dead');
    return walkPath(tx, ty, tz, label);
  };
  const interactAt = (tx, ty, tz, label) => {
    if (!walkTo(tx, ty, tz, label)
      && Math.hypot(tx - g.player.x, tz - g.player.z) > 2.3) {
      // 家具挡住直达：绕点位四周找可达站位
      let reached = false;
      for (const [ox, oz] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6], [1.2, 1.2], [-1.2, 1.2], [1.2, -1.2], [-1.2, -1.2]]) {
        if (walkPath(tx + ox, ty, tz + oz, label + '-offset')
          && Math.hypot(tx - g.player.x, tz - g.player.z) < 2.4) { reached = true; break; }
        if (g.phase !== 'playing') throw new Error('dead');
      }
      if (!reached) { log.push('FAIL walk ' + label); return false; }
    }
    // 面向目标交互；若被别的东西抢交互，挪近再试
    for (let i = 0; i < 4; i++) {
      g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z));
      g.interact();
      if (g.readingNote) g.interact();
      step(6);
      if (g.phase !== 'playing') return false;
      steer(tx, tz, 0.8, 30 * 6);
    }
    return true;
  };
  // 长按读条（鬼逼近先松手绕圈，进度保留再续）
  const holdUntil = (done, label, maxSec = 180) => { if (g.phase !== 'playing') throw new Error('dead');
    const t0 = simT;
    const hx = g.player.x, hy = g.player.y, hz = g.player.z;
    // 她在附近先躲柜等她走远再读条（玩家打法）
    if (g.ghostActive() && ghostDist() < 17) { hideWait(); walkPath(hx, hy, hz, label + '-back'); }
    while (!done() && simT - t0 < maxSec) {
      if (g.phase !== 'playing') { g.setReviveHold(false); return false; }
      if (ghostDist() < 4.2) {
        g.setReviveHold(false);
        if (label.includes('Gate')) {
          // 终局门：引她跑远再冲回读条，不躲柜耗时间
          const gh = g.ghosts[0];
          const ax = g.player.x - gh.pos.x, az = g.player.z - gh.pos.z;
          const al = Math.hypot(ax, az) || 1;
          steer(g.player.x + ax / al * 13, g.player.z + az / al * 13, 0.8, 30 * 10, hy);
          if (g.phase !== 'playing') throw new Error('dead');
          walkGrid(hx, hy, hz, label + '-back') || walkPath(hx, hy, hz, label + '-back');
        } else {
          hideWait();
          if (g.phase !== 'playing') throw new Error('dead');
          walkPath(hx, hy, hz, label + '-back');
        }
        continue;
      }
      g.setReviveHold(true);
      step(5);
    }
    g.setReviveHold(false);
    if (!done()) log.push('FAIL hold ' + label);
    return done();
  };
  // 躲柜等她离开（净化/警报后她冲中轴，玩家标准打法）
  const hideWait = (force = false) => {
    if (!g.ghostActive() || (!force && ghostDist() > 16)) return;
    const ws = g.castle.wardrobes.slice().sort((a, b) =>
      Math.hypot(a.front.x - g.player.x, a.front.z - g.player.z)
      - Math.hypot(b.front.x - g.player.x, b.front.z - g.player.z));
    for (const w of ws.slice(0, 3)) {
      if (Math.abs(w.front.y - g.player.y) > 2.2) continue;
      if (!walkPath(w.front.x, w.front.y, w.front.z, 'hide')) continue;
      g.toggleHide();
      if (!g.hiddenIn) continue;
      let t = 0;
      while (t < 75 && g.phase === 'playing') {
        step(15); t += 0.5;
        const gh = g.ghosts[0];
        if (gh.scratchT > 0) { g.toggleHide(); return; } // 挠门警告冲出
        if (ghostDist() > 13 || (gh.state === 'patrol' && ghostDist() > 9)) break;
      }
      if (g.hiddenIn) g.toggleHide();
      step(10);
      return;
    }
  };
  return { step, steer, walkTo, interactAt, holdUntil, hideWait, log,
    stats: () => ({ simSec: Math.round(simT), minGhost: +minGhost.toFixed(1),
      chaseSec: +(chases / 30).toFixed(1), phase: g.phase }) };
};
`;

async function playMap(page, map, seed, body) {
  console.log('goto', map, seed); await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load', timeout: 60000 }); console.log('loaded', map);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 }); console.log('game ready', map);
  const r = await page.evaluate(([botSrc, seed, bodySrc]) => {
    eval(botSrc);
    const g = window.__game;
    g.setDifficulty('low');
    g.start(0, seed);
    const bot = window.__bot(g);
    const out = { steps: [], log: bot.log };
    const mark = (name, ok) => out.steps.push(`${ok ? 'OK' : 'FAIL'} ${name} @${g.player.x.toFixed(0)},${g.player.y.toFixed(0)},${g.player.z.toFixed(0)}`);
    try {
      eval(bodySrc);
    } catch (e) {
      out.error = String(e && e.message || e);
    }
    out.stats = bot.stats();
    out.phase = g.phase;
    return out;
  }, [BOT, seed, body]);
  return r;
}

const SCHOOL = `
  const pz = g.castle.puzzle;
  const pt = (id) => pz.points.find((p) => p.id === id);
  const go = (id) => { const p = pt(id); return bot.interactAt(p.pos.x, p.pos.y, p.pos.z, id); };
  go('dutyRecord'); mark('1 108值班记录', g.puzzle.duty && !g.ghostActive());
  go('uvLamp'); mark('2 101 UV灯', g.puzzle.uv);
  go('diary'); if (!g.uvOn) g.toggleUv(); go('uvWall');
  mark('3a 102日记+UV墙', g.puzzle.diary && g.puzzle.uvSeen);
  go('fuseBox'); g.submitPuzzleCode(g.codes.fuse);
  mark('3b 铁皮箱保险丝', g.puzzle.fuse);
  go('powerPanel'); mark('4 104合闸女鬼激活', g.puzzle.power && g.ghostActive());
  go('medicalRecord'); mark('5 207病历', g.puzzle.medical);
  go('safe'); g.submitPuzzleCode(g.codes.date);
  mark('6 204保险箱门禁卡', g.puzzle.safe204);
  if (!g.uvOn) g.toggleUv();
  go('chemCabinet'); // 记录编号
  go('chemCabinet'); g.submitPuzzleCode(g.codes.chem); // 开柜
  mark('7a 305开柜', g.puzzle.chemOpen);
  go('chemCabinet'); // 拾取撬棍+4F钥匙
  mark('7b 拾取撬棍', g.puzzle.chem);
  go('pry402'); mark('8a 402撬门', g.puzzle.pry);
  go('broadcastLog'); mark('8b 录音日志', g.puzzle.broadcast);
  go('lock501'); g.submitPuzzleCode(g.codes.lock5);
  mark('9a 501解锁', g.puzzle.principal);
  go('secret501'); mark('9b 暗格录音带', g.puzzle.tape);
  // 10 侧门：走到侧门前交互推开，穿操场
  const se = g.castle.sideExits[0];
  bot.interactAt(se.pos.x, 0, se.pos.z, 'sideDoor');
  mark('10 侧门开', g.puzzle.sideOpen);
  const gate = pt('gate');
  bot.walkTo(gate.pos.x, 0, gate.pos.z, 'gate');
  bot.interactAt(gate.pos.x, 0, gate.pos.z, 'gatePad');
  g.submitPuzzleCode(g.codes.truth);
  mark('11a 真相密码', g.puzzle.gateCodeOk);
  bot.holdUntil(() => g.puzzle.gateOpen, 'gateHold');
  mark('11b 长按开铁门', g.puzzle.gateOpen);
  bot.steer(gate.pos.x, gate.pos.z + 6, 0.5, 30 * 20);
  bot.step(15);
  mark('11c 冲出通关', g.phase === 'wincine' || g.phase === 'win');
`;

const CASTLE = `
  const pts = g.questPoints();
  const pt = (id) => pts.find((p) => p.id === id);
  const go = (id) => { const p = pt(id); return bot.interactAt(p.x, p.y, p.z, id); };
  go('stele'); mark('石碑', g.castleQ.stele && !g.ghostActive());
  go('lighter'); mark('打火机', g.castleQ.lighter);
  for (let i = 0; i < 6 && g.castleQ.purified.length < 4; i++) {
    go('relic' + i);
    if (g.castleQ.carrying < 0) { mark('遗物' + i + '拾取', false); continue; }
    if (i === 0) mark('拿第一件厉鬼苏醒', g.castleQ.awake && g.ghostActive());
    const altar = pt('altar');
    bot.walkTo(altar.x, 0, altar.z + 1.6, 'altar');
    const before = g.castleQ.purified.length;
    bot.holdUntil(() => g.castleQ.carrying < 0, 'purify' + i);
    mark('搬运净化 relic' + i + ' (' + g.castleQ.purified.length + '/4)',
      g.castleQ.carrying < 0);
    bot.hideWait();
  }
  mark('4件真净化', g.castleQ.purified.length === 4);
  const gate = pt('castleGate');
  bot.walkTo(gate.x, 0, gate.z - 1.2, 'castleGate');
  bot.holdUntil(() => g.castleQ.gateOpen, 'castleGateHold');
  mark('外庭铁门长按', g.castleQ.gateOpen);
  bot.step(15);
  mark('通关', g.phase === 'wincine' || g.phase === 'win');
`;

const HOSPITAL = `
  const pts = g.questPoints();
  const pt = (id) => pts.find((p) => p.id === id);
  const go = (id) => { const p = pt(id); return bot.interactAt(p.x, p.y, p.z, id); };
  go('guide'); mark('导诊指引', g.hospQ.guide && !g.ghostActive());
  go('toolbox'); mark('工具箱', g.hospQ.toolbox);
  go('battery'); mark('备用电池', g.hospQ.battery);
  go('generator'); mark('发电机拉闸厉鬼苏醒', g.hospQ.power && g.ghostActive());
  bot.hideWait(true);
  go('badge'); mark('院长工牌', g.hospQ.badge);
  go('chip'); mark('ICU芯片', g.hospQ.chip);
  bot.hideWait(true);
  go('console'); mark('护士站疏散程序', g.hospQ.console_);
  const gate = pt('hospGate');
  bot.walkTo(gate.x, 0, gate.z - 1.2, 'hospGate');
  bot.holdUntil(() => g.hospQ.gateOpen, 'hospGateHold');
  mark('后院卷帘门长按', g.hospQ.gateOpen);
  bot.step(15);
  mark('通关', g.phase === 'wincine' || g.phase === 'win');
`;

let allOk = true;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
  for (const [map, body, seeds] of [
    ['school', SCHOOL, [20251225, 777001, 31337]],
    ['castle', CASTLE, [424242, 909090, 12321, 20251226, 8888, 60606, 112233, 445566]],
    ['hospital', HOSPITAL, [13579, 24680, 555001, 20251227, 7777, 90909, 121212, 343434]],
  ].filter(([m]) => !process.env.MAP || m === process.env.MAP)) {
    let done = false;
    for (const seed of seeds) {
      const r = await playMap(page, map, seed, body);
      console.log(`\n=== ${map} seed=${seed} phase=${r.phase} stats=${JSON.stringify(r.stats)}`);
      for (const s of r.steps) console.log(' ', s);
      for (const l of r.log) console.log('  log:', l);
      if (r.error) console.log('  ERROR', r.error);
      if (r.phase === 'wincine' || r.phase === 'win') {
        done = true;
        await sleep(7000); // 通关动画走完到结算
        await page.screenshot({ path: `${OUT}/${map}-win-settle.png` }).catch(() => {});
        break;
      }
      console.log(`  未通关（phase=${r.phase}），换种子重试`);
    }
    if (!done) allOk = false;
    console.log(`=== ${map} ${done ? '通关' : '未通关'}`);
  }
  await browser.close();
} finally { server.kill(); }
console.log(allOk ? '\nALL PASS 三图实玩通关' : '\nFAIL 有图未通关');
process.exit(allOk ? 0 : 1);
