// 钥匙每局随机 + 地图默认不显示钥匙/密码开启 + 医院再暗一档 测试
// 密码经环境变量 MAPKEYS_PW 传入（脚本不存明文）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4193;
const PW = process.env.MAPKEYS_PW || '';
const OUT = process.env.HOME + '/workspace/your_files/key-random';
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

  for (const map of (process.env.SKIP_CANDIDATES ? [] : ['castle', 'hospital'])) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });

    // ---- 分布统计：60 个种子 ----
    const stats = await page.evaluate(() => {
      const g = window.__game;
      const pool = [0, 1, 2].map((f) => g.castle.keySpots.filter((s) => s.floor === f).length);
      const poolCab = [0, 1, 2].map((f) => g.castle.keySpots.filter((s) => s.floor === f && s.wardrobeId !== undefined).length);
      const layouts = new Set(); const roomUse = {};
      let badFloor = 0, badCab = 0, dupRoom = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const picks = g.pickKeySpots(seed * 7919);
        layouts.add(picks.map((p) => p.room).sort().join('|'));
        for (let f = 0; f < 3; f++) {
          const pf = picks.filter((p) => p.floor === f);
          if (pf.length !== [3, 3, 4][f]) badFloor++;
          if (pf.filter((p) => p.wardrobeId !== undefined).length !== 1) badCab++;
          if (new Set(pf.map((p) => p.roomKey)).size !== pf.length) dupRoom++;
        }
        for (const p of picks) roomUse[p.room] = (roomUse[p.room] || 0) + 1;
      }
      return { pool, poolCab, uniqueLayouts: layouts.size, badFloor, badCab, dupRoom, roomsUsed: Object.keys(roomUse).length };
    });
    console.log(map, JSON.stringify(stats));
    check(`${map} 候选池每层>=8/8/10`, stats.pool[0] >= 8 && stats.pool[1] >= 8 && stats.pool[2] >= 10, stats.pool.join('/'));
    check(`${map} 60局布局互不相同`, stats.uniqueLayouts === 60, `${stats.uniqueLayouts}/60`);
    check(`${map} 每层3/3/4且每层1柜内且不同房间`, stats.badFloor === 0 && stats.badCab === 0 && stats.dupRoom === 0);

    // ---- 全部候选点逐个真实拾取 ----
    const pickRes = await page.evaluate(() => {
      const g = window.__game;
      const F = g.floorH;
      const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      const faceTo = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
      const walkToward = (tx, tz, maxSec, match) => {
        for (let i = 0; i < maxSec * 60; i++) {
          faceTo(tx, tz); g.setMoveInput(0, 0.85); g.movePlayer(1 / 60); g.updatePrompt();
          if (match && match(g.prompt)) break;
          if (Math.hypot(tx - g.player.x, tz - g.player.z) < 0.5) break;
        }
        g.setMoveInput(0, 0); g.updatePrompt();
        return g.prompt;
      };
      const results = [];
      g.setDifficulty('low');
      for (let si = 0; si < g.castle.keySpots.length; si++) {
        const sp = g.castle.keySpots[si];
        g.start(0, 1000 + si);
        parkGhosts();
        // 候选点可达性以门可开为前提：先全开房间门（门本身另测）
        for (const d of g.castle.roomDoors) {
          g.roomDoorState.set(d.id, { open: true, anim: 1 });
          d.collider.minX = d.x - 0.01; d.collider.maxX = d.x + 0.01;
          d.collider.minZ = d.z - 0.01; d.collider.maxZ = d.z + 0.01;
          d.collider.blocksSight = false;
        }
        // 其余钥匙移走防抢交互，只留 keys[0] 在待测候选点
        g.castle.keys.forEach((k, i) => { if (i > 0) { k.taken = true; k.group.visible = false; } });
        g.keysCollected = 0;
        const k = g.castle.keys[0];
        g.placeKeyAtSpot(k, sp, 0);
        let ok = false; let prompt = '';
        if (sp.wardrobeId !== undefined) {
          const w = g.castle.wardrobes[sp.wardrobeId];
          for (let attempt = 0; attempt < 4 && !k.taken; attempt++) {
            g.player.set(w.front.x + w.facing.x * 1.25, w.front.y, w.front.z + w.facing.z * 1.25);
            g.vy = 0; g.grounded = true; g.crouched = false;
            walkToward(w.front.x, w.front.z, 4,
              (p) => p.includes('打开') || p.includes('拾取') || p.includes('关闭'));
            prompt = g.prompt;
            g.interact();
            for (let i = 0; i < 10; i++) g.updateWardrobeAnim(0.1);
            walkToward(w.pos.x, w.pos.z, 2, (p) => p.includes('拾取'));
            prompt = g.prompt;
            if (prompt.includes('拾取')) g.interact();
          }
          ok = k.taken;
        } else {
          const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
          for (const [dx, dz] of dirs) {
            if (k.taken) break;
            g.player.set(k.pos.x + dx * 2.8, sp.floor * F, k.pos.z + dz * 2.8);
            g.vy = 0; g.grounded = true; g.crouched = false;
            const p = walkToward(k.pos.x, k.pos.z, 4, (pp) => pp.includes('拾取'));
            prompt = p;
            if (p.includes('拾取')) g.interact();
          }
          ok = k.taken;
        }
        results.push({ room: sp.room, floor: sp.floor, cab: sp.wardrobeId !== undefined, ok, prompt });
      }
      return results;
    });
    const bad = pickRes.filter((r) => !r.ok);
    check(`${map} 全部候选点真实拾取 ${pickRes.length - bad.length}/${pickRes.length}`,
      bad.length === 0, bad.map((b) => `${b.room}(${b.prompt})`).join(' '));

    // ---- 同种子一致 / 重开换布局 ----
    const seedRes = await page.evaluate(() => {
      const g = window.__game;
      g.start(0, 31337);
      const a = g.castle.keys.map((k) => k.room).join('|');
      g.start(0, 31337);
      const b = g.castle.keys.map((k) => k.room).join('|');
      const s2 = g.makeGhostSpawnSeed();
      g.start(0, s2);
      const c = g.castle.keys.map((k) => k.room).join('|');
      return { same: a === b, diffAfterRestart: a !== c, layout: a };
    });
    check(`${map} 同种子布局一致(联机同步基础)`, seedRes.same);
    check(`${map} 重开换种子布局不同`, seedRes.diffAfterRestart);
    await page.close();
  }

  // ---- 地图显示钥匙：默认关 / 输错不开 / 输对开 / 关闭不用密码 ----
  {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => { localStorage.setItem('nightmare-intro-off', '1'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await sleep(800);
    // 开始游戏（点开始按钮）
    await page.evaluate(() => { window.__game.start(0, 424242); });
    await sleep(1200);
    await page.screenshot({ path: `${OUT}/minimap-default-off.png`, timeout: 120000 });
    // 打开暂停设置
    await page.evaluate(() => { window.__game.pause(); });
    await sleep(400);
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '键位设置' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(400);
    const toggle = page.locator('[data-mapkeys-toggle]');
    check('设置里有地图显示钥匙开关且默认关', (await toggle.getAttribute('aria-checked')) === 'false');
    await page.evaluate(() => document.querySelector('[data-mapkeys-toggle]')?.click());
    await sleep(300);
    check('点开启弹出密码框', await page.locator('[data-mapkeys-pw]').isVisible());
    await page.locator('[data-mapkeys-pw]').fill('0000');
    await page.evaluate(() => document.querySelector('[data-mapkeys-pw-submit]')?.click());
    await sleep(400);
    const errVisible = await page.locator('text=密码不对').isVisible().catch(() => false);
    check('输错提示且不开启', errVisible && (await toggle.getAttribute('aria-checked')) === 'false');
    await page.locator('[data-mapkeys-pw]').fill(PW);
    await page.evaluate(() => document.querySelector('[data-mapkeys-pw-submit]')?.click());
    await sleep(400);
    check('输对开启', (await toggle.getAttribute('aria-checked')) === 'true');
    // 关设置、继续游戏，看小地图+大地图
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '完成' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(300);
    await page.evaluate(() => { window.__game.resume?.(); });
    await sleep(600);
    await page.screenshot({ path: `${OUT}/minimap-keys-on.png`, timeout: 120000 });
    await page.evaluate(() => document.querySelector('[data-minimap="1"]')?.click());
    await sleep(700);
    await page.screenshot({ path: `${OUT}/fullmap-keys-on.png`, timeout: 120000 });
    const legend = await page.locator('text=未收集钥匙').isVisible().catch(() => false);
    check('开启后大地图图例显示未收集钥匙', legend);
    // 关闭不用密码
    await page.keyboard.press('Escape');
    await sleep(300);
    await page.evaluate(() => { window.__game.pause(); });
    await sleep(300);
    await page.evaluate(() => {
      const els = [...document.querySelectorAll('button')]
        .filter((e) => e.textContent.trim() === '键位设置' && e.offsetParent !== null);
      els[els.length - 1]?.click();
    });
    await sleep(300);
    await page.evaluate(() => document.querySelector('[data-mapkeys-toggle]')?.click());
    await sleep(300);
    const pwAgain = await page.locator('[data-mapkeys-pw]').isVisible().catch(() => false);
    check('关闭不用密码', !pwAgain
      && (await page.locator('[data-mapkeys-toggle]').getAttribute('aria-checked')) === 'false');
    await page.close();
  }

  // ---- 医院再暗一档截图（大厅/走廊/ICU） ----
  {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    await page.goto(`http://127.0.0.1:${PORT}/?map=hospital`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await page.evaluate(() => { localStorage.setItem('nightmare-intro-off', '1'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const shots = [
      ['hospital-dark-hall', 0, 0, 11.5, 0],
      ['hospital-dark-corridor', 0, -20, -8, -Math.PI / 2],
      ['hospital-dark-icu', 4, 20, -11.5, Math.PI / 2],
      ['hospital-dark-ward', 8, -21, -3.5, Math.PI / 2],
      ['hospital-door-corridor', 0, -22.5, -8, -Math.PI / 2],
    ];
    for (const [name, y, x, z, yaw] of shots) {
      await page.evaluate(([yy, xx, zz, yw]) => {
        const g = window.__game;
        g.start(0, 777);
        g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
        g.player.set(xx, yy, zz); g.yaw = yw; g.pitch = -0.05;
      }, [y, x, z, yaw]);
      await sleep(1500);
      await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 120000 });
    }
    await page.close();
  }

  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL: ${failList.join('; ')}` : '\nALL PASS');
process.exit(fails ? 1 : 0);
