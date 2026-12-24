// 新古堡（山字型 68×48，四角塔梯+中央大楼梯+双庭院+护城河吊桥）无头验证
// 用法：npm run build && vite preview (127.0.0.1:4173) && node scripts/castle-new-test.mjs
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
await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(900);
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 24680);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
});
await page.waitForTimeout(400);

// ---------- 基础数据：出生外前庭/房间/航点连通/女鬼池 ----------
const base = await page.evaluate(() => {
  const g = window.__game;
  const c = g.castle;
  const names = [...new Set(c.rooms.map((r) => r.name))];
  const need = ['厨房与酒窖', '备餐间', '卫兵营房', '武器库', '西庭院', '领主宴会大厅', '城堡主门厅',
    '城堡正门大厅', '东庭院', '圣堂/礼拜堂', '祷告室', '仆人杂物间', '城堡马厩',
    '领主主卧', '浴室', '肖像画廊', '贵宾套房一', '城堡议事大厅/领主书房', '观景连廊', '收藏室',
    '城堡大图书馆', '礼拜堂楼座', '缝纫间', '贵宾套房二',
    '标本收藏室', '旧仆人阁楼', '密室走廊', '储物阁楼', '天文观测台', '钟塔机械室', '顶层石质露台',
    '女主人卧室', '更衣阁楼', '炼金密室', '玩偶玩具房', '杂物间',
    '西北塔楼梯', '东北塔楼梯', '西南塔楼梯', '东南塔楼梯', '中央大楼梯',
    '护城河', '吊桥', '城堡外前庭'];
  const seen = new Set([0]);
  const q = [0];
  while (q.length) {
    const n = q.pop();
    for (const m of c.edges.get(n) || []) if (!seen.has(m)) { seen.add(m); q.push(m); }
  }
  const perFloor = [0, 1, 2].map((f) => c.ghostSpawns.filter((s) => s.floor === f).length);
  const ghostOutside = c.ghostSpawns.filter((s) => s.z > 16).length;
  const minDist = Math.min(...c.ghostSpawns.map((s) => Math.hypot(s.x - 0, s.z - 22.6)));
  return {
    spawn: [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2)),
    door: [c.doorPos.x, c.doorPos.y, c.doorPos.z],
    missingRooms: need.filter((n) => !names.includes(n)),
    rooms: c.rooms.length, waypoints: c.waypoints.length,
    edges: [...c.edges.values()].reduce((a, l) => a + l.length, 0) / 2,
    connected: seen.size, keys: c.keys.length, notes: c.notes.length,
    wardrobes: c.wardrobes.length, candles: c.candles.length,
    colliders: c.colliders.length, audit: c.auditMeshes.length,
    ghostPerFloor: perFloor, ghostOutside, minDist: +minDist.toFixed(1),
    keyRooms: c.keys.map((k) => k.room),
    keyFloors: c.keys.map((k) => k.floor),
    drawCalls: g.renderer.info.render.calls,
    triangles: g.renderer.info.render.triangles,
  };
});
console.log('base', JSON.stringify(base, null, 1));
ok(base.spawn[0] === 0 && base.spawn[2] === 22.6, '出生外前庭 (0,0,22.6)', JSON.stringify(base.spawn));
ok(base.missingRooms.length === 0, '构图房间名齐全', JSON.stringify(base.missingRooms));
ok(base.connected === base.waypoints, '航点全连通', `${base.connected}/${base.waypoints} 边=${base.edges}`);
ok(base.keys === 10 && base.notes === 8 && base.wardrobes === 14, '10钥匙/8笔记/14柜');
ok(JSON.stringify(base.keyFloors) === '[0,0,0,1,1,1,2,2,2,2]', '钥匙分布 1F3/2F3/3F4');
ok(base.ghostPerFloor.every((n) => n > 10) && base.ghostOutside === 0,
  '女鬼候选池每层>10 且不在外前庭/吊桥', JSON.stringify(base.ghostPerFloor) + ' outside=' + base.ghostOutside);

// ---------- 出生→吊桥→正门大厅（真实移动）+ 护城河不可走 ----------
const entry = await page.evaluate(() => {
  const g = window.__game;
  const walkTo = (tx, tz, maxSecs = 10) => {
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
  const place = (x, y, z) => {
    g.player.set(x, y, z); g.grounded = true; g.vy = 0; g.jumpGroundY = y;
    g.hiddenIn = null; g.crouched = false; g.landStun = 0;
  };
  place(0, 0, 22.6);
  const bridge = walkTo(0, 17.8);
  const gate = walkTo(0, 12.5);
  // 护城河边：从外前庭往河里走被挡
  place(7, 0, 22.2);
  const moat = walkTo(7, 16.5, 4);
  // 桥侧栏：从桥面往侧面走被挡
  place(0, 0, 17.8);
  const side = walkTo(6, 17.8, 4);
  return { bridge, gate, moat, side };
});
console.log('entry', JSON.stringify(entry));
ok(entry.bridge.dist < 0.4 && entry.gate.z < 13.2, '出生→过吊桥→进正门大厅', JSON.stringify(entry.gate));
ok(entry.moat.z > 19.6, '护城河不可走（河岸碰撞挡住）', JSON.stringify(entry.moat));
ok(entry.side.x < 2.3, '吊桥侧栏挡住不掉河', JSON.stringify(entry.side));
ok(Math.max(entry.bridge.maxPen, entry.gate.maxPen) <= 0.06, '吊桥/正门逐帧穿透≤0.06');

// ---------- 五座楼梯上下双向（真实移动物理逐段走） ----------
const stairs = await page.evaluate(() => {
  const g = window.__game;
  const F = 5.4;
  const walkTo = (tx, tz, maxSecs = 12) => {
    let maxPen = 0;
    g.joyInput.x = 0; g.joyInput.y = 1;
    for (let i = 0; i < maxSecs * 60; i++) {
      const dx = tx - g.player.x, dz = tz - g.player.z;
      if (Math.hypot(dx, dz) < 0.34) break;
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
  const defs = [
    { name: 'NW西北塔', entryZ: -15.4, uSign: -1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, -16.25], door: [-26.8, -16.25] },
    { name: 'NE东北塔', entryZ: -15.4, uSign: -1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, -16.25], door: [26.8, -16.25] },
    { name: 'SW西南塔', entryZ: 7.4, uSign: 1, vOriginX: -34, vSign: 1, width: 7.2, out: [-24.5, 8.25], door: [-26.8, 8.25] },
    { name: 'SE东南塔', entryZ: 7.4, uSign: 1, vOriginX: 34, vSign: -1, width: 7.2, out: [24.5, 8.25], door: [26.8, 8.25] },
    { name: 'C中央梯', entryZ: -15.4, uSign: -1, vOriginX: -4.6, vSign: 1, width: 9.2, out: [0, -13.2], door: [0, -15.4] },
  ];
  const results = {};
  for (const s of defs) {
    const margin = s.width > 8 ? 0.4 : 0.35;
    const well = s.width > 8 ? 0.8 : 0.7;
    const flightW = (s.width - margin * 2 - well) / 2;
    const aVc = margin + flightW / 2;
    const bVc = margin + flightW + well + flightW / 2;
    const W = (u, v) => [s.vOriginX + s.vSign * v, s.entryZ + s.uSign * u];
    const legs = [];
    const place = (x, y, z) => {
      g.player.set(x, y, z); g.grounded = true; g.vy = 0; g.jumpGroundY = y;
      g.hiddenIn = null; g.crouched = false; g.landStun = 0;
    };
    place(s.out[0], 0, s.out[1]);
    for (let seg = 0; seg < 2; seg++) {
      walkTo(s.door[0], s.door[1]); // 先穿门洞再转 A 跑（中央梯门在南墙中央）
      legs.push(walkTo(...W(0.85, aVc)));
      legs.push(walkTo(...W(7.4, aVc)));
      legs.push(walkTo(...W(7.4, bVc)));
      legs.push(walkTo(...W(0.85, bVc)));
      walkTo(s.door[0], s.door[1]);
      legs.push(walkTo(s.out[0], s.out[1]));
    }
    const upY = g.player.y;
    for (let seg = 0; seg < 2; seg++) {
      walkTo(s.door[0], s.door[1]);
      legs.push(walkTo(...W(0.85, bVc)));
      legs.push(walkTo(...W(7.4, bVc)));
      legs.push(walkTo(...W(7.4, aVc)));
      legs.push(walkTo(...W(0.85, aVc)));
      walkTo(s.door[0], s.door[1]);
      legs.push(walkTo(s.out[0], s.out[1]));
    }
    results[s.name] = {
      upY: +upY.toFixed(2), downY: +g.player.y.toFixed(2),
      maxPen: Math.max(...legs.map((l) => l.maxPen)),
      maxDist: Math.max(...legs.map((l) => l.dist)),
      foldY: legs[1].y, fold2Y: legs[6].y,
      legs: legs.map((l) => [l.y, l.dist]),
    };
    void F;
  }
  return results;
});
console.log('stairs', JSON.stringify(stairs));
for (const [name, r] of Object.entries(stairs)) {
  ok(r.upY > 10.3 && r.downY < 0.4, `${name} 1F→3F→1F 双向`, JSON.stringify(r));
  ok(Math.abs(r.foldY - 2.7) < 0.5 && Math.abs(r.fold2Y - 8.1) < 0.5,
    `${name} 折返平台高≈2.7/8.1`, `${r.foldY}/${r.fold2Y}`);
}
ok(Math.max(...Object.values(stairs).map((r) => r.maxPen)) <= 0.06, '五梯逐帧穿透≤0.06',
  String(Math.max(...Object.values(stairs).map((r) => r.maxPen))));

// ---------- 连廊翻栏跳庭院 + 走回室内 / 露台女墙 / 连廊↔露台 ----------
const gallery = await page.evaluate(() => {
  const g = window.__game;
  const F = 5.4;
  const place = (x, y, z, yaw) => {
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
    g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null;
    g.crouched = false; g.landStun = 0;
  };
  const walkTo = (tx, tz, maxSecs = 10) => {
    g.joyInput.x = 0; g.joyInput.y = 1;
    for (let i = 0; i < maxSecs * 60; i++) {
      const dx = tx - g.player.x, dz = tz - g.player.z;
      if (Math.hypot(dx, dz) < 0.34) break;
      g.yaw = Math.atan2(-dx, -dz);
      g.movePlayer(1 / 60);
    }
    g.joyInput.y = 0;
    return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
  };
  const jumpWalk = (secs = 7) => {
    g.joyInput.x = 0; g.joyInput.y = 1;
    g.jump();
    for (let i = 0; i < 60 * secs; i++) {
      g.movePlayer(1 / 60);
      if (g.grounded && i > 40) break;
    }
    g.joyInput.y = 0;
    g.landStun = 0;
    return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), grounded: g.grounded };
  };
  // 2F 西连廊南走道翻栏跳下西庭院
  place(-14, F, 4.9, 0);
  const landed2F = jumpWalk();
  const backInside = walkTo(-14, -16.5);
  // 3F 东连廊东走道翻栏跳下东庭院（避开喷泉落点）
  place(18.8, F * 2, 2, Math.PI / 2);
  const landed3F = jumpWalk();
  // 露台南女墙走动挡住（不跳）
  place(0, F * 2, 13, Math.PI);
  g.joyInput.x = 0; g.joyInput.y = 1;
  for (let i = 0; i < 150; i++) g.movePlayer(1 / 60);
  g.joyInput.y = 0;
  const parapet = { y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
  // 连廊→露台拱口走通
  place(-14, F * 2, 4.8, Math.PI / 2);
  walkTo(-6, 4.8);
  const terrace = walkTo(0, 9.5);
  return { landed2F, backInside, landed3F, parapet, terrace };
});
console.log('gallery', JSON.stringify(gallery));
ok(gallery.landed2F.grounded && gallery.landed2F.y < 0.4, '2F连廊翻栏跳下1F庭院落地不死', JSON.stringify(gallery.landed2F));
ok(gallery.backInside.z < -14.5, '庭院走回室内（厨房门）', JSON.stringify(gallery.backInside));
ok(gallery.landed3F.grounded && gallery.landed3F.y < 0.4, '3F连廊翻栏跳下1F庭院', JSON.stringify(gallery.landed3F));
ok(gallery.parapet.y > 10.3 && gallery.parapet.z < 15.6, '露台女墙挡走动', JSON.stringify(gallery.parapet));
ok(Math.abs(gallery.terrace.y - 10.8) < 0.3 && gallery.terrace.z > 8.5, '连廊拱口进露台', JSON.stringify(gallery.terrace));

// ---------- 10 钥匙可达（航点路径）+ 拾取判定 ----------
const keysRes = await page.evaluate(() => {
  const g = window.__game;
  const c = g.castle;
  const F = 5.4;
  let start = 0, sd = Infinity;
  c.waypoints.forEach((wp, i) => {
    const d = Math.hypot(wp.x - 0, wp.z - 22.6) + Math.abs(wp.y) * 10;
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
    let picked = false;
    if (k.inWardrobe !== undefined) { // 柜内钥匙：先开柜门
      g.applyWardrobeState(k.inWardrobe, true);
      for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
    }
    for (const [ox, oz] of [[0, 1.15], [0, -1.15], [1.15, 0], [-1.15, 0], [0.8, 0.8], [-0.8, 0.8]]) {
      g.player.set(k.pos.x + ox, k.floor * F, k.pos.z + oz);
      g.grounded = true; g.vy = 0; g.hiddenIn = null; g.landStun = 0;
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
ok(keysRes.every((k) => k.pathHops > 0 && k.nearestWp < 9), '10钥匙航点路径可达（自外前庭）');
ok(keysRes.every((k) => k.picked), '10钥匙拾取判定全过',
  JSON.stringify(keysRes.filter((k) => !k.picked).map((k) => k.id)));

// ---------- 12 柜进出 ----------
const wardRes = await page.evaluate(() => {
  const g = window.__game;
  const out = [];
  for (const w of g.castle.wardrobes) {
    g.player.copy(w.front); g.player.y = w.pos.y;
    g.grounded = true; g.vy = 0; g.hiddenIn = null; g.landStun = 0;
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

// ---------- 正门：集齐回正门 interact 胜利 ----------
const doorRes = await page.evaluate(() => {
  const g = window.__game;
  g.keysCollected = 10;
  g.player.set(0, 0, 13.8);
  g.grounded = true; g.vy = 0; g.hiddenIn = null;
  g.interact();
  return { phase: g.phase };
});
console.log('door', JSON.stringify(doorRes));
ok(doorRes.phase === 'win', '集齐10钥匙回正门逃生胜利', doorRes.phase);

// ---------- 截图（SKIP_SHOTS=1 跳过，快速诊断用） ----------
if (!process.env.SKIP_SHOTS) {
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 13579);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
});
const shots = [
  ['castle-new-forecourt.png', 0, 0, 22.6, 0, 0.42],
  ['castle-new-bridge.png', 0, 0, 20.9, 0, 0.16],
  ['castle-new-banquet.png', 0, 0, -2.6, 0, -0.04],
  ['castle-new-library.png', 27, 5.4, -5.4, 0, -0.04],
  ['castle-new-central-stair.png', 0, 0, -12.9, 0, 0.2],
  ['castle-new-terrace.png', 0, 10.8, 5.8, Math.PI, -0.08],
  ['castle-new-gallery.png', -14, 5.4, 5.0, 0, -0.3],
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
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 22.6); g.yaw = 0; g.pitch = 0;
});
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector('[data-minimap="1"]').click());
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + 'castle-new-minimap.png', timeout: 120000 });
console.log('shot castle-new-minimap.png');
}

// ---------- 医院回归抽查（出生/一角梯/钥匙数） ----------
await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(900);
const hosp = await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 24680);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
  const spawn = [g.player.x, g.player.y, g.player.z];
  const walkTo = (tx, tz, maxSecs = 10) => {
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
    return { y: +g.player.y.toFixed(2), maxPen: +maxPen.toFixed(3) };
  };
  // 西北安全楼梯 1F→2F
  g.player.set(-25.5, 0, -8); g.grounded = true; g.vy = 0; g.hiddenIn = null;
  walkTo(-29.45, -7.7);
  walkTo(-29.45, -13.3);
  walkTo(-32.55, -13.3);
  const up = walkTo(-32.55, -7.7);
  const out = walkTo(-25.5, -8);
  return {
    spawn, upY: up.y, outY: out.y, maxPen: Math.max(up.maxPen, out.maxPen),
    keys: g.castle.keys.length, wardrobes: g.castle.wardrobes.length,
    waypoints: g.castle.waypoints.length,
  };
});
console.log('hospital', JSON.stringify(hosp));
ok(hosp.spawn[0] === 0 && hosp.spawn[2] === 11.5, '医院回归：出生不变', JSON.stringify(hosp.spawn));
ok(hosp.outY > 3.6 && hosp.maxPen <= 0.06, '医院回归：西北梯 1F→2F', JSON.stringify(hosp));
ok(hosp.keys === 10 && hosp.wardrobes === 12, '医院回归：10卡/12柜');

await browser.close();
console.log(fails === 0 ? 'ALL PASS' : `FAILS=${fails}`);
process.exit(fails ? 1 : 0);
