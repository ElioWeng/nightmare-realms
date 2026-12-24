// 电影感升级前后对比截图：古堡宴会厅/外前庭 + 医院急诊大厅/ICU
// 用法：node scripts/cinematic-shots.mjs [before|after]（自带 preview 服务）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const tag = process.argv[2] || 'after';
const PORT = 4189;
const OUT = process.env.HOME + '/workspace/your_files/';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const shots = [
    ['castle', 'banquet', 3.2, 0, -1.5, 0.18, 0.02],
    ['castle', 'forecourt', 0, 0, 22.6, 0, 0.12],
    ['hospital', 'hall', 0, 0, 10.5, 0, 0.0],
    ['hospital', 'icu', -14, 4, -6, 0.3, 0.0],
  ];
  let curMap = '';
  let page = null;
  for (const [map, name, x, y, z, yaw, pitch] of shots) {
    if (map !== curMap) {
      if (page) await page.close();
      page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
      await page.goto(`http://127.0.0.1:${PORT}/?map=${map}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
      await page.evaluate(() => {
        const g = window.__game;
        g.setDifficulty('low');
        g.start(0, 777);
        g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      });
      curMap = map;
      await page.waitForTimeout(1200);
    }
    const info = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.landStun = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      return {
        exposure: g.renderer.toneMappingExposure,
        post: g.postEnabled ?? null,
        pixelRatio: g.renderer.getPixelRatio(),
        shadow: g.flashlight.shadow.mapSize.x,
        flash: [g.flashlight.intensity, g.flashlight.decay, g.flashlight.penumbra],
        fog: g.scene.fog?.density,
      };
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${OUT}cinematic-${tag}-${map}-${name}.png`, timeout: 120000 });
    console.log('shot', tag, map, name, JSON.stringify(info));
  }
  // 画质档位联动验证：stage0全开 -> 1关后处理 -> 3阴影512 -> 0恢复
  const q = await page.evaluate(() => {
    const g = window.__game;
    const snap = () => ({
      stage: g.qualityStage, post: g.postEnabled,
      shadow: g.flashlight.shadow.mapSize.x, pr: g.renderer.getPixelRatio(),
    });
    const out = [snap()];
    for (const st of [1, 2, 3, 6, 0]) {
      g.qualityStage = st;
      g.applyQuality(2);
      out.push(snap());
    }
    return out;
  });
  console.log('quality stages', JSON.stringify(q));
  await browser.close();
} finally {
  server.kill();
}
