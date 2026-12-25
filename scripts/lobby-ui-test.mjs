// 联机大厅四角UI：房主/队员双视角截图 + 地图切换/准备/房主免准备开局同步
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4223, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/lobby-ui';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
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
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => console.log('HOST PAGEERROR', e.message));
  await host.goto(`${BASE}/?transport=broadcast&map=school`, { waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await host.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
  await host.reload({ waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1500);
  await clickText(host, '创建房间');
  await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 60000 });
  const code = await host.evaluate(() => window.__mp.code);
  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await guest.goto(`${BASE}/?transport=broadcast&room=${code}&map=school`, { waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await guest.evaluate(() => { localStorage.setItem('nightmare-intro-off', '1'); localStorage.removeItem('castle-nickname'); });
  await guest.reload({ waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1500);
  await guest.bringToFront();
  await clickText(guest, '加入');
  await host.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  await guest.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  await guest.bringToFront();
  await guest.waitForSelector('[data-lobby="1"]', { timeout: 90000 });
  await sleep(2500);
  const hostUI = await host.evaluate(() => document.body.textContent);
  const guestUI = await guest.evaluate(() => document.body.textContent);
  check('房主左上开始+三图无准备按钮', hostUI.includes('开始游戏') && hostUI.includes('午夜废弃学校')
    && !await host.evaluate(() => !!document.querySelector('[data-lobby-ready]')));
  check('队员准备无开始无地图选择', guestUI.includes('准备')
    && await guest.evaluate(() => !!document.querySelector('[data-lobby-ready]')
      && ![...document.querySelectorAll('[data-lobby="1"] button')]
        .some((e) => e.textContent.trim() === '开始游戏')));
  check('无重复玩家列表准备行', !hostUI.includes('未准备') && !guestUI.includes('未准备'));
  await host.screenshot({ path: `${OUT}/lobby-host.png`, timeout: 90000 });
  await guest.screenshot({ path: `${OUT}/lobby-guest.png`, timeout: 90000 });
  // 房主切地图 -> 客人同步
  await clickText(host, '山字型中世纪古堡');
  await sleep(3000);
  const guestMap = await guest.evaluate(() => document.body.textContent.includes('山字型中世纪古堡'));
  check('地图切换同步客人', guestMap);
  await clickText(host, '午夜废弃学校');
  await sleep(2000);
  // 队员准备 -> 房主免准备开局
  await guest.evaluate(() => document.querySelector('[data-lobby-ready]')?.click());
  await sleep(2000);
  const readySync = await host.evaluate(() =>
    window.__mp.players.some((p) => !p.host && p.ready));
  check('队员准备同步房主', readySync);
  await host.screenshot({ path: `${OUT}/lobby-host-ready.png`, timeout: 90000 });
  for (let i = 0; i < 8; i++) {
    await clickText(host, '开始游戏').catch(() => {});
    await sleep(3000);
    const playing = await host.evaluate(() => window.__game.getDebugState().phase === 'playing').catch(() => false);
    if (playing) break;
    if (i === 7) throw new Error('房主开局超时');
  }
  let guestPlaying = false;
  for (let i = 0; i < 30; i++) {
    guestPlaying = await guest.evaluate(() => window.__game.getDebugState().phase === 'playing').catch(() => false);
    if (guestPlaying) break;
    await sleep(2000);
  }
  check('房主免准备开局双端进游戏', guestPlaying);
  await browser.close();
} finally { server.kill(); }
console.log(fails ? `FAILURES=${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
