// 旧宅楼梯根治验证：真人路线（出生->梯脚->正对直走上平台->转入前厅->直走下来）
// + 贴左/贴右/斜走 + B1 双向。真实物理 movePlayer 逐帧，不跳、不预设横移。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4223;
const OUT = process.env.HOME + '/workspace/your_files/house-stair-landing/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); // 竖屏真机比例
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=house`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  const versionText = await page.evaluate(() => document.body.innerText.match(/版本\s*v\d+/)?.[0] ?? null);
  await page.screenshot({ path: `${OUT}home-version-portrait.png`, timeout: 120000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 4242);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
  });
  await page.waitForTimeout(2000);

  const result = await page.evaluate(async () => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    const park = () => g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    // 真人会点门开门：路线前把沿途门开好并等动画停稳（碰撞同步）
    for (const d of g.castle.roomDoors) g.applyRoomDoorState(d.id, true);
    for (let i = 0; i < 90; i++) g.updateRoomDoorAnim(1 / 60);
    // 朝目标点推摇杆（yaw 对准目标，前推 0.85 不奔跑），逐帧真实物理
    const walkTo = (tx, tz, maxSecs = 14) => {
      const traj = [];
      let stuckT = 0, lastX = g.player.x, lastZ = g.player.z, airborne = 0;
      for (let i = 0; i < maxSecs * 60; i++) {
        const dx = tx - g.player.x, dz = tz - g.player.z;
        if (Math.hypot(dx, dz) < 0.32) break;
        g.yaw = Math.atan2(-dx, -dz); g.pitch = 0;
        g.setMoveInput(0, 0.85);
        g.movePlayer(1 / 60);
        if (!g.grounded) airborne++;
        if (i % 30 === 0) traj.push([+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)]);
        if (Math.hypot(g.player.x - lastX, g.player.z - lastZ) > 0.3) { lastX = g.player.x; lastZ = g.player.z; stuckT = 0; }
        else if (++stuckT > 180) break; // 3秒无进展=卡住
      }
      g.setMoveInput(0, 0);
      traj.push([+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)]);
      return { end: traj[traj.length - 1], reached: Math.hypot(tx - g.player.x, tz - g.player.z) < 0.45, airborne, traj };
    };
    // 固定朝向直推（不转向修正）：验直走不卡、y 单调
    const pushStraight = (x, y, z, yaw, ix, secs, stop) => {
      park();
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0; g.grounded = true; g.vy = 0;
      const ys = []; let airborne = 0, stuckT = 0, lastX = x, lastZ = z;
      g.setMoveInput(ix, 0.85);
      for (let i = 0; i < secs * 60; i++) {
        if (stop && stop(g.player)) break;
        g.movePlayer(1 / 60);
        if (!g.grounded) airborne++;
        if (i % 20 === 0) ys.push(+g.player.y.toFixed(2));
        if (Math.hypot(g.player.x - lastX, g.player.z - lastZ) > 0.3) { lastX = g.player.x; lastZ = g.player.z; stuckT = 0; }
        else stuckT++;
      }
      g.setMoveInput(0, 0);
      ys.push(+g.player.y.toFixed(2));
      const monoUp = ys.every((v, i) => i === 0 || v >= ys[i - 1] - 0.03);
      const monoDown = ys.every((v, i) => i === 0 || v <= ys[i - 1] + 0.03);
      return { end: [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)], ys, monoUp, monoDown, airborne, stuckFrames: stuckT };
    };
    const out = {};
    // 真人路线：出生(0,4,-4.35) -> 玄关南门 -> 大厅 -> 梯脚 -> 直上平台 -> 西转前厅
    park();
    out.spawn = [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)];
    out.toHall = walkTo(0, -2.2);
    out.toStairFoot = walkTo(2.65, 1.7);
    out.upStraight = pushStraight(g.player.x, g.player.y, g.player.z, 0, 0, 4.5, (p) => p.y >= 7.99 && p.z < -5.5); // 正对北直推
    out.toFrontHall = walkTo(-0.6, -4.6);
    out.backToLanding = walkTo(2.65, -5.65);
    out.downStraight = pushStraight(g.player.x, g.player.y, g.player.z, Math.PI, 0, 4.5, (p) => p.y <= 4.01 && p.z > 1.5); // 正对南直推下
    // 贴左/贴右/斜走上行
    out.hugLeft = pushStraight(2.24, 4, 1.7, 0, 0, 4.5, (p) => p.y >= 7.99 && p.z < -5.5);
    out.hugRight = pushStraight(3.06, 4, 1.7, 0, 0, 4.5, (p) => p.y >= 7.99 && p.z < -5.5);
    out.diagonal = pushStraight(2.3, 4, 1.7, 0, 0.55, 4.5, (p) => p.y >= 7.99 && p.z < -5.5);
    out.hugLeftDown = pushStraight(2.24, 8, -5.65, Math.PI, 0, 4.5, (p) => p.y <= 4.01 && p.z > 1.5);
    // B1：厨房 -> 平台 -> 直走下 -> B1内 -> 直走上 -> 转北回厨房
    g.player.set(7.4, 4, 4.2); g.grounded = true; g.vy = 0; park();
    out.b1ToLanding = walkTo(7.4, 5.6);
    out.b1DownStraight = pushStraight(g.player.x, g.player.y, g.player.z, Math.PI / 2, 0, 4.5, (p) => p.y <= 0.01 && p.x < 0.9); // 朝西直推下
    out.b1Inside = walkTo(0.6, 4.2);
    out.b1BackToFoot = walkTo(0.6, 5.6);
    out.b1UpStraight = pushStraight(g.player.x, g.player.y, g.player.z, -Math.PI / 2, 0, 5, (p) => p.y >= 3.99 && p.x > 7.1); // 朝东直推上
    out.b1ToKitchen = walkTo(7.4, 4.2);
    out.b1HugNorth = pushStraight(0.6, 0, 5.3, -Math.PI / 2, 0, 5, (p) => p.y >= 3.99 && p.x > 7.1);
    out.b1Diagonal = pushStraight(0.6, 0, 5.9, -Math.PI / 2, 0.55, 5, (p) => p.y >= 3.99 && p.x > 7.1);
    return out;
  });
  console.log('VERSION_TEXT', versionText);
  console.log('HOUSE_STAIR_LANDING', JSON.stringify(result, null, 1));
  writeFileSync(`${OUT}trajectory.json`, JSON.stringify({ versionText, ...result }, null, 1));

  // 竖屏同机位截图：梯脚仰视 / 梯顶平台 / B1梯顶
  const shots = process.env.SKIP_SHOTS ? [] : [
    ['stair-foot-portrait', 2.65, 4, 2.6, 0, -0.05],
    ['stair-top-landing-portrait', 2.65, 8, -5.65, Math.PI, -0.18], // 站平台回望梯段+前厅
    ['stair-top-from-hall-portrait', -0.6, 8, -4.6, -Math.PI / 2 - 0.5, -0.1],
    ['b1-top-landing-portrait', 7.4, 4, 5.6, Math.PI / 2, -0.15],
  ];
  for (const [name, x, y, z, yaw, pitch] of shots) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.loop?.();
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}${name}.png`, timeout: 120000 });
    console.log('shot', name);
  }
  await browser.close();
} finally { server.kill(); }
