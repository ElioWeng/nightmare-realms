// 躲柜公平规则测试（Ma 2026-12-23）：
// 未被看见躲藏绝不抓；远距离/余光/背对追击不锁定只搜查；
// 近距离亲眼看见锁定→柜前挠门警告2秒→冲出逃脱(扑空硬直)/不冲出被拉出；锁定超时放弃。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--host', '127.0.0.1'], {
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
    try { const r = await fetch('http://127.0.0.1:4181/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });

  for (const map of ['castle', 'hospital']) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.goto(`http://127.0.0.1:4181/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate((mapId) => {
      const g = window.__game;
      const out = {};
      const ghost = () => g.ghosts[0];
      // 找一只柜：女鬼在柜门外 d 米正对玩家时能锁定（通视），返回柜与方向
      function findWardrobe(dist, facing = true, wantLocked = null) {
        for (const w of g.castle.wardrobes) {
          g.setDifficulty('low');
          g.start(0, 4242);
          const gh = ghost();
          const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
          const fl = Math.hypot(fx, fz) || 1;
          const ux = fx / fl, uz = fz / fl;
          g.player.set(w.front.x, w.pos.y, w.front.z);
          g.yaw = Math.atan2(-(w.pos.x - w.front.x), -(w.pos.z - w.front.z));
          g.pitch = 0; g.grounded = true; g.vy = 0;
          gh.pos.set(w.front.x + ux * dist, w.pos.y, w.front.z + uz * dist);
          gh.yaw = facing
            ? Math.atan2(-(g.player.x - gh.pos.x), -(g.player.z - gh.pos.z))
            : Math.atan2(-(g.player.x - gh.pos.x), -(g.player.z - gh.pos.z)) + Math.PI;
          gh.state = 'chase'; gh.alert = 1; gh.path = []; gh.pathIdx = 0;
          gh.scratchT = 0; gh.scratchTargetId = ''; gh.stunT = 0;
          g.toggleHide(); const hid = !!g.hiddenIn;
          if (hid) {
            const locked = g.sawLocks.size > 0;
            if (wantLocked === null || locked === wantLocked) {
              return { w, ux, uz, locked, alert: gh.alert, state: gh.state };
            }
          }
        }
        return null;
      }
      const step = (secs) => {
        const gh = ghost();
        for (let i = 0; i < Math.round(secs * 30); i++) {
          g.elapsed += 1 / 30;
          g.updateGhost(gh, 1 / 30);
          if (g.phase !== 'playing') break;
        }
      };

      // A 未被看见（背对追击 6m，旧 bug 必锁）：不锁定，柜前徘徊 30 秒不抓
      {
        const f = findWardrobe(6, false);
        out.unseenFound = !!f;
        out.unseenLocked = f?.locked;
        if (f) {
          const gh = ghost();
          for (let k = 0; k < 6; k++) {
            gh.pos.set(f.w.front.x + f.ux * 1.3, f.w.pos.y, f.w.front.z + f.uz * 1.3);
            gh.state = 'alert'; gh.alert = 0.6; gh.path = []; gh.pathIdx = 0;
            step(5);
            if (g.phase !== 'playing') break;
          }
          out.unseenPhase = g.phase;
          out.unseenStillHidden = !!g.hiddenIn;
        }
      }

      // B 近距离亲眼看见（6m 正对）：锁定→柜前挠门警告→冲出逃脱+硬直
      {
        const f = findWardrobe(6, true, true);
        out.nearFound = !!f;
        out.nearLocked = f?.locked;
        if (f) {
          const gh = ghost();
          gh.pos.set(f.w.front.x + f.ux * 0.9, f.w.pos.y, f.w.front.z + f.uz * 0.9);
          gh.state = 'chase'; gh.alert = 1; gh.path = []; gh.pathIdx = 0;
          step(0.5);
          out.scratchWarn = gh.scratchT > 0 && g.phase === 'playing' && !!g.hiddenIn;
          g.tapWardrobe(0, 0); // 点屏幕冲出
          out.escaped = !g.hiddenIn && gh.stunT > 0 && g.invulnLeft(g.selfId) > 0;
          const px = gh.pos.x, pz = gh.pos.z;
          step(1);
          out.stunStill = Math.hypot(gh.pos.x - px, gh.pos.z - pz) < 0.01 && g.phase === 'playing';
        }
      }

      // C 近距离锁定不冲出：挠满 2 秒被拉出
      {
        const f = findWardrobe(6, true, true);
        if (f) {
          const gh = ghost();
          gh.pos.set(f.w.front.x + f.ux * 0.9, f.w.pos.y, f.w.front.z + f.uz * 0.9);
          gh.state = 'chase'; gh.alert = 1; gh.path = []; gh.pathIdx = 0;
          step(3);
          out.pulledOut = g.phase !== 'playing';
          out.pulledPhase = g.phase;
        }
      }

      // D 远距离看见（>12m 正对通视）：不锁定只搜查
      {
        let found = null;
        for (const d of [13, 15, 17, 19]) {
          const f = findWardrobe(d, true);
          if (f && !f.locked) { found = { d, locked: false }; break; }
          if (f && f.locked) { found = { d, locked: true }; break; }
        }
        out.far = found;
      }

      // E 锁定超时放弃：锁定后 21 秒未赶到，锁定清除
      {
        const f = findWardrobe(6, true, true);
        if (f) {
          const gh = ghost();
          gh.pos.set(f.w.front.x + f.ux * 30, f.w.pos.y, f.w.front.z + f.uz * 30);
          g.elapsed += 21;
          g.updateGhost(gh, 1 / 30);
          out.lockExpired = g.sawLocks.size === 0 && g.phase === 'playing';
        }
      }
      return out;
    }, map);
    console.log(map, JSON.stringify(res));
    check(`${map} 未被看见不锁定`, res.unseenFound && res.unseenLocked === false);
    check(`${map} 未被看见柜前徘徊30秒不抓`, res.unseenPhase === 'playing' && res.unseenStillHidden === true);
    check(`${map} 近距离看见锁定`, res.nearFound && res.nearLocked === true);
    check(`${map} 柜前挠门警告不秒抓`, res.scratchWarn === true);
    check(`${map} 警告期冲出逃脱+硬直免伤`, res.escaped === true && res.stunStill === true);
    check(`${map} 不冲出挠满被拉出`, res.pulledOut === true, `phase=${res.pulledPhase}`);
    check(`${map} 远距离看见不锁定`, !!res.far && res.far.locked === false, JSON.stringify(res.far));
    check(`${map} 锁定超时放弃`, res.lockExpired === true);
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'HIDE FAIRNESS ALL PASS' : `HIDE FAIRNESS FAILS=${fails}`);
process.exit(fails === 0 ? 0 : 1);
