// 三图全流程通关：学校11步 / 古堡仪式净化 / 医院电力撤离
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4221, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/three-quest';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
async function enterCode(page, code) {
  for (const ch of code) {
    await page.evaluate((c) => {
      const el = [...document.querySelectorAll('button')]
        .find((e) => e.getAttribute('aria-label') === `密码键 ${c}`);
      el?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    }, ch);
    await sleep(120);
  }
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('button')]
      .find((e) => e.getAttribute('aria-label') === '确认密码');
    el?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  await sleep(400);
}
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));

  // ===== 学校 11 步 =====
  const s1 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    g.setDifficulty('low'); g.start(0, 20251225);
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    park();
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0; park();
    };
    out.ghostInactive1F = !g.ghostActive();
    at('dutyRecord'); g.interact(); out.s1 = g.puzzle.duty; g.interact();
    at('uvLamp'); g.interact(); out.s2 = g.puzzle.uv;
    at('diary'); g.interact(); g.interact();
    g.toggleUv(); at('uvWall', 1.0); g.interact();
    out.codes = { ...g.codes };
    at('fuseBox', 1.4); g.interact(); out.padFuse = g.puzzlePad;
    return out;
  });
  check('学校1-2 记录+UV+合闸前无怪', s1.s1 && s1.s2 && s1.ghostInactive1F);
  await enterCode(page, s1.codes.fuse);
  const s2 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0; park();
    };
    out.s3 = g.puzzle.fuse;
    at('powerPanel'); g.interact();
    out.s4 = g.puzzle.power && g.ghostActive() && !g.doorLocked(pz.stairDoorIds[0].id)
      && g.doorLocked(pz.stairDoorIds[6].id); // 2F开 3F锁
    park();
    at('medicalRecord'); g.interact(); out.s5 = g.puzzle.medical; g.interact();
    at('safe', 1.6); g.interact(); out.padSafe = g.puzzlePad;
    return out;
  });
  check('学校3-5 保险丝+合闸女鬼激活+病历', s2.s3 && s2.s4 && s2.s5);
  await enterCode(page, s1.codes.date);
  const s3 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0; park();
    };
    out.s6 = g.puzzle.safe204 && !g.doorLocked(pz.doorIdByCode['305'])
      && !g.doorLocked(pz.stairDoorIds[6].id) && g.doorLocked(pz.stairDoorIds[9].id);
    g.interact(); // 收校报
    if (!g.uvOn) g.toggleUv();
    at('chemCabinet', 1.4); g.interact(); out.chemSeen = g.puzzle.chemSeen;
    at('chemCabinet', 1.4); g.interact(); out.padChem = g.puzzlePad;
    return out;
  });
  check('学校6 门禁卡+校报 3F/305解锁', s3.s6 && s3.chemSeen);
  await enterCode(page, s1.codes.chem);
  const s4 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0; park();
    };
    out.chemOpen = g.puzzle.chemOpen;
    at('chemCabinet', 1.4); g.interact(); // 柜门开后拾取撬棍+4F钥匙(两步流)
    out.s7 = g.puzzle.chem && !g.doorLocked(pz.stairDoorIds[9].id) && g.doorLocked(pz.doorIdByCode['402']);
    at('pry402', 1.0); g.interact(); park();
    out.pry = g.puzzle.pry && !g.doorLocked(pz.doorIdByCode['402']);
    at('broadcastLog'); g.interact(); out.s8 = g.puzzle.broadcast; g.interact();
    out.stair5 = !g.doorLocked(pz.stairDoorIds[12].id);
    at('lock501', 1.0); g.interact(); out.pad501 = g.puzzlePad;
    return out;
  });
  console.log('s4',JSON.stringify(s4)); check('学校7-8 危化品柜+撬402+录音日志', s4.chemOpen && s4.s7 && s4.pry && s4.s8 && s4.stair5);
  await enterCode(page, s1.codes.lock5);
  const s5 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const pz = g.castle.puzzle;
    const at = (id, dz = 1.2) => {
      const pt = pz.points.find((p) => p.id === id);
      g.player.set(pt.pos.x, Math.floor(pt.pos.y / 4) * 4, pt.pos.z + dz);
      g.grounded = true; g.vy = 0; park();
    };
    out.principal = g.puzzle.principal && !g.doorLocked(pz.doorIdByCode['501']);
    // 501真机bug回归:解锁后挂锁消失+门自动开+交互归还房门(可关可再开)+真实物理走进501
    const d501 = g.castle.roomDoors[pz.doorIdByCode['501']];
    out.lock501Gone = d501.lockMesh && d501.lockMesh.visible === false;
    at('lock501', 1.0); g.yaw = 0;
    for (let i = 0; i < 40; i++) g.updateRoomDoorAnim(1 / 60);
    out.door501AutoOpen = g.roomDoorOpen(d501.id);
    g.interact(); // 关门(证明已解锁点不再抢交互)
    out.door501ToggleClose = g.roomDoorState.get(d501.id)?.open === false;
    g.interact(); // 再开
    for (let i = 0; i < 40; i++) g.updateRoomDoorAnim(1 / 60);
    g.setMoveInput(0, 1);
    for (let i = 0; i < 240 && g.player.z > -13; i++) { g.movePlayer(1 / 60); park(); }
    g.setMoveInput(0, 0);
    out.walkedInto501 = g.player.z <= -13;
    at('secret501', 1.4); g.interact(); out.s9 = g.puzzle.tape; g.interact(); park();
    // 10 侧门真实物理穿出
    g.player.set(-21.5, 0, 13.5); g.yaw = Math.PI; park();
    g.puzzleInteract('sideDoor'); park();
    out.s10 = g.puzzle.sideOpen;
    g.setMoveInput(0, 1);
    for (let i = 0; i < 300 && g.player.z < 19; i++) { g.movePlayer(1 / 60); park(); }
    g.setMoveInput(0, 0);
    out.inPlayground = g.player.z >= 19;
    // 11 中央铁门
    g.player.set(0, 0, 53.5); g.yaw = Math.PI; park();
    g.interact(); out.padGate = g.puzzlePad;
    return out;
  });
  console.log('s5',JSON.stringify(s5)); check('学校9-10 501挂锁消失/开门走进/暗格+侧门操场', s5.principal && s5.lock501Gone && s5.door501AutoOpen && s5.door501ToggleClose && s5.walkedInto501 && s5.s9 && s5.s10 && s5.inPlayground, `pad=${s5.padGate}`);
  await enterCode(page, s1.codes.truth);
  const s6 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    out.gateCodeOk = g.puzzle.gateCodeOk;
    g.player.set(0, 0, 54.2); g.grounded = true; g.yaw = Math.PI; park();
    g.setReviveHold(true);
    for (let i = 0; i < 300 && !g.puzzle.gateOpen; i++) { g.updatePuzzle(1 / 60); park(); }
    g.setReviveHold(false);
    out.gateOpen = g.puzzle.gateOpen;
    g.setMoveInput(0, 1);
    for (let i = 0; i < 240 && g.player.z < 57.5; i++) { g.movePlayer(1 / 60); g.updatePuzzle(1 / 60); park(); }
    g.setMoveInput(0, 0);
    out.phase = g.getDebugState().phase; out.z = +g.player.z.toFixed(1);
    return out;
  });
  check('学校11 真相密码+长按+冲出通关', s6.gateCodeOk && s6.gateOpen
    && (s6.phase === 'wincine' || s6.phase === 'win'), `${s6.phase} z=${s6.z}`);
  await page.screenshot({ path: `${OUT}/school-win.png` }).catch(() => {});

  // ===== 古堡仪式 =====
  await page.goto(`${BASE}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const c1 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    g.setDifficulty('low'); g.start(0, 424242);
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    park();
    out.inactive = !g.ghostActive();
    const pts = g.questPoints();
    const at = (id) => {
      const pt = pts.find((p) => p.id === id);
      g.player.set(pt.x, pt.y > 3 ? 5.4 : 0, pt.z + 1.2);
      g.grounded = true; g.vy = 0; park();
    };
    at('stele'); g.interact(); out.stele = g.castleQ.stele; g.interact();
    at('lighter'); g.interact(); out.lighter = g.castleQ.lighter;
    // 逐件搬运净化（含假物警报验证）：6 件全试，真 4 件净化
    out.fakeAlarmed = false;
    for (let i = 0; i < 6 && g.castleQ.purified.length < 4; i++) {
      at(`relic${i}`); g.interact(); park();
      if (g.castleQ.carrying < 0) continue;
      if (i === 0) out.awake = g.castleQ.awake && g.ghostActive();
      g.player.set(0, 0, -6.2); park();
      g.setReviveHold(true);
      for (let t = 0; t < 240 && g.castleQ.carrying >= 0; t++) { g.updateQuest(1 / 60); park(); }
      g.setReviveHold(false);
      if (g.alarmT > 0) out.fakeAlarmed = true;
      park();
    }
    out.purified = g.castleQ.purified.length;
    // 外庭铁门长按
    g.player.set(0, 0, 21.5); park();
    g.setReviveHold(true);
    for (let t = 0; t < 300 && !g.castleQ.gateOpen; t++) { g.updateQuest(1 / 60); park(); }
    g.setReviveHold(false);
    out.gateOpen = g.castleQ.gateOpen;
    out.phase = g.getDebugState().phase;
    return out;
  });
  console.log('castle', JSON.stringify(c1));
  check('古堡 石碑+打火机+苏醒', c1.inactive && c1.stele && c1.lighter && c1.awake);
  check('古堡 4真净化+铁门通关', c1.purified === 4 && c1.gateOpen
    && (c1.phase === 'wincine' || c1.phase === 'win'), `purified=${c1.purified} fakeAlarm=${c1.fakeAlarmed}`);
  await page.screenshot({ path: `${OUT}/castle-altar.png` }).catch(() => {});

  // ===== 医院撤离 =====
  await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const h1 = await page.evaluate(async () => {
    const g = window.__game; const out = {};
    g.setDifficulty('low'); g.start(0, 13579);
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    park();
    out.inactive = !g.ghostActive();
    const pts = g.questPoints();
    const at = (id) => {
      const pt = pts.find((p) => p.id === id);
      g.player.set(pt.x, pt.y > 3 ? 4 : 0, pt.z + 1.2);
      g.grounded = true; g.vy = 0; park();
    };
    at('guide'); g.interact(); out.guide = g.hospQ.guide; g.interact();
    at('toolbox'); g.interact(); out.toolbox = g.hospQ.toolbox;
    at('battery'); g.interact(); out.battery = g.hospQ.battery;
    at('generator'); g.interact(); park();
    out.power = g.hospQ.power && g.ghostActive();
    at('badge'); g.interact(); out.badge = g.hospQ.badge;
    at('chip'); g.interact(); park(); out.chip = g.hospQ.chip;
    at('console'); g.interact(); park(); out.console = g.hospQ.console_;
    g.player.set(20, 0, 11.2); park();
    g.setReviveHold(true);
    for (let t = 0; t < 300 && !g.hospQ.gateOpen; t++) { g.updateQuest(1 / 60); park(); }
    g.setReviveHold(false);
    out.gateOpen = g.hospQ.gateOpen;
    out.phase = g.getDebugState().phase;
    return out;
  });
  console.log('hospital', JSON.stringify(h1));
  check('医院 指引→工具箱→电池→发电苏醒', h1.inactive && h1.guide && h1.toolbox && h1.battery && h1.power);
  check('医院 工牌→芯片→控制台→卷帘门通关', h1.badge && h1.chip && h1.console && h1.gateOpen
    && (h1.phase === 'wincine' || h1.phase === 'win'));
  await page.screenshot({ path: `${OUT}/hospital-gate.png` }).catch(() => {});
  await browser.close();
} finally { server.kill(); }
console.log(fails ? `FAILURES=${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
