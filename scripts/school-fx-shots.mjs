// 学校画质升级前后对比截图：北走廊光池/中庭立面/教室/翼走廊
// 用法：node scripts/school-fx-shots.mjs [before|after]（自带 preview 服务，需先 build）
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const tag = process.argv[2] || 'after';
const PORT = 4197;
const OUT = process.env.HOME + '/workspace/your_files/school-fx/';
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
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=school`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low');
    g.start(0, 777);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
  });
  await page.waitForTimeout(1500);
  // [name, x, y, z, yaw, pitch] yaw=0 朝北(-z)，yaw=PI/2 朝西? 引擎 yaw 增=左转
  const shots = [
    ['corridor', 16, 4, -9.75, Math.PI / 2, -0.06], // 2F 北走廊向西看一串灯
    ['courtyard', 0, 0, 11, 0, 0.16], // 中庭仰视立面
    ['classroom', -9.2, 4, -8.7, 0.22, -0.03], // 202 门前走廊看门/对联/暖窗
    ['wing', -21.5, 8, -2, Math.PI, -0.04], // 3F 西走廊向南
  ];
  for (const [name, x, y, z, yaw, pitch] of shots) {
    const info = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; g.landStun = 0;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
      return {
        post: g.postEnabled ?? null, quality: g.qualityMode, stage: g.qualityStage,
        fx: g.castle.fxGroup ? g.castle.fxGroup.visible : null,
        fog: g.scene.fog?.density, lamp: g.theme.lampIntensity, hemi: g.theme.hemiIntensity,
      };
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1300);
    await page.screenshot({ path: `${OUT}${tag}-${name}.png`, timeout: 120000 });
    console.log('shot', tag, name, JSON.stringify(info));
  }
  // 低档验证：切 low 后 fx 应关、后处理关
  const lowInfo = await page.evaluate(() => {
    const g = window.__game;
    g.setQualityMode('low');
    return { post: g.postEnabled, stage: g.qualityStage, fx: g.castle.fxGroup ? g.castle.fxGroup.visible : null };
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}${tag}-lowquality.png`, timeout: 120000 });
  console.log('low', JSON.stringify(lowInfo));
  await browser.close();
} finally {
  server.kill();
}
