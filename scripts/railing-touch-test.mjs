// 翻栏杆跳下 + 死后重开触摸视角回归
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

// ---- 翻栏杆（医院西梯观景口 x=-17.6）----
for (const map of ['hospital', 'castle']) {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const res = await page.evaluate((mapId) => {
    const g = window.__game;
    const S = mapId === 'castle' ? 1.45 : 1, F = g.floorH;
    g.start(0, 424242); g.flashFaultEnabled = false;
    for (const gh of g.ghosts) { gh.pos.set(0, gh.homeFloor * 4, 0); gh.alert = 0; }
    const out = {};
    const step = (n) => { for (let i = 0; i < n; i++) g.movePlayer(1 / 60); };
    // 2F 栏杆边走动不误翻
    g.player.set(-16.6 * S, F, -2 * S); g.yaw = Math.PI / 2; g.pitch = 0; g.vy = 0; g.grounded = true;
    g.keysDown.clear(); g.keysDown.add('KeyW');
    step(180);
    out.walkX = +g.player.x.toFixed(2); out.walkY = +g.player.y.toFixed(2);
    // 2F 跳+向前翻下 -> 落 1F/楼梯
    g.player.set(-16.6 * S, F, -2 * S); g.vy = 0; g.grounded = true;
    g.jump();
    for (let i = 0; i < 300 && !(g.grounded && g.player.y < F - 0.4); i++) g.movePlayer(1 / 60);
    out.landY = +g.player.y.toFixed(2); out.landX = +g.player.x.toFixed(2);
    out.grounded = g.grounded;
    const dbg = g.getDebugState();
    out.landStun = dbg.landStun; out.landNoiseBig = dbg.landNoiseBig;
    // 僵直中移动无效
    const sx = g.player.x, sz = g.player.z;
    step(12); // 0.2s < 0.4s 僵直
    out.stunMoved = +Math.hypot(g.player.x - sx, g.player.z - sz).toFixed(3);
    g.keysDown.clear();
    // 3F 翻下 -> 落 2F 附近
    g.player.set(-16.6 * S, F * 2, -2 * S); g.yaw = Math.PI / 2; g.vy = 0; g.grounded = true;
    g.keysDown.add('KeyW');
    g.jump();
    for (let i = 0; i < 300 && !(g.grounded && g.player.y < F * 2 - 0.4); i++) g.movePlayer(1 / 60);
    out.land3Y = +g.player.y.toFixed(2); out.land3X = +g.player.x.toFixed(2);
    g.keysDown.clear();
    // 截图位：2F 栏杆边俯瞰
    g.player.set(-16.9 * S, F, -2 * S); g.yaw = Math.PI / 2; g.pitch = -0.55; g.vy = 0; g.grounded = true;
    out.F = F; out.S = S;
    return out;
  }, map);
  console.log(map, JSON.stringify(res));
  check(`${map} 栏杆边走动不误翻`, res.walkX > -17.7 * res.S && res.walkY > res.F - 0.2, `x=${res.walkX} y=${res.walkY}`);
  check(`${map} 2F翻栏杆落下层站稳`, res.landY < res.F - 0.4 && res.grounded, `x=${res.landX} y=${res.landY}`);
  check(`${map} 高处落地巨响+僵直`, res.landNoiseBig === true && res.landStun > 0 && res.stunMoved < 0.05,
    `big=${res.landNoiseBig} stun=${res.landStun} moved=${res.stunMoved}`);
  check(`${map} 3F翻栏杆落下层站稳`, res.land3Y < res.F * 2 - 0.4, `x=${res.land3X} y=${res.land3Y}`);
  if (map === 'hospital') {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}railing-jump.png`, timeout: 120000 });
    console.log('shot railing-jump');
  }
  await page.close();
}

// ---- 死后重开触摸视角（手指按着被抓，pointerup 收不到的残留场景）----
{
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => { window.__game.start(0, 424242); });
  await page.waitForTimeout(800);
  // 真实触摸序列（CDP）：合成 PointerEvent 过不了 setPointerCapture
  const cdp = await ctx.newCDPSession(page);
  const touch = async (type, x, y = 180) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
    });
    await page.waitForTimeout(120);
  };
  const swipe = async (x0, x1, hold = false) => {
    await touch('touchStart', x0);
    await touch('touchMove', (x0 + x1) / 2);
    await touch('touchMove', x1);
    if (!hold) await touch('touchEnd', x1);
    return 'ok';
  };
  const yaw = () => page.evaluate(() => window.__game.yaw);
  console.log('touch-env', JSON.stringify(await page.evaluate(() => ({
    coarse: window.matchMedia('(pointer: coarse)').matches,
    ontouch: 'ontouchstart' in window,
    phase: window.__game.phase,
    lookEl: [...document.querySelectorAll('div')].some((d) => d.className.includes('w-[60%]')),
    buttons: document.querySelectorAll('button').length,
  }))));
  const y0 = await yaw();
  console.log('swipe1', await swipe(600, 500, true)); // 手指按着不抬
  await page.waitForTimeout(200);
  const y1 = await yaw();
  check('首局滑动转视角', Math.abs(y1 - y0) > 0.1, `yaw ${y0.toFixed(2)}->${y1.toFixed(2)}`);
  // 手指不抬（不发 pointerup）直接被抓 -> 突脸 -> GameOver
  await page.evaluate(() => window.__game.forceGameOver(false));
  await page.waitForTimeout(2500);
  const phase = await page.evaluate(() => window.__game.phase);
  // 重开（点重新开始按钮或直接 start 模拟同一路径）
  await page.evaluate(() => window.__game.start(0, 999));
  await page.waitForTimeout(800);
  const y2 = await yaw();
  await touch('touchEnd', 500); // GameOver 界面才抬指
  console.log('swipe2', await swipe(600, 480));
  await page.waitForTimeout(200);
  const y3 = await yaw();
  check('死后重开滑动转视角恢复', Math.abs(y3 - y2) > 0.1,
    `phaseAfterCatch=${phase} yaw ${y2.toFixed(2)}->${y3.toFixed(2)}`);
  // 再死再重开一次
  await page.evaluate(() => window.__game.forceGameOver(false));
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__game.start(0, 555));
  await page.waitForTimeout(800);
  const y4 = await yaw();
  await swipe(600, 520);
  await page.waitForTimeout(200);
  const y5 = await yaw();
  check('第二次死后重开滑动仍正常', Math.abs(y5 - y4) > 0.1, `yaw ${y4.toFixed(2)}->${y5.toFixed(2)}`);
  await ctx.close();
}

console.log(fails ? `FAILS=${fails}` : 'ALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);
