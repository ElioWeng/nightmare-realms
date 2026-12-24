// 倒地复活 + 6位数字房间码 + 小地图队友标记：同设备多标签 broadcast 协议实测
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../../your_files/', import.meta.url).pathname;
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 720, height: 360 }, hasTouch: true, isMobile: true });
let fails = 0;
const ok = (c, m, extra = '') => { console.log((c ? 'PASS' : 'FAIL'), m, extra); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function clickText(page, text, last = false) {
  await page.evaluate(([txt, useLast]) => {
    const btns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === txt);
    (useLast ? btns[btns.length - 1] : btns[0])?.click();
  }, [text, last]);
}
async function setCode(page, value) {
  await page.evaluate((v) => {
    const el = document.querySelector('input[aria-label="6位数字房间码"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}
async function joinBtnDisabled(page) {
  return page.evaluate(() => {
    const btns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '加入房间');
    return btns[btns.length - 1]?.disabled;
  });
}
async function waitFor(page, fn, timeout = 30000, arg) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg)) return true;
    await wait(400);
  }
  return false;
}

// ---------- 房间码 UI ----------
const host = await ctx.newPage();
host.on('pageerror', (e) => { console.log('HOST PAGEERROR', e.message); fails++; });
await host.goto(`${BASE}/?transport=broadcast`, { waitUntil: 'load' });
await host.waitForTimeout(3000);
await host.evaluate(() => localStorage.setItem('castle-nickname', '房主甲'));
await clickText(host, '创建房间');
await host.waitForTimeout(1500);
const lobbyText = await host.evaluate(() => document.body.innerText);
const codeMatch = lobbyText.match(/(\d{3}) (\d{3})/);
ok(!!codeMatch, '大厅房间码 6 位纯数字分组展示', codeMatch?.[0] ?? lobbyText.slice(0, 200));
const code = codeMatch ? codeMatch[1] + codeMatch[2] : '';
ok(/^\d{6}$/.test(code), '房间码纯数字 string', code);
await host.screenshot({ path: `${OUT}roomcode.png`, timeout: 120000 });
console.log('shot roomcode (lobby)');

const guest = await ctx.newPage();
guest.on('pageerror', (e) => { console.log('GUEST PAGEERROR', e.message); fails++; });
await guest.goto(`${BASE}/?transport=broadcast`, { waitUntil: 'load' });
await guest.waitForTimeout(3000);
await guest.evaluate(() => localStorage.setItem('castle-nickname', '队友乙'));
await clickText(guest, '加入房间');
await guest.waitForTimeout(600);
const input = guest.locator('input[aria-label="6位数字房间码"]');
ok(await input.getAttribute('inputMode') === 'numeric', '输入框 inputMode=numeric');
await setCode(guest, '04a2 8199');
await guest.waitForTimeout(300);
ok((await input.inputValue()) === '042819', '输入过滤非数字+截断6位', await input.inputValue());
ok(!(await joinBtnDisabled(guest)), '满6位加入按钮可点');
await setCode(guest, code.slice(0, 4));
await guest.waitForTimeout(200);
ok(await joinBtnDisabled(guest), '未满6位按钮置灰');
await setCode(guest, code);
await guest.waitForTimeout(400);
await clickText(guest, '加入房间', true);
const joined = await waitFor(guest, () => document.body.innerText.includes('联机大厅'), 25000);
if (!joined) console.log('guest text:', (await guest.evaluate(() => document.body.innerText)).slice(0, 400));
ok(joined, '数字码加入成功进大厅');


// ---------- 倒地与复活（古堡） ----------
// 房主切前台：后台标签 RAF/定时器被节流，女鬼模拟与钉位 interval 都会停摆（真机双设备各自前台无此问题）
await host.bringToFront();
await clickText(host, '开始游戏');
await waitFor(guest, () => window.__game?.phase === 'playing');
await host.waitForTimeout(1500);
// 两人站大厅，女鬼贴脸抓客人
await host.evaluate(() => { window.__game.player.set(2.2, 0, 6); window.__game.yaw = 0; });
await guest.evaluate(() => { window.__game.player.set(0, 0, 6); window.__game.yaw = 0; });
await host.waitForTimeout(600);
await host.evaluate(() => {
  const g = window.__game;
  window.__pinGhost = setInterval(() => {
    const r = [...g.remotes.values()][0];
    if (!r) return;
    g.ghosts[0].pos.set(r.target.x, r.target.y, r.target.z - 0.55);
    g.ghosts[0].yaw = Math.PI;
    g.ghosts[0].state = 'chase'; g.ghosts[0].alert = 1;
  }, 80);
});
ok(await waitFor(guest, () => window.__game.getDebugState().selfDowned, 90000), '客人被抓原地倒地（不全队结束）');
await host.evaluate(() => clearInterval(window.__pinGhost));
ok(await waitFor(host, () => window.__game.getDebugState().downed.length === 1), '房主同步倒地状态');
const hostDbg = await host.evaluate(() => window.__game.getDebugState());
ok(hostDbg.beacons === 1, '倒地信标生成（古堡提灯）', `beacons=${hostDbg.beacons}`);
ok((await guest.evaluate(() => document.body.innerText)).includes('等待队友救援'), '倒地者观战提示');
// 先挪走女鬼再截图：无头截图耗时长，女鬼守在附近会把施救者也抓倒
await host.evaluate(() => {
  const g = window.__game;
  for (const gh of g.ghosts) { gh.pos.set(-18, 0, -12); gh.state = 'patrol'; gh.alert = 0; }
  g.player.set(1.6, 0, 7.6); g.yaw = 0.5; g.pitch = -0.18;
});
await host.waitForTimeout(900);
await host.screenshot({ path: `${OUT}revive-castle.png`, timeout: 120000 });
await host.screenshot({ path: `${OUT}minimap-teammates.png`, timeout: 120000 });
console.log('shot revive-castle + minimap-teammates');
// 长按复活：读条中截图 → 松手清零 → 再长按完成
// 先把女鬼挪远，避免截图耗时期间施救者被抓；无头帧率低游戏时间慢，轮询读条
await host.evaluate(() => {
  const g = window.__game;
  for (const gh of g.ghosts) { gh.pos.set(-18, 0, -12); gh.state = 'patrol'; gh.alert = 0; }
  g.setReviveHold(true);
});
let prog1 = 0;
for (let i = 0; i < 40 && prog1 <= 0.3; i++) {
  await host.waitForTimeout(1000);
  prog1 = await host.evaluate(() => window.__game.getDebugState().reviveProgress);
}
ok(prog1 > 0.3, '长按复活读条推进', `progress=${prog1.toFixed(2)}`);
await host.screenshot({ path: `${OUT}revive-progress.png`, timeout: 120000 });
console.log('shot revive-progress');
await host.evaluate(() => window.__game.setReviveHold(false));
await host.waitForTimeout(700);
const prog2 = await host.evaluate(() => window.__game.getDebugState().downed[0]?.progress ?? -1);
ok(prog2 === 0, '松手中断进度清零', `progress=${prog2}`);
await host.evaluate(() => {
  const g = window.__game;
  // 救援期间持续把女鬼钉远处：无头游戏时间慢，女鬼巡逻回来抓施救者会打断读条
  window.__banishGhosts = setInterval(() => {
    for (const gh of g.ghosts) { gh.pos.set(-18, 0, -12); gh.state = 'patrol'; gh.alert = 0; }
  }, 500);
  g.setReviveHold(true);
});
// 无头双页 SwiftShader 游戏时间约为真实时间的 1/25，4.5 秒读条需等约 2 分钟真实时间
ok(await waitFor(guest, () => !window.__game.getDebugState().selfDowned, 240000), '长按4.5秒复活完成');
await host.evaluate(() => { clearInterval(window.__banishGhosts); window.__game.setReviveHold(false); });
const inv = await host.evaluate(() => window.__game.getDebugState().invuln);
ok(Object.keys(inv).length === 2, '复活双方3秒免伤+加速', JSON.stringify(inv));
// 免伤内贴脸不抓
await host.evaluate(() => {
  const g = window.__game;
  window.__pinGhost = setInterval(() => {
    const r = [...g.remotes.values()][0];
    if (!r) return;
    g.ghosts[0].pos.set(r.target.x, r.target.y, r.target.z - 0.55);
    g.ghosts[0].state = 'chase'; g.ghosts[0].alert = 1;
  }, 80);
});
await host.waitForTimeout(1200);
ok(!(await guest.evaluate(() => window.__game.getDebugState().selfDowned)), '免伤内贴脸不抓');
// 施救中被抓双倒地 → 全员倒地全队失败
await host.waitForTimeout(2600); // 等免伤过期（女鬼持续贴脸钉住）
ok(await waitFor(guest, () => window.__game.getDebugState().selfDowned, 20000), '免伤过期后再次被抓倒地');
await host.evaluate(() => clearInterval(window.__pinGhost));
await host.evaluate(() => {
  const g = window.__game;
  g.player.set(1.4, 0, 6.8);
  g.ghosts[0].pos.set(-10, 0, -10); g.ghosts[0].state = 'patrol'; g.ghosts[0].alert = 0;
  g.setReviveHold(true);
});
await host.waitForTimeout(1200);
await host.evaluate(() => {
  const g = window.__game;
  g.ghosts[0].pos.set(1.4, 0, 6.25); g.ghosts[0].state = 'chase'; g.ghosts[0].alert = 1;
});
ok(await waitFor(host, () => ['jumpscare', 'gameover'].includes(window.__game.phase), 20000),
  '施救者被抓双倒地→全员倒地全队失败');
await host.waitForTimeout(1800);
ok((await host.evaluate(() => document.body.innerText)).includes('全员倒地'), '全队失败结算文案');

// ---------- 医院信标（红光手电） ----------
const host2 = await ctx.newPage();
const guest2 = await ctx.newPage();
await host2.goto(`${BASE}/?transport=broadcast&map=hospital`, { waitUntil: 'load' });
await host2.waitForTimeout(3000);
await clickText(host2, '创建房间');
await host2.waitForTimeout(1200);
const code2 = (await host2.evaluate(() => document.body.innerText)).match(/(\d{3}) (\d{3})/);
await guest2.goto(`${BASE}/?transport=broadcast&map=hospital`, { waitUntil: 'load' });
await guest2.waitForTimeout(3000);
await clickText(guest2, '加入房间');
await guest2.waitForTimeout(500);
await setCode(guest2, code2[1] + code2[2]);
await clickText(guest2, '加入房间', true);
await guest2.waitForTimeout(1800);
await clickText(host2, '开始游戏');
await waitFor(guest2, () => window.__game?.phase === 'playing');
await host2.waitForTimeout(1200);
await host2.evaluate(() => { window.__game.player.set(2.2, 0, 6); window.__game.yaw = 0; });
await guest2.evaluate(() => { window.__game.player.set(0, 0, 6); window.__game.yaw = 0; });
await host2.waitForTimeout(600);
await host2.evaluate(() => {
  const g = window.__game;
  window.__pinGhost = setInterval(() => {
    const r = [...g.remotes.values()][0];
    if (!r) return;
    g.ghosts[0].pos.set(r.target.x, r.target.y, r.target.z - 0.55);
    g.ghosts[0].state = 'chase'; g.ghosts[0].alert = 1;
  }, 80);
});
ok(await waitFor(guest2, () => window.__game.getDebugState().selfDowned), '医院客人倒地');
await host2.evaluate(() => clearInterval(window.__pinGhost));
await host2.evaluate(() => { window.__game.player.set(1.6, 0, 7.6); window.__game.yaw = 0.5; window.__game.pitch = -0.18; });
await host2.waitForTimeout(900);
await host2.screenshot({ path: `${OUT}revive-hospital.png`, timeout: 120000 });
console.log('shot revive-hospital');

// 旧字母码链接提示（复用 guest2 页）
await guest2.goto(`${BASE}/?room=ABC123`, { waitUntil: 'load' });
await guest2.waitForTimeout(3000);
ok((await guest2.evaluate(() => document.body.innerText)).includes('旧版字母房间码链接已失效'), '旧字母码链接失效提示');

await browser.close();
console.log('FAILS=' + fails);
process.exit(fails ? 1 : 0);
