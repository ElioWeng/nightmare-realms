// 女鬼跨层寻路测试：1F->3F 西梯、3F->1F 东梯（固定步长 updateGhost）
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
const run = (from, to) => page.evaluate(([f, t]) => {
  const g = window.__game;
  cancelAnimationFrame(g.raf);
  g.start(0, 424242);
  // 玩家藏起来避免感知干扰，只测寻路
  g.player.set(0, 0, 14); g.hiddenIn = g.castle.wardrobes[0];
  const ghost = g.ghosts[0];
  ghost.pos.set(f[0], f[1], f[2]);
  ghost.state = 'alert'; ghost.alert = 1; ghost.searching = false; ghost.searchLeft = 0;
  ghost.lastKnown.set(t[0], t[1], t[2]);
  ghost.path = []; ghost.pathIdx = 0; ghost.repathTimer = 0; ghost.stuckT = 0;
  let maxY = ghost.pos.y; let minY = ghost.pos.y; let reachedAt = -1;
  for (let i = 0; i < 21600; i++) {
    ghost.alert = 1; // 保持警觉不衰减
    g.updateGhost(ghost, 1 / 30);
    maxY = Math.max(maxY, ghost.pos.y); minY = Math.min(minY, ghost.pos.y);
    const d = Math.hypot(ghost.pos.x - t[0], ghost.pos.z - t[2]);
    if (d < 3.5 && Math.abs(ghost.pos.y - t[1]) < 1.2) { reachedAt = i / 30; break; }
  }
  return {
    pos: [ghost.pos.x, ghost.pos.y, ghost.pos.z].map((v) => +v.toFixed(2)),
    maxY: +maxY.toFixed(2), minY: +minY.toFixed(2), reachedAt,
    state: ghost.state, pathLeft: ghost.path.length - ghost.pathIdx,
  };
}, [from, to]);
const up = await run([-28, 0, 2], [-28, 10.8, -7]); // 古堡放大后坐标/层高 5.4
console.log('西梯 1F->3F', JSON.stringify(up));
const down = await run([28, 10.8, -2], [28, 0, 7]);
console.log('东梯 3F->1F', JSON.stringify(down));
await browser.close();
if (up.maxY < 10.5 || down.reachedAt < 0) // 上行警觉搜寻会在 3F 徘徊，以到达 3F 高度为跨层成功 { console.log('GHOST PATH FAIL'); process.exit(1); }
console.log('GHOST PATH PASS');
