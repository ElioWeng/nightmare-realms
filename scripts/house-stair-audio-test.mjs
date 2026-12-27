// 旧宅楼梯真实移动双向 + 楼层标签 + HRTF参数 + 四图楼梯地面候选审计
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = 4217;
const OUT = process.env.HOME + '/workspace/your_files/house-stair/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=house`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.setDifficulty('low'); g.start(0, 4242);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
  });
  await page.waitForTimeout(2500);
  const shots = [
    ['stair-2f-bottom', 2.65, 4, 1.6, 0, -0.12],
    ['stair-2f-mid', 2.65, 6, -2.2, 0, -0.15],
    ['stair-b1-top', 5.2, 4, 3.2, Math.PI, -0.12],
    ['candle-corridor', 0, 4, 2.8, 0, -0.05],
  ];
  for (const [name, x, y, z, yaw, pitch] of shots) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
      g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${OUT}${name}.png`, timeout: 120000 });
    console.log('shot', name);
  }
  const result = await page.evaluate(async () => {
    const g = window.__game;
    cancelAnimationFrame(g.raf);
    const out = {};
    const walk = (x, y, z, yaw, secs, ix = 0) => {
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = 0; g.grounded = true; g.vy = 0;
      let minY = y, maxY = y; const floors = [];
      g.setMoveInput(ix, 1);
      for (let i = 0; i < secs * 20; i++) {
        g.movePlayer(1 / 20);
        minY = Math.min(minY, g.player.y); maxY = Math.max(maxY, g.player.y);
        if (i % 10 === 0) floors.push(g.getMinimapData().player.floor);
      }
      g.setMoveInput(0, 0);
      return { end: [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)],
        minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), floors };
    };
    // 1F->2F 上行（朝北 -z），到顶后侧移上楼板
    out.up2F = walk(2.65, 4, 0.8, 0, 3.2);
    out.up2Fside = walk(g.player.x, g.player.y, g.player.z, -Math.PI / 2, 2);
    // 2F->1F 下行（朝南 +z，yaw=PI）
    out.down1F = walk(2.65, 7.9, -5.9, Math.PI, 3.2);
    // 贴侧墙走（x=2.0 靠左栏）不掉梯井
    out.hugWall = walk(2.05, 4, 0.8, 0, 3);
    // 1F->B1 下行（朝西 -x，yaw=PI/2? forward=(-sin,-cos) yaw=PI/2 -> -x）
    out.downB1 = walk(7.5, 3.9, 5.6, Math.PI / 2, 4);
    // B1->1F 上行（朝东 +x yaw=-PI/2）
    out.upB1 = walk(2.0, 0.2, 5.6, -Math.PI / 2, 4);
    out.upB1side = walk(g.player.x, g.player.y, g.player.z, 0, 2);
    // 音效真3D参数
    g.player.set(0, 4, -3); g.yaw = 0; g.pitch = 0;
    g.audio.ensure?.(); g.audio.setListener(g.player, 0, 0);
    g.audio.houseCooldown?.clear?.();
    g.audio.houseKnock(false, 0, 3.4, { x: 0, y: 5.1, z: -6.4 }, true);
    out.knockSpatial = g.audio.getHouseAudioState().spatial;
    g.audio.houseCooldown?.clear?.();
    g.audio.houseWhisper(0, 0.4, { x: 0.35, y: 5.62, z: -3 });
    out.whisperSpatial = g.audio.getHouseAudioState().spatial;
    out.listener = g.audio.getHouseAudioState().listener;
    out.candleMode = g.candleMode;
    g.houseQ.stage = 3; g.applyQuestVisuals();
    out.anomalyVisible = g.castle.houseAnomaly?.visible;
    return out;
  });
  console.log('HOUSE_STAIR_AUDIO', JSON.stringify(result, null, 1));
  await browser.close();
} finally { server.kill(); }
