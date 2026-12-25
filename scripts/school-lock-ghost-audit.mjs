// 学校锁门一致性逐门审计 + 女鬼不穿锁门 + 挂锁/门外截图
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4219, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/school-lock-fix';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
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

  const audit = await page.evaluate(async () => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 20251225);
    const pz = g.castle.puzzle;
    const stages = [
      ['初始', {}],
      ['读记录后', { duty: true }],
      ['拿UV后', { duty: true, uv: true }],
      ['拿保险丝后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true }],
      ['合闸后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true }],
      ['拿卡后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true }],
      ['拿撬棍后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true }],
      ['撬402后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true }],
      ['录音后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true, broadcast: true }],
      ['501解锁后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true, broadcast: true, principal: true }],
      ['拿暗格后', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true, broadcast: true, principal: true, tape: true }],
    ];
    const out = { total: g.castle.roomDoors.length, stages: [], spawnRoom: g.getDebugState().ghostSpawns };
    for (const [name, flags] of stages) {
      g.applyPuzzleSync({ ...g.puzzle, ...flags, sideOpen: false, gateOpen: false });
      let locked = 0, badVisual = 0, badOpen = 0, badUnlocked = 0;
      for (const d of g.castle.roomDoors) {
        const isLocked = g.doorLocked(d.id);
        if (isLocked) locked++;
        if (!!d.lockMesh?.visible !== isLocked) badVisual++;
        // 尝试开门：锁门必须开不了，无关/解锁门必须能开能关
        g.applyRoomDoorState(d.id, true);
        const opened = g.roomDoorState.get(d.id)?.open === true;
        if (isLocked && opened) badOpen++;
        if (!isLocked && !opened) badUnlocked++;
        g.applyRoomDoorState(d.id, false);
      }
      out.stages.push({ name, locked, badVisual, badOpen, badUnlocked });
    }
    // 初始锁门清单（房号）
    g.applyPuzzleSync({ ...g.puzzle, duty: false, uv: false, diary: false, uvSeen: false, fuse: false, power: false, medical: false, safe204: false, chemSeen: false, chemOpen: false, chem: false, pry: false, broadcast: false, principal: false, tape: false, sideOpen: false, gateCodeOk: false, gateOpen: false, gateProgress: 0 });
    out.lockedCodesInit = Object.entries(pz.doorIdByCode)
      .filter(([, id]) => g.doorLocked(id)).map(([c]) => c);
    out.lockedStairInit = pz.stairDoorIds.filter((sd) => g.doorLocked(sd.id)).length;
    return out;
  });
  console.log('audit', JSON.stringify(audit));
  check('逐门审计总数', audit.total >= 64, `total=${audit.total}`);
  for (const s of audit.stages) {
    check(`阶段[${s.name}] 挂锁视觉=锁状态`, s.badVisual === 0, `locked=${s.locked}`);
    check(`阶段[${s.name}] 锁门开不了`, s.badOpen === 0);
    check(`阶段[${s.name}] 可开门无挂锁且能开`, s.badUnlocked === 0);
  }
  check('初始只锁推进房', JSON.stringify(audit.lockedCodesInit) === JSON.stringify(['101', '102', '104', '204', '207', '305', '402', '501']),
    audit.lockedCodesInit.join(','));
  console.log('初始锁楼梯门', audit.lockedStairInit, '女鬼出生', audit.spawnRoom);

  // 女鬼追击锁门内玩家：不得穿门/卡门框
  const ghostTest = await page.evaluate(async () => {
    const g = window.__game;
    g.start(0, 777);
    g.applyPuzzleSync({ ...g.puzzle, power: true }); // 女鬼激活但102仍锁
    const pz = g.castle.puzzle;
    const d102 = g.castle.roomDoors[pz.doorIdByCode['102']];
    // 玩家躲进 102（门锁着），女鬼放走廊正对门口追击
    g.player.set(d102.x - d102.nx * 2.5, 0, d102.z - d102.nz * 2.5);
    const gh = g.ghosts[0];
    gh.pos.set(d102.x + d102.nx * 4, 0, d102.z + d102.nz * 4);
    gh.state = 'chase'; gh.alert = 1;
    gh.lastKnown.copy(g.player);
    let minSide = Infinity, crossed = false, minDistDoor = Infinity;
    for (let i = 0; i < 900; i++) {
      g.sprinting = true; g.noiseTier = 3;
      g.updateGhost(gh, 1 / 60);
      const side = (gh.pos.x - d102.x) * d102.nx + (gh.pos.z - d102.z) * d102.nz;
      minSide = Math.min(minSide, side);
      if (side < -0.05) crossed = true;
      minDistDoor = Math.min(minDistDoor, Math.hypot(gh.pos.x - d102.x, gh.pos.z - d102.z));
      if (g.getDebugState().phase !== 'playing') break;
    }
    return { crossed, minSide: +minSide.toFixed(2), minDistDoor: +minDistDoor.toFixed(2),
      ghost: [gh.pos.x.toFixed(1), gh.pos.z.toFixed(1)], door: [d102.x, d102.z],
      phase: g.getDebugState().phase };
  });
  console.log('ghost', JSON.stringify(ghostTest));
  check('女鬼不穿102锁门', !ghostTest.crossed && ghostTest.phase === 'playing',
    `minSide=${ghostTest.minSide} minDistDoor=${ghostTest.minDistDoor}`);

  // 截图：挂锁近景（102门外）+ 女鬼停门外
  await page.evaluate(async () => {
    const g = window.__game;
    const pz = g.castle.puzzle;
    const d = g.castle.roomDoors[pz.doorIdByCode['102']];
    g.player.set(d.x + d.nx * 1.6, 0, d.z + d.nz * 1.6);
    g.yaw = Math.atan2(d.nx, d.nz); g.pitch = -0.08; g.ghosts[0].waitTimer = 99999; g.ghosts[0].pos.set(0,-60,0);
    
  });
  await sleep(900);
  await page.screenshot({ path: `${OUT}/lock-closeup.png` });
  await page.evaluate(async () => {
    const g = window.__game;
    const pz = g.castle.puzzle;
    const d = g.castle.roomDoors[pz.doorIdByCode['102']];
    g.player.set(d.x + d.nx * 3.4, 0, d.z + d.nz * 3.4);
    g.yaw = Math.atan2(d.nx, d.nz); g.pitch = -0.05; const gh=g.ghosts[0]; gh.waitTimer=99999; gh.pos.set(d.x + d.nx*0.8 - d.nz*1.6, 0, d.z + d.nz*0.8 + d.nx*1.6); gh.yaw = Math.atan2(-d.nx, -d.nz);
  });
  await sleep(900);
  await page.screenshot({ path: `${OUT}/ghost-outside-door.png` });
  await browser.close();
} finally { server.kill(); }
console.log(fails ? `FAILURES=${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
