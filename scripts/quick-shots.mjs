import { chromium } from 'playwright-core';
const OUT = process.env.HOME + '/workspace/your_files/';
const browser = await chromium.launch({ executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome', args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
await page.goto('http://127.0.0.1:4173/?x=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.evaluate(() => { window.__game.start(0, 777); window.__game.flashFaultEnabled = false; });
await page.waitForTimeout(1000);
const S = 1.45, SY = 1.35;
for (const [name, x, y, z, yaw, pitch] of [
  ['castle-blueprint-courtyard.png', 1.55 * S, 4 * SY, 8.7 * S, 0.1, -0.22],
  ['castle-blueprint-entrance.png', -4.0 * S, 0, 15.3 * S, -0.55, 0.1],
]) {
  await page.evaluate(([x, y, z, yaw, pitch]) => { const g = window.__game; g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true; for (const gh of g.ghosts) gh.pos.set(0, 5.4, -29); }, [x, y, z, yaw, pitch]);
  await page.waitForTimeout(900);
  await page.screenshot({ path: OUT + name, timeout: 120000 });
  console.log('shot', name);
}
await browser.close();
