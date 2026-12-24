// 楼梯间净高审计（Ma 2026-12-23 真机截图：医院3F横板横切楼梯间头高）
// 根因：3F 梯井封盖楼板压 A 跑上方，医院净高仅1.68m。修后梯井开口+平台护栏。
// 用法：npm run build && vite preview (127.0.0.1:4173) && node scripts/stair-headroom-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const OUT = process.env.HOME + '/workspace/your_files/';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let fails = 0;
const ok = (cond, name, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' ' + extra : ''));
  if (!cond) fails++;
};

// 采样点：每座楼梯 A跑上段/折返平台/B跑/到达平台，脚高按梯段公式
function hospSamples() {
  const pts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const W = (u, v) => [sx * (28 + v), sz * (7 + u)];
    for (const u of [2.2, 3.5, 4.8, 5.4]) { // A跑二段 4→6
      const [x, z] = W(u, 1.45); pts.push({ x, z, feet: 4 + ((u - 1.4) / 4.2) * 2, tag: `hosp${sx},${sz} A u${u}` });
    }
    { const [x, z] = W(6.3, 1.45); pts.push({ x, z, feet: 6, tag: `hosp${sx},${sz} farPlat` }); }
    for (const u of [5.0, 3.5, 2.0]) { // B跑二段 6→8
      const [x, z] = W(u, 4.55); pts.push({ x, z, feet: 6 + ((5.6 - u) / 4.2) * 2, tag: `hosp${sx},${sz} B u${u}` });
    }
    { const [x, z] = W(0.7, 3); pts.push({ x, z, feet: 8, tag: `hosp${sx},${sz} 3Fplat` }); }
    for (const u of [3.5, 5.4]) { // A跑一段 0→2（上方二段梯底）
      const [x, z] = W(u, 1.45); pts.push({ x, z, feet: ((u - 1.4) / 4.2) * 2, tag: `hosp${sx},${sz} A1 u${u}` });
    }
  }
  return pts;
}
const CN_STAIRS = [
  { name: '西北塔', entryZ: -15.4, uSign: -1, vOriginX: -34, vSign: 1, width: 7.2 },
  { name: '东北塔', entryZ: -15.4, uSign: -1, vOriginX: 34, vSign: -1, width: 7.2 },
  { name: '西南塔', entryZ: 7.4, uSign: 1, vOriginX: -34, vSign: 1, width: 7.2 },
  { name: '东南塔', entryZ: 7.4, uSign: 1, vOriginX: 34, vSign: -1, width: 7.2 },
  { name: '中央', entryZ: -15.4, uSign: -1, vOriginX: -4.6, vSign: 1, width: 9.2 },
];
function castleSamples() {
  const pts = [];
  for (const s of CN_STAIRS) {
    const margin = s.width > 8 ? 0.4 : 0.35;
    const well = s.width > 8 ? 0.8 : 0.7;
    const flightW = (s.width - margin * 2 - well) / 2;
    const aVc = margin + flightW / 2, bVc = margin + flightW + well + flightW / 2;
    const W = (u, v) => [s.vOriginX + s.vSign * v, s.entryZ + s.uSign * u];
    for (const u of [2.6, 4.0, 5.4, 6.0]) { // A跑二段 5.4→8.1
      const [x, z] = W(u, aVc); pts.push({ x, z, feet: 5.4 + ((u - 1.7) / 4.5) * 2.7, tag: `${s.name} A u${u}` });
    }
    { const [x, z] = W(7.4, aVc); pts.push({ x, z, feet: 8.1, tag: `${s.name} farPlat` }); }
    for (const u of [5.4, 4.0, 2.6]) { // B跑二段 8.1→10.8
      const [x, z] = W(u, bVc); pts.push({ x, z, feet: 8.1 + ((6.2 - u) / 4.5) * 2.7, tag: `${s.name} B u${u}` });
    }
    { const [x, z] = W(0.85, s.width / 2); pts.push({ x, z, feet: 10.8, tag: `${s.name} 3Fplat` }); }
  }
  return pts;
}

async function auditPage(map, samples, shots) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const g = window.__game;
    g.start(0, 24680);
    g.ghosts.forEach((gh) => { gh.pos.set(0, -60, 0); gh.waitTimer = 9999; });
  });
  await page.waitForTimeout(300);
  const res = await page.evaluate((samples) => {
    const meshes = window.__game.castle.auditMeshes;
    const bad = [];
    let minClear = 99;
    for (const p of samples) {
      for (const m of meshes) {
        // 水平板状几何（楼板/横梁）：底面在头高带内、平面覆盖采样点、面积够大
        const w = m.max[0] - m.min[0], d = m.max[2] - m.min[2], h = m.max[1] - m.min[1];
        if (w * d < 1.2 || h > 0.6) continue;
        if (p.x < m.min[0] || p.x > m.max[0] || p.z < m.min[2] || p.z > m.max[2]) continue;
        const clear = m.min[1] - p.feet;
        if (clear > 0.4 && clear < minClear) minClear = clear;
        if (clear > 0.4 && clear < 2.2) {
          bad.push({ tag: p.tag, clear: +clear.toFixed(2), box: [...m.min, ...m.max].map((v) => +v.toFixed(2)) });
        }
      }
    }
    return { bad, minClear: +minClear.toFixed(2), meshes: meshes.length };
  }, samples);
  console.log(map, 'audit', JSON.stringify(res));
  ok(res.bad.length === 0, `${map} 楼梯净高≥2.2m（无横板压头）`,
    `samples=${samples.length} minClear=${res.minClear} bad=${res.bad.length}`);
  for (const [file, x, y, z, yaw, pitch] of shots) {
    await page.evaluate(([x, y, z, yaw, pitch]) => {
      const g = window.__game;
      g.player.set(x, y, z); g.yaw = yaw; g.pitch = pitch;
      g.grounded = true; g.vy = 0;
    }, [x, y, z, yaw, pitch]);
    await page.waitForTimeout(650);
    await page.screenshot({ path: OUT + file, timeout: 120000 });
    console.log('shot', file);
  }
  await ctx.close();
}

// 医院西南梯 B跑上段看向井道/A跑（复刻 Ma 截图位置角度）+ 折返平台 + 3F平台护栏
await auditPage('hospital', hospSamples(), [
  ['stair-headroom-hospital-sw.png', -32.55, 7.24, 10.0, -Math.PI / 2, -0.05],
  ['stair-headroom-hospital-farplat.png', -32.55, 6, 13.3, 0, 0.05],
  ['stair-headroom-hospital-3fplat.png', -31, 8, 7.7, Math.PI, -0.15],
]);
// 古堡东南塔 B跑上段看井道 + 中央梯折返平台
await auditPage('castle', castleSamples(), [
  ['stair-headroom-castle-se.png', 28.6, 9.42, 11.4, -Math.PI / 2, -0.05],
  ['stair-headroom-castle-central.png', -2.3, 8.1, -22.8, Math.PI, 0.05],
]);

await browser.close();
console.log(fails === 0 ? 'ALL PASS' : `FAILS=${fails}`);
process.exit(fails ? 1 : 0);
