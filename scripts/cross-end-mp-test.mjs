// 跨端联机模拟：iOS UA + Android UA 双客户端，注入 Capacitor 原生壳环境，
// 信令走线上域名绝对地址建房/加入/准备/开局同步。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const PORT = 4211;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, [new URL('../node_modules/vite/bin/vite.js', import.meta.url).pathname, 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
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
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  async function makeClient(ua, platform) {
    const proxyUrl = process.env.https_proxy || process.env.HTTPS_PROXY;
    let proxy;
    if (proxyUrl) {
      const u = new URL(proxyUrl);
      proxy = { bypass: '127.0.0.1,localhost', server: `${u.protocol}//${u.hostname}:${u.port}` };
      if (u.username) proxy.username = decodeURIComponent(u.username);
      if (u.password) proxy.password = decodeURIComponent(u.password);
    }
    const ctx = await browser.newContext({
      viewport: { width: 900, height: 600 }, userAgent: ua,
      ...(proxy ? { proxy } : {}),
      ignoreHTTPSErrors: true,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(platform, 'PAGEERROR', e.message));
    page.on('console', (m) => { if (m.type() === 'error') console.log(platform, 'CONSOLE', m.text().slice(0, 200)); });
    // 模拟 Capacitor 原生壳：isNativePlatform()=true，信令基址切线上域名
    await page.addInitScript((plat) => {
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => plat,
      };
      localStorage.setItem('nightmare-intro-off', '1');
    }, platform);
    await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await sleep(1000);
    await page.evaluate(() => cancelAnimationFrame(window.__game.raf));
    return page;
  }

  // iOS 房主建房（线上信令）
  const host = await makeClient(IOS_UA, 'ios');
  await host.locator('input[placeholder="你的昵称"]').fill('iOS房主');
  await clickText(host, '创建房间');
  await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 90000 })
    .catch(async () => {
      console.log('host stuck mp', JSON.stringify(await host.evaluate(() => window.__mp)));
      console.log('host body', (await host.evaluate(() => document.body.innerText)).slice(-600));
      throw new Error('host create timeout');
    });
  const code = await host.evaluate(() => window.__mp.code);
  check('iOS模拟端经线上信令建房', /^\d{6}$/.test(code), `code=${code}`);

  // Android 客人加入
  const guest = await makeClient(ANDROID_UA, 'android');
  await guest.locator('input[placeholder="你的昵称"]').fill('安卓队友');
  await clickText(guest, '加入房间');
  await guest.locator('input[aria-label="6位数字房间码"]').fill(code);
  await clickText(guest, '加入房间');
  await guest.waitForFunction(() => window.__mp && window.__mp.screen === 'lobby', null, { timeout: 90000 });
  await host.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  check('安卓模拟端加入iOS房双端名单2人', true,
    await host.evaluate(() => window.__mp.players.map((p) => p.name).join(',')));

  // 客人准备同步
  await guest.evaluate(() => { const b = document.querySelector('[data-lobby-ready]'); b?.scrollIntoView(); b?.click(); });
  await host.waitForFunction(() => window.__mp.players.some((p) => !p.host && p.ready), null, { timeout: 60000 });
  check('跨端准备状态同步', true);

  // 房主开局，双端进游戏
  await host.evaluate(() => window.__game.loop());
  await guest.evaluate(() => window.__game.loop());
  await clickText(host, '开始游戏');
  await host.waitForFunction(() => window.__mp.inMp === true, null, { timeout: 60000 });
  await guest.waitForFunction(() => window.__mp.inMp === true, null, { timeout: 90000 });
  check('跨端同步开局双端进游戏', true);

  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
