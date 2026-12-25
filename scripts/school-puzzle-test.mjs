// 学校 5 节点解谜测试：单人全流程通关（真实交互+密码盘UI+真实物理穿侧门/铁门）
// + 锁门递进 + 双页联机线索/解锁同步
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4217;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/school-puzzle';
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

  // ---------- 单人全流程 ----------
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));

  const solo = await page.evaluate(async () => {
    const g = window.__game;
    const out = {};
    g.setDifficulty('low'); g.start(0, 20251225);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pz = g.castle.puzzle;
    const at = (id, dx = 0, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x + dx, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0;
    };
    out.lockedInit = g.getDebugState().lockedDoors.length;
    out.door101Locked = g.doorLocked(pz.doorIdByCode['101']);
    out.door108Open = !g.doorLocked(pz.doorIdByCode['108']);
    out.stairLocked = g.doorLocked(pz.stairDoorIds[0].id);
    // 节点1 值班记录 -> 101 解锁
    at('dutyRecord'); g.interact();
    out.duty = g.getDebugState().puzzle.duty;
    out.door101After = !g.doorLocked(pz.doorIdByCode['101']);
    g.interact(); // 收起线索
    // UV 灯 -> 102 解锁
    at('uvLamp'); g.interact();
    out.uv = g.getDebugState().puzzle.uv;
    out.door102After = !g.doorLocked(pz.doorIdByCode['102']);
    // 日记 + UV 照墙
    at('diary'); g.interact(); g.interact();
    out.diary = g.getDebugState().puzzle.diary;
    g.toggleUv();
    at('uvWall', 0, 1.0); g.interact();
    out.uvSeen = g.getDebugState().puzzle.uvSeen;
    out.codes = g.getDebugState().puzzleCodes;
    // 铁皮箱密码盘（UI 在外层点）
    at('fuseBox', 0, 1.4); g.interact();
    out.padFuse = true; // DOM 断言在外层等 React 渲染后查
    return out;
  });
  console.log('solo1', JSON.stringify(solo));
  check('初始锁门(101锁/108开/楼梯锁)', solo.door101Locked && solo.door108Open && solo.stairLocked,
    `locked=${solo.lockedInit}`);
  check('节点1 值班记录解锁101', solo.duty && solo.door101After);
  check('UV灯解锁102', solo.uv && solo.door102After);
  check('日记+UV照墙', solo.diary && solo.uvSeen);
  await sleep(600);
  check('铁皮箱密码盘弹出', await page.evaluate(() => !!document.querySelector('[data-puzzle-pad="fuse"]')));
  await page.screenshot({ path: `${OUT}/uv-wall.png` }).catch(() => {});

  // 密码盘 UI 输错再输对
  const enterCode = async (pg, code) => {
    for (const ch of code) {
      await pg.evaluate((c) => {
        document.querySelector(`[aria-label="密码键 ${c}"]`)
          ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }, ch);
      await sleep(120);
    }
    await pg.evaluate(() => {
      document.querySelector('[aria-label="确认密码"]')
        ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    await sleep(400);
  };
  await enterCode(page, '0000' === solo.codes.fuse ? '1111' : '0000');
  let st = await page.evaluate(() => window.__game.getDebugState().puzzle);
  check('铁皮箱错密码不开', !st.fuse);
  await page.evaluate(() => {
    const g = window.__game;
    const pt = g.castle.puzzle.points.find((p) => p.id === 'fuseBox');
    g.player.set(pt.pos.x, 0, pt.pos.z + 1.4); g.grounded = true;
    g.interact();
  });
  await sleep(300);
  await enterCode(page, solo.codes.fuse);
  st = await page.evaluate(() => window.__game.getDebugState().puzzle);
  check('节点2 铁皮箱开拿保险丝', st.fuse === true);

  const solo2 = await page.evaluate(async () => {
    const g = window.__game;
    const out = {};
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0;
    };
    out.door104After = !g.doorLocked(pz.doorIdByCode['104']);
    at('powerPanel', 1.6); g.interact();
    out.power = g.getDebugState().puzzle.power;
    out.alarm = g.getDebugState().alarm;
    out.stairAfter = !g.doorLocked(pz.stairDoorIds[0].id);
    out.door204After = !g.doorLocked(pz.doorIdByCode['204']);
    out.door301Locked = g.doorLocked(pz.doorIdByCode['301']);
    at('medicalRecord'); g.interact(); g.interact();
    out.medical = g.getDebugState().puzzle.medical;
    at('safe', 1.6); g.interact();
    out.padSafe = true;
    return out;
  });
  console.log('solo2', JSON.stringify(solo2));
  check('节点3 合闸+警报+2F解锁+3F仍锁',
    solo2.door104After && solo2.power && solo2.alarm && solo2.stairAfter
    && solo2.door204After && solo2.door301Locked);
  await sleep(600);
  check('节点4 病历单+保险箱密码盘', solo2.medical
    && await page.evaluate(() => !!document.querySelector('[data-puzzle-pad="safe"]')));
  await page.screenshot({ path: `${OUT}/power-panel.png` }).catch(() => {});
  await enterCode(page, solo.codes.date);
  st = await page.evaluate(() => window.__game.getDebugState().puzzle);
  check('节点4 保险箱开拿录音带+解锁卡', st.tape === true);
  await page.evaluate(() => window.__game.interact()); // 收起录音摘要

  // 线索本 UI
  await page.evaluate(() => {
    document.querySelector('[data-journal-btn="1"]')
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  await sleep(500);
  const journalText = await page.evaluate(() =>
    document.querySelector('[data-journal="1"]')?.textContent ?? '');
  check('线索本收录全部线索', journalText.includes('值班记录') && journalText.includes('真相录音带'),
    journalText.slice(0, 60));
  await page.screenshot({ path: `${OUT}/journal.png` }).catch(() => {});
  await clickText(page, '合上');

  // 节点5：侧门 -> 真实物理走进操场 -> 中央铁门密码 -> 长按 -> 冲出
  const solo3 = await page.evaluate(async () => {
    const g = window.__game;
    const out = {};
    // 东翼侧门前交互推开
    g.player.set(21.5, 0, 13.4); g.grounded = true; g.vy = 0; g.yaw = Math.PI;
    g.interact();
    out.sideOpen = g.getDebugState().puzzle.sideOpen;
    out.alarm = g.getDebugState().alarm;
    // 真实物理向南走穿侧门进操场（joyInput 前推 + movePlayer 子步）
    g.yaw = Math.PI; // 朝南
    g.setMoveInput(0, 1);
    for (let i = 0; i < 300 && g.player.z < 19; i++) g.movePlayer(1 / 60);
    g.setMoveInput(0, 0);
    out.inPlayground = g.player.z > 16;
    out.playerZ = +g.player.z.toFixed(1);
    // 到中央铁门前开密码盘
    g.player.set(0, 0, 53.6); g.grounded = true;
    g.interact();
    out.padGate = true;
    return out;
  });
  console.log('solo3', JSON.stringify(solo3));
  check('节点5 推侧门警报+狂暴', solo3.sideOpen && solo3.alarm);
  check('真实物理穿侧门进操场', solo3.inPlayground, `z=${solo3.playerZ}`);
  await sleep(600);
  check('中央铁门密码盘', await page.evaluate(() => !!document.querySelector('[data-puzzle-pad="gate"]')));
  await enterCode(page, solo.codes.truth);
  const solo4 = await page.evaluate(async () => {
    const g = window.__game;
    const out = {};
    out.gateCodeOk = g.getDebugState().puzzle.gateCodeOk;
    g.player.set(0, 0, 54.2); g.grounded = true; g.yaw = Math.PI;
    g.setReviveHold(true);
    for (let i = 0; i < 300 && !g.getDebugState().puzzle.gateOpen; i++) g.updatePuzzle(1 / 60);
    g.setReviveHold(false);
    out.gateOpen = g.getDebugState().puzzle.gateOpen;
    out.gateProgress = g.getDebugState().puzzle.gateProgress;
    // 真实物理冲出铁门
    g.yaw = Math.PI;
    g.setMoveInput(0, 1);
    for (let i = 0; i < 240 && g.player.z < 57.5; i++) { g.movePlayer(1 / 60); g.updatePuzzle(1 / 60); }
    g.setMoveInput(0, 0);
    const d = g.getDebugState();
    out.phase = d.phase; out.escapedExit = d.escapedExit; out.playerZ = +g.player.z.toFixed(1);
    return out;
  });
  console.log('solo4', JSON.stringify(solo4));
  check('真相密码+长按开铁门', solo4.gateCodeOk && solo4.gateOpen && solo4.gateProgress === 1);
  check('冲出铁门通关动画', (solo4.phase === 'wincine' || solo4.phase === 'win')
    && solo4.escapedExit === '操场中央铁门', `${solo4.phase} z=${solo4.playerZ}`);
  await page.screenshot({ path: `${OUT}/playground-gate.png` }).catch(() => {});
  await page.close();

  // ---------- 双页联机同步 ----------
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
  // 客人读值班记录 -> 房主判定 -> 双端同步 + 客人线索本可见
  await guest.evaluate(() => {
    const g = window.__game;
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pt = g.castle.puzzle.points.find((p) => p.id === 'dutyRecord');
    g.player.set(pt.pos.x, 0, pt.pos.z + 1.2); g.grounded = true;
    g.interact();
  });
  await sleep(4000);
  const hostDuty = await host.evaluate(() => window.__game.getDebugState().puzzle.duty);
  const guestDuty = await guest.evaluate(() => window.__game.getDebugState().puzzle.duty);
  const guest101 = await guest.evaluate(() =>
    !window.__game.doorLocked(window.__game.castle.puzzle.doorIdByCode['101']));
  check('联机客人线索同步房主+解锁双端', hostDuty && guestDuty && guest101,
    `host=${hostDuty} guest=${guestDuty}`);
  // 房主推进到合闸 -> 客人同步 power/2F 解锁
  await host.evaluate(() => {
    const g = window.__game;
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    g.puzzleAction('uvLamp', undefined, true);
    g.puzzleAction('code:fuse', g.getDebugState().puzzleCodes.fuse, true);
    g.puzzleAction('powerPanel', undefined, true);
  });
  await sleep(4000);
  const guestPower = await guest.evaluate(() => ({
    power: window.__game.getDebugState().puzzle.power,
    stair: !window.__game.doorLocked(window.__game.castle.puzzle.stairDoorIds[0].id),
    journal: document.body.textContent.includes('线索'),
  }));
  check('联机合闸解锁同步客人', guestPower.power && guestPower.stair, JSON.stringify(guestPower));

  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'ALL PASS' : `FAILURES ${fails}`);
process.exit(fails ? 1 : 0);
