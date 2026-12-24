import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({
  executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  // 不加 autoplay 放行：模拟真机必须手势激活
});
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4174/', { waitUntil: 'load' });
await sleep(2500);
console.log('before tap menuAudio exists:', await page.evaluate(() => !!window.__menuAudio));
// 真机触摸序列 touchstart->touchend 点屏幕中部（非按钮区）
await page.touchscreen.tap(195, 300);
let maxLevel = 0; let state = null;
for (let i = 0; i < 20; i++) {
  await sleep(250);
  state = await page.evaluate(() => window.__menuAudio?.getState());
  if (state) maxLevel = Math.max(maxLevel, state.level);
}
console.log('after touch tap:', state, 'maxRMS=', maxLevel.toFixed(4));
console.log(state?.ctxState === 'running' && maxLevel > 0.03 ? 'PASS menu-audio-running-audible' : 'FAIL menu-audio');
// 静音按钮状态文案
await page.evaluate(() => localStorage.setItem('nightmare-menu-muted', '1'));
await page.reload({ waitUntil: 'load' });
await sleep(2000);
const hint = await page.evaluate(() => document.body.innerText.includes('已静音'));
console.log(hint ? 'PASS muted-hint-shown' : 'FAIL muted-hint');
await browser.close();
