// 305危化品柜撬棍拾取 -> 4F楼梯门禁解锁 -> 402门前撬门 真实流程复测+截图
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4223;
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
  await page.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => localStorage.setItem('nightmare-intro-off', '1'));

  const enterCode = async (code) => {
    for (const ch of code) {
      await page.evaluate((c) => {
        document.querySelector(`[aria-label="密码键 ${c}"]`)
          ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }, ch);
      await sleep(120);
    }
    await page.evaluate(() => {
      document.querySelector('[aria-label="确认密码"]')
        ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    await sleep(400);
  };

  // 推进到 safe204（真实动作判定），站到 305 柜前
  const pre = await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 20251225);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    for (const a of ['dutyRecord', 'uvLamp', 'diary', 'uvWall']) g.puzzleAction(a, undefined, true);
    g.readingNote = null;
    const codes = g.getDebugState().puzzleCodes;
    g.puzzleAction('code:fuse', codes.fuse, true);
    g.puzzleAction('powerPanel', undefined, true);
    g.puzzleAction('medicalRecord', undefined, true); g.readingNote = null;
    g.puzzleAction('code:safe', codes.date, true); g.readingNote = null;
    const pz = g.castle.puzzle;
    const out = { codes, safe204: g.getDebugState().puzzle.safe204 };
    out.stair4LockedBefore = pz.stairDoorIds.filter((d) => d.floor === 3)
      .every((d) => g.doorLocked(d.id));
    // 柜前站位看向柜子（柜在 -28.2,8,-4，面朝东站 -26.6）
    g.player.set(-26.4, 8, -4); g.grounded = true; g.vy = 0; g.yaw = Math.PI / 2; g.pitch = -0.05;
    if (!g.uvOn) g.toggleUv();
    g.interact(); // UV 记录隐藏编号
    out.chemSeen = g.getDebugState().puzzle.chemSeen;
    g.interact(); // 开密码盘
    return out;
  });
  console.log('pre', JSON.stringify(pre));
  check('前置 safe204+4F楼梯锁+UV编号记录', pre.safe204 && pre.stair4LockedBefore && pre.chemSeen);
  await sleep(400);
  check('危化品柜密码盘', await page.evaluate(() => !!document.querySelector('[data-puzzle-pad="chem"]')));
  await enterCode(pre.codes.chem);
  let st = await page.evaluate(() => {
    const g = window.__game;
    return {
      ...g.getDebugState().puzzle,
      doorRot: g.castle.puzzle.propGroups.chemDoor.rotation.y,
      crowVisible: g.castle.puzzle.propGroups.crowbar.visible,
      prompt: g.prompt,
    };
  });
  console.log('afterCode', JSON.stringify(st));
  check('输编号开柜门+撬棍可见未拾取', st.chemOpen && !st.chem && st.doorRot < -1 && st.crowVisible);
  await page.evaluate(() => { const g = window.__game; if (g.uvOn) g.toggleUv(); g.pitch = -0.12; });
  await sleep(900);
  await page.screenshot({ path: `${OUT}/chem-cabinet-crowbar.png` });

  const picked = await page.evaluate(() => {
    const g = window.__game;
    g.interact(); // 拾取撬棍+4F钥匙
    const pz = g.castle.puzzle;
    return {
      ...g.getDebugState().puzzle,
      crowVisible: pz.propGroups.crowbar.visible,
      stair4Unlocked: pz.stairDoorIds.filter((d) => d.floor === 3)
        .every((d) => !g.doorLocked(d.id)),
      objective: g.getDebugState().objective ?? '',
    };
  });
  console.log('picked', JSON.stringify(picked));
  check('拾取撬棍+4F楼梯门禁解锁', picked.chem && !picked.crowVisible && picked.stair4Unlocked);

  // 站 402 门前（真实门坐标）交互撬门
  const pry = await page.evaluate(async () => {
    const g = window.__game;
    const pz = g.castle.puzzle;
    const door = g.castle.roomDoors[pz.doorIdByCode['402']];
    g.player.set(door.x, 12, door.z + 1.3); g.grounded = true; g.vy = 0; g.yaw = 0;
    const promptBefore = g.prompt;
    g.interact();
    for (let i = 0; i < 60 && !g.roomDoorOpen(door.id); i++) await new Promise((r) => setTimeout(r, 500));
    return {
      doorX: door.x, doorZ: door.z, promptBefore,
      pry: g.getDebugState().puzzle.pry,
      doorUnlocked: !g.doorLocked(door.id),
      doorOpen: g.roomDoorOpen(door.id), phase: g.phase, doorState: g.getDebugState().roomDoors[door.id],
    };
  });
  console.log('pry', JSON.stringify(pry));
  check('402门前撬门成功+门扇打开', pry.pry && pry.doorUnlocked && pry.doorOpen);
  await sleep(600);
  await page.screenshot({ path: `${OUT}/pry402-door.png` });
  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
