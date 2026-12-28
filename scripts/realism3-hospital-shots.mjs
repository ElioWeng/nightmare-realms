// NIGHTMARE REALMS 写实第三轮【医院】截图：出生竖屏+横屏 / 走廊(无衣柜) / 病房 / 药房
// 用法: npm run build && node scripts/realism3-hospital-shots.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const PORT = Number(process.env.PORT || 4199);
const OUT = process.env.HOME + '/workspace/your_files/realism3/';
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'],
  { cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// [label, w, h, x,y,z, yaw, pitch]  yaw=0 面朝北(-z)，与出生一致
const shots = [
  ['spawn-portrait', 360, 640, null, null, null, null, null],
  ['spawn-landscape', 640, 360, null, null, null, null, null],
  // 北走廊 1F：站在走廊中段向东看纵深+靠墙轮椅/推车，确认无衣柜
  ['corridor', 640, 360, -24, 0, -8, -Math.PI / 2, 0],
  // 3F 1号病房：房内东南角向西看病床排（床 x=-26.17, z=-5.05/-1.95，头靠西墙）
  ['ward', 640, 360, -16.2, 8, -1.2, 1.35, -0.05],
  // 1F 急诊药房：柜台外向西看药架/抽屉柜
  ['pharmacy', 640, 360, -10.2, 0, 4.6, Math.PI / 2 - 0.3, 0],
  // 2F ICU-A：门内向北看 ICU 病床
  ['icu', 640, 360, 20, 4, -9.6, 0.25, -0.03],
];
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {} await sleep(500); }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 800, height: 450 } });
  await ctx.addInitScript(() => {
    // 不预设 max：预设最高档时 swiftshader 下 __game 600s 不出现；先默认档进游戏再切 max
    localStorage.setItem('nightmare-intro-off', '1');
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/?map=hospital`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__game, null, { timeout: 600000, polling: 2000 });
  const info = await page.evaluate(() => {
    const g = window.__game; g.setDifficulty('low'); g.start(0, 777); g.setQualityMode('max');
    g.ghosts.forEach(gh => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    g.renderer.setPixelRatio(1); if (g.setFpsCap) g.setFpsCap(30);
    const placements = g.castle.scannedPlacements || [];
    const byModel = {};
    for (const p of placements) byModel[p.model] = (byModel[p.model] || 0) + 1;
    let replaceable = 0;
    g.castle.group.traverse(o => { if (o.userData.replaceable) replaceable++; });
    return {
      quality: g.qualityMode, placements: placements.length, byModel, replaceable,
      wardrobes: (g.castle.wardrobes || []).map(wd => [Math.round(wd.pos.x), Math.round(wd.pos.y), Math.round(wd.pos.z)]),
    };
  });
  console.log('INFO', JSON.stringify(info));
  // 等扫描模型懒加载真正完成（高负载下可能数分钟）
  await page.waitForFunction(() => {
    let found = false;
    window.__game.castle.group.traverse(o => { if (o.name === 'scanned-props') found = true; });
    return found;
  }, null, { timeout: 900000, polling: 5000 }).catch(() => console.log('SCANNED TIMEOUT'));
  const scanned = await page.evaluate(() => {
    const g = window.__game;
    let group = null;
    g.castle.group.traverse(o => { if (o.name === 'scanned-props') group = o; });
    let hidden = 0;
    g.castle.group.traverse(o => { if (o.userData.replaceable && !o.visible) hidden++; });
    return { scannedGroup: !!group, scannedChildren: group ? group.children.length : 0, replaceableHidden: hidden };
  });
  console.log('SCANNED', JSON.stringify(scanned));
  for (const [label, w, h, x, y, z, yaw, pitch] of shots) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      if (x === null) { g.player.set(0, 0, 11.5); g.yaw = 0; g.pitch = 0; }
      else { g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; }
      g.grounded = true;
      g.ghosts.forEach(gh => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${OUT}after-hospital-${label}.png`, timeout: 600000, animations: 'allow' });
    console.log('SHOT', label);
  }
  await ctx.close();
  await browser.close();
} finally { server.kill(); }
