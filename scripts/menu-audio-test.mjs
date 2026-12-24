// 主页面音乐实测（2026-12-23 重写）：不用 autoplay 放行标志，真触摸点按大按钮
// 验证：按钮真实状态/ctx running/旋律电平/选图不中断/静音切换/进游戏淡出/回菜单恢复
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

const OUT = process.env.HOME + '/workspace/your_files/';
const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
  if (!ok) fails++;
};
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    // 注意：故意不加 --autoplay-policy=no-user-gesture-required，必须靠真手势解锁
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto('http://127.0.0.1:4173/?map=hospital', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await sleep(1000);

  const btnInfo = () => page.evaluate(() => {
    const b = document.querySelector('[data-menu-music-btn]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { text: b.innerText.trim(), ctxState: b.getAttribute('data-ctx-state'),
      x: r.x + r.width / 2, y: r.y + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  });
  const sampleLevel = async (ms) => {
    let max = 0; let sum = 0; let n = 0;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const st = await page.evaluate(() => window.__menuAudio?.getState());
      if (st) { max = Math.max(max, st.level); sum += st.level; n++; }
      await sleep(120);
    }
    return { max, mean: n ? sum / n : 0 };
  };

  // 1. 未点按：大按钮显示「点击开启音乐」，ctx 未 running
  let btn = await btnInfo();
  console.log('initial btn', btn);
  check('big-button-visible', !!btn && btn.h >= 44 && btn.w > 140, `w=${btn?.w} h=${btn?.h}`);
  check('initial-text', btn?.text.includes('点击开启音乐'), btn?.text);
  await page.screenshot({ path: OUT + 'menu-music-button.png', timeout: 60000 });

  // 2. 真触摸点按大按钮：ctx running + 旋律电平明确可闻 + 按钮变已开启
  await page.touchscreen.tap(btn.x, btn.y);
  await sleep(600);
  let st = await page.evaluate(() => window.__menuAudio?.getState());
  console.log('after tap', st);
  check('ctx-running', st?.ctxState === 'running');
  check('unlock-el-playing', st?.unlockPlaying === true);
  const lv1 = await sampleLevel(4000);
  console.log('hospital melody level', lv1);
  check('melody-max-level', lv1.max > 0.03, `max=${lv1.max.toFixed(4)}`);
  check('melody-mean-level', lv1.mean > 0.008, `mean=${lv1.mean.toFixed(4)}`);
  btn = await btnInfo();
  check('button-shows-on', btn?.text.includes('音乐已开启'), btn?.text);
  await page.screenshot({ path: OUT + 'menu-music-on.png', timeout: 60000 });

  // 3. 切古堡：主题切换、旋律不中断（step 继续走、电平仍在）
  const stepBefore = (await page.evaluate(() => window.__menuAudio?.getState()))?.step;
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    btns.find((b) => b.innerText.includes('古堡') || b.innerText.includes('城堡'))?.click();
  });
  await sleep(800);
  st = await page.evaluate(() => window.__menuAudio?.getState());
  const lv2 = await sampleLevel(3500);
  console.log('castle', st, 'level', lv2, 'stepBefore', stepBefore);
  check('theme-castle', st?.theme === 'castle' && st?.ctxState === 'running');
  check('castle-melody-level', lv2.max > 0.03 && lv2.mean > 0.008,
    `max=${lv2.max.toFixed(4)} mean=${lv2.mean.toFixed(4)}`);

  // 4. 点大按钮静音：电平归零 + localStorage + 按钮文案
  btn = await btnInfo();
  await page.touchscreen.tap(btn.x, btn.y);
  await sleep(900);
  const lvMute = await sampleLevel(1500);
  const saved = await page.evaluate(() => localStorage.getItem('nightmare-menu-muted'));
  btn = await btnInfo();
  console.log('muted level', lvMute, 'saved', saved, 'btn', btn);
  check('muted-level-zero', lvMute.max < 0.001, `max=${lvMute.max.toFixed(5)}`);
  check('muted-saved', saved === '1');
  check('muted-button-text', btn?.text.includes('点击开启音乐'), btn?.text);

  // 5. 再点开启：恢复旋律
  await page.touchscreen.tap(btn.x, btn.y);
  await sleep(600);
  const lv3 = await sampleLevel(3000);
  btn = await btnInfo();
  console.log('unmuted level', lv3, 'btn', btn);
  check('unmuted-melody', lv3.max > 0.03, `max=${lv3.max.toFixed(4)}`);
  check('unmuted-button-on', btn?.text.includes('音乐已开启'), btn?.text);

  // 6. 进游戏：音乐淡出挂起
  await page.evaluate(() => window.__game.start(0, 4242));
  await page.waitForFunction(() => {
    const s = window.__menuAudio?.getState();
    return s && !s.active && (s.ctxState === 'suspended' || s.level < 0.001);
  }, null, { timeout: 60000 }).catch(() => {});
  st = await page.evaluate(() => window.__menuAudio?.getState());
  console.log('in-game', st);
  check('fadeout-in-game', st?.active === false && (st?.ctxState === 'suspended' || (st?.level ?? 1) < 0.001));

  // 7. 回主菜单 + 点按：恢复
  await page.evaluate(() => window.__game.backToMenu());
  await sleep(800);
  btn = await btnInfo();
  console.log('back-menu btn', btn);
  // 回菜单可能已自动恢复（按钮显示已开启）则不点；显示重试才点按开启
  if (btn && !btn.text.includes('音乐已开启')) await page.touchscreen.tap(btn.x, btn.y);
  await sleep(600);
  st = await page.evaluate(() => window.__menuAudio?.getState());
  const lv4 = await sampleLevel(3000);
  console.log('back-menu', st, 'level', lv4);
  check('resume-on-menu', st?.ctxState === 'running' && lv4.max > 0.03, `max=${lv4.max.toFixed(4)}`);

  await browser.close();
} finally {
  server.kill();
}
console.log(fails === 0 ? 'MENU MUSIC ALL PASS' : `MENU MUSIC FAILS=${fails}`);
process.exit(fails ? 1 : 0);
