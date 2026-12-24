// 联机出生种子同步测试（同设备双标签 broadcast 传输）
// 用法：npm run build && (vite preview) && node scripts/mp-seed-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const combo = (s) => s.ghosts
  .map((g) => `${g.homeFloor + 1}F ${g.spawnRoom}(${g.pos[0].toFixed(1)},${g.pos[2].toFixed(1)})`)
  .sort().join(' / ');
// 出生后女鬼即开始巡逻，坐标会漂移；同步判定看种子+出生房间
const rooms = (s) => s.ghosts.map((g) => `${g.homeFloor + 1}F ${g.spawnRoom}`).sort().join(' / ');
async function clickText(page, text) {
  const ok = await page.evaluate((t) => {
    const els = [...document.querySelectorAll('button')]
      .filter((e) => e.textContent.trim().includes(t) && e.offsetParent !== null);
    const el = els[els.length - 1];
    if (!el) return 'notfound';
    el.scrollIntoView(); el.click(); return 'clicked';
  }, text);
  console.log('click', text, ok);
  if (ok !== 'clicked') throw new Error('button not found ' + text);
}
const ctx = await browser.newContext({ viewport: { width: 640, height: 400 } });
const host = await ctx.newPage();
host.on('pageerror', (e) => console.log('HOST PAGEERROR', e.message));
await host.goto(`${BASE}/?transport=broadcast&map=castle`, { waitUntil: 'load' });
await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
await host.waitForTimeout(2000);
await clickText(host, '创建房间');
await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 60000 });
const code = await host.evaluate(() => window.__mp.code);
console.log('房间码', code);
// 冻结房主渲染腾 CPU 给客人页加载（双 WebGL 无头太慢）
await host.evaluate(() => cancelAnimationFrame(window.__game.raf));
const guest = await ctx.newPage();
guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
await guest.goto(`${BASE}/?transport=broadcast&room=${code}&map=castle`, { waitUntil: 'load' });
await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
await guest.waitForTimeout(2000);
await guest.evaluate(() => cancelAnimationFrame(window.__game.raf));
await clickText(guest, '加入');
await host.evaluate(() => window.__game.loop());
const joined = await host.waitForFunction(
  () => window.__mp.players.length === 2, null, { timeout: 30000 }
).then(() => true).catch(() => false);
if (!joined) {
  console.log('客人页状态:', await guest.evaluate(() => ({
    mp: window.__mp ? { code: window.__mp.code, players: window.__mp.players.length } : null,
    buttons: [...document.querySelectorAll('button')].map((e) => e.textContent.trim()).join('|'),
    inputs: [...document.querySelectorAll('input')].map((e) => e.value).join('|'),
  })));
  throw new Error('客人加入超时');
}
await guest.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
console.log('双人进房成功');
await guest.evaluate(() => window.__game.loop());
for (let i = 0; i < 8; i++) {
  await clickText(host, '开始游戏').catch(() => {});
  await host.waitForTimeout(3000);
  const playing = await host.evaluate(
    () => window.__game.getDebugState().phase === 'playing').catch(() => false);
  if (playing) break;
  if (i === 7) throw new Error('房主开局超时');
}
await host.evaluate(() => cancelAnimationFrame(window.__game.raf));
for (let i = 0; i < 60; i++) {
  const ph = await guest.evaluate(() => window.__game.getDebugState().phase).catch(() => '?');
  if (ph === 'playing') break;
  if (i === 59) throw new Error('客人开局超时 phase=' + ph);
  await guest.waitForTimeout(2000);
}
await host.evaluate(() => window.__game.loop());
await guest.evaluate(() => window.__game.loop());
const hs = await host.evaluate(() => window.__game.getDebugState());
const gs = await guest.evaluate(() => window.__game.getDebugState());
console.log('房主出生:', combo(hs), 'seed', hs.ghostSpawnSeed);
console.log('客人出生:', combo(gs), 'seed', gs.ghostSpawnSeed);
if (hs.ghostSpawnSeed !== gs.ghostSpawnSeed || rooms(hs) !== rooms(gs)) {
  throw new Error('联机出生不同步');
}
// 房主真实 UI 重开：Esc 暂停菜单 -> 重新开始
await host.evaluate(() => document.querySelector('[aria-label="暂停菜单"]')?.click());
await host.waitForTimeout(1500);
console.log('暂停菜单按钮:', await host.evaluate(
  () => [...document.querySelectorAll('button')].map((e) => e.textContent.trim()).join('|')));
await clickText(host, '重新开始');
await host.waitForTimeout(3000);
const hs2 = await host.evaluate(() => window.__game.getDebugState());
const gs2 = await guest.evaluate(() => window.__game.getDebugState());
console.log('重开后房主:', combo(hs2), 'seed', hs2.ghostSpawnSeed);
console.log('重开后客人:', combo(gs2), 'seed', gs2.ghostSpawnSeed);
if (rooms(hs2) === rooms(hs) && hs2.ghostSpawnSeed === hs.ghostSpawnSeed) throw new Error('重开出生没换');
if (hs2.ghostSpawnSeed !== gs2.ghostSpawnSeed || rooms(hs2) !== rooms(gs2)) {
  throw new Error('重开双端不同步');
}
await browser.close();
console.log('MP SEED TEST PASSED');
