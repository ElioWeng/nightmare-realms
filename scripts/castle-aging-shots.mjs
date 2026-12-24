// 古堡做旧前后对比截图：外前庭/宴会厅/图书馆/东庭院/领主主卧
// 用法：先起 vite preview --port 4183，再 node scripts/castle-aging-shots.mjs [before|after]
import { chromium } from 'playwright-core';
const tag = process.argv[2] || 'after';
const OUT = process.env.HOME + '/workspace/your_files/';
const browser = await chromium.launch({
  executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://127.0.0.1:4183/?map=castle', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
await page.evaluate(() => {
  const g = window.__game;
  g.start(0, 777);
  g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
});
await page.waitForTimeout(1200);
for (const [name, x, y, z, yaw, pitch] of [
  ['forecourt', 0, 0, 22.6, 0, 0.12],
  ['banquet', 3.2, 0, -1.5, 0.18, 0.02],
  ['library', 27, 5.4, -5.2, 0, 0.02],
  ['courtyard', 14, 0, 3.6, 0, 0.05],
  ['master', -13.5, 5.4, -15.2, -0.35, 0.02],
]) {
  await page.evaluate(([x, y, z, yaw, pitch]) => {
    const g = window.__game;
    g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch; g.grounded = true;
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 99999; });
  }, [x, y, z, yaw, pitch]);
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${OUT}castle-aging-${tag}-${name}.png`, timeout: 120000 });
  console.log('shot', tag, name);
}
await browser.close();
