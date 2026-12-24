// 本批综合测试：三难度鬼数/楼层分布/1F安全距离、正门真实走入、柜内钥匙全流程、
// 全部柜门开/关/躲藏、联机难度+种子+柜门+拾取同步（broadcast 双页）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const server = spawn('npx', ['vite', 'preview', '--port', '4180', '--host', '127.0.0.1'], {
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
    try { const r = await fetch('http://127.0.0.1:4180/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  for (const map of ['castle', 'hospital']) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.goto(`http://127.0.0.1:4180/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate((map) => {
      const g = window.__game;
      const out = { counts: {}, floors: {}, minDist1F: 999, wardrobes: 0, cabKeys: [] };
      const spawn = map === 'castle' ? [0, 22.6] : [0, 11.5];
      for (const [diff, n] of [['low', 1], ['mid', 2], ['high', 3]]) {
        g.setDifficulty(diff);
        out.counts[diff] = g.ghosts.length;
        const floorSets = [];
        for (let seed = 1; seed <= 30; seed++) {
          g.start(0, seed * 7919);
          g.ghosts.forEach((gh) => { gh.waitTimer = 99999; });
          const floors = g.ghosts.map((gh) => gh.homeFloor).sort();
          floorSets.push(floors.join(','));
          for (const gh of g.ghosts) {
            if (gh.homeFloor === 0) {
              const d = Math.hypot(gh.pos.x - spawn[0], gh.pos.z - spawn[1]);
              if (d < out.minDist1F) out.minDist1F = d;
            }
          }
          if (g.ghosts.length !== n) floorSets.push('BADCOUNT');
        }
        out.floors[diff] = [...new Set(floorSets)];
      }
      g.setDifficulty('low');
      g.start(0, 4242);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      out.wardrobes = g.castle.wardrobes.length;
      out.cabKeys = g.castle.keys.filter((k) => k.inWardrobe !== undefined)
        .map((k) => ({ id: k.id, w: k.inWardrobe, room: k.room, floor: k.floor }));
      return out;
    }, map);
    console.log(map, JSON.stringify(res));
    check(`${map} 三难度鬼数`, res.counts.low === 1 && res.counts.mid === 2 && res.counts.high === 3);
    check(`${map} 中难度两只不同层`, res.floors.mid.every((f) => f.split(',').length === 2 && f[0] !== f[2]), res.floors.mid.join(' '));
    check(`${map} 高难度三只各一层`, res.floors.high.every((f) => f === '0,1,2'), res.floors.high.join(' '));
    check(`${map} 1F出生安全距离>=15`, res.minDist1F >= 15, `min=${res.minDist1F.toFixed(1)}`);
    if (map === 'castle') {
      check('古堡柜内钥匙3把不同层', res.cabKeys.length === 3
        && new Set(res.cabKeys.map((k) => k.floor)).size === 3, JSON.stringify(res.cabKeys));
    }

    // 全部柜门开/关 + 躲藏（逐柜传送到柜前真实交互）
    const ward = await page.evaluate(async () => {
      const g = window.__game;
      const sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
      let opened = 0, closed = 0, hid = 0, exited = 0;
      for (const w of g.castle.wardrobes) {
        g.player.set(w.front.x, w.pos.y, w.front.z);
        g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
        g.pitch = 0;
        g.interact(); // 开柜
        for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1); // 步进动画（无头帧率低）
        if (g.wardrobeOpen(w.id) && Math.abs(w.doorL.rotation.y) > 1.2) opened++;
        g.interact(); // 关柜（藏钥匙柜这一下先拾取，再交互才关）
        for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
        if (g.wardrobeState.get(w.id)?.open) {
          g.interact();
          for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
        }
        if (!(g.wardrobeState.get(w.id)?.open)) closed++;
        // 点按躲藏
        g.player.set(w.front.x, w.pos.y, w.front.z);
        g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
        g.camY = -1; g.updateCameraAndFlashlight(0.016, 0); g.camera.updateMatrixWorld(true); // 同步相机
        if (g.tapWardrobe(0, 0) && g.hiddenIn) hid++;
        if (g.tapWardrobe(0, 0) && !g.hiddenIn) exited++;
      }
      return { total: g.castle.wardrobes.length, opened, closed, hid, exited };
    });
    console.log(map, 'wardrobes', JSON.stringify(ward));
    check(`${map} 全部柜门可开`, ward.opened === ward.total, `${ward.opened}/${ward.total}`);
    check(`${map} 全部柜门可关`, ward.closed === ward.total, `${ward.closed}/${ward.total}`);
    check(`${map} 全部柜可躲藏/出来`, ward.hid === ward.total && ward.exited === ward.total,
      `hid=${ward.hid} exit=${ward.exited}/${ward.total}`);
    await page.close();
  }

  // 古堡：正门真实走入（单人+联机出生位）+ 柜内钥匙拾取 + 集齐 win
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto('http://127.0.0.1:4180/?map=castle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  for (const spawnIndex of [0, 1, 2, 3]) {
    const z = await page.evaluate(async (si) => {
      const g = window.__game;
      g.setDifficulty('low');
      g.start(si, 777);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      g.yaw = 0; g.pitch = 0;
      g.setMoveInput(0, 0.85);
      for (let i = 0; i < 900; i++) g.movePlayer(1 / 60); // 真实物理步进 15 秒
      g.setMoveInput(0, 0);
      return g.player.z;
    }, spawnIndex);
    check(`正门走入 spawnIndex=${spawnIndex}`, z < 13.5, `z=${z.toFixed(2)}`);
  }
  const cab = await page.evaluate(async () => {
    const g = window.__game;
    const sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
    g.start(0, 999);
    g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const results = [];
    for (const k of g.castle.keys.filter((kk) => kk.inWardrobe !== undefined)) {
      const w = g.castle.wardrobes[k.inWardrobe];
      g.player.set(w.front.x, w.pos.y, w.front.z);
      g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
      const before = g.keysCollected;
      g.interact(); // 开柜
      for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
      const promptAfterOpen = g.prompt;
      g.interact(); // 拾取
      await sleep2(150);
      results.push({
        id: k.id, room: k.room, opened: g.wardrobeOpen(w.id),
        picked: g.keysCollected === before + 1 && k.taken, promptAfterOpen,
      });
      // 开过后仍可躲藏
      g.player.set(w.front.x, w.pos.y, w.front.z);
      g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
      const hid = g.tapWardrobe(0, 0) && !!g.hiddenIn;
      g.tapWardrobe(0, 0);
      results[results.length - 1].hidAfter = hid;
    }
    // 集齐其余钥匙 -> win（传送逐把拾取）
    for (const k of g.castle.keys.filter((kk) => !kk.taken)) {
      g.player.set(k.pos.x, k.floor * 5.4, k.pos.z + 0.8);
      g.interact();
      await sleep2(80);
    }
    const keys = g.keysCollected;
    g.player.set(0, 0, 13.8);
    g.interact(); // 正门
    await sleep2(300);
    return { results, keys, phase: g.phase };
  });
  console.log('cabinet keys', JSON.stringify(cab, null, 1));
  check('三把柜内钥匙开柜拾取', cab.results.every((r) => r.opened && r.picked && r.hidAfter));
  check('集齐10把开正门win', cab.keys === 10 && cab.phase === 'win', `keys=${cab.keys} phase=${cab.phase}`);
  await page.close();

  // 联机双页：房主选高难度 -> 客人同步难度/种子/鬼数；柜门+拾取同步
  const ctx = await browser.newContext({ viewport: { width: 480, height: 300 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => console.log('HOST PAGEERROR', e.message));
  await host.goto('http://127.0.0.1:4180/?transport=broadcast&map=castle', { waitUntil: 'load' });
  await host.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1200);
  const clickText = async (pg, text) => pg.evaluate((t) => {
    const els = [...document.querySelectorAll('button')]
      .filter((e) => e.textContent.trim().includes(t) && e.offsetParent !== null);
    const el = els[els.length - 1];
    if (!el) return 'notfound';
    el.scrollIntoView(); el.click(); return 'clicked';
  }, text);
  console.log('host select high', await clickText(host, '高 · 3只女鬼'));
  console.log('host create', await clickText(host, '创建房间'));
  await host.waitForFunction(() => window.__mp && window.__mp.code, null, { timeout: 60000 });
  const code = await host.evaluate(() => window.__mp.code);
  await host.evaluate(() => cancelAnimationFrame(window.__game.raf));
  const guest = await ctx.newPage();
  guest.on('pageerror', (e) => console.log('GUEST PAGEERROR', e.message));
  await guest.goto(`http://127.0.0.1:4180/?transport=broadcast&room=${code}&map=castle`, { waitUntil: 'load' });
  await guest.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await sleep(1200);
  await guest.evaluate(() => cancelAnimationFrame(window.__game.raf));
  console.log('guest join', await clickText(guest, '加入'));
  await host.evaluate(() => window.__game.loop());
  await host.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  await guest.evaluate(() => window.__game.loop());
  await guest.waitForFunction(() => window.__mp.players.length === 2, null, { timeout: 60000 });
  const guestDiff = await guest.evaluate(() => window.__game.getDebugState().difficulty);
  check('联机客人同步房主难度(大厅)', guestDiff === 'high', guestDiff);
  for (let i = 0; i < 8; i++) {
    await clickText(host, '开始游戏').catch(() => {});
    await sleep(2500);
    if (await host.evaluate(() => window.__game.getDebugState().phase === 'playing')) break;
  }
  await guest.waitForFunction(() => window.__game.getDebugState().phase === 'playing', null, { timeout: 90000 });
  const hs = await host.evaluate(() => window.__game.getDebugState());
  const gs = await guest.evaluate(() => window.__game.getDebugState());
  console.log('host ghosts', hs.ghostCount, hs.difficulty, hs.ghostSpawnSeed, hs.ghosts.map((g) => g.spawnRoom).join('/'));
  console.log('guest ghosts', gs.ghostCount, gs.difficulty, gs.ghostSpawnSeed, gs.ghosts.map((g) => g.spawnRoom).join('/'));
  check('联机三只鬼+种子同步', hs.ghostCount === 3 && gs.ghostCount === 3
    && hs.ghostSpawnSeed === gs.ghostSpawnSeed
    && hs.ghosts.map((g) => g.spawnRoom).sort().join() === gs.ghosts.map((g) => g.spawnRoom).sort().join());
  // 客人开柜 -> 房主同步；客人取柜内钥匙 -> 全队同步
  await guest.evaluate(async () => {
    const g = window.__game;
    const w = g.castle.wardrobes[0];
    g.player.set(w.front.x, w.pos.y, w.front.z);
    g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
    g.interact(); // 开柜（客人）
    for (let i = 0; i < 8; i++) g.updateWardrobeAnim(0.1);
    await new Promise((r) => setTimeout(r, 900));
    g.interact(); // 拾取柜内钥匙（房主判定）
  });
  await sleep(2500);
  const h2 = await host.evaluate(() => window.__game.getDebugState());
  const g2 = await guest.evaluate(() => window.__game.getDebugState());
  console.log('wardrobe sync host', h2.wardrobes[0], 'keys', h2.keys, g2.keys);
  check('联机柜门开关同步', h2.wardrobes[0].open === true);
  check('联机柜内钥匙拾取同步', h2.keys === 1 && g2.keys === 1, `host=${h2.keys} guest=${g2.keys}`);
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'DIFFICULTY-CABINET TEST ALL PASS' : `FAILS=${fails} ${failList.join(' | ')}`);
process.exit(fails ? 1 : 0);
