// 古堡10把钥匙真实拾取复现 + 3F露台垛口翻越测试
// 每把钥匙：从多方向真实物理走近 -> 提示出现 -> interact -> 计数+1
// 柜内钥匙：走到柜前 -> interact开柜 -> 动画步进 -> interact拾取
// 露台：南/东/西女墙跳+前推翻越，东/西跳回，南侧落点安全可走回正门
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const PORT = 4187;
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
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });

  // ---------- 10把钥匙逐把真实走近拾取 ----------
  const keyRes = await page.evaluate(() => {
    const g = window.__game;
    const F = 5.4;
    const results = [];
    const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    const faceTo = (tx, tz) => { g.yaw = Math.atan2(-(tx - g.player.x), -(tz - g.player.z)); g.pitch = 0; };
    // 朝目标真实走 maxSec 秒，每步查提示；promptMatch 命中即停
    const walkToward = (tx, tz, maxSec, promptMatch) => {
      let prompt = '';
      for (let i = 0; i < maxSec * 60; i++) {
        faceTo(tx, tz);
        g.setMoveInput(0, 0.85);
        g.movePlayer(1 / 60);
        g.updatePrompt();
        prompt = g.prompt;
        if (promptMatch && promptMatch(prompt)) break;
        if (Math.hypot(tx - g.player.x, tz - g.player.z) < 0.55) break;
      }
      g.setMoveInput(0, 0);
      g.updatePrompt();
      return g.prompt;
    };

    for (let kid = 0; kid < 10; kid++) {
      g.setDifficulty('low');
      g.start(0, 4242 + kid);
      parkGhosts();
      const k = g.castle.keys[kid];
      const before = g.keysCollected;
      const info = {
        id: kid, room: k.room, floor: k.floor, inWardrobe: k.inWardrobe ?? null,
        kx: +k.pos.x.toFixed(2), ky: +k.pos.y.toFixed(2), kz: +k.pos.z.toFixed(2),
        attempts: [], ok: false, prompt: '', finalDist: null, countAfter: null,
      };
      if (k.inWardrobe !== undefined) {
        const w = g.castle.wardrobes[k.inWardrobe];
        info.wardrobe = { x: w.pos.x, z: w.pos.z, frontX: +w.front.x.toFixed(2), frontZ: +w.front.z.toFixed(2), facing: [w.facing.x, w.facing.z] };
        // 从柜前 3m 处真实走近柜门
        g.player.set(w.front.x + w.facing.x * 1.9, w.pos.y, w.front.z + w.facing.z * 1.9);
        g.vy = 0; g.grounded = true;
        const p1 = walkToward(w.front.x, w.front.z, 4, (p) => p.includes('打开') || p.includes('拾取'));
        info.attempts.push({ dir: 'cabinet-front', prompt: p1, px: +g.player.x.toFixed(2), pz: +g.player.z.toFixed(2), py: +g.player.y.toFixed(2) });
        g.interact(); // 开柜
        for (let i = 0; i < 10; i++) g.updateWardrobeAnim(0.1);
        info.cabinetOpened = g.wardrobeOpen(w.id);
        // 再往柜门走近一点
        walkToward(w.pos.x, w.pos.z, 2, (p) => p.includes('拾取'));
        g.updatePrompt();
        info.prompt = g.prompt;
        info.finalDist = +Math.hypot(k.pos.x - g.player.x, k.pos.z - g.player.z).toFixed(2);
        g.interact(); // 拾取
        if (!k.taken) { // 再试一次（贴得更近）
          walkToward(k.pos.x, k.pos.z, 2, null);
          g.updatePrompt(); info.prompt2 = g.prompt;
          g.interact();
        }
      } else {
        // 8方向逐个尝试：2.8m外真实走近，提示出现拾取即交互
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
        for (const [dx, dz] of dirs) {
          if (k.taken) break;
          const sx = k.pos.x + dx * 2.8, sz = k.pos.z + dz * 2.8;
          g.player.set(sx, k.floor * F, sz);
          g.vy = 0; g.grounded = true; g.crouched = false;
          const p = walkToward(k.pos.x, k.pos.z, 4, (pp) => pp.includes('拾取钥匙'));
          const d = Math.hypot(k.pos.x - g.player.x, k.pos.z - g.player.z);
          info.attempts.push({
            dir: [dx, dz], prompt: p, dist: +d.toFixed(2),
            px: +g.player.x.toFixed(2), py: +g.player.y.toFixed(2), pz: +g.player.z.toFixed(2),
          });
          if (p.includes('拾取钥匙')) {
            info.prompt = p;
            info.finalDist = +d.toFixed(2);
            g.interact();
          }
        }
        if (!info.prompt && info.attempts.length) {
          const best = info.attempts.reduce((a, b) => (a.dist < b.dist ? a : b));
          info.prompt = best.prompt; info.finalDist = best.dist;
        }
      }
      info.ok = k.taken && g.keysCollected === before + 1;
      info.countAfter = g.keysCollected;
      results.push(info);
    }
    return results;
  });
  for (const r of keyRes) {
    console.log(JSON.stringify(r));
    check(`钥匙${r.id + 1} ${r.room} 可捡`, r.ok, `prompt="${r.prompt}" dist=${r.finalDist} count=${r.countAfter}`);
  }

  // ---------- 3F露台垛口翻越 ----------
  const terrace = await page.evaluate(() => {
    const g = window.__game;
    const F = 5.4, Y = F * 2;
    const out = {};
    const parkGhosts = () => g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
    // 跳+前推翻越：面朝 dir，从 start 真实物理走+跳，记录落点
    const vault = (sx, sz, sy, dx, dz, sec = 4) => {
      g.player.set(sx, sy, sz);
      g.vy = 0; g.grounded = true; g.crouched = false;
      g.yaw = Math.atan2(-dx, -dz); g.pitch = 0;
      let maxY = sy, jumped = false;
      for (let i = 0; i < sec * 60; i++) {
        g.setMoveInput(0, 1);
        if (!jumped && i === 18) { g.jump(); jumped = true; } // 走0.3s后起跳
        g.movePlayer(1 / 60);
        if (g.player.y > maxY) maxY = g.player.y;
        if (jumped && g.grounded && i > 40) break;
      }
      g.setMoveInput(0, 0);
      return {
        x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2),
        maxY: +maxY.toFixed(2), grounded: g.grounded,
      };
    };
    const fresh = () => { g.setDifficulty('low'); g.start(0, 999); parkGhosts(); g.landStun = 0; };

    // 东女墙 x=7.78：露台内 (5.5,12) 向东翻 -> 杂物间；再向西翻回
    fresh();
    out.eastOver = vault(5.5, 12, Y, 1, 0);
    out.eastBack = vault(out.eastOver.x, out.eastOver.z, out.eastOver.y, -1, 0);
    // z10 翻过去落杂物间木桶顶也算安全落点
    fresh();
    out.eastOverBarrel = vault(5.5, 10, Y, 1, 0);
    // 西女墙 x=-7.78：露台内 (-5.5,10) 向西翻 -> 储物阁楼；再向东翻回
    fresh();
    out.westOver = vault(-5.5, 10, Y, -1, 0);
    out.westBack = vault(out.westOver.x, out.westOver.z, out.westOver.y, 1, 0);
    // 东/西女墙多点抽查（z=6.5/13.5）
    fresh(); out.east65 = vault(5.5, 6.5, Y, 1, 0);
    fresh(); out.east135 = vault(5.5, 13.5, Y, 1, 0);
    fresh(); out.west65 = vault(-5.5, 6.5, Y, -1, 0);
    fresh(); out.west135 = vault(-5.5, 13.5, Y, -1, 0);
    // 南女墙 z=15.78：(0,13.5) 向南翻 -> 落点（前庭/吊桥地面）+ 能走回正门
    fresh();
    out.southOver = vault(0, 13.5, Y, 0, 1, 6);
    // 落地后向北真实走回正门洞（z<14 进厅或至少到吊桥）
    {
      let reached = false; let phase = 0;
      for (let i = 0; i < 12 * 60; i++) {
        if (phase === 0 && Math.abs(g.player.x) < 0.9 && g.player.z < 21.8) phase = 1;
        const wpz = phase === 0 ? 21 : 10; // 先到吊桥口再过桥（真人走法）
        g.yaw = Math.atan2(-(0 - g.player.x), -(wpz - g.player.z));
        g.setMoveInput(0, 0.9);
        g.movePlayer(1 / 60);
        if (g.player.z < 14 && Math.abs(g.player.x) < 2) { reached = true; break; }
      }
      g.setMoveInput(0, 0);
      out.southWalkBack = { reached, x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
    }
    // 南女墙 x=±5 抽查落点
    fresh(); out.southE = vault(5, 13.5, Y, 0, 1, 6);
    fresh(); out.southW = vault(-5, 13.5, Y, 0, 1, 6);
    // 南女墙慢速跳（贴墙起跳慢推）：落点也不能卡护城河
    fresh();
    {
      g.player.set(5, Y, 13.8); g.vy = 0; g.grounded = true;
      g.yaw = Math.atan2(0, -1); // 朝南 +z
      let jumped = false;
      for (let i = 0; i < 8 * 60; i++) {
        g.setMoveInput(0, 0.8);
        if (!jumped && i === 15) { g.jump(); jumped = true; }
        g.movePlayer(1 / 60);
        if (jumped && g.grounded && i > 60) break;
      }
      g.setMoveInput(0, 0);
      out.southSlow = { x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2), grounded: g.grounded };
      // 落地后尝试走回正门/吊桥（不卡死）
      let reached = false; let phase = 0;
      for (let i = 0; i < 15 * 60; i++) {
        if (phase === 0 && Math.abs(g.player.x) < 0.9 && g.player.z < 21.8) phase = 1;
        const wpz = phase === 0 ? 21 : 10; // 先到吊桥口再过桥（真人走法）
        g.yaw = Math.atan2(-(0 - g.player.x), -(wpz - g.player.z));
        g.setMoveInput(0, 0.9);
        g.movePlayer(1 / 60);
        if (g.player.z < 14 && Math.abs(g.player.x) < 2) { reached = true; break; }
      }
      g.setMoveInput(0, 0);
      out.southSlowWalkBack = { reached, x: +g.player.x.toFixed(2), y: +g.player.y.toFixed(2), z: +g.player.z.toFixed(2) };
    }
    // 不跳只走：女墙应挡住（不误翻；记录全程最大x，防滑绕端头误判）
    fresh();
    {
      g.player.set(5.5, Y, 10); g.vy = 0; g.grounded = true;
      g.yaw = Math.atan2(-1, 0);
      let maxX = 5.5;
      for (let i = 0; i < 0.6 * 60; i++) { g.setMoveInput(0, 1); g.movePlayer(1 / 60); if (g.player.x > maxX) maxX = g.player.x; }
      g.setMoveInput(0, 0);
      out.walkBlockedEast = { x: +g.player.x.toFixed(2), z: +g.player.z.toFixed(2), maxX: +maxX.toFixed(2) };
    }
    return out;
  });
  console.log('terrace', JSON.stringify(terrace, null, 1));
  const Y = 10.8;
  check('露台东女墙翻过去(杂物间同层)', terrace.eastOver.x > 8.3 && terrace.eastOver.y >= Y - 0.3, JSON.stringify(terrace.eastOver));
  check('东女墙z10翻过去落点安全', terrace.eastOverBarrel.x > 8.3 && terrace.eastOverBarrel.grounded, JSON.stringify(terrace.eastOverBarrel));
  check('露台东女墙翻回来', terrace.eastBack.x < 7.3 && Math.abs(terrace.eastBack.y - Y) < 0.3, JSON.stringify(terrace.eastBack));
  check('露台西女墙翻过去(储物阁楼同层)', terrace.westOver.x < -8.3 && Math.abs(terrace.westOver.y - Y) < 0.3, JSON.stringify(terrace.westOver));
  check('露台西女墙翻回来', terrace.westBack.x > -7.3 && Math.abs(terrace.westBack.y - Y) < 0.3, JSON.stringify(terrace.westBack));
  check('东女墙z6.5翻越', terrace.east65.x > 8.3, JSON.stringify(terrace.east65));
  check('东女墙z13.5翻越', terrace.east135.x > 8.3, JSON.stringify(terrace.east135));
  check('西女墙z6.5翻越', terrace.west65.x < -8.3, JSON.stringify(terrace.west65));
  check('西女墙z13.5翻越', terrace.west135.x < -8.3, JSON.stringify(terrace.west135));
  check('南女墙翻过去落地面不坠亡', terrace.southOver.z > 16.2 && terrace.southOver.y < 1 && terrace.southOver.grounded, JSON.stringify(terrace.southOver));
  check('南侧落地走回正门', terrace.southWalkBack.reached, JSON.stringify(terrace.southWalkBack));
  check('南女墙x5落点安全', terrace.southE.z > 16.2 && terrace.southE.y < 1 && terrace.southE.grounded, JSON.stringify(terrace.southE));
  check('南女墙x-5落点安全', terrace.southW.z > 16.2 && terrace.southW.y < 1 && terrace.southW.grounded, JSON.stringify(terrace.southW));
  check('南女墙中速跳翻过去落点安全', terrace.southSlow.grounded && terrace.southSlow.z > 16.2 && terrace.southSlow.y > -0.2, JSON.stringify(terrace.southSlow));
  check('南女墙慢速跳后走回正门', terrace.southSlowWalkBack.reached, JSON.stringify(terrace.southSlowWalkBack));
  check('不跳走女墙被挡', terrace.walkBlockedEast.maxX < 7.8, JSON.stringify(terrace.walkBlockedEast));

  await browser.close();
} finally {
  server.kill();
}
console.log(fails ? `\n${fails} FAIL: ${failList.join('; ')}` : '\nALL PASS');
process.exit(fails ? 1 : 0);
