// 写实化第二轮三图截图 + 女鬼跨楼层真实移动测试
// 用法：node scripts/realism-shots.mjs <port> <tag> [ghost]
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = Number(process.argv[2] || 4198);
const tag = process.argv[3] || 'after';
const ghostTest = process.argv[4] === 'ghost';
const OUT = process.env.HOME + '/workspace/your_files/realism/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

  if (ghostTest) {
    await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const result = await page.evaluate(() => {
      const g = window.__game;
      cancelAnimationFrame(g.raf);
      g.setDifficulty('low');
      g.start(0, 777);
      // 解锁全部楼层门禁（模拟玩家已推进到 5F）
      Object.assign(g.puzzle, { duty: true, uv: true, fuse: true, power: true, safe204: true, chem: true, chemOpen: true, pry: true, broadcast: true, principal: true });
      g.applyPuzzleVisuals?.();
      const ghost = g.ghosts[0];
      // 玩家站 5F 北走廊，女鬼从 1F 北走廊西端出发，纯巡逻（压住警觉，测巡逻跨层）
      g.player.set(12, 16, -9.75); g.yaw = Math.PI / 2; g.grounded = true;
      ghost.pos.set(-24, 0, -9.75); ghost.state = 'patrol'; ghost.alert = 0;
      ghost.path = []; ghost.pathIdx = 0; ghost.waitTimer = 0;
      let maxY = 0; const trace = [];
      for (let step = 0; step < 10 * 240; step++) { // 最多模拟 7 分钟
        ghost.alert = 0; if (ghost.state !== 'patrol') ghost.state = 'patrol';
        g.updateGhost(ghost, 1 / 10);
        g.updateRoomDoorAnim(1 / 10);
        maxY = Math.max(maxY, ghost.pos.y);
        if (step % 300 === 0) trace.push([step / 10, +ghost.pos.x.toFixed(1), +ghost.pos.y.toFixed(1), +ghost.pos.z.toFixed(1)]);
        if (ghost.pos.y > 15.2) { trace.push(['REACHED_5F_AT_S', step / 10]); break; }
      }
      const patrol = { maxY: +maxY.toFixed(2), endY: +ghost.pos.y.toFixed(2), trace };
      // 追击跨层：女鬼回 1F，玩家 5F，lastKnown=玩家位置，alert 拉满
      ghost.pos.set(-24, 0, -9.75); ghost.path = []; ghost.pathIdx = 0; ghost.detour = [];
      ghost.alert = 1; ghost.lastKnown.copy(g.player); g.setMonsterState(ghost, 'chase');
      g.pathTo(ghost, g.player.clone());
      let chaseMaxY = 0; let chaseT = -1;
      for (let step = 0; step < 10 * 300; step++) {
        ghost.alert = 1; ghost.lastKnown.copy(g.player);
        if (ghost.state !== 'chase') g.setMonsterState(ghost, 'chase');
        g.updateGhost(ghost, 1 / 10);
        g.updateRoomDoorAnim(1 / 10);
        chaseMaxY = Math.max(chaseMaxY, ghost.pos.y);
        if (ghost.pos.y > 15.2 && Math.hypot(ghost.pos.x - g.player.x, ghost.pos.z - g.player.z) < 6) { chaseT = step / 10; break; }
        if (g.phase !== 'playing') { chaseT = step / 10; break; } // 被抓=追到
      }
      return { patrol, chase: { maxY: +chaseMaxY.toFixed(2), t: chaseT, phase: g.phase,
        end: [+ghost.pos.x.toFixed(1), +ghost.pos.y.toFixed(1), +ghost.pos.z.toFixed(1)] } };
    });
    console.log('GHOST_CROSS_FLOOR', JSON.stringify(result));
    await browser.close();
  } else {
    const shots = {
      school: [['corridor', 16, 4, -9.75, Math.PI / 2, -0.06], ['classroom', -9.2, 4, -8.7, 0.22, -0.03]],
      castle: [['hall', 0, 0, 10, 0, -0.03], ['facade', 0, 0, 22.6, 0, 0.1]],
      hospital: [['hall', 0, 0, 9, 0, -0.03], ['corridor', 16, 0, 0, Math.PI / 2, -0.05]],
    };
    for (const [map, list] of Object.entries(shots).filter(([m]) => !process.env.MAP || m === process.env.MAP)) {
      await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
      await page.evaluate(() => {
        const g = window.__game;
        g.setDifficulty('low'); g.start(0, 777);
        g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      });
      await page.waitForTimeout(2500); // 等 PBR 贴图加载
      for (const [name, x, y, z, yaw, pitch] of list) {
        await page.evaluate(([x, y, z, yaw, pitch]) => {
          const g = window.__game;
          g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.landStun = 0;
          g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
        }, [x, y, z, yaw, pitch]);
        await page.waitForTimeout(1300);
        await page.screenshot({ path: `${OUT}${tag}-${map}-${name}.png`, timeout: 120000 });
        console.log('shot', tag, map, name);
      }
    }
    await browser.close();
  }
} finally {
  server.kill();
}
