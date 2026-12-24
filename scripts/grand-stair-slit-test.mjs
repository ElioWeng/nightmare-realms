// 大楼梯穿模根治 + 门缝加宽复验（2026-12-23 Ma 真机录屏 + 门缝太小）
// 用法：npm run build && vite preview && node scripts/grand-stair-slit-test.mjs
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

async function openMap(map, viewport) {
  const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 13579);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
  });
  await page.waitForTimeout(400);
  return { ctx, page };
}

// ---------- 古堡：开口审计 + 全部楼梯 ----------
{
  const { ctx, page } = await openMap('castle', { width: 640, height: 360 });
  const audit = await page.evaluate(() => {
    const g = window.__game;
    // 2F 开口 x±3.335 z[13.05,21.17] 上方 y[5.45,8.2] 不许有家具碰撞/可站立面
    const box = { minX: -3.335, maxX: 3.335, minZ: 13.05, maxZ: 21.17 };
    const hit = (a) => a.maxX > box.minX && a.minX < box.maxX && a.maxZ > box.minZ && a.minZ < box.maxZ;
    const colliders = g.castle.colliders.filter((c) =>
      hit(c) && c.maxY > 5.45 && c.minY < 8.2 && c.tag !== 'stairbody' && c.tag !== 'rail' && c.tag !== 'wall');
    const standables = g.castle.standables.filter((s) =>
      s.topY > 5.45 && s.topY < 8.2 && Math.abs(s.cx) < 3.6 && s.cz > 12.8 && s.cz < 21.4);
    // 1F 梯身侧面侵入：x 侵入 [-3.335,3.335] 且 z 在梯段、y<5.4 的非梯身/栏杆碰撞
    const sideIntrude = g.castle.colliders.filter((c) =>
      c.maxX > -3.335 && c.minX < 3.335 && c.maxZ > 13.6 && c.minZ < 21.1
      && c.minY < 5.4 && c.tag !== 'stairbody' && c.tag !== 'rail'
      && !(c.minX < -3.3 && c.maxX > 3.3)); // 整墙/楼板类不算
    return {
      colliders: colliders.map((c) => [c.minX, c.maxX, c.minY, c.maxY, c.minZ, c.maxZ].map((v) => +v.toFixed(2))),
      standables: standables.map((s) => [+s.cx.toFixed(2), +s.cz.toFixed(2), +s.topY.toFixed(2)]),
      sideIntrude: sideIntrude.map((c) => [c.minX, c.maxX, c.minY, c.maxY, c.minZ, c.maxZ].map((v) => +v.toFixed(2))),
      near: g.camera.near,
    };
  });
  console.log('castle opening audit', JSON.stringify(audit));
  ok(audit.colliders.length === 0, '2F大楼梯开口上方无家具碰撞', JSON.stringify(audit.colliders));
  ok(audit.standables.length === 0, '2F大楼梯开口上方无可站立家具面', JSON.stringify(audit.standables));
  ok(audit.near <= 0.05, '相机近平面≤0.05', String(audit.near));

  const res = await page.evaluate(() => {
    const g = window.__game;
    const walk = (x, y, z, yaw, secs, crouch = false) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
      g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null;
      g.crouched = crouch;
      g.joyInput.x = 0; g.joyInput.y = 1;
      let maxPen = 0, minY = y, maxY = y;
      for (let i = 0; i < secs * 60; i++) {
        g.movePlayer(1 / 60);
        maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
        minY = Math.min(minY, g.player.y); maxY = Math.max(maxY, g.player.y);
      }
      g.joyInput.y = 0; g.crouched = false;
      return {
        x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2),
        maxPen: +maxPen.toFixed(3), minY: +minY.toFixed(2), maxY: +maxY.toFixed(2),
      };
    };
    const out = {};
    out.grandUpCenter = walk(0, 0, 22.6, 0, 7);
    out.grandUpWest = walk(-1.8, 0, 21.6, 0, 7); // 录屏西侧路线
    out.grandUpEast = walk(1.8, 0, 21.6, 0, 7);
    out.grandDownWest = walk(-1.8, 5.4, 13.2, Math.PI, 7);
    out.grandCrouchUp = walk(0, 0, 21.6, 0, 10, true);
    out.overOpening = walk(0, 5.4, 22.2, 0, 5); // 2F 南侧走过开口应落到楼梯/下行，不穿桌
    out.sideSlabWest = walk(-5.2, 5.4, 17.3, -Math.PI / 2, 3); // 2F 西条带贴护栏走不坠
    // 大楼梯中段跳跃
    g.player.set(0, 2.7, 17.3); g.yaw = 0; g.grounded = true; g.vy = 0; g.jumpGroundY = 2.7;
    g.joyInput.x = 0; g.joyInput.y = 1; g.jump();
    let minY = 2.7;
    for (let i = 0; i < 180; i++) { g.movePlayer(1 / 60); minY = Math.min(minY, g.player.y); if (g.grounded && i > 10) break; }
    g.joyInput.y = 0;
    out.grandJump = { y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), minY: +minY.toFixed(2), grounded: g.grounded };
    // 窄梯西/东上下
    out.westUp = walk(-21.225 * 1.45, 0, 0.93 * 1.45 + 1.2, 0, 8);
    out.westDown = walk(-21.225 * 1.45, 5.4, -4.2 * 1.45 + 0.6, Math.PI, 8);
    out.eastUp = walk(21.225 * 1.45, 0, -0.93 * 1.45 - 1.2, Math.PI, 8);
    out.eastDown = walk(21.225 * 1.45, 5.4, 4.2 * 1.45 - 0.6, 0, 8);
    return out;
  });
  console.log('castle stairs', JSON.stringify(res, null, 1));
  ok(res.grandUpCenter.y > 5.0 && res.grandUpWest.y > 5.0 && res.grandUpEast.y > 5.0, '大楼梯中/西/东三线走上2F');
  ok(res.grandDownWest.y < 0.4 && res.grandDownWest.z > 20.5, '大楼梯西侧走下1F', JSON.stringify(res.grandDownWest));
  ok(res.grandCrouchUp.y > 5.0, '大楼梯蹲行上2F', JSON.stringify(res.grandCrouchUp));
  ok(res.grandJump.grounded && res.grandJump.minY > 2.4, '大楼梯中段跳跃不掉层', JSON.stringify(res.grandJump));
  ok(res.sideSlabWest.x < -3.2 && res.sideSlabWest.y > 5.0, '2F侧条带护栏挡住不坠井', JSON.stringify(res.sideSlabWest));
  ok(res.westUp.y > 5.0 && res.westDown.y < 0.4 && res.eastUp.y > 5.0 && res.eastDown.y < 0.4, '古堡东西窄梯上下');
  const maxPen = Math.max(...Object.values(res).map((r) => r.maxPen || 0));
  ok(maxPen <= 0.06, '古堡全部楼梯逐帧穿透≤0.06', String(maxPen));
  await ctx.close();
}

// ---------- 医院：四角安全楼梯（新图 68×28，A 跑直行段） ----------
{
  const { ctx, page } = await openMap('hospital', { width: 640, height: 360 });
  const res = await page.evaluate(() => {
    const g = window.__game;
    const walk = (x, y, z, yaw, secs, crouch = false) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
      g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null; g.crouched = crouch;
      g.joyInput.x = 0; g.joyInput.y = 1;
      let maxPen = 0;
      for (let i = 0; i < secs * 60; i++) {
        g.movePlayer(1 / 60);
        maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
      }
      g.joyInput.y = 0; g.crouched = false;
      return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), maxPen: +maxPen.toFixed(3) };
    };
    return {
      // NW 梯 A 跑：入口平台 (x-29.45,z-7.7) 向北上到折返平台 y≈2
      nwUp: walk(-29.45, 0, -7.7, 0, 4),
      nwDown: walk(-29.45, 2, -13.3, Math.PI, 4),
      // SE 梯 B 跑：折返平台 (x32.55,z13.3,y2) 向北上到 2F 入口平台 y≈4
      seUp: walk(32.55, 2, 13.3, 0, 4),
      seDown: walk(32.55, 4, 7.7, Math.PI, 4),
      nwCrouchUp: walk(-29.45, 0, -7.7, 0, 7, true),
    };
  });
  console.log('hospital stairs', JSON.stringify(res, null, 1));
  ok(res.nwUp.y > 1.7 && res.nwDown.y < 0.4 && res.seUp.y > 3.6 && res.seDown.y < 2.4, '医院四角梯 A/B 跑上下');
  ok(res.nwCrouchUp.y > 1.7, '医院楼梯蹲行上折返平台', JSON.stringify(res.nwCrouchUp));
  ok(Math.max(...Object.values(res).map((r) => r.maxPen)) <= 0.06, '医院楼梯穿透≤0.06');
  await ctx.close();
}

// ---------- 门缝竖屏截图（古堡衣柜 / 医院更衣柜） ----------
for (const [map, file] of [['castle', 'wardrobe-slit-wide.png'], ['hospital', 'locker-louver-wide.png']]) {
  const { ctx, page } = await openMap(map, { width: 390, height: 844 });
  const info = await page.evaluate(() => {
    const g = window.__game;
    const w = g.castle.wardrobes[0];
    g.player.copy(w.front); g.player.y = w.pos.y;
    g.grounded = true; g.vy = 0;
    const fx = w.pos.x - w.front.x, fz = w.pos.z - w.front.z;
    g.yaw = Math.atan2(-fx, -fz); g.pitch = 0;
    g.toggleHide();
    // 女鬼放到柜门外走廊，验证缝里看得见
    const out = w.front.clone();
    g.ghosts[0].pos.set(out.x, w.pos.y, out.z);
    g.ghosts[0].waitTimer = 9999;
    return { hidden: !!g.hiddenIn, front: [w.front.x, w.front.y, w.front.z].map((v) => +v.toFixed(2)) };
  });
  await page.waitForTimeout(900);
  const gap = await page.evaluate(() => {
    const el = document.querySelector('.wardrobe-gap, .locker-center');
    return el ? Math.round(el.getBoundingClientRect().width) : -1;
  });
  await page.screenshot({ path: OUT + file, timeout: 120000 });
  console.log(map, 'slit', JSON.stringify(info), 'gapPx', gap, file);
  ok(info.hidden && gap >= 50, `${map} 躲藏门缝加宽`, `gap=${gap}px`);
  await ctx.close();
}

await browser.close();
console.log(fails === 0 ? 'ALL PASS' : `FAILS=${fails}`);
process.exit(fails ? 1 : 0);
