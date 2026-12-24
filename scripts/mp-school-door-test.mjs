// 联机测试：大厅选学校同步 + 钥匙布局一致 + 房间门状态同步（双标签 broadcast）
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const PORT = 4201;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails++;
};
async function clickText(page, text) {
  const ok = await page.evaluate((t) => {
    const els = [...document.querySelectorAll('button')]
      .filter((e) => e.textContent.trim().includes(t) && e.offsetParent !== null);
    const el = els[els.length - 1];
    if (!el) return 'notfound';
    el.scrollIntoView(); el.click(); return 'clicked';
  }, text);
  if (ok !== 'clicked') throw new Error('button not found ' + text);
}
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
  const browser = await chromium.launch({
    executablePath: exe,
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => console.log('HOST PAGEERROR', e.message));
  await host.goto(`${BASE}/?transport=broadcast&map=castle`, { waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await host.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
  await host.reload({ waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1500);
  await clickText(host, '创建房间');
  await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 60000 });
  const code = await host.evaluate(() => window.__mp.code);
  console.log('房间码', code);
  await host.evaluate(() => cancelAnimationFrame(window.__game.raf));
  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await guest.goto(`${BASE}/?transport=broadcast&room=${code}&map=castle`, { waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await guest.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
  await guest.reload({ waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1500);
  await guest.evaluate(() => cancelAnimationFrame(window.__game.raf));
  await clickText(guest, '加入');
  await host.evaluate(() => window.__game.loop());
  await host.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  await guest.evaluate(() => window.__game.loop());
  await guest.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  console.log('双人进房成功');
  // 房主在大厅选学校
  await clickText(host, '午夜废弃学校');
  await sleep(2500);
  const guestMapText = await guest.evaluate(() =>
    [...document.querySelectorAll('button')].map((e) => e.textContent.trim()).join('|'));
  const guestLobbySchool = await guest.evaluate(() => document.body.textContent.includes('午夜废弃学校'));
  check('大厅选学校客人同步', guestLobbySchool, guestMapText.slice(0, 120));
  // 房主开始
  for (let i = 0; i < 8; i++) {
    await clickText(host, '开始游戏').catch(() => {});
    await sleep(3000);
    const playing = await host.evaluate(() => window.__game.getDebugState().phase === 'playing').catch(() => false);
    if (playing) break;
    if (i === 7) throw new Error('房主开局超时');
  }
  for (let i = 0; i < 60; i++) {
    const ph = await guest.evaluate(() => window.__game.getDebugState().phase).catch(() => '?');
    if (ph === 'playing') break;
    if (i === 59) throw new Error('客人开局超时 phase=' + ph);
    await sleep(2000);
  }
  await host.evaluate(() => window.__game.loop());
  await guest.evaluate(() => window.__game.loop());
  const hs = await host.evaluate(() => window.__game.getDebugState());
  const gs = await guest.evaluate(() => window.__game.getDebugState());
  check('双端同图学校', hs.mapId === 'school' && gs.mapId === 'school', `${hs.mapId}/${gs.mapId}`);
  check('双端种子一致', hs.ghostSpawnSeed === gs.ghostSpawnSeed, `${hs.ghostSpawnSeed}`);
  const hLayout = JSON.stringify(hs.keyLayout);
  const gLayout = JSON.stringify(gs.keyLayout);
  check('双端钥匙布局一致', hLayout === gLayout, hLayout);
  // 房主开关一扇房间门，客人同步
  const doorId = await host.evaluate(() => {
    const g = window.__game;
    const d = g.castle.roomDoors[0];
    const before = g.roomDoorState.get(d.id)?.open ?? d.initialAnim > 0.3;
    g.toggleRoomDoor(d.id);
    return { id: d.id, before, after: g.roomDoorState.get(d.id)?.open };
  });
  await sleep(2500);
  const guestDoor = await guest.evaluate((id) => {
    const g = window.__game;
    return g.roomDoorState.get(id)?.open;
  }, doorId.id);
  check('房间门状态同步', guestDoor === doorId.after, `host=${doorId.after} guest=${guestDoor}`);
  // 客人开关另一扇门，房主同步
  const door2 = await guest.evaluate(() => {
    const g = window.__game;
    const d = g.castle.roomDoors[5];
    g.toggleRoomDoor(d.id);
    return { id: d.id, after: g.roomDoorState.get(d.id)?.open };
  });
  await sleep(2500);
  const hostDoor2 = await host.evaluate((id) => window.__game.roomDoorState.get(id)?.open, door2.id);
  check('客人开关门房主同步', hostDoor2 === door2.after, `guest=${door2.after} host=${hostDoor2}`);
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAIL`);
process.exit(fails ? 1 : 0);
