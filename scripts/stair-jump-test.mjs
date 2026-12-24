// 楼梯跳跃穿模回归：四段楼梯多位置多方向跳，落地不掉层；翻栏杆跳下仍可
import { chromium } from 'playwright-core';
const BASE = process.env.BASE || 'http://127.0.0.1:4174';
const browser = await chromium.launch({
  executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 720, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(BASE + '/?x=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.evaluate(() => window.__game.start(0, 777));
await page.waitForTimeout(1500);

const results = await page.evaluate(() => {
  const g = window.__game;
  const out = [];
  // 四段楼梯中心线：[x, zLow, zHigh, yLow]（zLow 为低端 z）
  const S = 1.45, SY = 1.35; // 古堡蓝图放大
  const flights = [
    ['西外1-2', -21.225 * S, 0.93 * S, -4.2 * S, 0],
    ['西内2-3', -18.305 * S, -4.2 * S, 0.93 * S, 4 * SY],
    ['东外1-2', 21.225 * S, -0.93 * S, 4.2 * S, 0],
    ['东内2-3', 18.305 * S, 4.2 * S, -0.93 * S, 4 * SY],
  ];
  const run = (label, x, y, z, yaw, joy, dt) => {
    g.player.set(x, y, z);
    g.yaw = yaw; g.pitch = 0;
    g.grounded = true; g.vy = 0; g.jumpGroundY = y;
    g.joyInput.x = joy[0]; g.joyInput.y = joy[1];
    g.jump();
    let minY = y;
    for (let i = 0; i < Math.ceil(2.2 / dt); i++) {
      g.movePlayer(dt);
      minY = Math.min(minY, g.player.y);
      if (g.grounded && i > 5) break;
    }
    g.joyInput.x = 0; g.joyInput.y = 0;
    out.push({ label, startY: +y.toFixed(2), endY: +g.player.y.toFixed(2), minY: +minY.toFixed(2), x: +g.player.x.toFixed(2), z: +g.player.z.toFixed(2), grounded: g.grounded });
  };
  for (const [name, cx, zLow, zHigh, yLow] of flights) {
    const dirZ = Math.sign(zHigh - zLow); // 上行方向
    const yawUp = dirZ > 0 ? Math.PI : 0; // 前方向 (-sin,-cos)：yaw π 向南(+z)，0 向北(-z)
    for (const frac of [0.25, 0.5, 0.75]) {
      const z = zLow + (zHigh - zLow) * frac;
      const y = yLow + frac * 4 * SY;
      for (const dt of [1 / 60, 1 / 20]) {
        run(`${name} ${(frac * 100) | 0}% 原地 dt${dt === 1 / 60 ? 60 : 20}`, cx, y, z, yawUp, [0, 0], dt);
        run(`${name} ${(frac * 100) | 0}% 上行跳 dt${dt === 1 / 60 ? 60 : 20}`, cx, y, z, yawUp, [0, 1], dt);
        run(`${name} ${(frac * 100) | 0}% 下行跳 dt${dt === 1 / 60 ? 60 : 20}`, cx, y, z, yawUp + Math.PI, [0, 1], dt);
        run(`${name} ${(frac * 100) | 0}% 斜跳 dt${dt === 1 / 60 ? 60 : 20}`, cx, y, z, yawUp + 0.6, [0.4, 1], dt);
      }
    }
  }
  // 翻栏杆：2F 西平台边缘跳向井道，应落到 1F
  run('翻栏杆下楼', -19.75 * S, 4 * SY, 6.6 * S, 0, [0, 1], 1 / 60);
  return out;
});
let fails = 0;
for (const r of results) {
  const isVault = r.label.startsWith('翻栏杆');
  const ok = isVault ? r.endY < 1 : r.endY > r.startY - 4.3 && r.grounded;
  if (!ok) { fails++; console.log('FAIL', JSON.stringify(r)); }
}
console.log(`stair-jump cases=${results.length} fails=${fails}`);
await browser.close();
process.exit(fails ? 1 : 0);
