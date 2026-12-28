// 古堡写实重建截图：最高画质（扫描道具懒加载）出生竖/横屏 + 大厅 + 关键房间
// 用法：node scripts/realism3-castle-shots.mjs（自起 vite dev 4197，输出 your_files/realism3/after-castle-*.png）
import { chromium } from 'playwright-core';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const PORT = 4197;
const OUT = process.env.HOME + '/workspace/your_files/realism3/';
mkdirSync(OUT, { recursive: true });
// 独立 outDir 构建+预览（dev 模式 unbundled 在并发负载下 __game 起不来；不碰共享 dist）
if (!process.env.SKIP_BUILD) execSync('npx vite build --outDir /tmp/castle-dist --emptyOutDir',
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'inherit' });
const server = spawn('npx', ['vite', 'preview', '--outDir', '/tmp/castle-dist', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, viewport, pos, lookAt, pitch]
const SHOTS = [
  ['spawn-portrait', [360, 640], [0, 0, 22.6], [0, 0, 10], 0.10],
  ['spawn-landscape', [640, 360], [0, 0, 22.6], [0, 0, 10], 0.08],
  ['gatehall', [640, 360], [-3.2, 0, 14.6], [3.5, 0, 4], 0.02],
  ['banquet', [640, 360], [3.6, 0, -2.0], [-2.5, 0, -16], 0.03],
  ['mainhall', [640, 360], [0, 0, 5.6], [0, 0, -8], 0.04],
  ['kitchen', [640, 360], [-9.8, 0, -15.6], [-20, 0, -21], 0.02],
  ['chapel', [640, 360], [17.4, 0, -14.8], [17.4, 0, -23], 0.05],
  ['master', [640, 360], [-9.6, 5.4, -15.6], [-16, 5.4, -21], 0.0],
  ['library', [640, 360], [21.2, 5.4, -5.4], [29, 5.4, -11], 0.0],
];

try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  // 先 high 起游戏，start 后再切 max 懒加载扫描件
  await ctx.addInitScript(() => localStorage.setItem('nightmare-quality3', 'high'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (msg) => { if (msg.type() === 'error') console.log('CONSOLE', msg.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__game, null, { timeout: 600000 });
  console.log('game ready');
  await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 777); g.setFpsCap(30); g.setQualityMode('max');
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    // 冻结渲染循环让主线程解码扫描模型贴图（swiftshader max 帧太慢会饿死 GLTF 加载）
    cancelAnimationFrame(g.raf);
  });
  for (let i = 0; i < 30; i++) {
    const st = await page.evaluate(() => window.__game.getDebugState().scanned).catch(() => null);
    console.log('scanned poll', i, JSON.stringify(st));
    if (st?.group && st.placements > 0) break;
    await sleep(20000);
  }
  console.log('scanned wait done');
  for (const [name, vp, pos, look, pitch] of SHOTS) {
    console.log('shooting', name);
    await page.setViewportSize({ width: vp[0], height: vp[1] });
    const yaw = Math.atan2(-(look[0] - pos[0]), -(look[2] - pos[2]));
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [...pos, yaw, pitch]);
    // 渲染循环保持冻结（swiftshader max 连续帧会饿死一切），手动摆相机/手电/烛光池后单帧渲染
    await page.evaluate(() => {
      const g = window.__game;
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      g.prevCamYaw = g.yaw; g.prevCamPitch = g.pitch; // 防后处理运动模糊把单帧截图拖花
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      const fwd = {
        x: -Math.sin(g.yaw) * Math.cos(g.pitch), y: Math.sin(g.pitch),
        z: -Math.cos(g.yaw) * Math.cos(g.pitch),
      };
      g.flashlight.position.set(
        g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18,
        g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(
        g.camera.position.x + fwd.x * 14, g.camera.position.y + fwd.y * 14,
        g.camera.position.z + fwd.z * 14);
      g.flashTarget.updateMatrixWorld();
      const sorted = [...g.castle.candles].sort((a, b) =>
        a.pos.distanceToSquared(g.camera.position) - b.pos.distanceToSquared(g.camera.position));
      const picked = [];
      for (const c of sorted) {
        if (picked.length >= g.candleLights.length) break;
        if (picked.every((o) => o.pos.distanceToSquared(c.pos) > 10.24)) picked.push(c);
      }
      g.candleLights.forEach((light, i) => {
        const c = picked[i];
        if (c) { light.position.copy(c.pos); light.intensity = g.theme.lampIntensity; }
      });
      if (g.volCone) g.volCone.visible = false; // 冻结循环时体积光锥不跟相机，截图隐藏
      g.updateCulling();
    });
    await page.waitForTimeout(600);
    const info = await page.evaluate(() => {
      const g = window.__game;
      let replaceableVisible = 0, replaceableTotal = 0, meshes = 0;
      g.castle.group.traverse((o) => {
        if (o.userData.replaceable) { replaceableTotal++; if (o.visible) replaceableVisible++; }
        if (o.isMesh) meshes++;
      });
      const byModel = {};
      for (const pl of g.castle.scannedPlacements ?? []) byModel[pl.model] = (byModel[pl.model] ?? 0) + 1;
      return { scanned: g.getDebugState().scanned, byModel, replaceableTotal, replaceableVisible, meshes };
    });
    const dataUrl = await page.evaluate(() => {
      const g = window.__game;
      g.renderFrame(performance.now() / 1000);
      return g.renderer.domElement.toDataURL('image/png');
    });
    writeFileSync(`${OUT}after-castle-${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('shot', name, JSON.stringify(info));
  }
  await ctx.close();
  await browser.close();
} finally {
  server.kill();
}
