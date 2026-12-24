// 女鬼人声采样实测：加载/距离曲线/触发分层/并发冷却/尖叫叠加
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--host', '127.0.0.1'], {
  cwd: process.env.HOME + '/workspace/horror-castle-escape', stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (n, ok, e = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${e}`); if (!ok) fails++; };
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) break; } catch { /* wait */ }
    await sleep(500);
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox',
      '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.goto('http://127.0.0.1:4173/?map=castle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.evaluate(() => { window.__game.start(0, 999); window.__game.ghosts[0].pos.set(0, -60, 0); });
  await page.waitForFunction(() => window.__game.audio.getVoiceState().loaded === 11, null, { timeout: 60000 })
    .catch(() => {});
  let st = await page.evaluate(() => window.__game.audio.getVoiceState());
  console.log('loaded', st);
  check('samples-loaded-11', st.loaded === 11);

  const curve = await page.evaluate(() => {
    const a = window.__game.audio;
    return [25, 15, 8, 3, 1].map((d) => ({ d, ...a.voiceParams('whisper', d) }));
  });
  console.log('whisper curve', curve.map((c) => `${c.d}m gain=${c.gain.toFixed(3)} cutoff=${Math.round(c.cutoff)}Hz echo=${c.echo.toFixed(2)}`).join(' | '));
  check('gain-monotonic', curve.every((c, i) => i === 0 || c.gain > curve[i - 1].gain));
  check('cutoff-monotonic', curve.every((c, i) => i === 0 || c.cutoff > curve[i - 1].cutoff));
  check('far-quiet', curve[0].gain < 0.02 && curve[0].cutoff < 1100);
  check('near-clear', curve[4].gain > 0.08 && curve[4].cutoff > 5000);
  const occ = await page.evaluate(() => window.__game.audio.voiceParams('scream', 3, true, false));
  const hid = await page.evaluate(() => window.__game.audio.voiceParams('scream', 3, false, true));
  check('occluded-muffled', occ.cutoff <= 1250 && hid.cutoff <= 720, `occ=${Math.round(occ.cutoff)} hid=${Math.round(hid.cutoff)}`);

  // 分层触发：模拟 update 距离
  const sim = await page.evaluate(async () => {
    const a = window.__game.audio;
    const run = (dist, chasing, secs) => {
      for (let t = 0; t < secs; t += 0.1) a.update(dist, 0.4, chasing, true, 0.1, 0, 0, 0, false, false);
    };
    const before = { ...a.getVoiceState().counts };
    run(22, false, 40); // 远：低语
    const far = { ...a.getVoiceState().counts };
    run(11, false, 30); // 中：低语/哭
    const mid = { ...a.getVoiceState().counts };
    run(5, true, 20); // 近追逐：喘息/笑
    const near = { ...a.getVoiceState().counts };
    return { before, far, mid, near, active: a.getVoiceState().active };
  });
  console.log('sim', JSON.stringify(sim));
  check('far-whisper', (sim.far.whisper ?? 0) > (sim.before.whisper ?? 0));
  check('mid-whisper-cry', ((sim.mid.whisper ?? 0) + (sim.mid.cry ?? 0)) > ((sim.far.whisper ?? 0) + (sim.far.cry ?? 0)));
  check('near-breath-laugh', ((sim.near.breath ?? 0) + (sim.near.laugh ?? 0)) > ((sim.mid.breath ?? 0) + (sim.mid.laugh ?? 0)));
  check('concurrency-cap', sim.active <= 3, `active=${sim.active}`);

  // 尖叫叠加 + jumpscare 变体
  const scr = await page.evaluate(() => {
    const a = window.__game.audio;
    const c0 = a.getVoiceState().counts.scream ?? 0;
    a.jumpscare();
    const c1 = a.getVoiceState().counts.scream ?? 0;
    a.chaseScream(0.5);
    const c2 = a.getVoiceState().counts.scream ?? 0;
    return { c0, c1, c2, last: a.getVoiceState().last };
  });
  console.log('scream', scr);
  check('jumpscare-scream-sample', scr.c1 === scr.c0 + 1);
  check('chase-scream-sample', scr.c2 === scr.c1 + 1);

  // 冷却：同类连播被挡
  const cd = await page.evaluate(() => {
    const a = window.__game.audio;
    a.playVoice('laugh', 4, 0, false, false, true);
    return a.playVoice('laugh', 4, 0);
  });
  check('cooldown-blocks', cd === false);

  await browser.close();
} finally { server.kill(); }
console.log(fails === 0 ? 'GHOST VOICE ALL PASS' : `GHOST VOICE FAILS=${fails}`);
process.exit(fails ? 1 : 0);
