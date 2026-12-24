// 单只女鬼 + 结算界面退出按钮测试（2026-12-23 Ma：两只改一只、GameOver 加退出）
// 用法：npm run build && (vite preview) && node scripts/one-ghost-exit-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.OUT || (process.env.HOME + '/workspace/your_files/');
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let fails = 0;
const ok = (cond, name, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' ' + extra : ''));
  if (!cond) fails++;
};
async function clickText(page, text) {
  return page.evaluate((t) => {
    const els = [...document.querySelectorAll('button')]
      .filter((e) => e.textContent.trim().includes(t) && e.offsetParent !== null);
    const el = els[els.length - 1];
    if (!el) return 'notfound';
    el.scrollIntoView(); el.click(); return 'clicked';
  }, text);
}
const bodyHas = (page, text) => page.evaluate((t) => document.body.innerText.includes(t), text);

for (const map of ['castle', 'hospital']) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 500 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(map, 'PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1500);

  // 开始界面文案单只
  ok(await bodyHas(page, '1 个女鬼'), `${map} 开始界面文案=1个女鬼`);
  ok(!(await bodyHas(page, '2 个女鬼')), `${map} 开始界面无2个女鬼文案`);

  // 开局只有 1 只 + 出生分布（60 种子三层都出现、每次恰 1 只、1F 出生离玩家出生 ≥15m）
  const stats = await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 424242);
    const floors = {};
    let oneEach = true, minDist1F = Infinity;
    const spawns = g.castle.playerSpawns || [g.player];
    for (let s = 1; s <= 90; s++) {
      const picks = g.pickGhostSpawns(s * 104729);
      if (picks.length !== 1) oneEach = false;
      const p = picks[0];
      floors[p.floor + 1] = (floors[p.floor + 1] || 0) + 1;
      if (p.floor === 0) {
        for (const sp of spawns) {
          const sx = sp.x ?? sp[0], sz = sp.z ?? sp[2];
          minDist1F = Math.min(minDist1F, Math.hypot(p.x - sx, p.z - sz));
        }
      }
    }
    return {
      count: g.ghosts.length, netLen: g.getMonsterNetState().length,
      phase: g.phase, floors, oneEach,
      minDist1F: minDist1F === Infinity ? null : Math.round(minDist1F * 10) / 10,
    };
  });
  console.log(map, 'stats', JSON.stringify(stats));
  ok(stats.count === 1 && stats.netLen === 1 && stats.oneEach, `${map} 只有1只女鬼（联机状态包1条）`);
  ok(Object.keys(stats.floors).length === 3, `${map} 出生楼层三层都随机到`, JSON.stringify(stats.floors));
  if (stats.minDist1F !== null) ok(stats.minDist1F >= 14.9, `${map} 1F出生离玩家≥15m`, String(stats.minDist1F));

  // Game Over 界面：退出按钮存在可点 -> 回主菜单 -> 再进游戏正常
  await page.evaluate(() => { const g = window.__game; g.setPhase ? g.setPhase('gameover') : (g.phase = 'gameover'); });
  await page.waitForTimeout(600);
  ok(await bodyHas(page, '女鬼抓到你了'), `${map} GameOver界面出现`);
  if (map === 'hospital') {
    await page.screenshot({ path: `${OUT}gameover-exit.png`, timeout: 120000 });
    console.log('shot gameover-exit.png');
  }
  ok((await clickText(page, '退出到主菜单')) === 'clicked', `${map} GameOver退出按钮可点`);
  await page.waitForTimeout(800);
  const afterExit = await page.evaluate(() => window.__game.phase);
  ok(afterExit === 'menu' && (await bodyHas(page, 'NIGHTMARE')), `${map} 退出回主菜单`, afterExit);
  ok((await clickText(page, '开始')) === 'clicked', `${map} 主菜单开始按钮可点`);
  await page.waitForTimeout(1000);
  const reenter = await page.evaluate(() => ({ phase: window.__game.phase, ghosts: window.__game.ghosts.length }));
  ok(reenter.phase === 'playing' && reenter.ghosts === 1, `${map} 退出后再进游戏正常`, JSON.stringify(reenter));

  // 胜利界面：退出按钮同样可点回主菜单
  await page.evaluate(() => { const g = window.__game; g.setPhase ? g.setPhase('win') : (g.phase = 'win'); });
  await page.waitForTimeout(600);
  ok(await bodyHas(page, '逃出去了'), `${map} 胜利界面出现`);
  ok((await clickText(page, '退出到主菜单')) === 'clicked', `${map} 胜利退出按钮可点`);
  await page.waitForTimeout(800);
  ok((await page.evaluate(() => window.__game.phase)) === 'menu', `${map} 胜利退出回主菜单`);

  await ctx.close();
}
await browser.close();
console.log('FAILS=' + fails);
process.exit(fails ? 1 : 0);
