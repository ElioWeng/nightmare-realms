// Ma 12-27晚:每个门都检查一遍(101/107开门白点)+学校下雨验证
// 三图每扇房间门逐扇:站门前跑剔除->锁状态=挂锁视觉->开门(锁门须拒绝)->关门->记录
// 白点:全场景 Points 粒子计数(浮尘须为0;学校雨丝只在室外区)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4229, BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.HOME + '/workspace/your_files/every-door';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!ok) fails++; };
const report = {};
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  for (const map of ['school', 'castle', 'hospital', 'house']) {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
    await page.addInitScript(() => localStorage.setItem('nightmare-intro-off', '1'));
    await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
    const res = await page.evaluate(() => {
      const g = window.__game;
      g.setDifficulty('low'); g.start(0, 20251227);
      g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
      const doors = [];
      for (const d of g.castle.roomDoors) {
        // 站门前(走廊侧)让距离剔除真跑
        g.player.set(d.x + d.nx * 2, d.floor * g.floorH, d.z + d.nz * 2);
        g.updateCulling();
        const locked = g.doorLocked(d.id);
        const lockVisible = !!d.lockMesh?.visible;
        g.applyRoomDoorState(d.id, true);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        const opened = g.roomDoorOpen(d.id);
        const lockAfterOpen = !!d.lockMesh?.visible;
        g.applyRoomDoorState(d.id, false);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        const closed = !g.roomDoorOpen(d.id);
        let styleParts = 0; d.pivot.traverse((o) => { if (o.isMesh) styleParts++; });
        // 门上方缝隙:门扇顶高 vs 门洞高(学校2.5/医院2.45/古堡2.8)
        d.pivot.updateMatrixWorld(true);
        let topY = 0;
        d.pivot.traverse((o) => {
          if (o.isMesh && o.geometry?.boundingBox !== undefined) {
            o.geometry.computeBoundingBox();
            const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
            topY = Math.max(topY, bb.max.y - d.floor * g.floorH);
          }
        });
        const doorH = g.mapId === 'school' ? 2.5 : g.mapId === 'castle' ? 2.8 : 2.45;
        const topGap = +(doorH - topY).toFixed(3);
        doors.push({
          id: d.id, floor: d.floor, x: +d.x.toFixed(1), z: +d.z.toFixed(1),
          locked, lockVisible, opened, lockAfterOpen, closed, styleParts, topGap,
          ok: lockVisible === locked && opened === !locked && closed
            && (!opened || !lockAfterOpen) && styleParts >= 2 && topGap <= 0.04,
        });
      }
      const points = [];
      g.castle.group.traverse((o) => {
        if (o.isPoints) points.push({
          n: o.geometry.attributes.position.count,
          draw: o.geometry.drawRange.count === Infinity ? o.geometry.attributes.position.count : o.geometry.drawRange.count,
          visible: o.visible, isRain: o === g.castle.rain,
        });
      });
      // 雨丝位置全在室外区校验(学校)
      let rainIndoor = -1;
      if (g.castle.rain) {
        rainIndoor = 0;
        const a = g.castle.rain.geometry.attributes.position.array;
        for (let i = 0; i < a.length; i += 3) {
          const x = a[i], z = a[i + 2];
          const outdoor = (x > -20.5 && x < 20.5 && z > -8.5 && z < 15.5)
            || (z >= 14.5 && z < 56.5) || z < -18.5 || Math.abs(x) > 29.5;
          if (!outdoor) rainIndoor++;
        }
      }
      return { doors, points, rainIndoor };
    });
    report[map] = res;
    const bad = res.doors.filter((d) => !d.ok);
    console.log(map, `doors=${res.doors.length} locked=${res.doors.filter((d) => d.locked).length} bad=${bad.length}`,
      'points=', JSON.stringify(res.points), 'rainIndoor=', res.rainIndoor);
    if (bad.length) console.log('BAD', JSON.stringify(bad.slice(0, 10)));
    check(`${map} 每扇门逐门检查(${res.doors.length}扇)`, bad.length === 0);
    const dustPts = res.points.filter((p) => !p.isRain);
    check(`${map} 浮尘白点粒子为0`, dustPts.every((p) => p.n === 0), JSON.stringify(dustPts));
    if (map === 'school') {
      check('学校雨丝存在且只在室外', res.points.some((p) => p.isRain && p.n > 1000) && res.rainIndoor === 0,
        `rainIndoor=${res.rainIndoor}`);
      // 101/107 开门同角度复查截图 + 中庭雨景
      const shotDoor = async (code, file) => {
        await page.evaluate((code) => {
          const g = window.__game;
          g.start(0, 20251227);
          g.ghosts.forEach((gh) => { gh.waitTimer = 99999; gh.pos.set(0, -60, 0); });
          g.applyPuzzleSync({ ...g.puzzle, duty: true }); // 解锁101
          const d = g.castle.roomDoors[g.castle.puzzle.doorIdByCode[code]];
          g.applyRoomDoorState(d.id, true);
          for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
          g.player.set(d.x + d.nx * 2.9, d.floor * g.floorH, d.z + d.nz * 2.9);
          g.vy = 0; g.grounded = true;
          g.yaw = Math.atan2(-(d.x - g.player.x), -(d.z - g.player.z));
          g.pitch = -0.05;
        }, code);
        await sleep(1600);
        await page.screenshot({ path: `${OUT}/${file}`, timeout: 120000 });
      };
      await shotDoor('107', 'school-107-open-no-dots.png');
      await shotDoor('101', 'school-101-open-no-dots.png');
      await page.evaluate(() => {
        const g = window.__game;
        g.player.set(0, 0, 12); g.vy = 0; g.grounded = true;
        g.yaw = Math.PI; g.pitch = 0.08; // 面向北教学楼立面看中庭雨
      });
      await sleep(1600);
      await page.screenshot({ path: `${OUT}/school-courtyard-rain.png`, timeout: 120000 });
      // 雨声状态:室外/室内
      const rainAudio = await page.evaluate(async () => {
        const g = window.__game;
        g.player.set(0, 0, 12);
        await new Promise((r) => setTimeout(r, 700));
        const outdoor = g.audio.getRainLevel();
        g.player.set(0, 0, -9.75);
        await new Promise((r) => setTimeout(r, 700));
        const indoor = g.audio.getRainLevel();
        return { outdoor, indoor };
      });
      console.log('rainAudio', JSON.stringify(rainAudio));
      check('雨声室外响/室内闷', rainAudio.outdoor === 1 && rainAudio.indoor > 0 && rainAudio.indoor < 0.5);
      // Ma定规则:104合闸后2-5F楼梯全解锁,推进房锁保留
      const stairCheck = await page.evaluate(() => {
        const g = window.__game;
        g.start(0, 20251227);
        const pz = g.castle.puzzle;
        const before = pz.stairDoorIds.filter((sd) => g.doorLocked(sd.id)).length;
        g.applyPuzzleSync({ ...g.puzzle, duty: true, uv: true, fuse: true, power: true });
        const afterLocked = pz.stairDoorIds.filter((sd) => g.doorLocked(sd.id)).length;
        const room305 = g.doorLocked(pz.doorIdByCode['305']);
        const room501 = g.doorLocked(pz.doorIdByCode['501']);
        return { total: pz.stairDoorIds.length, before, afterLocked, room305, room501 };
      });
      console.log('stairUnlock', JSON.stringify(stairCheck));
      check('合闸后楼梯门全解锁/推进房仍锁',
        stairCheck.before === stairCheck.total && stairCheck.afterLocked === 0 && stairCheck.room305 && stairCheck.room501);
      // 写实第三轮截图:走廊/教室
      await page.evaluate(() => {
        const g = window.__game;
        g.player.set(-14, 0, -9.75); g.vy = 0; g.grounded = true;
        g.yaw = -Math.PI / 2; g.pitch = -0.04;
      });
      await sleep(1500);
      await page.screenshot({ path: `${OUT}/school-corridor-realism3.png`, timeout: 120000 });
    }
    if (map === 'castle') {
      await page.evaluate(() => {
        const g = window.__game;
        const d = g.castle.roomDoors[3];
        g.applyRoomDoorState(d.id, false);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        g.player.set(d.x + d.nx * 3, d.floor * g.floorH, d.z + d.nz * 3);
        g.vy = 0; g.grounded = true;
        g.yaw = Math.atan2(-(d.x - g.player.x), -(d.z - g.player.z));
        g.pitch = -0.03;
      });
      await sleep(1500);
      await page.screenshot({ path: `${OUT}/castle-door-heavy-wood.png`, timeout: 120000 });
    }
    if (map === 'hospital') {
      // 门扇穿模:开门后朝门扇走,镜头/身体不得进门扇
      const clip = await page.evaluate(() => {
        const g = window.__game;
        const d = g.castle.roomDoors.find((x) => x.floor === 1) || g.castle.roomDoors[0];
        g.applyRoomDoorState(d.id, true);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        // 站门扇外侧中点外 1.2m,朝门扇中心走 3 秒
        const tx = -d.nz, tz = d.nx;
        const hx = d.x - tx * d.width / 2, hz = d.z - tz * d.width / 2;
        const e = 1, baseRy = d.pivot.userData.baseRy;
        const th = baseRy + d.swing * e * 1.85;
        const dirx = Math.cos(th), dirz = -Math.sin(th);
        const cx = hx + dirx * d.width / 2, cz = hz + dirz * d.width / 2;
        // 门扇法线方向站位
        const nx2 = -dirz, nz2 = dirx;
        g.player.set(cx + nx2 * 1.3, d.floor * g.floorH, cz + nz2 * 1.3);
        g.vy = 0; g.grounded = true;
        let minDist = 99;
        for (let i = 0; i < 180; i++) {
          g.yaw = Math.atan2(-(cx - g.player.x), -(cz - g.player.z));
          g.setMoveInput(0, 0.9); g.movePlayer(1 / 60);
          // 到门扇线段距离
          const vx = g.player.x - hx, vz = g.player.z - hz;
          const proj = Math.max(0, Math.min(d.width, vx * dirx + vz * dirz));
          const dd = Math.hypot(g.player.x - (hx + dirx * proj), g.player.z - (hz + dirz * proj));
          minDist = Math.min(minDist, dd);
        }
        g.setMoveInput(0, 0);
        return { minDist: +minDist.toFixed(3) };
      });
      console.log('doorClip', JSON.stringify(clip));
      check('医院开门门扇不穿模(身体距门扇>=0.25m)', clip.minDist >= 0.25);
      await page.evaluate(() => {
        const g = window.__game;
        const d = g.castle.roomDoors.find((x) => x.floor === 1) || g.castle.roomDoors[0];
        g.applyRoomDoorState(d.id, false);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        g.player.set(d.x + d.nx * 3.2, d.floor * g.floorH, d.z + d.nz * 3.2);
        g.vy = 0; g.grounded = true;
        g.yaw = Math.atan2(-(d.x - g.player.x), -(d.z - g.player.z));
        g.pitch = 0.12;
      });
      await sleep(1400);
      await page.screenshot({ path: `${OUT}/hospital-door-top-gap.png`, timeout: 120000 });
      // 女鬼贴脸必抓 + 玩家卡死3秒穿过
      const ghostTest = await page.evaluate(async () => {
        const g = window.__game;
        g.start(0, 20251227);
        g.hospQ.power = true;
        const gh = g.ghosts[0];
        g.player.set(0, 8, 0); g.vy = 0; g.grounded = true; // 医院3F开阔处
        gh.pos.set(0.8, 8, 0); gh.state = 'chase'; gh.waitTimer = 0;
        for (let i = 0; i < 120 && g.phase === 'playing'; i++) g.updateGhost(gh, 1 / 60);
        const caught = g.phase !== 'playing';
        // 卡死穿过:贴墙朝墙走3秒+
        g.start(0, 20251227);
        g.ghosts.forEach((x) => { x.waitTimer = 99999; x.pos.set(0, -60, 0); });
        const d = g.castle.roomDoors.find((x) => x.floor === 0);
        g.applyRoomDoorState(d.id, false);
        for (let i = 0; i < 14; i++) g.updateRoomDoorAnim(0.1);
        g.player.set(d.x + d.nx * 0.55, 0, d.z + d.nz * 0.55);
        g.vy = 0; g.grounded = true;
        g.yaw = Math.atan2(-(d.x - g.player.x), -(d.z - g.player.z));
        const before = { x: g.player.x, z: g.player.z };
        g.setMoveInput(0, 1);
        for (let i = 0; i < 60 * 4; i++) g.movePlayer(1 / 60);
        g.setMoveInput(0, 0);
        const moved = Math.hypot(g.player.x - before.x, g.player.z - before.z);
        const side = (g.player.x - d.x) * d.nx + (g.player.z - d.z) * d.nz;
        return { caught, phase: g.phase, moved: +moved.toFixed(2), side: +side.toFixed(2) };
      });
      console.log('ghostTest', JSON.stringify(ghostTest));
      check('女鬼贴脸必抓', ghostTest.caught);
      check('玩家卡死3秒穿过堵门', ghostTest.side < -0.3, `moved=${ghostTest.moved} side=${ghostTest.side}`);
    }
    if (map === 'house') {
      const houseTest = await page.evaluate(() => {
        const g = window.__game;
        g.start(0, 20251227);
        g.ghosts.forEach((x) => { x.waitTimer = 99999; x.pos.set(0, -60, 0); });
        const spawn = { x: g.player.x, y: g.player.y, z: g.player.z };
        // 驱魔长按
        g.player.set(2, 0, -5.2); g.vy = 0; g.grounded = true;
        g.setMoveInput(0, 0);
        // 模拟长按交互:interactHeld 字段名探测
        g.reviveHoldLocal = true;
        for (let i = 0; i < 60 * 6; i++) g.updateQuest(1 / 60);
        g.reviveHoldLocal = false;
        const exorcised = g.houseQ.exorcised;
        g.houseQ.stage = 4;
        g.player.set(0, 4, 14.2);
        g.reviveHoldLocal = true;
        for (let i = 0; i < 60 * 5 && g.phase === 'playing'; i++) g.updateQuest(1 / 60);
        g.reviveHoldLocal = false;
        return { spawn, exorcised, phase: g.phase, gateOpen: g.houseQ.gateOpen };
      });
      console.log('houseTest', JSON.stringify(houseTest));
      check('旧宅出生客厅/驱魔/04:00铁门通关', houseTest.spawn.y === 4 && houseTest.exorcised && houseTest.gateOpen);
      await page.evaluate(() => {
        const g = window.__game;
        g.start(0, 20251227);
        g.ghosts.forEach((x) => { x.waitTimer = 99999; x.pos.set(0, -60, 0); });
        g.player.set(0, 4, 6.5); g.yaw = 0; g.pitch = -0.03;
      });
      await sleep(1500);
      await page.screenshot({ path: `${OUT}/house-living.png`, timeout: 120000 });
    }
    await page.close();
  }
  // 英文主页截图
  {
    const p3 = await browser.newPage({ viewport: { width: 844, height: 900 } });
    await p3.addInitScript(() => { localStorage.setItem('nightmare-intro-off', '1'); localStorage.setItem('nightmare-lang', 'en'); });
    await p3.goto(`${BASE}/?map=school`, { waitUntil: 'load' });
    await p3.waitForFunction(() => window.__game, null, { timeout: 180000 });
    await sleep(2500);
    const txt = await p3.evaluate(() => document.body.innerText.slice(0, 600));
    console.log('EN HOME:', txt.replace(/\n+/g, ' | '));
    check('英文主页', /START GAME|Settings|CO-OP|Tap to select/.test(txt));
    await p3.screenshot({ path: `${OUT}/home-english.png`, timeout: 120000 });
    await p3.close();
  }
  await browser.close();
} finally {
  server.kill();
}
writeFileSync(`${OUT}/every-door-report.json`, JSON.stringify(report, null, 1));
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
