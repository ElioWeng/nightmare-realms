// 通关动画测试：三图触发/镜头穿出口/回望消散/跳过/结算按钮 + 关键帧截图
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4202;
const OUT = process.env.HOME + '/workspace/your_files/win-cine';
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
  for (const map of ['castle', 'hospital', 'school']) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    // 集齐钥匙站出口前触发
    const trig = await page.evaluate(() => {
      const g = window.__game;
      g.start(0, 31337);
      g.keysCollected = 10;
      const door = g.castle.doorPos;
      g.player.set(door.x, 0, door.z - 2.2);
      g.yaw = Math.PI;
      const ok = g.tryDoor();
      return { ok, phase: g.phase, doorZ: door.z };
    });
    check(`${map} 通关触发进动画`, trig.ok && trig.phase === 'wincine', JSON.stringify(trig));
    await sleep(1600);
    await page.screenshot({ path: `${OUT}/${map}-cine-push.png`, timeout: 120000 });
    // 快进到回望段（直接推进动画时钟）
    await page.evaluate(() => { window.__game.winCineT = 3.6; });
    await sleep(900);
    const mid = await page.evaluate(() => {
      const g = window.__game;
      return { phase: g.phase, z: g.player.z, yaw: g.yaw };
    });
    check(`${map} 镜头穿过出口`, mid.z > trig.doorZ + 4, `z=${mid.z.toFixed(1)} doorZ=${trig.doorZ}`);
    await page.screenshot({ path: `${OUT}/${map}-cine-lookback.png`, timeout: 120000 });
    // 等动画自然结束到结算
    await page.evaluate(() => { window.__game.winCineT = 5.19; });
    await sleep(1200);
    const settled = await page.evaluate(() => window.__game.phase);
    check(`${map} 动画结束进结算`, settled === 'win', settled);
    const cardText = await page.evaluate(() => document.body.textContent);
    check(`${map} 结算卡含用时/地图/难度/笔记`,
      cardText.includes('用时') && cardText.includes('难度') && cardText.includes('/8'));
    await page.screenshot({ path: `${OUT}/${map}-settle.png`, timeout: 120000 });
    // 再来一局按钮
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '再来一局' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(1500);
    const restarted = await page.evaluate(() => window.__game.phase);
    check(`${map} 再来一局`, restarted === 'playing', restarted);
    // 再次通关后点击跳过
    await page.evaluate(() => {
      const g = window.__game;
      g.keysCollected = 10;
      const door = g.castle.doorPos;
      g.player.set(door.x, 0, door.z - 2.2);
      g.tryDoor();
    });
    await sleep(600);
    const skipVisible = await page.locator('[data-wincine-skip]').isVisible().catch(() => false);
    check(`${map} 跳过按钮可见`, skipVisible);
    await page.evaluate(() => document.querySelector('[data-wincine-skip]')?.click());
    await sleep(600);
    const skipped = await page.evaluate(() => window.__game.phase);
    check(`${map} 点击跳过到结算`, skipped === 'win', skipped);
    // 退出主菜单按钮
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '退出到主菜单' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(1200);
    const menu = await page.evaluate(() => window.__game.phase);
    check(`${map} 退出主菜单`, menu === 'menu', menu);
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAIL: ${failList.join('; ')}`);
process.exit(fails ? 1 : 0);
