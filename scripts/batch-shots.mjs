// 本批截图：菜单难度/竖屏古堡/正门走入/ICU-A门口/东南梯/分诊标牌/柜内钥匙
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const OUT = process.env.HOME + '/workspace/your_files/nightmare-shots-20261223';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--strictPort', '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4181/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const shot = async (page, name) => {
    await sleep(2500);
    await page.evaluate(() => { if (window.__game) cancelAnimationFrame(window.__game.raf); }).catch(() => {});
    await sleep(300);
    await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 120000 });
    console.log('shot', name);
  };

  // 1) 主菜单难度选择（横屏）
  let page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.goto('http://127.0.0.1:4181/', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1500);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('button')]
      .find((e) => e.textContent.includes('中 · 2只女鬼'));
    el?.scrollIntoView({ block: 'center' });
  });
  await shot(page, 'menu-difficulty');
  await page.close();

  // 2) iPhone 竖屏 390x844 古堡出生（画面可见+横屏提示）
  page = await browser.newPage({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  await page.goto('http://127.0.0.1:4181/?map=castle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 777);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    g.yaw = 0; g.pitch = -0.05;
  });
  await shot(page, 'castle-portrait-390x844');
  // 3) 正门走入后大厅内回望铁栅+立体锁链
  await page.evaluate(() => {
    const g = window.__game;
    g.setMoveInput(0, 0.85);
    for (let i = 0; i < 900; i++) g.movePlayer(1 / 60);
    g.setMoveInput(0, 0);
    g.yaw = Math.PI; g.pitch = 0.12;
    window.__gateZ = g.player.z;
  });
  console.log('gate walk z=', await page.evaluate(() => window.__gateZ));
  await page.evaluate(() => window.__game.loop());
  await shot(page, 'castle-gate-inside');
  await page.close();

  // 4) 横屏医院：ICU-A 门口 / 东南梯 / 分诊标牌
  page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.goto('http://127.0.0.1:4181/?map=hospital', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 777);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
  });
  const place = async (x, y, z, yaw, pitch = 0) => {
    await page.evaluate(() => window.__game.loop());
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.camY = -1; g.vy = 0;
    }, [x, y, z, yaw, pitch]);
  };
  // ICU-A 门在 x20/z-9（2F y=4），站在走廊 z-7.2 朝北看自动门
  await place(20, 4, -7.4, 0, -0.03);
  await shot(page, 'hospital-icu-a-door');
  // 东南梯：2F 东南角平台朝梯井（与 Ma 真机图相近机位）
  await place(29.2, 4, 8.0, -2.35, -0.15);
  await shot(page, 'hospital-se-stair-after');
  // 分诊标牌：1F 大厅朝分诊柜台
  await place(0, 0, 10.4, 0, 0.14);
  await shot(page, 'hospital-triage-sign');
  await page.close();

  // 5) 古堡柜内钥匙（厨房衣柜打开）
  page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.goto('http://127.0.0.1:4181/?map=castle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 777);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const w = g.castle.wardrobes[0];
    g.player.set(w.front.x, w.pos.y, w.front.z);
    g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
    g.pitch = -0.08;
    g.interact();
    for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
  });
  await shot(page, 'castle-cabinet-key-open');
  await page.close();
  await browser.close();
} finally {
  server.kill();
}
console.log('SHOTS DONE');
