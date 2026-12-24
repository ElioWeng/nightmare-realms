// 地图显示女鬼（密码开关，默认关）测试：三图 × 三难度女鬼数 + 密码对错/关闭不用密码
// 密码经环境变量 MAPGHOST_PW 传入（脚本不存明文）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4197;
const PW = process.env.MAPGHOST_PW || '';
const OUT = process.env.HOME + '/workspace/your_files/map-ghost';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const failList = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) { fails++; failList.push(name); }
};
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  // ---- 三图 × 三难度：小地图快照女鬼数/楼层 ----
  for (const map of ['castle', 'hospital', 'school']) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate(() => {
      const g = window.__game;
      const out = {};
      for (const [diff, n] of [['low', 1], ['mid', 2], ['high', 3]]) {
        g.setDifficulty(diff);
        g.start(0, 20261224);
        const d = g.getMinimapData();
        out[diff] = {
          expect: n,
          count: d.ghosts.length,
          floors: d.ghosts.map((x) => x.floor),
          finite: d.ghosts.every((x) => Number.isFinite(x.x) && Number.isFinite(x.z) && Number.isFinite(x.yaw)),
        };
      }
      return out;
    });
    for (const diff of ['low', 'mid', 'high']) {
      const r = res[diff];
      check(`${map} ${diff} 小地图女鬼 ${r.count}/${r.expect}`,
        r.count === r.expect && r.finite, `floors=${r.floors.join(',')}`);
    }
    await page.close();
  }

  // ---- UI：默认关 / 输错不开 / 输对开 / 大地图图例 / 关闭不用密码（学校高难度3只） ----
  {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => { localStorage.setItem('nightmare-intro-off', '1'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await sleep(800);
    await page.evaluate(() => {
      const g = window.__game;
      g.setDifficulty('high');
      g.start(0, 20261224);
      // 女鬼停放：1只同层玩家附近、其余异层，截图能看清实心/半透明+楼层标
      g.ghosts.forEach((gh, i) => {
        gh.waitTimer = 99999;
        if (i === 0) gh.pos.set(g.player.x + 6, g.player.y, g.player.z - 4);
        else gh.pos.set(g.player.x - 8, g.player.y + i * g.floorH, g.player.z + 3);
        gh.yaw = Math.PI / 3;
      });
    });
    await sleep(1000);
    const fpsTxt = await page.locator('[data-fps="1"]').textContent().catch(() => '');
    check('游戏内左上角帧率显示', /\d+ FPS/.test(fpsTxt || ''), (fpsTxt || '').trim());
    await page.screenshot({ path: `${OUT}/minimap-ghost-default-off.png`, timeout: 180000, animations: 'disabled' });
    await page.evaluate(() => { window.__game.pause(); });
    await sleep(400);
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '基础设置' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(400);
    const toggle = page.locator('[data-mapghost-toggle]');
    check('基础设置有地图显示女鬼开关且默认关', (await toggle.getAttribute('aria-checked')) === 'false');
    await page.evaluate(() => document.querySelector('[data-mapghost-toggle]')?.scrollIntoView());
    await page.screenshot({ path: `${OUT}/settings-ghost-toggle.png`, timeout: 180000, animations: 'disabled' });
    await page.evaluate(() => document.querySelector('[data-mapghost-toggle]')?.click());
    await sleep(300);
    check('点开启弹出女鬼密码框', await page.locator('[data-mapghost-pw]').isVisible());
    const title = await page.locator('text=开启「地图显示女鬼」需要密码').isVisible().catch(() => false);
    check('密码框标题为地图显示女鬼', title);
    await page.locator('[data-mapghost-pw]').fill('0000');
    await page.evaluate(() => document.querySelector('[data-mapghost-pw-submit]')?.click());
    await sleep(400);
    const errVisible = await page.locator('text=密码不对').isVisible().catch(() => false);
    check('输错提示且不开启', errVisible && (await toggle.getAttribute('aria-checked')) === 'false');
    await page.locator('[data-mapghost-pw]').fill(PW);
    await page.evaluate(() => document.querySelector('[data-mapghost-pw-submit]')?.click());
    await sleep(400);
    check('输对开启', (await toggle.getAttribute('aria-checked')) === 'true');
    // 钥匙开关不受影响（仍默认关）
    check('帧率开关默认开', (await page.locator('[data-fps-toggle]').getAttribute('aria-checked')) === 'true');
    await page.evaluate(() => document.querySelector('[data-fps-toggle]')?.click());
    await sleep(300);
    check('帧率可关', (await page.locator('[data-fps-toggle]').getAttribute('aria-checked')) === 'false');
    await page.evaluate(() => document.querySelector('[data-fps-toggle]')?.click());
    await sleep(300);
    check('帧率可再开', (await page.locator('[data-fps-toggle]').getAttribute('aria-checked')) === 'true');
    check('钥匙开关仍默认关', (await page.locator('[data-mapkeys-toggle]').getAttribute('aria-checked')) === 'false');
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '完成' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(300);
    await page.evaluate(() => { window.__game.resume?.(); });
    await sleep(700);
    await page.screenshot({ path: `${OUT}/minimap-ghost-on.png`, timeout: 180000, animations: 'disabled' });
    await page.evaluate(() => document.querySelector('[data-minimap="1"]')?.click());
    await sleep(700);
    await page.screenshot({ path: `${OUT}/fullmap-ghost-on.png`, timeout: 180000, animations: 'disabled' });
    const legend = await page.locator('text=女鬼（异层半透明+楼层标）').isVisible().catch(() => false);
    check('开启后大地图图例显示女鬼', legend);
    // 关闭不用密码
    await page.keyboard.press('Escape');
    await sleep(300);
    await page.evaluate(() => { window.__game.pause(); });
    await sleep(300);
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '基础设置' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(300);
    await page.evaluate(() => document.querySelector('[data-mapghost-toggle]')?.click());
    await sleep(300);
    const pwAgain = await page.locator('[data-mapghost-pw]').isVisible().catch(() => false);
    check('关闭不用密码', !pwAgain
      && (await page.locator('[data-mapghost-toggle]').getAttribute('aria-checked')) === 'false');
    // 刷新恢复默认关（本次会话有效）
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await sleep(900);
    const menuFps = await page.locator('[data-fps="1"]').textContent().catch(() => '');
    check('主页左上角帧率显示', /\d+ FPS/.test(menuFps || ''), (menuFps || '').trim());
    await page.screenshot({ path: `${OUT}/menu-fps.png`, timeout: 180000, animations: 'disabled' });
    await page.evaluate(() => { window.__game.start(0, 1); window.__game.pause(); });
    await sleep(400);
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '基础设置' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(400);
    check('刷新后恢复默认关',
      (await page.locator('[data-mapghost-toggle]').getAttribute('aria-checked')) === 'false');
    await page.close();
  }

  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL: ${failList.join('; ')}` : '\nALL PASS');
process.exit(fails ? 1 : 0);
