// 学校写实轮截图：最高档，单页面复用（建图昂贵），等扫描道具加载完再逐机位截
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4197;
const OUT = process.env.HOME + '/workspace/your_files/realism3/';
mkdirSync(OUT, { recursive: true });
// preview 而非 dev：多代理并行改文件时 dev HMR 会反复重载页面、__game 永远等不到
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// [name, w, h, x, y, z, yaw, pitch]
const shots = [
  ['after-school-spawn-portrait', 390, 844, -2.6, 0, 7.6, -0.16, 0.05],
  ['after-school-spawn-landscape', 960, 540, -2.6, 0, 7.6, -0.16, 0.03],
  ['after-school-corridor', 960, 540, -19, 4, -9.7, -Math.PI / 2 + 0.12, -0.02],
  ['after-school-classroom', 960, 540, -17.1, 4, -12.2, 0.97, -0.06],
  ['after-school-classroom-front', 960, 540, -23, 4, -17.6, Math.PI - 0.25, -0.1],
  ['after-school-office204', 960, 540, -5.1, 4, -12.5, 0.85, -0.05],
  ['after-school-archive102', 960, 540, -5.1, 0, -12.5, 0.85, -0.03],
];
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  await ctx.addInitScript(() => localStorage.setItem('nightmare-quality3', 'high'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)));
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`,
    { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.waitForFunction(() => window.__game, null, { timeout: 600000 });
  const info = await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 777); g.setFpsCap(30); g.setQualityMode('max'); cancelAnimationFrame(g.raf);
    const by = {};
    for (const p of g.castle.scannedPlacements ?? []) by[p.model] = (by[p.model] ?? 0) + 1;
    return { placements: g.castle.scannedPlacements?.length ?? 0, by };
  });
  console.log('placements', JSON.stringify(info));
  for (let i = 0; i < 30; i++) {
    const s = await page.evaluate(() => window.__game.getDebugState().scanned);
    console.log('scan poll', i, JSON.stringify(s));
    if (s.group && s.placements > 0) break;
    await page.waitForTimeout(10000);
  }
  console.log('scanned', JSON.stringify(
    await page.evaluate(() => window.__game.getDebugState().scanned)));
  for (const [name, w, h, x, y, z, yaw, pitch] of shots) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(800);
    const dataUrl = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      g.prevCamYaw = g.yaw; g.prevCamPitch = g.pitch;
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      const fwd = { x: -Math.sin(g.yaw) * Math.cos(g.pitch), y: Math.sin(g.pitch), z: -Math.cos(g.yaw) * Math.cos(g.pitch) };
      g.flashlight.position.set(g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18, g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(g.camera.position.x + fwd.x * 14, g.camera.position.y + fwd.y * 14, g.camera.position.z + fwd.z * 14);
      g.flashTarget.updateMatrixWorld();
      if (g.volCone) g.volCone.visible = false;
      g.updateCulling();
      g.renderFrame(performance.now() / 1000);
      return g.renderer.domElement.toDataURL('image/png');
    }, [x, y, z, yaw, pitch]);
    writeFileSync(`${OUT}${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('shot', name);
  }
  await browser.close();
} finally { server.kill(); }
