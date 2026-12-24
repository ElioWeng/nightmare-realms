// 双出口测试：三图单人分支路线(7把合闸打断续传/警报/侧门)+主线(10把正门)
// + HUD 状态机 + 联机分批不同侧门逃生同步结算
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4203;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/dual-exit';
mkdirSync(OUT, { recursive: true });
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
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

  for (const map of ['school', 'castle', 'hospital']) {
    await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));
    const r = await page.evaluate(() => {
      const g = window.__game;
      const out = {};
      g.setDifficulty('low'); g.start(0, 4242);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      out.guideBefore = g.getDebugState().exitGuide;
      // 拿 7 把
      for (let i = 0; i < 7; i++) g.applyPickup('key', i, true);
      out.keys = g.getDebugState().keys;
      out.guide7 = g.getDebugState().exitGuide;
      // 到合闸点长按 3 秒 -> 松手 -> 进度保留
      const sp = g.castle.switchPoints[0];
      g.player.set(sp.pos.x, sp.pos.y, sp.pos.z + 1.2);
      g.grounded = true; g.vy = 0;
      g.setReviveHold(true);
      for (let i = 0; i < 180; i++) g.updateSwitch(1 / 60);
      out.progressMid = +g.getDebugState().switchProgress.toFixed(2);
      g.setReviveHold(false);
      for (let i = 0; i < 120; i++) g.updateSwitch(1 / 60);
      out.progressKept = +g.getDebugState().switchProgress.toFixed(2);
      // 续传到完成
      g.setReviveHold(true);
      for (let i = 0; i < 240 && !g.getDebugState().switchUnlocked; i++) g.updateSwitch(1 / 60);
      g.setReviveHold(false);
      const d = g.getDebugState();
      out.unlocked = d.switchUnlocked; out.alarm = d.alarm; out.guideSide = d.exitGuide;
      out.ghostAlert = d.monsterAlert;
      // 去最近侧门交互逃生
      const se = g.castle.sideExits[0];
      g.player.set(se.pos.x, se.pos.y, se.pos.z);
      // 站到门前 1m（朝室内方向偏移，避免与墙重叠判定不到）
      g.player.x += se.pos.x > 15 ? -1 : se.pos.x < -15 ? 1 : 0;
      g.player.z += se.pos.z > 10 ? -1 : 0;
      g.grounded = true;
      g.interact();
      const d2 = g.getDebugState();
      out.phase = d2.phase; out.escapedExit = d2.escapedExit;
      return out;
    });
    console.log(map, JSON.stringify(r));
    check(`${map} <7把无出口指示`, r.guideBefore === null);
    check(`${map} >=7指示合闸点`, !!r.guide7 && r.guide7.label.includes('合闸'));
    check(`${map} 合闸打断保留进度`, r.progressMid > 0.4 && r.progressKept === r.progressMid,
      `${r.progressMid}->${r.progressKept}`);
    check(`${map} 合闸解锁+警报+引怪`, r.unlocked && r.alarm && r.ghostAlert >= 0.8);
    check(`${map} 合闸后指示侧门`, !!r.guideSide && !r.guideSide.label.includes('合闸'));
    check(`${map} 侧门逃生通关`, (r.phase === 'wincine' || r.phase === 'win') && !!r.escapedExit, r.escapedExit);
    await sleep(800);
    await page.screenshot({ timeout: 120000, path: `${OUT}/${map}-side-escape.png` }).catch(() => {});

    // 主线：10 把正门
    const r2 = await page.evaluate(() => {
      const g = window.__game;
      g.start(0, 5151);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      for (let i = 0; i < 10; i++) g.applyPickup('key', i, true);
      const guide = g.getDebugState().exitGuide;
      const door = g.castle.doorPos;
      g.player.set(door.x, 0, door.z - 1.2);
      g.grounded = true;
      g.interact();
      const d = g.getDebugState();
      return { guide, phase: d.phase, escapedExit: d.escapedExit };
    });
    check(`${map} 10把指示出口`, !!r2.guide, JSON.stringify(r2.guide));
    check(`${map} 主线正门通关`, (r2.phase === 'wincine' || r2.phase === 'win') && !!r2.escapedExit, r2.escapedExit);
  }

  // ---------- 联机分批：学校房主西侧门 / 客人东侧门 ----------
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
  await host.evaluate(() => cancelAnimationFrame(window.__game.raf));
  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await guest.goto(`${BASE}/?transport=broadcast&room=${code}&map=school`, { waitUntil: 'load' });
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
    if (i === 59) throw new Error('客人开局超时');
    await sleep(2000);
  }
  await host.evaluate(() => window.__game.loop());
  await guest.evaluate(() => window.__game.loop());
  await sleep(2000);
  // 房主拿 7 把（applyPickup 本地；客人 keys 靠 picked 广播——这里直接双端补齐模拟共享进度）
  await host.evaluate(() => {
    const g = window.__game;
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    for (let i = 0; i < 7; i++) g.applyPickup('key', i, true);
    const sp = g.castle.switchPoints[0];
    g.player.set(sp.pos.x, sp.pos.y, sp.pos.z + 1.2);
    g.grounded = true;
    g.setReviveHold(true);
    for (let i = 0; i < 400 && !g.getDebugState().switchUnlocked; i++) g.updateSwitch(1 / 60);
    g.setReviveHold(false);
  });
  await sleep(4000);
  const guestUnlocked = await guest.evaluate(() => window.__game.getDebugState().switchUnlocked);
  check('联机合闸解锁同步客人', guestUnlocked === true);
  // 客人先从东侧门逃
  await guest.evaluate(() => {
    const g = window.__game;
    for (let i = 0; i < 7; i++) g.applyPickup('key', i, true);
    const se = g.castle.sideExits[1];
    g.player.set(se.pos.x, se.pos.y, se.pos.z - 1);
    g.grounded = true;
    g.interact();
  });
  await sleep(4000);
  const hostList1 = await host.evaluate(() => window.__game.getDebugState().escapedList);
  const hostPhase1 = await host.evaluate(() => window.__game.getDebugState().phase);
  check('联机客人先逃房主记录', hostList1.length === 1 && hostPhase1 === 'playing', JSON.stringify(hostList1));
  // 房主从西侧门逃 -> 全逃结算
  await host.evaluate(() => {
    const g = window.__game;
    const se = g.castle.sideExits[0];
    g.player.set(se.pos.x, se.pos.y, se.pos.z - 1);
    g.grounded = true;
    g.interact();
  });
  await sleep(5000);
  const hostEnd = await host.evaluate(() => window.__game.getDebugState());
  const guestEnd = await guest.evaluate(() => window.__game.getDebugState());
  check('联机分批全逃结算', (hostEnd.phase === 'wincine' || hostEnd.phase === 'win')
    && hostEnd.escapedList.length === 2, JSON.stringify(hostEnd.escapedList));
  check('联机客人收到结算', guestEnd.phase === 'wincine' || guestEnd.phase === 'win', guestEnd.phase);
  await host.screenshot({ timeout: 120000, path: `${OUT}/mp-settle.png` }).catch(() => {});

  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `FAILURES ${fails}`);
process.exit(fails ? 1 : 0);
