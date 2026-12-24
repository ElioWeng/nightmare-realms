// 参考图女鬼截图：正面扑击 / 走廊远景 / 突脸 + 面数
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../../your_files/', import.meta.url).pathname;
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 900, height: 560 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`${BASE}/?map=hospital`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 424242);
  g.flashFaultEnabled = false;
});
await page.waitForTimeout(800);

// 正面扑击：女鬼在玩家前方 2.6m 追击姿态（冻结 AI 只摆姿势）
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 6); g.yaw = 0; g.pitch = -0.06;
  const gh = g.ghosts[0];
  gh.pos.set(0.15, 0, 2.6); gh.yaw = Math.PI; gh.state = 'chase'; gh.speedNow = 0; gh.alert = 1;
  window.__pin = setInterval(() => { gh.pos.set(0.15, 0, 2.6); gh.yaw = Math.PI; gh.state = 'chase'; }, 60);
});
await page.waitForTimeout(1000);
await page.screenshot({ path: `${OUT}ghost-refimg-front.png`, timeout: 120000 });
console.log('shot front');
await page.evaluate(() => clearInterval(window.__pin));

// 走廊远景：巡逻姿态 9m 外
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 8); g.yaw = 0; g.pitch = 0;
  const gh = g.ghosts[0];
  gh.pos.set(-0.6, 0, -1); gh.yaw = Math.PI; gh.state = 'patrol'; gh.speedNow = 0; gh.alert = 0;
  window.__pin = setInterval(() => { gh.pos.set(-0.6, 0, -1); gh.yaw = Math.PI; gh.state = 'patrol'; gh.alert = 0; }, 60);
});
await page.waitForTimeout(1000);
await page.screenshot({ path: `${OUT}ghost-refimg-corridor.png`, timeout: 120000 });
console.log('shot corridor');
await page.evaluate(() => clearInterval(window.__pin));

// 突脸
await page.evaluate(() => {
  const g = window.__game;
  g.player.set(0, 0, 6); g.yaw = 0; g.pitch = 0;
  g.ghosts[0].pos.set(0, 0, 5);
  g.forceGameOver(true);
});
await page.waitForTimeout(650);
await page.screenshot({ path: `${OUT}ghost-refimg-jumpscare.png`, timeout: 120000 });
console.log('shot jumpscare');

// 1 只女鬼：数量/随机单层分布/联机状态包长度
const spawnStats = await page.evaluate(() => {
  const g = window.__game;
  const combos = {};
  let distinctOk = true;
  for (let s = 1; s <= 60; s++) {
    const picks = g.pickGhostSpawns(s * 7919);
    if (picks.length !== 1) distinctOk = false;
    const key = picks.map((p) => p.floor + 1).sort().join('+');
    combos[key] = (combos[key] || 0) + 1;
  }
  return { count: g.ghosts.length, combos, distinctOk, netLen: g.getMonsterNetState().length };
});
console.log('spawnStats', JSON.stringify(spawnStats));
if (!(spawnStats.count === 1 && spawnStats.distinctOk && spawnStats.netLen === 1
  && Object.keys(spawnStats.combos).length === 3)) {
  console.log('FAIL 1只女鬼随机单层');
  process.exitCode = 1;
} else {
  console.log('PASS 1只女鬼随机单层分布');
}

const stats = await page.evaluate(() => {
  const g = window.__game;
  let tris = 0; let meshes = 0;
  g.ghosts[0].rig.group.traverse((o) => {
    if (o.isMesh && o.geometry) {
      meshes++;
      const idx = o.geometry.index;
      tris += (idx ? idx.count : o.geometry.attributes.position.count) / 3;
    }
  });
  return { tris: Math.round(tris), meshes, calls: g.getDebugState().renderer.calls };
});
console.log('ghost stats', JSON.stringify(stats));
await browser.close();
