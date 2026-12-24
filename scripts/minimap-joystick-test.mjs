// 小地图 + 摇杆防断触验证（无头多点触摸序列）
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

const ctx = await browser.newContext({
  viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
});
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 424242);
  for (const gh of g.ghosts) { gh.pos.set(-20, gh.homeFloor * 4, -14); gh.alert = 0; }
});
await page.waitForTimeout(900);

const mini = await page.evaluate(() => {
  const el = document.querySelector('[data-minimap]');
  const r = el?.getBoundingClientRect();
  const d = window.__game.getMinimapData();
  return {
    exists: !!el, x: r?.x, y: r?.y, w: r?.width, h: r?.height,
    rooms: d.rooms.length, keys: d.keys.length, wardrobes: d.wardrobes.length,
    floor: d.player.floor, ghostDist: Math.round(d.ghostDist),
  };
});
console.log('minimap', JSON.stringify(mini));
check('小地图在右上角', mini.exists && mini.x > 600 && mini.y < 40, `x=${mini.x} y=${mini.y} ${mini.w}x${mini.h}`);
check('小地图数据齐全', mini.rooms === 45 && mini.keys === 10 && mini.wardrobes === 12);
await page.screenshot({ path: `${OUT}minimap.png`, timeout: 120000 });
console.log('shot minimap');

// ---- 摇杆防断触：推满滑出圈外 + 视角滑动 + 跳跃按钮同时 ----
const joyBox = await page.evaluate(() => {
  const r = document.querySelector('[data-joystick]').getBoundingClientRect();
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
});
const jumpBox = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '跳跃');
  const r = b.getBoundingClientRect();
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
});
const cdp = await ctx.newCDPSession(page);
const touch = async (type, points) => {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await page.waitForTimeout(140);
};
const joyInput = () => page.evaluate(() => ({ ...window.__game.joyInput }));
const yaw = () => page.evaluate(() => window.__game.yaw);
const pinGhosts = () => page.evaluate(() => {
  for (const gh of window.__game.ghosts) { gh.pos.set(-20, gh.homeFloor * 4, -14); gh.alert = 0; }
});

const p0 = await page.evaluate(() => [window.__game.player.x, window.__game.player.z]);
await touch('touchStart', [{ x: joyBox.cx, y: joyBox.cy, id: 1 }]);
await touch('touchMove', [{ x: joyBox.cx, y: joyBox.cy - 46, id: 1 }]); // 推满
let ji = await joyInput();
check('摇杆推满力度≈1', ji.y > 0.9, JSON.stringify(ji));
await touch('touchMove', [{ x: joyBox.cx + 30, y: joyBox.cy - 150, id: 1 }]); // 滑出圈外老远
ji = await joyInput();
check('滑出圈外方向保持不断触', ji.y > 0.85 && Math.hypot(ji.x, ji.y) > 0.9, JSON.stringify(ji));
const y0 = await yaw();
// 第二根手指滑动转视角（摇杆保持）
await touch('touchStart', [
  { x: joyBox.cx + 30, y: joyBox.cy - 150, id: 1 },
  { x: 640, y: 180, id: 2 },
]);
await touch('touchMove', [
  { x: joyBox.cx + 30, y: joyBox.cy - 150, id: 1 },
  { x: 560, y: 170, id: 2 },
]);
ji = await joyInput();
const y1 = await yaw();
check('摇杆+视角同时：视角转了摇杆没断', Math.abs(y1 - y0) > 0.1 && ji.y > 0.85,
  `yaw ${y0.toFixed(2)}->${y1.toFixed(2)} joy=${JSON.stringify(ji)}`);
// 第三根手指按跳跃（摇杆+视角保持）
await touch('touchStart', [
  { x: joyBox.cx + 30, y: joyBox.cy - 150, id: 1 },
  { x: 560, y: 170, id: 2 },
  { x: jumpBox.cx, y: jumpBox.cy, id: 3 },
]);
await page.waitForTimeout(120);
const jumpState = await page.evaluate(() => ({ vy: window.__game.vy, grounded: window.__game.grounded }));
ji = await joyInput();
check('摇杆+跳跃同时：跳了摇杆没断', (jumpState.vy > 0.5 || !jumpState.grounded) && ji.y > 0.85,
  `${JSON.stringify(jumpState)} joy=${JSON.stringify(ji)}`);
// 抬起视角+跳跃手指（CDP touchEnd 传被抬起的点），摇杆继续
await touch('touchEnd', [{ x: 560, y: 170, id: 2 }, { x: jumpBox.cx, y: jumpBox.cy, id: 3 }]);
ji = await joyInput();
check('其他手指抬起后摇杆继续', ji.y > 0.85, JSON.stringify(ji));
await page.waitForTimeout(700);
const p1 = await page.evaluate(() => [window.__game.player.x, window.__game.player.z]);
check('摇杆持续移动玩家', Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 1.2,
  `${p0.map((v) => v.toFixed(1))} -> ${p1.map((v) => v.toFixed(1))}`);
// pointercancel（系统手势打断）后归零且能立即重触
await touch('touchCancel', []);
ji = await joyInput();
check('touchCancel 后摇杆归零', Math.abs(ji.x) < 0.01 && Math.abs(ji.y) < 0.01, JSON.stringify(ji));
await pinGhosts();
await touch('touchStart', [{ x: joyBox.cx, y: joyBox.cy, id: 5 }]);
await touch('touchMove', [{ x: joyBox.cx, y: joyBox.cy - 46, id: 5 }]);
ji = await joyInput();
check('cancel 后立即重触恢复', ji.y > 0.9, JSON.stringify(ji));
await touch('touchEnd', []);

// ---- 换层 / 拾钥匙 / 队友点 / 女鬼泛红 ----
const upd = await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 4, 0); // 上 2F
  const before = g.getMinimapData();
  g.applyPickup('key', 3, true); // 拾 2F 门禁卡
  const after = g.getMinimapData();
  g.setRemotePlayers([{ id: 'mate1', name: '队友甲', color: 1, host: false }]);
  g.applyRemoteStates({ mate1: [3, 8, -5, 0, 0, 0] }); // 队友在 3F
  const withMate = g.getMinimapData();
  return {
    floor: before.player.floor,
    key3Before: before.keys[3].taken, key3After: after.keys[3].taken,
    mates: withMate.mates,
  };
});
console.log('update', JSON.stringify(upd));
check('换层小地图跟随 2F', upd.floor === 1);
check('拾钥匙后该点消失(taken)', upd.key3Before === false && upd.key3After === true);
check('联机队友点数据(3F)', upd.mates.length === 1 && upd.mates[0].floor === 2 && upd.mates[0].color === 1);

await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 10);
  g.ghosts[0].pos.set(0, 0, 5); // 女鬼 5m 内
  g.ghosts[0].alert = 0;
});
await page.waitForTimeout(450);
const shadow = await page.evaluate(() =>
  document.querySelector('[data-minimap] canvas')?.style.boxShadow ?? '');
check('女鬼<8m 小地图边框泛红', shadow.includes('248'), shadow);
await pinGhosts();

// ---- 全屏大图：点小地图打开（单人暂停）→ 切层 → 关闭恢复 ----
await page.evaluate(() => { window.__game.player.set(0, 0, 12); window.__game.yaw = 0; });
await page.waitForTimeout(300);
const miniBox = await page.evaluate(() => {
  const r = document.querySelector('[data-minimap]').getBoundingClientRect();
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
});
await page.touchscreen.tap(miniBox.cx, miniBox.cy);
await page.waitForTimeout(600);
const fullState = await page.evaluate(() => ({
  open: !!document.querySelector('[data-fullmap]'),
  phase: window.__game.phase,
}));
check('点小地图开全图且单人暂停', fullState.open && fullState.phase === 'paused', JSON.stringify(fullState));
await page.screenshot({ path: `${OUT}map-full.png`, timeout: 120000 });
console.log('shot map-full');
// 切到 3F 标签
const tabBox = await page.evaluate(() => {
  const b = [...document.querySelectorAll('[data-fullmap] button')].find((x) => x.textContent.startsWith('3F'));
  const r = b.getBoundingClientRect();
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
});
await page.touchscreen.tap(tabBox.cx, tabBox.cy);
await page.waitForTimeout(350);
const tabState = await page.evaluate(() => {
  const b = [...document.querySelectorAll('[data-fullmap] button')].find((x) => x.textContent.startsWith('3F'));
  return b?.getAttribute('aria-selected');
});
check('全图切 3F 标签', tabState === 'true');
const closeBox = await page.evaluate(() => {
  const b = document.querySelector('[aria-label="关闭地图"]');
  const r = b.getBoundingClientRect();
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
});
await page.touchscreen.tap(closeBox.cx, closeBox.cy);
await page.waitForTimeout(500);
const closedState = await page.evaluate(() => ({
  open: !!document.querySelector('[data-fullmap]'),
  phase: window.__game.phase,
}));
check('关全图恢复游戏', !closedState.open && closedState.phase === 'playing', JSON.stringify(closedState));

// 竖屏不挡按钮：小地图与暂停键/交互按钮不重叠
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(600);
const portrait = await page.evaluate(() => {
  const m = document.querySelector('[data-minimap]')?.getBoundingClientRect();
  const pause = document.querySelector('[aria-label="暂停菜单"]')?.getBoundingClientRect();
  const interact = document.querySelector('[aria-label="交互拾取"]')?.getBoundingClientRect();
  const overlap = (a, b) => a && b && a.x < b.x + b.width && a.x + a.width > b.x
    && a.y < b.y + b.height && a.y + a.height > b.y;
  return {
    mini: m && [Math.round(m.x), Math.round(m.y), Math.round(m.width), Math.round(m.height)],
    overlapPause: overlap(m, pause), overlapInteract: overlap(m, interact),
  };
});
console.log('portrait', JSON.stringify(portrait));
check('竖屏小地图不挡暂停/交互按钮', !portrait.overlapPause && !portrait.overlapInteract);

console.log(fails ? `FAILS=${fails}` : 'ALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);
