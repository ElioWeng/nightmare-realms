#!/usr/bin/env node
/** 玩法全流程巡检：两图 出生/锁门/拾10件/胜利/重开/被抓突脸/暂停/躲柜/蹲/小地图/HUD双视口 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/qa-walk/';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const results = {};
let fails = 0;
const check = (map, name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} [${map}] ${name} ${extra}`);
  (results[map] ??= []).push({ name, pass: !!cond, extra });
  if (!cond) fails++;
};

for (const map of (process.argv[2] ? [process.argv[2]] : ['castle', 'hospital'])) {
  const page = await browser.newPage({ viewport: { width: 900, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}${map}-menu.png`, timeout: 120000 });
  const menuText = await page.evaluate(() => document.body.innerText.slice(0, 400));
  check(map, '主菜单标题', /NIGHTMARE|梦魇/.test(menuText), menuText.replace(/\n/g, ' ').slice(0, 80));

  const flow = await page.evaluate(() => {
    const g = window.__game, c = g.castle, out = {};
    const banish = () => { for (const gh of g.ghosts) { gh.pos.set(0, -60, 0); gh.alert = 0; gh.state = 'patrol'; } };
    g.start(0, 13579); g.phase = 'playing'; banish();
    out.spawn = [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2));
    out.ghosts = g.ghosts.length;
    out.ghostFloors = g.ghosts.map((gh) => gh.homeFloor);
    // 锁门：没钥匙去正门交互
    g.player.set(c.doorPos.x, 0, c.doorPos.z - 1.6);
    g.yaw = Math.PI; // 朝南看门
    g.interact();
    out.lockedPhase = g.phase;
    // 拾齐 10 件
    let picked = 0;
    for (const k of c.keys) {
      g.player.set(k.pos.x, k.floor * g.floorH, k.pos.z + 1.0);
      g.yaw = 0; banish();
      const before = g.keysCollected;
      g.interact();
      if (g.keysCollected > before) picked++;
      else { // 换方向再试
        g.player.set(k.pos.x, k.floor * g.floorH, k.pos.z - 1.0);
        g.yaw = Math.PI; g.interact();
        if (g.keysCollected > before) picked++;
      }
    }
    out.picked = picked; out.keysCollected = g.keysCollected;
    // 开门胜利
    g.player.set(c.doorPos.x, 0, c.doorPos.z - 1.6);
    g.yaw = Math.PI; banish();
    g.interact();
    out.winPhase = g.phase;
    // 重开
    g.start(0, 24680); g.phase = 'playing'; banish();
    out.restartKeys = g.keysCollected;
    out.restartTaken = c.keys.filter((k) => k.taken).length;
    out.restartPos = [g.player.x, g.player.y, g.player.z].map((v) => +v.toFixed(2));
    // 暂停/恢复
    g.pause(); out.pausePhase = g.phase;
    g.resume(); out.resumePhase = g.phase;
    // 蹲
    g.toggleCrouch(); out.crouchOn = g.crouched;
    g.toggleCrouch(); out.crouchOff = g.crouched;
    // 小地图数据
    const mm = g.getMinimapData();
    out.minimap = { rooms: mm.rooms?.length, keys: mm.keys?.length, floor: mm.player?.floor };
    // 手电常亮强度
    out.flashIntensity = g.flashlight?.intensity ?? g.flash?.intensity ?? null;
    return out;
  });
  console.log(map, JSON.stringify(flow));
  check(map, '出生点地面', flow.spawn[1] === 0, JSON.stringify(flow.spawn));
  check(map, '女鬼1只', flow.ghosts === 1 && flow.ghostFloors.length === 1, JSON.stringify(flow.ghostFloors));
  check(map, '锁门不胜利', flow.lockedPhase === 'playing');
  check(map, '拾齐10件', flow.picked === 10 && flow.keysCollected === 10, `picked=${flow.picked}`);
  check(map, '开门胜利', flow.winPhase === 'win', flow.winPhase);
  check(map, '重开重置', flow.restartKeys === 0 && flow.restartTaken === 0);
  check(map, '暂停/恢复', flow.pausePhase === 'paused' && flow.resumePhase === 'playing', `${flow.pausePhase}/${flow.resumePhase}`);
  check(map, '蹲下开关', flow.crouchOn === true && flow.crouchOff === false);
  check(map, '小地图数据', flow.minimap.rooms === 45, JSON.stringify(flow.minimap));

  // 被抓突脸：女鬼放玩家面前追击，真实帧推进
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 111); g.phase = 'playing';
    const gh = g.ghosts[0];
    gh.pos.set(g.player.x, 0, g.player.z - 2.6);
    gh.homeFloor = 0; gh.state = 'chase'; gh.alert = 1;
    g.yaw = 0;
  });
  let caughtPhase = 'playing';
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(1000);
    caughtPhase = await page.evaluate(() => window.__game.phase);
    if (caughtPhase === 'jumpscare' || caughtPhase === 'gameover') break;
    // 女鬼若没追上（寻路绕行），再拉近一次
    if (i === 18) await page.evaluate(() => {
      const g = window.__game, gh = g.ghosts[0];
      gh.pos.set(g.player.x, g.player.y, g.player.z - 1.4); gh.state = 'chase'; gh.alert = 1;
    });
  }
  check(map, '被抓突脸/GameOver', caughtPhase === 'jumpscare' || caughtPhase === 'gameover', caughtPhase);
  await page.screenshot({ path: `${OUT}${map}-caught.png`, timeout: 120000 });
  // 等 GameOver 界面（无头 SwiftShader 帧率低、dt 有钳制，游戏时间慢于真实时间，轮询最长 40s）
  let afterPhase = '';
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(1000);
    afterPhase = await page.evaluate(() => window.__game.phase);
    if (afterPhase === 'gameover') break;
  }
  check(map, '突脸后进GameOver', afterPhase === 'gameover', afterPhase);
  await page.screenshot({ path: `${OUT}${map}-gameover.png`, timeout: 120000 });

  // 桌面 HUD + 大图
  await page.evaluate(() => { const g = window.__game; g.start(0, 222); g.phase = 'playing'; for (const gh of g.ghosts) gh.pos.set(0, -60, 0); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}${map}-hud-desktop.png`, timeout: 120000 });
  await page.keyboard.press('KeyM');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}${map}-fullmap.png`, timeout: 120000 });
  const mapText = await page.evaluate(() => document.body.innerText.slice(0, 300));
  check(map, '全屏大图打开', /1F|2F|3F|地图|楼层/.test(mapText), mapText.replace(/\n/g, ' ').slice(0, 60));
  await page.keyboard.press('KeyM');
  check(map, '无页面错误', errors.length === 0, errors.join(';').slice(0, 200));
  await page.close();

  // 手机视口 HUD
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mErr = [];
  mp.on('pageerror', (e) => mErr.push(e.message));
  await mp.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await mp.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await mp.waitForTimeout(700);
  await mp.screenshot({ path: `${OUT}${map}-menu-mobile.png`, timeout: 120000 });
  await mp.evaluate(() => { const g = window.__game; g.start(0, 333); g.phase = 'playing'; for (const gh of g.ghosts) gh.pos.set(0, -60, 0); });
  await mp.waitForTimeout(1000);
  await mp.screenshot({ path: `${OUT}${map}-hud-mobile.png`, timeout: 120000 });
  const btns = await mp.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 20));
  check(map, '手机HUD按钮', btns.length >= 3, btns.join('/'));
  check(map, '手机无页面错误', mErr.length === 0, mErr.join(';').slice(0, 150));
  await mp.close();
}
writeFileSync('/tmp/qa-gameplay.json', JSON.stringify(results, null, 1));
await browser.close();
console.log(`QA GAMEPLAY DONE fails=${fails}`);
process.exit(fails ? 1 : 0);
