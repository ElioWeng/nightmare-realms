// 门挂锁整类审计(Ma 12-27:开门后挂锁悬门洞中间,好多门都这样)+浮尘减量审计
// 根因:挂锁静态挂门洞中心不随门扇转,且距离剔除每帧按距离写 visible 盖掉锁状态
// ->所有学校门靠近就显锁。本审计在剔除跑过之后逐门核对,旧审计同步查漏了这层。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4227, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/door-lock-fix';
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

  // ---------- 学校:逐门锁状态/视觉/开门(剔除跑过后查) ----------
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
  await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  const audit = await page.evaluate(async () => {
    const g = window.__game;
    const park = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    g.setDifficulty('low'); g.start(0, 20251227); park();
    const stages = [
      ['初始', {}],
      ['全解锁', { duty: true, uv: true, diary: true, uvSeen: true, fuse: true, power: true, medical: true, safe204: true, chemSeen: true, chemOpen: true, chem: true, pry: true, broadcast: true, principal: true }],
    ];
    const out = { total: g.castle.roomDoors.length, stages: [] };
    for (const [name, flags] of stages) {
      g.applyPuzzleSync({ ...g.puzzle, duty: false, uv: false, diary: false, uvSeen: false, fuse: false, power: false, medical: false, safe204: false, chemSeen: false, chemOpen: false, chem: false, pry: false, broadcast: false, principal: false, tape: false, sideOpen: false, gateOpen: false, ...flags });
      let locked = 0, badVisual = 0, badOpen = 0, badParent = 0, badPos = 0;
      for (const d of g.castle.roomDoors) {
        // 站到门前让距离剔除真正跑一遍(旧bug正是剔除把锁强制显示)
        g.player.set(d.x + d.nx * 2, d.floor * g.floorH, d.z + d.nz * 2);
        g.updateCulling();
        const isLocked = g.doorLocked(d.id);
        if (isLocked) locked++;
        if (!d.lockMesh || d.lockMesh.visible !== isLocked) badVisual++;
        if (d.lockMesh?.parent !== d.pivot) badParent++;
        // 挂锁贴把手:local x 在门扇锁边、y 把手下方
        const lp = d.lockMesh?.position;
        if (!lp || Math.abs(lp.x - (d.width - 0.2)) > 0.05 || lp.y < 0.8 || lp.y > 1.0) badPos++;
        g.applyRoomDoorState(d.id, true);
        const opened = g.roomDoorState.get(d.id)?.open === true;
        if (isLocked && opened) badOpen++;
        if (!isLocked && !opened) badOpen++;
        g.applyRoomDoorState(d.id, false);
      }
      out.stages.push({ name, locked, badVisual, badOpen, badParent, badPos });
    }
    // 挂锁随门扇转动 + 解锁消失:101 锁着->读记录解锁->开门
    g.start(0, 20251227); park();
    const pz = g.castle.puzzle;
    const d101 = g.castle.roomDoors[pz.doorIdByCode['101']];
    const wp = () => { const v = new (d101.lockMesh.position.constructor)(); return d101.lockMesh.getWorldPosition(v); };
    d101.pivot.updateMatrixWorld(true);
    const closedPos = wp().clone();
    const lockedVisible = d101.lockMesh.visible;
    g.applyPuzzleSync({ ...g.puzzle, duty: true });
    const unlockedVisible = d101.lockMesh.visible;
    g.applyRoomDoorState(d101.id, true);
    for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
    d101.pivot.updateMatrixWorld(true);
    const openPos = wp().clone();
    out.follow = {
      lockedVisible, unlockedVisible,
      moved: +closedPos.distanceTo(openPos).toFixed(2),
      doorOpen: g.roomDoorOpen(d101.id),
    };
    // 同类回归:UV灯拾取后不被剔除复活
    g.applyPuzzleSync({ ...g.puzzle, uv: true });
    g.player.set(-23, 0, -12.5); g.updateCulling();
    out.uvLampHiddenAfterPickup = pz.propGroups.uvLamp.visible === false;
    // 浮尘参数
    out.dust = [];
    g.castle.group.traverse((o) => {
      if (o.isPoints) out.dust.push({
        n: o.geometry.attributes.position.count,
        size: o.material.size, opacity: o.material.opacity, soft: !!o.material.map,
      });
    });
    return out;
  });
  console.log('school audit', JSON.stringify(audit));
  check('学校门总数', audit.total >= 64, `total=${audit.total}`);
  for (const s of audit.stages) {
    check(`[${s.name}] 剔除后挂锁视觉=锁状态`, s.badVisual === 0, `locked=${s.locked}`);
    check(`[${s.name}] 锁门开不了/解锁门能开`, s.badOpen === 0);
    check(`[${s.name}] 挂锁绑门扇枢轴`, s.badParent === 0);
    check(`[${s.name}] 挂锁贴把手位置`, s.badPos === 0);
  }
  check('101锁着显锁/解锁消失', audit.follow.lockedVisible === true && audit.follow.unlockedVisible === false);
  check('挂锁随门扇转动', audit.follow.moved > 0.4 && audit.follow.doorOpen, `moved=${audit.follow.moved}m`);
  check('UV灯拾取后不被剔除复活', audit.uvLampHiddenAfterPickup);
  check('学校浮尘减量减亮柔边', audit.dust.length >= 2 && audit.dust.every((d) => d.n <= 350 && d.opacity <= 0.1 && d.size <= 0.012 && d.soft),
    JSON.stringify(audit.dust));

  // ---------- 真实走门前截图:101锁着 / 103开门走过 / 101解锁开门 ----------
  const shotAt = async (code, dist, file) => {
    await page.evaluate(([code, dist]) => {
      const g = window.__game;
      const d = g.castle.roomDoors[g.castle.puzzle.doorIdByCode[code]];
      g.player.set(d.x + d.nx * dist, d.floor * g.floorH, d.z + d.nz * dist);
      g.vy = 0; g.grounded = true;
      g.yaw = Math.atan2(-(d.x - g.player.x), -(d.z - g.player.z));
      g.pitch = -0.06;
    }, [code, dist]);
    await sleep(1400);
    await page.screenshot({ path: `${OUT}/${file}`, timeout: 120000 });
  };
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 20251227);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
  });
  await shotAt('101', 2.9, 'school-101-locked.png');
  // 103 无关门:关上->站门前交互开门->真实走进房间->回走廊看开着的门(无挂锁悬空)
  const walk103 = await page.evaluate(() => {
    const g = window.__game;
    const d = g.castle.roomDoors[g.castle.puzzle.doorIdByCode['103']];
    g.applyRoomDoorState(d.id, false);
    for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
    const ax = d.x + d.nx * 1.6, az = d.z + d.nz * 1.6;
    g.player.set(ax, 0, az); g.vy = 0; g.grounded = true;
    g.yaw = Math.atan2(-(d.x - ax), -(d.z - az)); g.pitch = 0;
    g.updatePrompt();
    const prompt = g.prompt;
    g.interact();
    for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
    const opened = g.roomDoorOpen(d.id);
    const lockVisible = d.lockMesh.visible;
    const bx = d.x - d.nx * 2.2, bz = d.z - d.nz * 2.2;
    for (let i = 0; i < 4 * 60; i++) {
      g.yaw = Math.atan2(-(bx - g.player.x), -(bz - g.player.z));
      g.setMoveInput(0, 0.9); g.movePlayer(1 / 60);
      if (Math.hypot(bx - g.player.x, bz - g.player.z) < 0.45) break;
    }
    g.setMoveInput(0, 0);
    const side = (g.player.x - d.x) * d.nx + (g.player.z - d.z) * d.nz;
    return { prompt, opened, lockVisible, crossed: side < -0.8, side: +side.toFixed(2) };
  });
  console.log('walk103', JSON.stringify(walk103));
  check('103站门前交互开门+真实走进', walk103.opened && walk103.crossed, walk103.prompt);
  check('103开门无挂锁', walk103.lockVisible === false);
  await shotAt('103', 2.9, 'school-103-open-no-lock.png');
  await page.evaluate(() => {
    const g = window.__game;
    g.applyPuzzleSync({ ...g.puzzle, duty: true });
    const d = g.castle.roomDoors[g.castle.puzzle.doorIdByCode['101']];
    g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
  });
  await shotAt('101', 2.9, 'school-101-unlocked-open.png');
  await page.close();

  // ---------- 古堡/医院:无房间门挂锁、门能开能关、浮尘参数 ----------
  for (const map of ['castle', 'hospital']) {
    const p2 = await browser.newPage({ viewport: { width: 844, height: 390 } });
    p2.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p2.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
    await p2.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await p2.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await p2.evaluate(() => {
      const g = window.__game;
      g.setDifficulty('low'); g.start(0, 20251227);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      let visibleLocks = 0, lockedDoors = 0, badToggle = 0;
      for (const d of g.castle.roomDoors) {
        g.player.set(d.x + d.nx * 2, d.floor * g.floorH, d.z + d.nz * 2);
        g.updateCulling();
        if (d.lockMesh?.visible) visibleLocks++;
        if (g.doorLocked(d.id)) lockedDoors++;
        g.applyRoomDoorState(d.id, true);
        if (g.roomDoorState.get(d.id)?.open !== true) badToggle++;
        g.applyRoomDoorState(d.id, false);
        if (g.roomDoorState.get(d.id)?.open !== false) badToggle++;
      }
      const dust = [];
      g.castle.group.traverse((o) => {
        if (o.isPoints) dust.push({
          n: o.geometry.attributes.position.count,
          size: o.material.size, opacity: o.material.opacity, soft: !!o.material.map,
        });
      });
      return { total: g.castle.roomDoors.length, visibleLocks, lockedDoors, badToggle, dust };
    });
    console.log(map, JSON.stringify(res));
    check(`${map} 房间门无挂锁常显`, res.visibleLocks === 0 && res.lockedDoors === 0, `${res.total}扇`);
    check(`${map} 每扇门能开能关`, res.badToggle === 0);
    check(`${map} 浮尘减量减亮柔边`, res.dust.length >= 1 && res.dust.every((d) => d.n <= 500 && d.opacity <= 0.16 && d.size <= 0.02 && d.soft),
      JSON.stringify(res.dust));
    await p2.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
