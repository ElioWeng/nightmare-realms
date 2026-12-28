// 修前/修后同机位截图:旧宅梯顶 + 学校105门 + 四图关门近景
// 用法: PORT=xxxx OUT=dir PREFIX=before|after node scripts/stair-door-gap-shots.mjs (需先起 vite preview)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const PORT = process.env.PORT || 4233, OUT = process.env.OUT, PREFIX = process.env.PREFIX || 'after';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({
  executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
});
async function shot(map, name, setup) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
  await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
  await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const info = await page.evaluate((setupSrc) => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 20251228);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, false);
    for (let i = 0; i < 20; i++) g.updateRoomDoorAnim(0.1);
    return eval(setupSrc)(g);
  }, setup.toString());
  await sleep(1600);
  await page.screenshot({ path: `${OUT}/${PREFIX}-${name}.png`, timeout: 120000 });
  console.log('shot', PREFIX, name, JSON.stringify(info));
  await page.close();
}
// 旧宅梯顶:站在顶部台阶朝东北看2F楼板出口(近Ma截图机位)
await shot('house', 'house-stair-top', (g) => {
  g.player.set(2.65, 7.6, -5.15); g.yaw = -0.85; g.pitch = -0.38; g.grounded = true;
  return { pos: [2.65, 7.6, -5.15] };
});
const doorShot = (pick) => `(g) => {
  const doors = g.castle.roomDoors;
  const d = (${pick})(doors);
  const tx = -d.nz, tz = d.nx;
  const px = d.x + d.nx * 1.65 + tx * 0.55, pz = d.z + d.nz * 1.65 + tz * 0.55;
  g.player.set(px, d.floor * g.floorH, pz);
  g.yaw = Math.atan2(-(d.x - px), -(d.z - pz)); g.pitch = 0.08; g.grounded = true;
  return { id: d.id, floor: d.floor, x: +d.x.toFixed(1), z: +d.z.toFixed(1) };
}`;
// 学校105食堂:西翼1F门(x≈-23)取最北一扇
await shot('school', 'school-105-door', doorShot(
  `(doors) => doors.find(d => d.floor === 0 && Math.abs(d.x + 23) < 0.1 && Math.abs(d.z + 3) < 0.1)`));
await shot('castle', 'castle-door', doorShot(
  `(doors) => doors.filter(d => d.floor === 0)[3]`));
await shot('hospital', 'hospital-door', doorShot(
  `(doors) => doors.filter(d => d.floor === 0)[3]`));
await shot('house', 'house-door', doorShot(
  `(doors) => doors.filter(d => d.floor === 1)[0]`));
await browser.close();
