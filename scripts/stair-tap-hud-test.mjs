// 大楼梯穿模修复 + 点按衣柜躲藏 + 火柴人 HUD 测试（2026-12-23 Ma 追加三条）
// 用法：npm run build && (vite preview) && node scripts/stair-tap-hud-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.OUT || (process.env.HOME + '/workspace/your_files/');
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let fails = 0;
const ok = (cond, name, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' ' + extra : ''));
  if (!cond) fails++;
};

// ---------- 古堡大楼梯物理 ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 500 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 13579);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
    // 出生点看大楼梯视角（Ma 报穿模处）
    g.player.set(-3.4 * 1.45, 0, 13.6 * 1.45);
    g.yaw = Math.atan2(-4.93, 2.4); g.pitch = -0.05;
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}grand-stair-spawn.png`, timeout: 120000 });
  console.log('shot grand-stair-spawn.png');

  const res = await page.evaluate(() => {
    const g = window.__game;
    const walk = (x, y, z, yaw, secs) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
      g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null;
      g.joyInput.x = 0; g.joyInput.y = 1;
      let maxPen = 0;
      for (let i = 0; i < secs * 60; i++) {
        g.movePlayer(1 / 60);
        maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
      }
      g.joyInput.y = 0;
      return {
        x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2),
        maxPen: +maxPen.toFixed(3), grounded: g.grounded,
      };
    };
    const out = {};
    out.up = walk(0, 0, 22.6, 0, 7); // 南侧上大楼梯到 2F
    out.down = walk(0, 5.4, 12.4, Math.PI, 7); // 2F 下大楼梯到 1F
    out.sideWest = walk(-5.6, 0, 17.3, -Math.PI / 2, 4); // 西侧横走进梯身（旧穿模）
    out.sideEast = walk(5.6, 0, 15.2, Math.PI / 2, 4); // 东侧高段横走
    out.sideWestHigh = walk(-5.6, 0, 14.6, -Math.PI / 2, 4); // 西侧更高段
    out.edgeUp = walk(-2.9, 0, 22.6, 0, 7); // 贴栏杆边上梯
    // 窄梯西外段上下
    out.narrowUp = walk(-21.225 * 1.45, 0, 0.93 * 1.45 + 1.2, 0, 8);
    out.narrowDown = walk(-21.225 * 1.45, 5.4, -4.2 * 1.45 + 0.6, Math.PI, 8);
    // 大楼梯中段跳跃落地
    g.player.set(0, 2.7, 17.3); g.yaw = 0; g.grounded = true; g.vy = 0; g.jumpGroundY = 2.7;
    g.joyInput.x = 0; g.joyInput.y = 1; g.jump();
    let minY = 2.7;
    for (let i = 0; i < 180; i++) { g.movePlayer(1 / 60); minY = Math.min(minY, g.player.y); if (g.grounded && i > 10) break; }
    g.joyInput.y = 0;
    out.jumpMid = { y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), minY: +minY.toFixed(2), grounded: g.grounded };
    return out;
  });
  console.log('castle stair', JSON.stringify(res));
  ok(res.up.y > 5.0 && res.up.z < 13.8, '古堡大楼梯走上2F', JSON.stringify(res.up));
  ok(res.down.y < 0.4 && res.down.z > 20.5, '古堡大楼梯走下1F', JSON.stringify(res.down));
  ok(res.sideWest.x < -3.4 && res.sideWest.y < 0.5, '大楼梯西侧进不去梯身', JSON.stringify(res.sideWest));
  ok(res.sideEast.x > 3.4 && res.sideEast.y < 0.5, '大楼梯东侧高段进不去梯身', JSON.stringify(res.sideEast));
  ok(res.sideWestHigh.x < -3.4 && res.sideWestHigh.y < 0.5, '大楼梯西侧高段进不去梯身', JSON.stringify(res.sideWestHigh));
  ok(res.edgeUp.y > 5.0, '贴栏杆边上大楼梯', JSON.stringify(res.edgeUp));
  ok(res.narrowUp.y > 5.0, '古堡西窄梯走上2F', JSON.stringify(res.narrowUp));
  ok(res.narrowDown.y < 0.4, '古堡西窄梯走下1F', JSON.stringify(res.narrowDown));
  ok(res.jumpMid.grounded && res.jumpMid.y > 2.4, '大楼梯中段跳跃落地不掉层', JSON.stringify(res.jumpMid));
  ok(Math.max(res.up.maxPen, res.down.maxPen, res.edgeUp.maxPen) <= 0.06, '大楼梯上下逐帧穿透≤0.06',
    `up${res.up.maxPen} down${res.down.maxPen} edge${res.edgeUp.maxPen}`);
  await ctx.close();
}

// ---------- 医院窄梯物理 ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 500 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1200);
  const res = await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 24680);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
    const walk = (x, y, z, yaw, secs) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0;
      g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null;
      g.joyInput.x = 0; g.joyInput.y = 1;
      let maxPen = 0;
      for (let i = 0; i < secs * 60; i++) {
        g.movePlayer(1 / 60);
        maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
      }
      g.joyInput.y = 0;
      return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), maxPen: +maxPen.toFixed(3) };
    };
    return {
      westUp: walk(-21.225, 0, 0.93 + 1.2, 0, 8),
      westDown: walk(-21.225, 4, -4.2 + 0.6, Math.PI, 8),
      eastUp: walk(21.225, 0, -0.93 - 1.2, Math.PI, 8),
    };
  });
  console.log('hospital stair', JSON.stringify(res));
  ok(res.westUp.y > 3.6, '医院西梯走上2F', JSON.stringify(res.westUp));
  ok(res.westDown.y < 0.4, '医院西梯走下1F', JSON.stringify(res.westDown));
  ok(res.eastUp.y > 3.6, '医院东梯走上2F', JSON.stringify(res.eastUp));
  await ctx.close();
}

// ---------- 点按衣柜 + HUD（手机触摸，两图） ----------
async function swipe(page, x0, y0, x1, y1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, id: 1 }],
    });
    await page.waitForTimeout(30);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
for (const map of ['castle', 'hospital']) {
  const ctx = await browser.newContext({
    viewport: { width: 900, height: 500 }, hasTouch: true, isMobile: true,
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(map, 'PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1200);
  const place = (dist) => page.evaluate((d) => {
    const g = window.__game;
    const w = g.castle.wardrobes[0];
    const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
    const fl = Math.hypot(fx, fz) || 1;
    g.player.set(w.pos.x + (fx / fl) * d, w.pos.y, w.pos.z + (fz / fl) * d);
    g.yaw = Math.atan2(-(w.pos.x - g.player.x), -(w.pos.z - g.player.z));
    g.pitch = 0; g.grounded = true; g.vy = 0; g.hiddenIn = null;
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
    return { frontDist: Math.hypot(w.front.x - g.player.x, w.front.z - g.player.z) };
  }, dist);
  await page.evaluate(() => window.__game.start(0, 97531));
  await place(1.67);
  await page.waitForTimeout(900);
  const hud = await page.evaluate(() => ({
    buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).join('|'),
    body: document.body.innerText,
  }));
  ok(!hud.buttons.includes('躲藏'), `${map} HUD无躲藏按钮`, hud.buttons.slice(0, 80));
  ok(hud.buttons.includes('跳跃') && hud.buttons.includes('蹲下'), `${map} HUD跳跃/蹲下按钮在`);
  const promptOk = await page.waitForFunction(
    () => document.body.textContent.includes('躲藏'), null, { timeout: 8000 },
  ).then(() => true).catch(() => false);
  ok(promptOk, `${map} 走近衣柜有躲藏提示`);
  if (map === 'castle') {
    await page.screenshot({ path: `${OUT}hud-stick-figures.png`, timeout: 120000 });
    console.log('shot hud-stick-figures.png');
  }
  // 滑动不误触进柜
  await swipe(page, 450, 250, 650, 250);
  await page.waitForTimeout(500);
  ok(!(await page.evaluate(() => !!window.__game.hiddenIn)), `${map} 滑动转视角不误触进柜`);
  // 重新面对衣柜，点按进柜（点前按当前位置重新朝向柜体，如真人看着柜子点）
  await place(1.67);
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const g = window.__game, w = g.castle.wardrobes[0];
    g.yaw = Math.atan2(-(w.pos.x - g.player.x), -(w.pos.z - g.player.z));
    g.pitch = 0;
  });
  await page.waitForTimeout(500);
  await page.touchscreen.tap(450, 250);
  await page.waitForTimeout(700);
  ok(await page.evaluate(() => !!window.__game.hiddenIn), `${map} 点一下衣柜躲进去`);
  // 躲藏中滑动不出来
  await swipe(page, 450, 250, 620, 260);
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => !!window.__game.hiddenIn), `${map} 躲藏中滑动不误触出来`);
  // 点屏幕出来
  await page.touchscreen.tap(450, 250);
  await page.waitForTimeout(700);
  ok(!(await page.evaluate(() => !!window.__game.hiddenIn)), `${map} 躲藏中点屏幕出来`);
  // 距离外点柜不进
  await place(7);
  await page.waitForTimeout(700);
  await page.touchscreen.tap(450, 250);
  await page.waitForTimeout(600);
  ok(!(await page.evaluate(() => !!window.__game.hiddenIn)), `${map} 距离外点柜不进`);
  await ctx.close();
}
await browser.close();
console.log('FAILS=' + fails);
process.exit(fails ? 1 : 0);
