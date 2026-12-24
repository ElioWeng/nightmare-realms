#!/usr/bin/env node
/**
 * 全地图逐处巡检：两图 x 三层 x 45 间房，真实物理步行穿房 + 每间 2 角度截图
 * + 楼梯/衣柜/钥匙/纸条/栏杆/跳跃/蹲行专项 + 几何审计扩展项。
 * 用法：npm run build && npx vite preview --port 4173 & node scripts/qa-walk.mjs [castle|hospital|all]
 * 截图：~/workspace/your_files/qa-walk/ ；结果 JSON：/tmp/qa-walk-<map>.json
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.OUT || process.env.HOME + '/workspace/your_files/qa-walk/';
const SEED = Number(process.env.SEED || 20261222);
const ORDER = process.env.ORDER || 'fwd'; // fwd=1F→3F顺向 rev=3F→1F逆向+随机序
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const only = process.argv[2] || 'all';
const maps = only === 'all' ? ['castle', 'hospital'] : [only];

const browser = await chromium.launch({
  executablePath: exe,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});

// 页面内工具集（注入一次）
const TOOLS = () => {
  const g = window.__game;
  window.__qa = {
    g,
    banishGhosts() {
      for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.alert = 0; gh.state = 'patrol'; gh.netTarget = null; }
    },
    setup(x, y, z, yaw = 0, pitch = 0) {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.vy = 0;
      g.grounded = true; g.crouched = false; g.hiddenIn = null; g.landStun = 0;
      g.keysDown.clear(); if (g.joyInput) { g.joyInput.x = 0; g.joyInput.y = 0; }
      g.phase = 'playing';
      this.banishGhosts();
    },
    maxPen() {
      const R = 0.3, y = g.player.y;
      let pen = 0, worst = null;
      for (const c of g.castle.colliders) {
        if (c.maxY <= y + 0.04 || c.minY >= y + 1.68) continue;
        if (g.grounded && c.maxY <= y + 0.38) continue;
        const sh = c.blocksSight ? 0.015 : 0.05;
        const cx = Math.max(c.minX + sh, Math.min(g.player.x, c.maxX - sh));
        const cz = Math.max(c.minZ + sh, Math.min(g.player.z, c.maxZ - sh));
        const d = Math.hypot(g.player.x - cx, g.player.z - cz);
        if (d < R && R - d > pen) {
          pen = R - d;
          worst = { c: [c.minX, c.maxX, c.minZ, c.maxZ, c.minY, c.maxY].map((v) => +v.toFixed(2)),
            tag: c.tag || '', at: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)) };
        }
      }
      return { pen: +pen.toFixed(3), worst };
    },
    // 真实物理步行到目标点：转向+前进，卡住时侧移绕行；记录穿透/卡住/掉落
    walkTo(tx, tz, opts = {}) {
      const maxSec = opts.maxSec ?? 14;
      const tol = opts.tol ?? 0.55;
      const sprint = opts.sprint ?? true;
      let pen = 0, worst = null, stuckEvents = 0, side = 1, sideUntil = -1;
      let lastX = g.player.x, lastZ = g.player.z, lastCheck = 0;
      const y0 = g.player.y;
      let minY = y0, maxY = y0;
      const steps = Math.round(maxSec * 60);
      let i = 0, reached = false;
      for (; i < steps; i++) {
        const dx = tx - g.player.x, dz = tz - g.player.z;
        const dist = Math.hypot(dx, dz);
        if (dist < tol && Math.abs(g.player.y - y0) < 1.2) { reached = true; break; }
        g.yaw = Math.atan2(-dx, -dz);
        g.keysDown.clear();
        g.keysDown.add('KeyW');
        if (sprint) g.keysDown.add('ShiftLeft');
        if (i < sideUntil) g.keysDown.add(side > 0 ? 'KeyD' : 'KeyA');
        if (opts.crouch && !g.crouched) g.toggleCrouch();
        g.movePlayer(1 / 60);
        const p = this.maxPen();
        if (p.pen > pen) { pen = p.pen; worst = p.worst; }
        minY = Math.min(minY, g.player.y); maxY = Math.max(maxY, g.player.y);
        if (i - lastCheck >= 45) { // 0.75s 位移检查
          const moved = Math.hypot(g.player.x - lastX, g.player.z - lastZ);
          if (moved < 0.12 && dist >= tol) {
            stuckEvents++; side = -side; sideUntil = i + 50;
            if (opts.jumpWhenStuck && stuckEvents % 2 === 0) g.jump();
          }
          lastX = g.player.x; lastZ = g.player.z; lastCheck = i;
        }
        if (g.player.y < -3) break; // 掉出世界
      }
      g.keysDown.clear();
      return {
        reached, sec: +(i / 60).toFixed(1), pen, worst, stuckEvents,
        end: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)),
        distLeft: +Math.hypot(tx - g.player.x, tz - g.player.z).toFixed(2),
        minY: +minY.toFixed(2), maxY: +maxY.toFixed(2),
      };
    },
    face(x, z, pitch = 0) {
      g.yaw = Math.atan2(-(x - g.player.x), -(z - g.player.z));
      g.pitch = pitch;
    },
  };
  return true;
};

for (const map of maps) {
  const t0 = Date.now();
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await page.waitForTimeout(800);
  await page.evaluate(TOOLS);
  await page.evaluate((seed) => { const g = window.__game; g.start(0, seed); g.phase = 'playing'; cancelAnimationFrame(g.raf); window.__qa.banishGhosts(); }, SEED);
  await page.waitForTimeout(600);

  const meta = await page.evaluate(() => {
    const g = window.__game, c = g.castle;
    return {
      floorH: g.floorH,
      rooms: c.rooms,
      keys: c.keys.map((k) => ({ id: k.id, floor: k.floor, room: k.room, pos: [k.pos.x, k.pos.y, k.pos.z] })),
      notes: c.notes.map((n) => ({ id: n.id, floor: n.floor, title: n.title, pos: [n.pos.x, n.pos.y, n.pos.z] })),
      wardrobes: c.wardrobes.map((w) => ({ id: w.id, floor: w.floor, pos: [w.pos.x, w.pos.y, w.pos.z], front: [w.front.x, w.front.y, w.front.z] })),
      doorPos: [c.doorPos.x, c.doorPos.y, c.doorPos.z],
    };
  });
  const F = meta.floorH;
  const result = { map, floorH: F, rooms: [], specials: {}, pageErrors };
  const shot = async (name) => {
    // 直接抓 WebGL 画布（swiftshader 整页截图约 25s/张；画布抓取无 HUD 遮挡且快）
    await page.waitForTimeout(260);
    const dataUrl = await page.evaluate(() => {
      const g = window.__game;
      window.__qa.banishGhosts();
      g.updateCulling();
      g.updateCameraAndFlashlight(0.016, performance.now() / 1000);
      g.renderer.render(g.scene, g.camera);
      return g.renderer.domElement.toDataURL('image/jpeg', 0.85);
    });
    writeFileSync(OUT + name, Buffer.from(dataUrl.split(',')[1], 'base64'));
  };

  // ---------- 逐间房步行 + 双角度截图 ----------
  let idx = 0;
  const roomOrder = [...meta.rooms];
  if (ORDER === 'rev') {
    // 逆向：3F→1F，层内按种子伪随机序（与顺向不同盲区）
    let s = SEED >>> 0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    roomOrder.sort((a, b) => b.floor - a.floor || rnd() - 0.5);
  }
  for (const room of roomOrder) {
    idx++;
    const y = room.floor * F;
    const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
    const inset = 1.35;
    // 入口点：房间靠走廊侧中点内缩（北带从南边进、南带从北边进、西/东带从中心侧进、中心厅从南边进）
    let ex = cx, ez = cz;
    if (room.z1 <= -9 * (map === 'castle' ? 1.45 : 1) + 0.01) ez = room.z1 - inset;
    else if (room.z0 >= 9 * (map === 'castle' ? 1.45 : 1) - 0.01) ez = room.z0 + inset;
    else if (room.x1 <= -9 * (map === 'castle' ? 1.45 : 1) + 0.01) ex = room.x1 - inset;
    else if (room.x0 >= 9 * (map === 'castle' ? 1.45 : 1) - 0.01) ex = room.x0 + inset;
    else ez = room.z1 - inset * 1.6;
    const corners = [
      [room.x0 + inset, room.z0 + inset], [room.x1 - inset, room.z0 + inset],
      [room.x1 - inset, room.z1 - inset], [room.x0 + inset, room.z1 - inset],
    ];
    // 离入口最远的角作回望点
    corners.sort((a, b) => Math.hypot(b[0] - ex, b[1] - ez) - Math.hypot(a[0] - ex, a[1] - ez));
    const far = corners[0], far2 = corners[1];
    const tag = `${map}-${room.floor + 1}F-${String(idx).padStart(2, '0')}-${room.name.replaceAll('/', '·')}`;
    const rec = { idx, floor: room.floor + 1, name: room.name, rect: [room.x0, room.x1, room.z0, room.z1].map((v) => +v.toFixed(1)) };

    await page.evaluate(([x, y, z]) => window.__qa.setup(x, y, z), [ex, y, ez]);
    await page.evaluate(([x, z]) => window.__qa.face(x, z, -0.06), [cx, cz]);
    rec.entryPen = await page.evaluate(() => window.__qa.maxPen());
    await shot(`${tag}-a.jpg`);
    rec.walk1 = await page.evaluate(([x, z]) => window.__qa.walkTo(x, z, { maxSec: 16, jumpWhenStuck: true }), far);
    await page.evaluate(([x, z]) => window.__qa.face(x, z, 0.04), [ex, ez]);
    await shot(`${tag}-b.jpg`);
    rec.walk2 = await page.evaluate(([x, z]) => window.__qa.walkTo(x, z, { maxSec: 12, jumpWhenStuck: true }), far2);
    rec.walkBack = await page.evaluate(([x, z]) => window.__qa.walkTo(x, z, { maxSec: 12, jumpWhenStuck: true }), [ex, ez]);
    // 贴墙一圈（沿四边内缩 0.55m 走，查墙边穿模/卡脚）——只走两条长边控制时长
    rec.wallWalk = await page.evaluate(([r, y]) => {
      const qa = window.__qa;
      qa.setup(r[0] + 0.55, y, r[2] + 0.55);
      const a = qa.walkTo(r[1] - 0.55, r[2] + 0.55, { maxSec: 12 });
      const b = qa.walkTo(r[1] - 0.55, r[3] - 0.55, { maxSec: 12 });
      return { a, b };
    }, [[room.x0, room.x1, room.z0, room.z1], y]);
    result.rooms.push(rec);
    console.log(`[${map}] ${idx}/45 ${room.floor + 1}F ${room.name} walk1=${rec.walk1.reached ? 'ok' : 'MISS'} pen=${Math.max(rec.walk1.pen, rec.walk2.pen, rec.wallWalk.a.pen, rec.wallWalk.b.pen)} stuck=${rec.walk1.stuckEvents + rec.walk2.stuckEvents}`);
  }

  // ---------- 专项：楼梯上下（西/东梯 1F->2F->3F 再下） ----------
  result.specials.stairs = await page.evaluate((mapId) => {
    const qa = window.__qa, g = qa.g, S = mapId === 'castle' ? 1.45 : 1, F = g.floorH;
    const out = [];
    // 西梯外段 x≈-21.2*S 上行（南低北高）；东梯外段 x≈21.2*S（北低南高）
    const flights = [
      { name: '西梯1F→2F', from: [-21.2 * S, 0, 1.6 * S], to: [-21.2 * S, -5.2 * S] },
      { name: '东梯1F→2F', from: [21.2 * S, 0, -1.6 * S], to: [21.2 * S, 5.2 * S] },
      { name: '西梯2F→1F', from: [-21.2 * S, F, -5.2 * S], to: [-21.2 * S, 1.6 * S] },
      { name: '东梯2F→1F', from: [21.2 * S, F, 5.2 * S], to: [21.2 * S, -1.6 * S] },
    ];
    if (mapId === 'castle') {
      flights.push({ name: '正门大楼梯上', from: [0, 0, 17.5], to: [0, 8.5] });
      flights.push({ name: '正门大楼梯下', from: [0, F, 8.5], to: [0, 17.5] });
    }
    for (const f of flights) {
      qa.setup(f.from[0], f.from[1], f.from[2]);
      const r = qa.walkTo(f.to[0], f.to[1], { maxSec: 18, tol: 0.7 });
      out.push({ name: f.name, ...r });
    }
    return out;
  }, map);
  for (const s of result.specials.stairs) console.log(`[${map}] 楼梯 ${s.name} reached=${s.reached} endY=${s.end[1]} pen=${s.pen} stuck=${s.stuckEvents}`);

  // ---------- 专项：衣柜进出全查 ----------
  result.specials.wardrobes = [];
  for (const w of meta.wardrobes) {
    const r = await page.evaluate((w) => {
      const qa = window.__qa, g = qa.g;
      const y = w.floor * g.floorH;
      // 站到柜门前 1.2m（按 pos->front 方向；front 错位时这里就能看出）
      const dx = w.front[0] - w.pos[0], dz = w.front[2] - w.pos[2];
      const dl = Math.hypot(dx, dz) || 1;
      qa.setup(w.pos[0] + (dx / dl) * 1.25, y, w.pos[2] + (dz / dl) * 1.25);
      qa.face(w.pos[0], w.pos[2]);
      const before = [g.player.x, g.player.y, g.player.z];
      g.toggleHide();
      const hidden = !!g.hiddenIn;
      const inPos = [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2));
      g.toggleHide();
      const after = [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2));
      return {
        id: w.id, floor: w.floor + 1, hidden,
        pos: w.pos.map((v) => +v.toFixed(2)), front: w.front.map((v) => +v.toFixed(2)),
        frontDist: +dl.toFixed(2),
        before: before.map((v) => +v.toFixed(2)), inPos, after,
        exitErr: +Math.hypot(after[0] - before[0], after[2] - before[2]).toFixed(2),
        penAfter: qa.maxPen(),
      };
    }, w);
    result.specials.wardrobes.push(r);
    console.log(`[${map}] 衣柜${r.id} ${r.floor}F hidden=${r.hidden} frontDist=${r.frontDist} exitErr=${r.exitErr} pen=${r.penAfter.pen}`);
  }

  // ---------- 专项：钥匙/纸条接近+拾取 ----------
  result.specials.keys = [];
  for (const k of meta.keys) {
    const r = await page.evaluate((k) => {
      const qa = window.__qa, g = qa.g;
      const y = k.floor * g.floorH;
      // 从钥匙下方地面 1.6m 外步行接近（方向取朝房间中心反侧，简单取 +z 侧再试 -z）
      let best = null;
      for (const [ox, oz] of [[0, 1.7], [0, -1.7], [1.7, 0], [-1.7, 0]]) {
        qa.setup(k.pos[0] + ox, y, k.pos[2] + oz);
        if (qa.maxPen().pen > 0.1) continue;
        const walk = qa.walkTo(k.pos[0], k.pos[2], { maxSec: 8, tol: 1.15, jumpWhenStuck: true });
        const d = Math.hypot(g.player.x - k.pos[0], g.player.z - k.pos[2]);
        if (!best || d < best.d) best = { walk, d: +d.toFixed(2) };
        if (d < 1.3) break;
      }
      qa.face(k.pos[0], k.pos[2], 0.1);
      const before = g.keysCollected;
      g.interact();
      return { id: k.id, floor: k.floor + 1, room: k.room, approach: best, picked: g.keysCollected > before, keysCollected: g.keysCollected };
    }, k);
    result.specials.keys.push(r);
    console.log(`[${map}] 钥匙${r.id} ${r.room} approachD=${r.approach?.d} picked=${r.picked}`);
    await shot(`${map}-key-${r.id}.jpg`);
  }
  result.specials.notes = [];
  for (const n of meta.notes) {
    const r = await page.evaluate((n) => {
      const qa = window.__qa, g = qa.g;
      const y = n.floor * g.floorH;
      qa.setup(n.pos[0], y, n.pos[2] + 1.4);
      if (qa.maxPen().pen > 0.1) qa.setup(n.pos[0], y, n.pos[2] - 1.4);
      const walk = qa.walkTo(n.pos[0], n.pos[2], { maxSec: 6, tol: 1.1 });
      qa.face(n.pos[0], n.pos[2]);
      const before = g.notesCollected ?? g.notesRead ?? 0;
      g.interact();
      return { id: n.id, floor: n.floor + 1, title: n.title, walk, d: +Math.hypot(g.player.x - n.pos[0], g.player.z - n.pos[2]).toFixed(2), phase: g.phase, before };
    }, n);
    result.specials.notes.push(r);
    console.log(`[${map}] 纸条${r.id} ${r.title} d=${r.d} phase=${r.phase}`);
    await page.evaluate(() => { const g = window.__game; g.phase = 'playing'; if (g.readingNote) g.readingNote = null; });
  }

  // ---------- 专项：蹲行/跳家具/翻栏杆抽查 ----------
  result.specials.crouchJump = await page.evaluate((mapId) => {
    const qa = window.__qa, g = qa.g, S = mapId === 'castle' ? 1.45 : 1;
    const out = {};
    qa.setup(0, 0, 6 * S, 0);
    out.crouchWalk = qa.walkTo(0, -6 * S, { maxSec: 16, crouch: true, sprint: false });
    out.crouchedAfter = g.crouched;
    g.crouched = false;
    // 跳上家具抽查 8 件
    const stands = g.castle.standables.filter((st) => {
      const rel = st.topY % g.floorH; return rel > 0.55 && rel < 1.15 && st.hw > 0.35;
    }).filter((_, i) => i % 11 === 0).slice(0, 8);
    out.furnitureJumps = stands.map((st) => {
      const baseY = st.topY - (st.topY % g.floorH);
      qa.setup(st.cx - (st.hw + 0.55), baseY, st.cz, -Math.PI / 2);
      g.keysDown.add('KeyW');
      let pen = 0;
      for (let i = 0; i < 110; i++) { if (i === 4) g.jump(); g.movePlayer(1 / 60); pen = Math.max(pen, qa.maxPen().pen); }
      g.keysDown.clear();
      return { topY: +st.topY.toFixed(2), endY: +g.player.y.toFixed(2), onTop: Math.abs(g.player.y - st.topY) < 0.3, pen };
    });
    return out;
  }, map);
  console.log(`[${map}] 蹲行 reached=${result.specials.crouchJump.crouchWalk.reached} 家具跳 ${result.specials.crouchJump.furnitureJumps.filter((j) => j.onTop).length}/${result.specials.crouchJump.furnitureJumps.length} 登顶`);

  result.elapsedSec = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`/tmp/qa-walk-${map}.json`, JSON.stringify(result, null, 1));
  console.log(`[${map}] 完成 ${result.elapsedSec}s pageErrors=${pageErrors.length}`);
  await page.close();
}
await browser.close();
console.log('QA WALK DONE');
