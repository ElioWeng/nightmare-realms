// 3D等候大厅双页（加入/准备/昵称/离开）+ 学校冷灰截图 + 女鬼近照重拍
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4209;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files';
mkdirSync(`${OUT}/lobby`, { recursive: true });
mkdirSync(`${OUT}/school-cold`, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails++;
};
const shot = (page, path) => page.screenshot({ path, timeout: 180000, animations: 'disabled' });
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
async function boot(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1200);
}

try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  // ---------- 双页大厅 ----------
  const ctx = await browser.newContext({ viewport: { width: 1170, height: 700 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => console.log('HOST PAGEERROR', e.message));
  await boot(host, `${BASE}/?transport=broadcast&map=school`);
  await host.evaluate(() => localStorage.setItem('castle-nickname', '房主Ma'));
  await host.reload({ waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1200);
  await host.evaluate(() => cancelAnimationFrame(window.__game.raf)); // 停游戏渲染省CPU，大厅3D独立循环
  await clickText(host, '创建房间');
  await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 60000 });
  const code = await host.evaluate(() => window.__mp.code);
  await host.waitForFunction(() => document.querySelector('[data-lobby-scene]')?.dataset.playerCount === '1',
    null, { timeout: 30000 });
  check('房主进大厅3D站位1人', true, `code=${code}`);
  await sleep(1500);
  await shot(host, `${OUT}/lobby/lobby-host-only.png`);

  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await boot(guest, `${BASE}/?transport=broadcast&map=school`);
  await guest.evaluate(() => cancelAnimationFrame(window.__game.raf));
  await guest.locator('input[placeholder="你的昵称"]').fill('队友小明');
  await clickText(guest, '加入房间');
  await guest.locator('input[aria-label="6位数字房间码"]').fill(code);
  await clickText(guest, '加入房间');
  await host.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  await guest.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  console.log('guest mp state', JSON.stringify(await guest.evaluate(() => window.__mp)));
  await guest.waitForFunction(() => window.__mp.screen === 'lobby', null, { timeout: 60000 })
    .catch(async () => console.log('guest screen stuck', JSON.stringify(await guest.evaluate(() => window.__mp)),
      await guest.evaluate(() => document.body.innerText.slice(0, 400))));
  await host.waitForFunction(() => document.querySelector('[data-lobby-scene]')?.dataset.playerCount === '2',
    null, { timeout: 30000 });
  const names = await host.evaluate(() => document.querySelector('[data-lobby-scene]')?.dataset.playerNames);
  check('客人加入双端名单2人', !!names && names.includes('队友小明'), names || '');
  await sleep(1800);
  await shot(host, `${OUT}/lobby/lobby-two.png`);
  await shot(guest, `${OUT}/lobby/lobby-guest-view.png`);

  // 客人准备 -> 房主看到已准备
  console.log('guest ready btn', await guest.evaluate(() => {
    const b = document.querySelector('[data-lobby-ready]');
    return b ? b.textContent.trim() + ' pressed=' + b.getAttribute('aria-pressed') : 'missing';
  }));
  await guest.evaluate(() => { const b = document.querySelector('[data-lobby-ready]'); b?.scrollIntoView(); b?.click(); });
  await sleep(1500);
  console.log('guest players after ready', JSON.stringify(await guest.evaluate(() => window.__mp.players)));
  console.log('host players after ready', JSON.stringify(await host.evaluate(() => window.__mp.players)));
  await host.waitForFunction(() => window.__mp.players.some((p) => !p.host && p.ready),
    null, { timeout: 30000 });
  check('客人准备同步房主', true);
  // 房主准备
  await host.evaluate(() => document.querySelector('[data-lobby-ready]')?.click());
  await guest.waitForFunction(() => window.__mp.players.every((p) => p.ready),
    null, { timeout: 30000 });
  check('房主准备同步客人全员已准备', true);
  await sleep(1200);
  await shot(host, `${OUT}/lobby/lobby-ready.png`);

  // 客人改昵称 -> 房主名单+名牌数据更新
  await guest.locator('[data-lobby-nickname]').fill('夜行者');
  await host.waitForFunction(() => window.__mp.players.some((p) => p.name === '夜行者'),
    null, { timeout: 30000 });
  await host.waitForFunction(() => (document.querySelector('[data-lobby-scene]')?.dataset.playerNames || '').includes('夜行者'),
    null, { timeout: 30000 });
  check('客人改昵称同步房主', true);
  await sleep(1000);
  await shot(host, `${OUT}/lobby/lobby-renamed.png`);

  // 取消准备
  console.log('guest ready btn', await guest.evaluate(() => {
    const b = document.querySelector('[data-lobby-ready]');
    return b ? b.textContent.trim() + ' pressed=' + b.getAttribute('aria-pressed') : 'missing';
  }));
  await guest.evaluate(() => { const b = document.querySelector('[data-lobby-ready]'); b?.scrollIntoView(); b?.click(); });
  await sleep(1500);
  console.log('guest players after ready', JSON.stringify(await guest.evaluate(() => window.__mp.players)));
  console.log('host players after ready', JSON.stringify(await host.evaluate(() => window.__mp.players)));
  await host.waitForFunction(() => window.__mp.players.some((p) => !p.host && !p.ready),
    null, { timeout: 30000 });
  check('取消准备同步', true);

  // 客人离开 -> 房主剩1人
  await clickText(guest, '离开房间');
  await host.waitForFunction(() => window.__mp.players.length === 1, null, { timeout: 30000 });
  await host.waitForFunction(() => document.querySelector('[data-lobby-scene]')?.dataset.playerCount === '1',
    null, { timeout: 30000 });
  check('客人离开房主剩1人', true);
  await sleep(1200);
  await shot(host, `${OUT}/lobby/lobby-after-leave.png`);
  await ctx.close();

  // ---------- 学校冷灰截图 ----------
  const page = await browser.newPage({ viewport: { width: 1170, height: 700 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await boot(page, `${BASE}/?map=school`);
  const schoolShots = [
    // [name, x, y, z, yaw, pitch]
    ['classroom', -23, 4, -15, -Math.PI / 2, -0.03], // 2F 教室看黑板/课桌
    ['corridor', -14, 4, -9.75, -Math.PI / 2, -0.02], // 2F 北走廊向东
    ['stair', -28.2, 0, 14.3, 0, 0.1], // 西端楼梯入口向北看踏步
    ['courtyard', 0, 0, 12, 0, 0.16], // 中庭仰视立面
  ];
  for (const [name, x, y, z, yaw, pitch] of schoolShots) {
    await page.evaluate(([xx, yy, zz, yw, pt]) => {
      const g = window.__game;
      g.setDifficulty('low');
      g.start(0, 20261224);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      g.player.set(xx, yy, zz); g.yaw = yw; g.pitch = pt; g.vy = 0; g.grounded = true;
    }, [x, y, z, yaw, pitch]);
    await sleep(1600);
    await shot(page, `${OUT}/school-cold/${name}.png`);
    console.log('school shot', name);
  }

  // ---------- 女鬼近照重拍（干净画面：隐藏 HUD 叠加层） ----------
  await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1000);
  const ghostShot = async (state, file) => {
    await page.evaluate((st) => {
      const g = window.__game;
      g.setDifficulty('low');
      g.start(0, 20261224);
      const gh = g.ghosts[0];
      g.player.set(0, 0, 20); g.yaw = 0; g.pitch = 0.03; g.vy = 0; g.grounded = true;
      gh.pos.set(0, 0, 15.7); gh.yaw = Math.PI; gh.state = st;
      gh.alert = st === 'chase' ? 1 : 0; gh.waitTimer = 99999; gh.speedNow = 0;
      gh.lastKnown.copy(g.player);
      // 隐藏 HUD/提示叠加，只留 3D 画面
      const canvas = document.querySelector('canvas');
      let el = canvas;
      while (el && el !== document.body) {
        for (const sib of el.parentElement?.children || []) {
          if (sib !== el) sib.style.display = 'none';
        }
        el = el.parentElement;
      }
    }, state);
    await sleep(state === 'chase' ? 700 : 1200);
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      let el = canvas;
      while (el && el !== document.body) {
        for (const sib of el.parentElement?.children || []) {
          if (sib !== el) sib.style.display = 'none';
        }
        el = el.parentElement;
      }
    });
    await page.evaluate((st) => {
      const g = window.__game; const gh = g.ghosts[0];
      gh.pos.set(st === 'chase' ? 0.25 : 0, 0, st === 'chase' ? 16.1 : 15.7);
      gh.yaw = Math.PI; gh.state = st; gh.waitTimer = 99999; gh.speedNow = 0;
      g.player.set(0, 0, 20); g.yaw = 0; g.pitch = 0.03;
    }, state);
    await sleep(450);
    await shot(page, `${OUT}/${file}`);
    console.log('ghost shot', file, state);
  };
  await ghostShot('patrol', 'ghost-now-1.png');
  await ghostShot('chase', 'ghost-now-2.png');
  await page.close();
  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
