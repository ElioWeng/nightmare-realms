// 新医院（市立现代综合医院 68×28 四角楼梯）无头验证
// 用法：npm run build && vite preview (127.0.0.1:4173) && node scripts/hospital-new-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let fails = 0;
const ok = (cond, name, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' ' + extra : ''));
  if (!cond) fails++;
};

const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(900);
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 24680);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
});
await page.waitForTimeout(400);

// ---------- 基础数据：出生/房间/航点连通/女鬼池 ----------
const base = await page.evaluate(() => {
  const g = window.__game;
  const c = g.castle;
  const names = [...new Set(c.rooms.map((r) => r.name))];
  const need = ['急诊留观室', 'CT检查室', 'MRI磁共振室', '数字化手术室', '现代急诊大厅与中央预检分诊',
    '抢救一室', '输液大厅', '急诊药房', '正门大厅/预检分诊', '救护车接驳厅',
    '数字化层流手术室一', '麻醉复苏室', '手术准备间', '无菌耗材库', '重症监护室ICU-A',
    '2F医技中心大厅', '重症监护室ICU-B', '血液透析室', '数字化手术室二', '数字化中央监控室', '检验科',
    '特护病房一', '临床观察室', '数字化档案室', '特护病房二', '阳台休闲区', '1号病房', '2号病房',
    '住院部中央大厅', '3号病房', '4号病房', '院长办公室', '智能化机房', '观察走廊',
    '西北安全楼梯', '东北安全楼梯', '西南安全楼梯', '东南安全楼梯'];
  // 航点连通 BFS
  const seen = new Set([0]);
  const q = [0];
  while (q.length) {
    const n = q.pop();
    for (const m of c.edges.get(n) || []) if (!seen.has(m)) { seen.add(m); q.push(m); }
  }
  const perFloor = [0, 1, 2].map((f) => c.ghostSpawns.filter((s) => s.floor === f).length);
  const minDist1F = Math.min(...c.ghostSpawns.filter((s) => s.floor === 0)
    .map((s) => Math.hypot(s.x - 0, s.z - 11.5)));
  return {
    spawn: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)),
    door: [c.doorPos.x, c.doorPos.y, c.doorPos.z],
    missingRooms: need.filter((n) => !names.includes(n)),
    rooms: c.rooms.length, waypoints: c.waypoints.length,
    edges: [...c.edges.values()].reduce((a, l) => a + l.length, 0) / 2,
    connected: seen.size, keys: c.keys.length, notes: c.notes.length,
    wardrobes: c.wardrobes.length, candles: c.candles.length,
    colliders: c.colliders.length, audit: c.auditMeshes.length,
    ghostPerFloor: perFloor, minDist1F: +minDist1F.toFixed(1),
    keyRooms: c.keys.map((k) => k.room),
  };
});
console.log('base', JSON.stringify(base, null, 1));
ok(base.spawn[0] === 0 && base.spawn[2] === 11.5, '出生 1F 正门大厅 (0,0,11.5)', JSON.stringify(base.spawn));
ok(base.missingRooms.length === 0, '构图房间名齐全', JSON.stringify(base.missingRooms));
ok(base.connected === base.waypoints, '航点全连通', `${base.connected}/${base.waypoints} 边=${base.edges}`);
ok(base.keys === 10 && base.notes === 8 && base.wardrobes === 12, '10卡/8笔记/12柜');
ok(base.ghostPerFloor.every((n) => n > 10) && base.minDist1F >= 15,
  '女鬼候选池每层>10 且 1F 离出生≥15m', JSON.stringify(base.ghostPerFloor) + ' min=' + base.minDist1F);

// ---------- 四角楼梯上下双向（真实移动物理逐段走） ----------
const stairs = await page.evaluate(() => {
  const g = window.__game;
  const walkTo = (tx, tz, maxSecs = 9) => {
    let maxPen = 0;
    g.joyInput.x = 0; g.joyInput.y = 1;
    for (let i = 0; i < maxSecs * 60; i++) {
      const dx = tx - g.player.x, dz = tz - g.player.z;
      if (Math.hypot(dx, dz) < 0.32) break;
      g.yaw = Math.atan2(-dx, -dz); g.pitch = 0;
      g.movePlayer(1 / 60);
      maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
    }
    g.joyInput.y = 0;
    return {
      x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2),
      dist: +Math.hypot(tx - g.player.x, tz - g.player.z).toFixed(2), maxPen: +maxPen.toFixed(3),
    };
  };
  const results = {};
  for (const [name, sx, sz] of [['NW', -1, -1], ['NE', 1, -1], ['SW', -1, 1], ['SE', 1, 1]]) {
    const legs = [];
    const place = (x, y, z) => {
      g.player.set(x, y, z); g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null; g.crouched = false;
    };
    // 上：1F 走廊 → 2F → 3F（每段经 A 跑/折返/B 跑/出门到走廊）
    place(sx * 25.5, 0, sz * 8);
    for (let seg = 0; seg < 2; seg++) {
      legs.push(walkTo(sx * 29.45, sz * 7.7));
      legs.push(walkTo(sx * 29.45, sz * 13.3));
      legs.push(walkTo(sx * 32.55, sz * 13.3));
      legs.push(walkTo(sx * 32.55, sz * 7.7));
      legs.push(walkTo(sx * 25.5, sz * 8));
    }
    const upY = g.player.y;
    // 下：3F 走廊 → 1F（逆序）
    for (let seg = 0; seg < 2; seg++) {
      legs.push(walkTo(sx * 32.55, sz * 7.7));
      legs.push(walkTo(sx * 32.55, sz * 13.3));
      legs.push(walkTo(sx * 29.45, sz * 13.3));
      legs.push(walkTo(sx * 29.45, sz * 7.7));
      legs.push(walkTo(sx * 25.5, sz * 8));
    }
    results[name] = {
      upY: +upY.toFixed(2), downY: +g.player.y.toFixed(2),
      maxPen: Math.max(...legs.map((l) => l.maxPen)),
      maxDist: Math.max(...legs.map((l) => l.dist)),
      midY: legs[1].y, legs: legs.map((l) => [l.y, l.dist])
    };
  }
  return results;
});
console.log('stairs', JSON.stringify(stairs));
for (const [name, r] of Object.entries(stairs)) {
  ok(r.upY > 7.6 && r.downY < 0.4, `${name} 楼梯 1F→3F→1F 双向`, JSON.stringify(r));
  ok(Math.abs(r.midY - 2) < 0.45, `${name} 折返平台高≈2m`, String(r.midY));
}
ok(Math.max(...Object.values(stairs).map((r) => r.maxPen)) <= 0.06, '楼梯逐帧穿透≤0.06',
  String(Math.max(...Object.values(stairs).map((r) => r.maxPen))));

// ---------- 3F 天井：栏杆挡走动 / 翻跳落 2F ----------
const atrium = await page.evaluate(() => {
  const g = window.__game;
  const place = (x, y, z, yaw) => {
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
    g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null; g.crouched = false;
  };
  // 走动撞玻璃护栏（不跳）
  place(0, 8, -6.5, Math.PI);
  g.joyInput.x = 0; g.joyInput.y = 1;
  for (let i = 0; i < 45; i++) g.movePlayer(1 / 60); // 0.75s：撞栏停住（久按会沿栏滑行绕天井，属引擎滑墙行为）
  g.joyInput.y = 0;
  const blocked = { y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
  // 跳起翻栏杆落 2F
  place(4, 8, -4.9, Math.PI);
  g.joyInput.x = 0; g.joyInput.y = 1;
  g.jump();
  let minY = 8;
  for (let i = 0; i < 60 * 6; i++) {
    g.movePlayer(1 / 60);
    minY = Math.min(minY, g.player.y);
    if (g.grounded && i > 30 && g.player.y < 5) break;
  }
  g.joyInput.y = 0;
  const landed = { y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), grounded: g.grounded };
  return { blocked, landed };
});
console.log('atrium', JSON.stringify(atrium));
ok(atrium.blocked.y > 7.6 && atrium.blocked.z < -3.3, '天井玻璃护栏挡走动', JSON.stringify(atrium.blocked));
ok(atrium.landed.grounded && Math.abs(atrium.landed.y - 4) < 0.3, '翻天井栏杆落 2F', JSON.stringify(atrium.landed));

// ---------- 10 卡可达（航点路径）+ 拾取判定 ----------
const keysRes = await page.evaluate(() => {
  const g = window.__game;
  const c = g.castle;
  // BFS 距离（从离出生最近航点）
  let start = 0, sd = Infinity;
  c.waypoints.forEach((wp, i) => {
    const d = Math.hypot(wp.x - 0, wp.z - 11.5) + Math.abs(wp.y) * 10;
    if (d < sd) { sd = d; start = i; }
  });
  const dist = new Map([[start, 0]]);
  const q = [start];
  while (q.length) {
    const n = q.shift();
    for (const m of c.edges.get(n) || []) {
      if (!dist.has(m)) { dist.set(m, dist.get(n) + 1); q.push(m); }
    }
  }
  const out = [];
  for (const k of c.keys) {
    let nearest = -1, nd = Infinity;
    c.waypoints.forEach((wp, i) => {
      if (wp.floor !== k.floor) return;
      const d = Math.hypot(wp.x - k.pos.x, wp.z - k.pos.z);
      if (d < nd) { nd = d; nearest = i; }
    });
    // 拾取判定：四方向找可站位，interact 拾取
    let picked = false;
    for (const [ox, oz] of [[0, 1.15], [0, -1.15], [1.15, 0], [-1.15, 0], [0.8, 0.8], [-0.8, 0.8]]) {
      g.player.set(k.pos.x + ox, k.floor * 4, k.pos.z + oz);
      g.grounded = true; g.vy = 0; g.hiddenIn = null;
      if (g.penetration(g.player.x, g.player.z, g.player.y) > 0.05) continue;
      const t = g.currentInteractable(false);
      if (t && t.kind === 'key' && t.id === k.id) { g.interact(); picked = k.taken; break; }
    }
    out.push({
      id: k.id, room: k.room, floor: k.floor,
      pos: [k.pos.x, k.pos.y, k.pos.z].map((v) => +v.toFixed(2)),
      nearestWp: +nd.toFixed(1), pathHops: dist.get(nearest) ?? -1, picked,
    });
  }
  return out;
});
console.log('keys', JSON.stringify(keysRes, null, 1));
ok(keysRes.every((k) => k.pathHops > 0 && k.nearestWp < 9), '10卡航点路径可达');
ok(keysRes.every((k) => k.picked), '10卡拾取判定全过',
  JSON.stringify(keysRes.filter((k) => !k.picked).map((k) => k.id)));

// ---------- 12 柜进出 ----------
const wardRes = await page.evaluate(() => {
  const g = window.__game;
  const out = [];
  for (const w of g.castle.wardrobes) {
    g.player.copy(w.front); g.player.y = w.pos.y;
    g.grounded = true; g.vy = 0; g.hiddenIn = null;
    const penFront = g.penetration(g.player.x, g.player.z, g.player.y);
    g.toggleHide();
    const hidden = !!g.hiddenIn;
    g.toggleHide();
    const exited = !g.hiddenIn;
    const penExit = g.penetration(g.player.x, g.player.z, g.player.y);
    out.push({
      id: w.id, floor: w.floor, hidden, exited,
      penFront: +penFront.toFixed(3), penExit: +penExit.toFixed(3),
      exit: [g.player.x, g.player.z].map((v) => +v.toFixed(1)),
    });
  }
  return out;
});
console.log('wardrobes', JSON.stringify(wardRes));
ok(wardRes.every((w) => w.hidden && w.exited), '12柜进出全过',
  JSON.stringify(wardRes.filter((w) => !w.hidden || !w.exited)));
ok(Math.max(...wardRes.map((w) => Math.max(w.penFront, w.penExit))) <= 0.06, '柜前/出柜无穿透');

// ---------- 出口：门挡人 + 集齐刷卡胜利 ----------
const doorRes = await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 11.5); g.yaw = Math.PI; g.pitch = 0;
  g.grounded = true; g.vy = 0; g.hiddenIn = null;
  g.joyInput.x = 0; g.joyInput.y = 1;
  for (let i = 0; i < 180; i++) g.movePlayer(1 / 60);
  g.joyInput.y = 0;
  const blockedZ = +g.player.z.toFixed(2);
  g.keysCollected = 10;
  g.player.set(0, 0, 12.4);
  g.interact();
  return { blockedZ, phase: g.phase };
});
console.log('door', JSON.stringify(doorRes));
ok(doorRes.blockedZ < 13.7 && doorRes.blockedZ > 12.4, '急诊大门挡人（不穿门）', String(doorRes.blockedZ));
ok(doorRes.phase === 'win', '集齐10卡刷卡逃生胜利', doorRes.phase);

// ---------- 截图 ----------
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 13579);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
});
const shots = process.env.SKIP_SHOTS ? [] : [
  ['hospital-new-hall.png', 0, 0, 6.4, 0, -0.08],
  ['hospital-new-ct.png', -13.7, 0, -9.7, 0, -0.05],
  ['hospital-new-surgery.png', 18.0, 0, -9.55, 0.12, -0.05],
  ['hospital-new-icu.png', 18.2, 4, -9.55, 0.1, -0.05],
  ['hospital-new-atrium.png', 4.2, 8, -6.0, Math.PI, -0.3],
  ['hospital-new-entrance.png', 0, 0, 9.8, Math.PI, 0],
];
for (const [file, x, y, z, yaw, pitch] of shots) {
  await page.evaluate(([x, y, z, yaw, pitch]) => {
    const g = window.__game;
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch;
    g.grounded = true; g.vy = 0;
  }, [x, y, z, yaw, pitch]);
  await page.waitForTimeout(650);
  await page.screenshot({ path: OUT + file, timeout: 120000 });
  console.log('shot', file);
}
// 全屏小地图截图
if (!process.env.SKIP_SHOTS) {
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 11.5); g.yaw = 0; g.pitch = 0;
});
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector('[data-minimap="1"]').click());
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + 'hospital-new-minimap.png', timeout: 120000 });
console.log('shot hospital-new-minimap.png');
}
await browser.close();
console.log(fails === 0 ? 'ALL PASS' : `FAILS=${fails}`);
process.exit(fails ? 1 : 0);
