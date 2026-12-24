// 蓝图截图：古堡庭院/正门大楼梯/宴会/礼拜堂/塔楼 + 医院大厅/护士站/停尸间/手术室/病房走廊 + 小地图
import { chromium } from 'playwright-core';
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/';
const browser = await chromium.launch({
  executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(BASE + '/?x=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.screenshot({ path: OUT + 'title-nightmare.png', timeout: 120000 });
await page.evaluate(() => { window.__game.start(0, 777); window.__game.flashFaultEnabled = false; });
await page.waitForTimeout(1200);
const S = 1.45, SY = 1.35;
async function shot(name, x, y, z, yaw, pitch = 0) {
  await page.evaluate(([x, y, z, yaw, pitch]) => {
    const g = window.__game;
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.vy = 0; g.grounded = true;
    for (const gh of g.ghosts) { gh.pos.set(0, gh.homeFloor * 5.4, -20); gh.alert = 0; gh.state = 'patrol'; }
  }, [x, y, z, yaw, pitch]);
  await page.waitForTimeout(900);
  await page.screenshot({ path: OUT + name, timeout: 120000 });
  console.log('shot', name);
}
// 古堡：2F 回廊俯瞰庭院（南回廊 z=8*S, y=SY*4，看北）
await shot('castle-blueprint-courtyard.png', 1.55 * S, 4 * SY, 7.9 * S, 0.12, -0.3);
// 正门大厅大楼梯（出生点看北上楼梯）
await shot('castle-blueprint-entrance.png', -3.6 * S, 0, 15.1 * S, -0.38, 0.14);
// 宴会长厅（西翼看南纵深）
await shot('castle-blueprint-banquet.png', -13.3 * S, 0, -8 * S, Math.PI, 0);
// 礼拜堂（东翼看东祭坛）
await shot('castle-blueprint-chapel.png', 10.5 * S, 0, 0, -Math.PI / 2, 0.05);
// 塔楼房间（东南角看塔）
await shot('castle-blueprint-tower.png', 13 * S, 0, 10 * S, -2.35, 0.18);
// 观景口穿墙修复位（西梯 2F 平台看东墙挂画区）
await shot('wall-clip-fix.png', -19.8 * S, 4 * SY, -2 * S, -Math.PI / 2, 0);
// 小地图（庭院 1F）
await page.evaluate(() => { const g = window.__game; g.player.set(0, 0, 5 * 1.45); g.yaw = 0; });
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + 'minimap.png', timeout: 120000 });
console.log('shot minimap');
// 医院
await page.goto(BASE + '/?map=hospital', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.evaluate(() => { window.__game.start(0, 777); window.__game.flashFaultEnabled = false; });
await page.waitForTimeout(1200);
await shot('hospital-blueprint-entrance.png', 0, 0, 14.8, 0, 0.05);
await shot('hospital-blueprint-nurses.png', 0, 0, 7.5, 0, -0.05);
await shot('hospital-blueprint-morgue.png', 0, 0, -9.8, 0, 0);
await shot('hospital-blueprint-surgery.png', 13.3, 0, -9.8, 0, 0);
await shot('hospital-blueprint-ward.png', -13.3, 0, 8, 0, 0);
await page.evaluate(() => { const g = window.__game; g.player.set(0, 0, 5); g.yaw = 0; });
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + 'hospital-blueprint-minimap.png', timeout: 120000 });
console.log('shot hospital minimap');
const stats = await page.evaluate(() => {
  const g = window.__game;
  return { calls: g.renderer?.info?.render?.calls, tris: g.renderer?.info?.render?.triangles };
});
console.log('render stats', JSON.stringify(stats));
await browser.close();
