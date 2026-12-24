// 古堡大楼梯真机穿模复现/复验：同路线连拍 + 开口上方物件审计
// 用法：npm run build && vite preview && node scripts/grand-stair-repro.mjs [before|after]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const tag = process.argv[2] || 'before';
const OUT = `${process.env.HOME}/workspace/your_files/grand-stair-${tag}/`;
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(1000);
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 13579);
  g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 9999;
});
await page.waitForTimeout(600);

// 开口上方审计：2F 楼板开口 x±3.335 z[13.05,21.17]，y>=5.4 的碰撞体/可站立面/视觉物件
const audit = await page.evaluate(() => {
  const g = window.__game;
  const box = { minX: -3.335, maxX: 3.335, minZ: 13.05, maxZ: 21.17 };
  const hit = (a) => a.maxX > box.minX && a.minX < box.maxX && a.maxZ > box.minZ && a.minZ < box.maxZ;
  const colliders = g.castle.colliders
    .filter((c) => hit(c) && c.maxY > 5.45 && c.minY < 8.2 && c.tag !== 'stairbody' && c.tag !== 'rail')
    .map((c) => ({ x: [+c.minX.toFixed(2), +c.maxX.toFixed(2)], y: [+c.minY.toFixed(2), +c.maxY.toFixed(2)], z: [+c.minZ.toFixed(2), +c.maxZ.toFixed(2)], tag: c.tag || '' }));
  const standables = g.castle.standables
    .filter((s) => s.topY > 5.45 && s.topY < 8.2 && Math.abs(s.cx) < 3.6 && s.cz > 12.8 && s.cz < 21.4)
    .map((s) => ({ cx: +s.cx.toFixed(2), cz: +s.cz.toFixed(2), topY: +s.topY.toFixed(2) }));
  const meshes = g.castle.auditMeshes
    .filter((a) => a.max[0] > box.minX && a.min[0] < box.maxX && a.max[2] > box.minZ && a.min[2] < box.maxZ
      && a.max[1] > 5.45 && a.min[1] < 8.2)
    .map((a) => ({ name: a.name, min: a.min.map((v) => +v.toFixed(2)), max: a.max.map((v) => +v.toFixed(2)) }));
  return { colliders, standables, meshes: meshes.slice(0, 40), meshCount: meshes.length };
});
console.log('OPENING AUDIT', JSON.stringify(audit, null, 1));

let shotIdx = 0;
const shot = async (name) => {
  await page.waitForTimeout(140);
  await page.screenshot({ path: `${OUT}${String(shotIdx++).padStart(2, '0')}-${name}.png`, timeout: 60000 });
  const p = await page.evaluate(() => {
    const g = window.__game;
    return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), yaw: +g.yaw.toFixed(2), pitch: +g.pitch.toFixed(2) };
  });
  console.log('shot', name, JSON.stringify(p));
};
const setPose = (x, y, z, yaw, pitch) => page.evaluate(([x, y, z, yaw, pitch]) => {
  const g = window.__game;
  g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch;
  g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null; g.crouched = false;
  g.joyInput.x = 0; g.joyInput.y = 0;
}, [x, y, z, yaw, pitch]);
const walkSteps = (n) => page.evaluate((n) => {
  const g = window.__game;
  g.joyInput.x = 0; g.joyInput.y = 1;
  let maxPen = 0;
  for (let i = 0; i < n; i++) {
    g.movePlayer(1 / 60);
    maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
  }
  g.joyInput.y = 0;
  return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), maxPen: +maxPen.toFixed(3) };
}, n);

// 录屏路线：出生点 -> 东行到楼梯西侧 -> 北上大楼梯 -> 2F 回望 -> 下行
await setPose(-4.93, 0, 19.72, -Math.PI / 2 + 0.35, -0.05); // 出生看东北（木桶桌子）
await shot('spawn');
await setPose(-1.8, 0, 21.6, 0, -0.12); // 楼梯口西侧看北上
await shot('stair-foot-west');
for (let i = 0; i < 7; i++) {
  const r = await walkSteps(42);
  console.log('up step', i, JSON.stringify(r));
  await shot(`up-${i}`);
}
await page.evaluate(() => { const g = window.__game; g.yaw = Math.PI; g.pitch = -0.25; });
await shot('top-look-back');
await page.evaluate(() => { const g = window.__game; g.yaw = 0; g.pitch = 0; });
for (let i = 0; i < 3; i++) { await walkSteps(42); await shot(`landing-${i}`); }
// 下行回望下
await setPose(-1.8, 5.4, 13.2, Math.PI, -0.3);
await shot('down-start');
for (let i = 0; i < 5; i++) { const r = await walkSteps(42); console.log('down', i, JSON.stringify(r)); await shot(`down-${i}`); }
// 中线再上一次看正前方
await setPose(0, 0, 21.6, 0, 0.05);
await shot('center-foot');
for (let i = 0; i < 6; i++) { await walkSteps(42); await shot(`center-up-${i}`); }
// 2F 从南房间走过开口上方（旧版穿桌/地毯）
await setPose(0, 5.4, 22.2, 0, -0.35);
await shot('2f-south-over-opening');
for (let i = 0; i < 4; i++) { const r = await walkSteps(42); console.log('2f over', i, JSON.stringify(r)); await shot(`2f-over-${i}`); }
await browser.close();
console.log('DONE', OUT);
