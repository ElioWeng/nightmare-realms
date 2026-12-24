// 真实物理回归 + 截图：楼梯四段双向/蹲行/贴边/跳跃/贴墙/跳桌/躲柜
// 用法：npm run build && (vite preview) && node scripts/physics-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../../your_files/', import.meta.url).pathname;
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.waitForTimeout(800);
const ev = (fn, arg) => page.evaluate(fn, arg);
await ev(() => {
  const g = window.__game;
  g.start(0, 424242); g.flashFaultEnabled = false;
});
await page.waitForTimeout(500);
async function place(x, y, z, yaw, pitch = 0) {
  await ev(([x, y, z, yaw, pitch]) => {
    const g = window.__game;
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.vy = 0; g.grounded = true;
    g.keysDown.clear(); g.crouched = false;
    for (const gh of g.ghosts) { gh.pos.set(0, gh.homeFloor * 4, 0); gh.alert = 0; gh.state = 'patrol'; }
  }, [x, y, z, yaw, pitch]);
  await page.waitForTimeout(250);
}
// 无头浏览器帧率低，真实物理用固定 dt 步进 movePlayer（与游戏内同一函数）
async function hold(code, ms) {
  await ev(([c, steps]) => {
    const g = window.__game;
    g.keysDown.add(c);
    for (let i = 0; i < steps; i++) g.movePlayer(1 / 60);
    g.keysDown.delete(c);
  }, [code, Math.round(ms / 16.7)]);
  await page.waitForTimeout(80);
}
async function stepPhysics(ms) {
  await ev((steps) => {
    const g = window.__game;
    for (let i = 0; i < steps; i++) g.movePlayer(1 / 60);
  }, Math.round(ms / 16.7));
  await page.waitForTimeout(80);
}
const pos = () => ev(() => {
  const g = window.__game;
  return { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), phase: g.phase };
});
let fails = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!cond) fails++;
}
const SHOTS_ONLY = process.argv.includes('--shots');
if (!SHOTS_ONLY) {
await place(-21.225, 0, 2.2, 0); await hold('KeyW', 4200);
let p = await pos(); check('西梯外段上行1F->2F', p.y > 3.8 && p.z < -3.5, JSON.stringify(p));
await place(-18.305, 4, -5.2, Math.PI); await hold('KeyW', 4200);
p = await pos(); check('西梯内段上行2F->3F', p.y > 7.8 && p.z > 0.5, JSON.stringify(p));
await place(-18.305, 8, 2.0, 0); await hold('KeyW', 4200);
p = await pos(); check('西梯内段下行3F->2F', p.y > 3.8 && p.y < 4.4 && p.z < -3.5, JSON.stringify(p));
await place(-21.225, 4, -5.2, Math.PI); await hold('KeyW', 4200);
p = await pos(); check('西梯外段下行2F->1F', p.y < 0.4 && p.z > 0.5, JSON.stringify(p));
await place(21.225, 0, -2.2, Math.PI); await hold('KeyW', 4200);
p = await pos(); check('东梯外段上行1F->2F', p.y > 3.8 && p.z > 3.5, JSON.stringify(p));
await place(18.305, 4, 5.2, 0); await hold('KeyW', 4200);
p = await pos(); check('东梯内段上行2F->3F', p.y > 7.8 && p.z < -0.5, JSON.stringify(p));
await place(18.305, 8, -2.0, Math.PI); await hold('KeyW', 4200);
p = await pos(); check('东梯内段下行3F->2F', p.y > 3.8 && p.y < 4.4 && p.z > 3.5, JSON.stringify(p));
await place(21.225, 4, 5.2, 0); await hold('KeyW', 4200);
p = await pos(); check('东梯外段下行2F->1F', p.y < 0.4 && p.z < -0.5, JSON.stringify(p));
await place(-21.225, 0, 2.2, 0);
await ev(() => { window.__game.crouched = true; });
await hold('KeyW', 8500);
p = await pos(); check('蹲下上西梯到2F', p.y > 3.8, JSON.stringify(p));
// 斜向顶墙/顶栏杆上行：轴分离碰撞应滑行不卡死
async function hold2(c1, c2, ms) {
  await ev(([a, b, steps]) => {
    const g = window.__game;
    g.keysDown.add(a); g.keysDown.add(b);
    for (let i = 0; i < steps; i++) g.movePlayer(1 / 60);
    g.keysDown.delete(a); g.keysDown.delete(b);
  }, [c1, c2, Math.round(ms / 16.7)]);
  await page.waitForTimeout(80);
}
await place(-21.225, 0, 2.2, 0); await hold2('KeyW', 'KeyA', 6000);
p = await pos(); check('斜顶墙侧上行滑行不卡', p.y > 3.8, JSON.stringify(p));
await place(-21.225, 0, 0.6, 0); await hold2('KeyW', 'KeyD', 6000);
p = await pos(); check('斜顶栏杆侧上行滑行不卡', p.y > 3.8, JSON.stringify(p));
await place(-21.225, 2.0, -1.6, 0);
await stepPhysics(500);
await ev(() => window.__game.jump());
await stepPhysics(1600);
p = await pos(); check('楼梯上跳跃落地不穿层', p.y > 1.2 && p.y < 3.4, JSON.stringify(p));
await place(0, 0, -7.5, 0.6); await hold('KeyW', 2500);
p = await pos(); check('贴墙滑行不穿墙', p.z > -8.9, JSON.stringify(p));
await place(-2.9, 0, 11.7, 0);
// 低家具自动迈上：走动跨桌记录最高脚高，跨过后落地不陷
const maxY = await ev(() => {
  const g = window.__game;
  g.keysDown.add('KeyW');
  let m = 0;
  for (let i = 0; i < 180; i++) { g.movePlayer(1 / 60); m = Math.max(m, g.player.y); }
  g.keysDown.clear();
  return m;
});
p = await pos(); check('迈上桌子跨过不陷', maxY > 0.55 && p.y < 0.4, `maxY=${maxY.toFixed(2)} ` + JSON.stringify(p));
const ward = await ev(() => {
  const w = window.__game.castle.wardrobes[0];
  return { x: w.pos.x, y: w.pos.y, z: w.pos.z, fx: w.front.x, fz: w.front.z };
});
await place(ward.fx, ward.y, ward.fz, Math.atan2(-(ward.x - ward.fx), -(ward.z - ward.fz)));
await ev(() => window.__game.toggleHide());
await page.waitForTimeout(700);
check('躲进衣柜', await ev(() => !!window.__game.hiddenIn), JSON.stringify(ward));
await ev(() => window.__game.toggleHide());
await page.waitForTimeout(700);
check('出衣柜', !(await ev(() => !!window.__game.hiddenIn)));
}

async function shot(name) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}${name}.png`, timeout: 120000 });
  console.log('shot', name);
}
for (const map of (process.argv.includes('--no-shots') ? [] : ['castle', 'hospital'])) {
  await ev((m) => { window.__game.setMap(m); window.__game.start(0, 777); window.__game.flashFaultEnabled = false; }, map);
  await page.waitForTimeout(1000);
  await place(-21.225, 0, 4.8, 0, -0.04); await shot(`stairs-normal-${map}-front`);
  await place(-17.85, 0, -1.6, Math.PI / 2, 0.14); await shot(`stairs-normal-${map}-side`);
  await place(-19.765, 4, -6.6, Math.PI, -0.1); await shot(`stairs-normal-${map}-landing`);
  await place(-13.2, 0, -9.9, 0, -0.05); await shot(`clip-audit-${map}-room1`);
  await place(0, 0, 9.9, Math.PI, -0.05); await shot(`clip-audit-${map}-room2`);
  await place(-13.2, 4, -1.0, Math.PI / 2, -0.05); await shot(`clip-audit-${map}-room3`);
  await place(0, 0, 7.6, 0, -0.03); await shot(`clip-audit-${map}-hall`);
}
await browser.close();
console.log(fails ? `PHYSICS FAILS=${fails}` : 'PHYSICS ALL PASS');
process.exit(fails ? 1 : 0);
