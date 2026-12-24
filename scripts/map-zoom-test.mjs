// 地图展开/缩小验证：小地图三档（默认中档小一号）+ 大图捏合/拖动/滚轮/按钮/复位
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

const startGame = async () => {
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 424242);
    const pin = () => { for (const gh of g.ghosts) { gh.pos.set(-30, gh.homeFloor * 5.4, -20); gh.alert = 0; } };
    pin();
    clearInterval(window.__pinGhost);
    window.__pinGhost = setInterval(pin, 200);
  });
  await page.waitForTimeout(900);
};
const miniInfo = () => page.evaluate(() => {
  const el = document.querySelector('[data-minimap]');
  const r = el?.getBoundingClientRect();
  return { size: el?.getAttribute('data-minimap-size'), w: Math.round(r?.width ?? 0), h: Math.round(r?.height ?? 0) };
});


const tapSel = async (sel) => {
  const pt = await page.evaluate((q) => {
    const el = document.querySelector(q);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, sel);
  if (!pt) throw new Error('not found ' + sel);
  await page.touchscreen.tap(pt.x, pt.y);
};

await page.goto(`${BASE}/`, { waitUntil: 'load' });
await startGame();

// ---- 小地图三档：默认中档（比旧版 196px 大档小）----
let m = await miniInfo();
console.log('minimap default', JSON.stringify(m));
check('默认中档', m.size === '1', JSON.stringify(m));
check('默认比旧大档(196)小', m.w > 100 && m.w < 196, `w=${m.w}`);

await tapSel('[data-minimap-expand]');
await page.waitForTimeout(350);
m = await miniInfo();
console.log('minimap large', JSON.stringify(m));
check('展开到大档=旧尺寸196', m.size === '2' && m.w === 196, JSON.stringify(m));
await page.screenshot({ path: `${OUT}map-zoom-minimap-large.png`, timeout: 120000 });

await tapSel('[data-minimap-shrink]');
await page.waitForTimeout(250);
await tapSel('[data-minimap-shrink]');
await page.waitForTimeout(350);
m = await miniInfo();
console.log('minimap small', JSON.stringify(m));
check('缩小到小档', m.size === '0' && m.w < 150, JSON.stringify(m));
const stored = await page.evaluate(() => localStorage.getItem('nightmare-minimap-size-v2'));
check('档位已存 localStorage', stored === '0', `stored=${stored}`);

// 刷新后记住小档
await page.reload({ waitUntil: 'load' });
await startGame();
m = await miniInfo();
check('刷新后记住小档', m.size === '0', JSON.stringify(m));

// 清存档刷新 → 默认中档（旧值不残留大档）
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await startGame();
m = await miniInfo();
check('清存档默认中档', m.size === '1' && m.w < 196, JSON.stringify(m));

// ---- 全屏大图缩放 ----
await tapSel('[data-minimap]');
await page.waitForTimeout(600);
const stageInfo = () => page.evaluate(() => {
  const el = document.querySelector('[data-fullmap-stage]');
  const r = el?.getBoundingClientRect();
  return {
    exists: !!el,
    zoom: parseFloat(el?.getAttribute('data-zoom') ?? '0'),
    panX: parseFloat(el?.getAttribute('data-pan-x') ?? '0'),
    panY: parseFloat(el?.getAttribute('data-pan-y') ?? '0'),
    cx: (r?.x ?? 0) + (r?.width ?? 0) / 2,
    cy: (r?.y ?? 0) + (r?.height ?? 0) / 2,
    w: r?.width ?? 0, h: r?.height ?? 0,
  };
});
let s = await stageInfo();
console.log('fullmap open', JSON.stringify(s));
check('大图打开 100%', s.exists && Math.abs(s.zoom - 1) < 0.01, JSON.stringify(s));

// + 按钮放大两下
await tapSel('[data-map-zoom-in]');
await page.waitForTimeout(250);
await tapSel('[data-map-zoom-in]');
await page.waitForTimeout(400);
s = await stageInfo();
check('+按钮放大到约196%', s.zoom > 1.8 && s.zoom < 2.1, `zoom=${s.zoom}`);
await page.screenshot({ path: `${OUT}map-zoom-fullmap-zoomed.png`, timeout: 120000 });

// 单指拖动平移（拖完不误关）
const cdp = await ctx.newCDPSession(page);
const touch = async (type, points) => {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await page.waitForTimeout(160);
};
const before = await stageInfo();
await touch('touchStart', [{ x: before.cx, y: before.cy, id: 1 }]);
await touch('touchMove', [{ x: before.cx - 60, y: before.cy - 30, id: 1 }]);
await touch('touchMove', [{ x: before.cx - 120, y: before.cy - 60, id: 1 }]);
await touch('touchEnd', []);
await page.waitForTimeout(350);
s = await stageInfo();
check('拖动平移生效', s.exists && s.panX < before.panX - 60, `panX ${before.panX}->${s.panX}`);
check('拖动不误关大图', s.exists);

// 双指捏合放大
const b2 = await stageInfo();
await touch('touchStart', [{ x: b2.cx - 40, y: b2.cy, id: 1 }, { x: b2.cx + 40, y: b2.cy, id: 2 }]);
await touch('touchMove', [{ x: b2.cx - 80, y: b2.cy, id: 1 }, { x: b2.cx + 80, y: b2.cy, id: 2 }]);
await touch('touchMove', [{ x: b2.cx - 120, y: b2.cy, id: 1 }, { x: b2.cx + 120, y: b2.cy, id: 2 }]);
await touch('touchEnd', []);
await page.waitForTimeout(400);
s = await stageInfo();
check('双指捏合放大', s.exists && s.zoom > b2.zoom * 1.8, `zoom ${b2.zoom}->${s.zoom}`);
check('捏合不误关大图', s.exists);

// 滚轮缩小（桌面）
await page.mouse.move(s.cx, s.cy);
await page.mouse.wheel(0, 600);
await page.waitForTimeout(400);
const s2 = await stageInfo();
check('滚轮缩小', s2.exists && s2.zoom < s.zoom, `zoom ${s.zoom}->${s2.zoom}`);

// − 按钮 + 复位
await tapSel('[data-map-zoom-out]');
await page.waitForTimeout(300);
const s3 = await stageInfo();
check('−按钮缩小', s3.zoom < s2.zoom, `zoom ${s2.zoom}->${s3.zoom}`);
await tapSel('[data-map-zoom-reset]');
await page.waitForTimeout(400);
s = await stageInfo();
check('复位回100%居中', Math.abs(s.zoom - 1) < 0.01 && s.panX === 0 && s.panY === 0, JSON.stringify(s));

// 轻点地图关闭，关闭后视角不跳变
const yaw0 = await page.evaluate(() => window.__game.yaw);
await page.touchscreen.tap(s.cx, s.cy);
await page.waitForTimeout(600);
const closed = await page.evaluate(() => !document.querySelector('[data-fullmap]'));
const yaw1 = await page.evaluate(() => window.__game.yaw);
check('轻点关闭大图', closed);
check('关闭后视角不误触跳变', Math.abs(yaw1 - yaw0) < 0.02, `yaw ${yaw0}->${yaw1}`);

console.log(fails === 0 ? 'MAP ZOOM ALL PASS' : `MAP ZOOM FAILS=${fails}`);
await browser.close();
process.exit(fails ? 1 : 0);
