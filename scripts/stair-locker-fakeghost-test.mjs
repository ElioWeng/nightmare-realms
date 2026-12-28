// 医院楼梯间更衣柜穿模修复 + 四图拐角假女鬼突脸 验证
// PHASE=before: 修前同机位截图 + 四图审计(柜位/楼梯间道具侵入)
// PHASE=after : 修后同机位截图 + 四图审计 + 医院西南梯真实物理上下双向
//               + 四图假女鬼各触发一次截图(突脸瞬间) + 冷却不重复
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4231;
const PHASE = process.env.PHASE || 'before';
const OUT = process.env.HOME + '/workspace/your_files/stair-locker-fakeghost/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const yawTo = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=hospital`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  const versionText = await page.evaluate(() => document.body.innerText.match(/版本\s*v\d+/)?.[0] ?? null);
  console.log('VERSION_TEXT', versionText, 'PHASE', PHASE);

  const startMap = async (map) => {
    await page.evaluate((m) => {
      const g = window.__game;
      g.setMap(m); g.setDifficulty('low'); g.start(0, 4242);
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, map);
    await page.waitForTimeout(1800);
  };
  const shotAt = async (name, x, y, z, yaw, pitch) => {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${OUT}${name}.png`, timeout: 120000 });
    console.log('shot', name);
  };

  const ONLY_WALK = !!process.env.ONLY_WALK;
  const ONLY_FAKE = !!process.env.ONLY_FAKE;
  const ONLY_SHOTS = !!process.env.ONLY_SHOTS;
  // ---- 医院西南梯同机位（Ma 截图机位近似：2F 入口平台望向 B 跑柜子 / A 跑中段望柜） ----
  await startMap('hospital');
  if (!ONLY_WALK && !ONLY_FAKE) {
  const locker = [-32.7, 11];
  await shotAt(`${PHASE}-hosp-stair-2f`, -29.4, 4, 8.1, yawTo(-29.4, 8.1, locker[0], locker[1]), -0.32);
  await shotAt(`${PHASE}-hosp-stair-mid`, -29.45, 1.1, 10.6, yawTo(-29.45, 10.6, locker[0], locker[1]), 0.12);
  await shotAt(`${PHASE}-hosp-stair-landing`, -30.6, 2, 13.1, yawTo(-30.6, 13.1, locker[0], locker[1]), 0.05);
  }
  if (!ONLY_WALK && !ONLY_FAKE && !ONLY_SHOTS) {
  // ---- 四图审计：柜位所在房间 + 楼梯间道具侵入 + 走廊柜 ----
  const STAIR_RECTS = {
    hospital: [[-34, -28, 7, 14], [-34, -28, -14, -7], [28, 34, 7, 14], [28, 34, -14, -7]],
    school: [[-30, -23, 9, 15], [23, 30, 9, 15], [-4, 4, -19, -11.5]],
    castle: [[-34, -26.8, -24, -15.4], [26.8, 34, -24, -15.4], [-34, -26.8, 7.4, 16], [26.8, 34, 7.4, 16], [-4.6, 4.6, -24, -15.4]],
    house: [[1.9, 3.4, -5.05, 0.95], [1.2, 6.8, 4.94, 6.26]],
  };
  const audits = {};
  for (const map of ['hospital', 'school', 'castle', 'house']) {
    await startMap(map);
    audits[map] = await page.evaluate((rects) => {
      const g = window.__game;
      const c = g.castle;
      const roomAt = (x, y, z) => {
        const hits = c.rooms.filter((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1
          && Math.abs((r.floor ?? 0) - Math.round(y / (g.mapId === 'castle' ? 5.4 : 4))) <= 0);
        hits.sort((a, b) => (a.x1 - a.x0) * (a.z1 - a.z0) - (b.x1 - b.x0) * (b.z1 - b.z0));
        return hits[0]?.name ?? '(无房间)';
      };
      const wardrobes = c.wardrobes.map((w) => ({
        id: w.id, kind: w.kind || 'wardrobe',
        pos: [+w.pos.x.toFixed(2), +w.pos.y.toFixed(2), +w.pos.z.toFixed(2)],
        floor: w.floor, room: roomAt(w.pos.x, w.pos.y, w.pos.z),
        inStair: rects.some(([x0, x1, z0, z1]) => w.pos.x > x0 && w.pos.x < x1 && w.pos.z > z0 && w.pos.z < z1),
      }));
      // 楼梯间道具侵入：中心落在梯块内、道具尺度(高0.4~3、平面<2.4m)、非透明
      const intrusions = [];
      for (const a of c.auditMeshes) {
        if (a.transparent) continue;
        const cx = (a.min[0] + a.max[0]) / 2, cy = (a.min[1] + a.max[1]) / 2, cz = (a.min[2] + a.max[2]) / 2;
        const sx = a.max[0] - a.min[0], sy = a.max[1] - a.min[1], sz = a.max[2] - a.min[2];
        if (sy < 0.4 || sy > 3.1 || sx > 2.4 || sz > 2.4) continue;
        if (!rects.some(([x0, x1, z0, z1]) => cx > x0 + 0.15 && cx < x1 - 0.15 && cz > z0 + 0.15 && cz < z1 - 0.15)) continue;
        intrusions.push({ c: [+cx.toFixed(2), +cy.toFixed(2), +cz.toFixed(2)], s: [+sx.toFixed(2), +sy.toFixed(2), +sz.toFixed(2)], name: a.name });
      }
      intrusions.sort((p, q) => q.s[0] * q.s[1] * q.s[2] - p.s[0] * p.s[1] * p.s[2]);
      const doors = c.roomDoors.map((d) => ({ id: d.id, x: +d.x?.toFixed?.(2), z: +d.z?.toFixed?.(2), floor: d.floor }));
      return {
        wardrobes, wardrobeCount: wardrobes.length,
        stairWardrobes: wardrobes.filter((w) => w.inStair),
        corridorWardrobes: wardrobes.filter((w) => /走廊|大厅|楼梯|前厅|玄关/.test(w.room) && w.kind === 'wardrobe'),
        intrusionCount: intrusions.length, intrusionsTop: intrusions.slice(0, 18),
        doors: g.mapId === 'hospital' ? doors : undefined,
        fakeGhost: typeof g.fakeGhostDebug === 'function' ? g.fakeGhostDebug() : null,
      };
    }, STAIR_RECTS[map]);
    console.log('AUDIT', map, JSON.stringify(audits[map], null, 1));
  }
  writeFileSync(`${OUT}audit-${PHASE}.json`, JSON.stringify({ versionText, audits }, null, 1));
  }

  if (PHASE === 'after' && !ONLY_SHOTS) {
    // ---- 医院西南梯真实物理上下双向（真人路线：走廊->梯门->A跑->平台->B跑->2F->原路返回） ----
    await startMap('hospital');
    const walk = ONLY_FAKE ? {} : await page.evaluate(async () => {
      const g = window.__game;
      cancelAnimationFrame(g.raf);
      const park = () => g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
      for (let i = 0; i < 90; i++) g.updateRoomDoorAnim(1 / 60);
      const walkTo = (tx, tz, maxSecs = 16) => {
        let stuckT = 0, lastX = g.player.x, lastZ = g.player.z, airborne = 0;
        const ys = [];
        for (let i = 0; i < maxSecs * 60; i++) {
          const dx = tx - g.player.x, dz = tz - g.player.z;
          if (Math.hypot(dx, dz) < 0.32) break;
          g.yaw = Math.atan2(-dx, -dz); g.pitch = 0;
          g.setMoveInput(0, 0.85);
          g.movePlayer(1 / 60);
          if (!g.grounded) airborne++;
          if (i % 20 === 0) ys.push(+g.player.y.toFixed(2));
          if (Math.hypot(g.player.x - lastX, g.player.z - lastZ) > 0.3) { lastX = g.player.x; lastZ = g.player.z; stuckT = 0; }
          else if (++stuckT > 180) break;
        }
        g.setMoveInput(0, 0);
        ys.push(+g.player.y.toFixed(2));
        return {
          end: [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)],
          reached: Math.hypot(tx - g.player.x, tz - g.player.z) < 0.5, airborne, ys,
        };
      };
      const out = {};
      park();
      g.player.set(-26.5, 0, 3.5); g.grounded = true; g.vy = 0;
      out.up1 = walkTo(-29.45, 7.7);           // 进梯门到入口平台
      out.up2 = walkTo(-29.45, 13.0);          // A跑上到折返平台 y2
      out.up3 = walkTo(-32.55, 13.0);          // 平台横移 B 跑侧
      out.up4 = walkTo(-32.55, 8.1);           // B跑上到 2F y4（旧柜子位置正下方梯段）
      out.up5 = walkTo(-26.5, 8);              // 出梯门回 2F 南走廊
      out.down0 = walkTo(-29.45, 7.7);         // 南走廊->梯门入口平台
      out.down1 = walkTo(-32.55, 8.1);         // 平台横移到 B 跑顶
      out.down2 = walkTo(-32.55, 13.0);
      out.down3 = walkTo(-29.45, 13.0);
      out.down4 = walkTo(-29.45, 7.7);
      out.down5 = walkTo(-26.5, 3.5);
      // 贴外墙/贴井道上行（旧柜子贴外墙侧）
      g.player.set(-30.2, 0, 7.7); g.grounded = true; g.vy = 0; park();
      out.hugWellUp = walkTo(-30.2, 13.0);
      out.hugOuterUp = walkTo(-33.1, 13.0);
      out.hugOuterB = walkTo(-33.1, 8.1);
      return out;
    });
    if (!ONLY_FAKE) {
      console.log('HOSP_STAIR_WALK', JSON.stringify(walk, null, 1));
      writeFileSync(`${OUT}walk-after.json`, JSON.stringify(walk, null, 1));
      await page.evaluate(() => window.__game.loop()); // 走梯段 cancel 了 raf，重启主循环
    }

    // ---- 四图假女鬼：各触发一次截图 + 冷却内不重复 ----
    const fakeResults = {};
    if (!ONLY_WALK) {
    for (const map of ['school', 'castle', 'hospital', 'house']) {
      await startMap(map);
      const info = await page.evaluate(() => window.__game.fakeGhostDebug());
      const pt = info.points[0];
      // 站到触发点朝向假鬼现身位（近距离突脸机位）
      const px = pt.trigger[0], py = pt.trigger[1], pz = pt.trigger[2];
      await page.evaluate(([x, y, z, yaw]) => {
        const g = window.__game;
        g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0; g.grounded = true; g.vy = 0;
        g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      }, [px, py, pz, yawTo(px, pz, pt.spawn[0], pt.spawn[2])]);
      await page.waitForTimeout(400);
      const fired = await page.evaluate(() => window.__game.forceFakeGhost(0));
      await page.waitForTimeout(3200); // 无头低帧：等新帧真正渲染出来再截突脸瞬间
      await page.screenshot({ path: `${OUT}fakeghost-${map}.png`, timeout: 120000 });
      const state1 = await page.evaluate(() => window.__game.fakeGhostDebug());
      // 确定性步进消散（无头帧时被 dt 上限拉长，真实等待不等于游戏时间）
      await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 12; i++) g.updateFakeGhost(0.1); });
      const state2 = await page.evaluate(() => window.__game.fakeGhostDebug());
      const refire = await page.evaluate(() => window.__game.forceFakeGhost(0)); // 冷却内应拒绝
      fakeResults[map] = { point: pt, fired, visibleDuring: state1.active, visibleAfter: state2.active, refireInCooldown: refire, cooldownLeft: state2.points[0].cooldownLeft };
      console.log('FAKEGHOST', map, JSON.stringify(fakeResults[map]));
    }
    writeFileSync(`${OUT}fakeghost-after.json`, JSON.stringify(fakeResults, null, 1));
    }
  }
  await browser.close();
} finally { server.kill(); }
