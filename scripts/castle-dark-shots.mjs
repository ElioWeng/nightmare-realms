// 古堡非常暗改前/改后同机位竖屏截图：出生前庭/中央大厅/南翼走廊，最高画质
// PREFIX=before|after node scripts/castle-dark-shots.mjs（先 npm run build，preview 供 dist）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = 4233;
const PREFIX = process.env.PREFIX || 'after';
const OUT = process.env.HOME + '/workspace/your_files/castle-dark/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = [
  ['spawn', 0, 0, 22.6, 0, 0.03],
  ['hall', 0, 0, 5.6, 0, 0.02],
  ['corridor', -13.3, 0, 0, 0, -0.02], // 西侧回廊向北
].filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').includes(n));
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
  await page.goto(`http://127.0.0.1:${PORT}/?map=castle`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setQualityMode?.('max');
    g.setDifficulty('low'); g.start(0, 4242);
  });
  await page.waitForTimeout(5000); // 等扫描模型/贴图加载+烛光池就位
  for (const [name, x, y, z, yaw, pitch] of SHOTS) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.vy = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      g.lightningT = -1; g.lightningNext = 99999; // 截图不吃闪电随机亮
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(2500); // 让主循环把相机/手电/烛光池更新到该机位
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
      return {
        dataUrl: g.renderer.domElement.toDataURL('image/png'),
        dbg: {
          exposure: g.renderer.toneMappingExposure, hemi: +g.hemi.intensity.toFixed(3),
          moon: +g.moon.intensity.toFixed(3), env: g.scene.environmentIntensity,
          fog: g.scene.fog.density, flash: g.flashlight.intensity,
          flashAngle: g.flashlight.angle, flashDist: g.flashlight.distance,
          lamps: g.candleLights.map((l) => +l.intensity.toFixed(2)),
          glass: g.castle.windowGlass ? +g.castle.windowGlass.emissiveIntensity.toFixed(3) : null,
        },
      };
    }, [x, y, z, yaw, pitch]);
    writeFileSync(`${OUT}${PREFIX}-castle-${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log(PREFIX, name, JSON.stringify(dbg));
  }
  await browser.close();
} finally { server.kill(); }
