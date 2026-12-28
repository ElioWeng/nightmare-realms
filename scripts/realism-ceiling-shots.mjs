// 四图写实天花板轮竖屏截图（最高画质）:先 npm run build
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4241;
const OUT = process.env.HOME + '/workspace/your_files/realism-ceiling/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// [map, name, x, y, z, yaw, pitch]
const SHOTS = [
  ['school', 'school-classroom', -28.6, 4, -12.4, -0.62, 0.06],
  ['school', 'school-corridor', -20.5, 4, -10.1, -1.57, 0.04],
  ['castle', 'castle-hall', 0, 0, 5.6, 0, 0.14],
  ['castle', 'castle-corridor', -13.3, 0, 0, 0, 0.06],
  ['hospital', 'hospital-corridor', -16, 0, -8, -1.57, 0.05],
  ['hospital', 'hospital-hall', 0, 0, 6, 0, 0.05],
  ['house', 'house-living', 0, 4, -4.35, 3.14, 0.03],
  ['house', 'house-daughter', -3.6, 8, -2.2, 1.45, 0.02],
];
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
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 200)));
  let curMap = '';
  for (const [map, name, x, y, z, yaw, pitch] of SHOTS.filter((s) => !process.env.ONLY || process.env.ONLY.split(',').includes(s[1]))) {
    if (map !== curMap) {
      curMap = map;
      await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
      await page.evaluate(() => {
        const g = window.__game;
        g.setQualityMode?.('max');
        g.setDifficulty('low'); g.start(0, 4242);
      });
      await page.waitForTimeout(6000);
    }
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.lightningT = -1; g.lightningNext = 99999;
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(2200);
    const { dataUrl, dbg } = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.lightningT = -1; g.lightningNext = 99999;
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      g.prevCamYaw = g.yaw; g.prevCamPitch = g.pitch;
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      const fwd = { x: -Math.sin(g.yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(g.yaw) * Math.cos(pitch) };
      g.flashlight.position.set(g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18, g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(g.camera.position.x + fwd.x * 11, g.camera.position.y + fwd.y * 11 - 0.35, g.camera.position.z + fwd.z * 11);
      g.flashTarget.updateMatrixWorld();
      if (g.volCone) g.volCone.visible = false;
      g.updateCulling();
      g.renderFrame(performance.now() / 1000);
      let tris = 0, meshes = 0;
      g.scene.traverse((o) => { if (o.isMesh && o.visible) meshes++; });
      const stats = g.castle.group.children.find((c) => c.name === 'realism-pass')?.userData.stats;
      return { dataUrl: g.renderer.domElement.toDataURL('image/png'),
        dbg: { meshes, stats, students: g.castle.studentStats?.totalStudents ?? null } };
    }, [x, y, z, yaw, pitch]);
    writeFileSync(`${OUT}${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log(name, JSON.stringify(dbg));
  }
  await browser.close();
} finally { server.kill(); }
