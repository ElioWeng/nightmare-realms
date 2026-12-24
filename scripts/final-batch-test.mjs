// 本批综合验证：标题/小地图/全图/女鬼参考图版/突脸/摇杆多点触摸/2只分布
import { chromium } from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
let fails = 0;
const ok = (c, m, extra = '') => { console.log((c ? 'PASS' : 'FAIL'), m, extra); if (!c) fails++; };
page.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fails++; });
await page.goto('http://127.0.0.1:4173/?map=hospital', { waitUntil: 'load' });
await page.waitForTimeout(3500);
console.log('title tag:', await page.title());
ok((await page.title()) === 'NIGHTMARE REALMS · 梦魇领域', '浏览器标题新名');
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/title-nightmare.png' });
console.log('shot title');
await page.evaluate(() => window.__game.start(424242));
await page.waitForTimeout(1500);
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/minimap.png' });
console.log('shot minimap');
// 全图
await page.evaluate(() => document.querySelector('[aria-label="小地图，点开看全图"]')?.click());
await page.waitForTimeout(900);
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/map-full.png' });
console.log('shot map-full');
await page.evaluate(() => document.querySelector('[aria-label="关闭地图"]')?.click());
await page.waitForTimeout(600);
// 女鬼正面扑击（钉住）
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 8); g.yaw = 0; g.pitch = 0.02;
  const gh = g.ghosts[0];
  gh.pos.set(0.15, 0, 4.6); gh.yaw = Math.PI; gh.state = 'chase'; gh.alert = 1;
  window.__pin = setInterval(() => { gh.pos.set(0.15, 0, 4.6); gh.yaw = Math.PI; gh.state = 'chase'; }, 60);
});
await page.waitForTimeout(1200);
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/ghost-refimg-front.png' });
console.log('shot ghost front');
await page.evaluate(() => {
  clearInterval(window.__pin);
  const g = window.__game;
  g.player.set(0, 0, 8); g.yaw = 0;
  const gh = g.ghosts[0];
  gh.pos.set(-0.6, 0, -1); gh.yaw = Math.PI; gh.state = 'patrol'; gh.alert = 0;
  window.__pin = setInterval(() => { gh.pos.set(-0.6, 0, -1); gh.yaw = Math.PI; gh.state = 'patrol'; gh.alert = 0; }, 60);
});
await page.waitForTimeout(1200);
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/ghost-refimg-corridor.png' });
console.log('shot ghost corridor');
await page.evaluate(() => { clearInterval(window.__pin); window.__game.forceGameOver(true); });
await page.waitForTimeout(700);
await page.screenshot({ path: process.env.HOME + '/workspace/your_files/ghost-refimg-jumpscare.png' });
console.log('shot jumpscare');
// 摇杆多点触摸
await page.evaluate(() => window.__game.start(777));
await page.waitForTimeout(1200);
const cdp = await page.context().newCDPSession(page);
const joy = () => page.evaluate(() => ({ ...window.__game.input.joy }));
const t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
await t('touchStart', [{ x: 92, y: 298, id: 1 }]);
await t('touchMove', [{ x: 92, y: 240, id: 1 }]);
await page.waitForTimeout(300);
let j = await joy(); ok(j.y > 0.9, '摇杆推满', JSON.stringify(j));
await t('touchMove', [{ x: 92, y: 60, id: 1 }]); // 滑出圈外远处
await page.waitForTimeout(300);
j = await joy(); ok(j.y > 0.9, '滑出圈外不断触', JSON.stringify(j));
await t('touchStart', [{ x: 92, y: 60, id: 1 }, { x: 600, y: 180, id: 2 }]);
await t('touchMove', [{ x: 92, y: 60, id: 1 }, { x: 520, y: 180, id: 2 }]);
await page.waitForTimeout(300);
j = await joy(); ok(j.y > 0.9, '摇杆+视角滑动同时不断', JSON.stringify(j));
await t('touchEnd', [{ x: 520, y: 180, id: 2 }]); // 只抬视角指
await page.waitForTimeout(300);
j = await joy(); ok(j.y > 0.9, '其他手指抬起后摇杆继续', JSON.stringify(j));
await t('touchCancel', []);
await page.waitForTimeout(300);
j = await joy(); ok(j.x === 0 && j.y === 0, 'touchCancel 归零', JSON.stringify(j));
await t('touchStart', [{ x: 92, y: 298, id: 3 }]);
await t('touchMove', [{ x: 92, y: 240, id: 3 }]);
await page.waitForTimeout(300);
j = await joy(); ok(j.y > 0.9, 'cancel 后立即重触恢复', JSON.stringify(j));
await t('touchEnd', [{ x: 92, y: 240, id: 3 }]);
// 1 只分布
const stats = await page.evaluate(() => {
  const g = window.__game;
  const combos = {};
  for (let s = 1; s <= 60; s++) {
    const sp = g.pickGhostSpawns(s * 7919);
    const k = sp.map((x) => x.floor + 1).sort().join('+');
    combos[k] = (combos[k] || 0) + 1;
  }
  return { count: g.ghosts.length, combos, netLen: g.netMonsterState().length };
});
console.log('spawnStats', JSON.stringify(stats));
ok(stats.count === 1 && stats.netLen === 1 && Object.keys(stats.combos).length === 3, '1只随机单层分布');
await browser.close();
console.log('FAILS=' + fails);
process.exit(fails ? 1 : 0);
