// 两图云端 3 遍跑图共享核心：顺向/逆向/随机，每房矩形走入+四向真实
// movePlayer+逐帧穿透记录+canvas 截图（查黑屏），每遍 2 张全页截图查
// HUD/小地图；流程集钥匙/卡+柜进出+回正门；女鬼遭遇（追击贴脸抓 +
// 躲柜不抓）；性能 drawCalls/三角面/headless 帧时间。
// 用法见 hospital-3pass.mjs / castle-3pass.mjs（需先 build + preview 4173）
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';

export async function runThreePass({ map, floorH, outDir, seed, ghostSpot, hideWardrobeIdx = 0 }) {
  mkdirSync(outDir, { recursive: true });
  const exe = process.env.CHROME_PATH
    || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
  const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  let fails = 0;
  const ok = (c, n, e = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (e ? ' ' + e : '')); if (!c) fails++; };

  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 180000 });
  await page.waitForTimeout(900);

  async function shot(name) {
    const data = await page.evaluate(() => {
      const g = window.__game;
      // RAF 暂停时手动同步相机/手电/楼层剔除（与 engine updateCameraAndFlashlight 一致：眼高 1.62）
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      const fwd = { x: -Math.sin(g.yaw) * Math.cos(g.pitch), y: Math.sin(g.pitch), z: -Math.cos(g.yaw) * Math.cos(g.pitch) };
      const right = { x: Math.cos(g.yaw), z: -Math.sin(g.yaw) };
      g.flashlight.position.set(g.camera.position.x + right.x * 0.22, g.camera.position.y - 0.18, g.camera.position.z + right.z * 0.22);
      g.flashTarget.position.set(
        g.camera.position.x + fwd.x * 11 + right.x * 0.55,
        g.camera.position.y + fwd.y * 11 - 0.35,
        g.camera.position.z + fwd.z * 11 + right.z * 0.55);
      g.flashlight.intensity = 72;
      if (g.updateCulling) g.updateCulling();
      g.renderer.render(g.scene, g.camera);
      const c = document.createElement('canvas');
      c.width = 80; c.height = 45;
      const x2 = c.getContext('2d');
      x2.drawImage(g.renderer.domElement, 0, 0, 80, 45);
      const px = x2.getImageData(0, 0, 80, 45).data;
      let sum = 0, max = 0;
      for (let i = 0; i < px.length; i += 4) {
        const l = px[i] + px[i + 1] + px[i + 2];
        sum += l; if (l > max) max = l;
      }
      return {
        img: g.renderer.domElement.toDataURL('image/jpeg', 0.72),
        mean: +(sum / (px.length / 4) / 3).toFixed(1), max,
        calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles,
      };
    });
    writeFileSync(outDir + name + '.jpg', Buffer.from(data.img.split(',')[1], 'base64'));
    return data;
  }

  const rooms = await page.evaluate((seed) => {
    const g = window.__game;
    g.start(0, seed);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 99999;
    return g.castle.rooms.map((r) => ({ ...r }));
  }, seed);
  // 无头软件渲染下主循环 RAF 会饿死 evaluate（每房数十秒）；跑图期间暂停 RAF，
  // 移动/穿透走真实 movePlayer 手动步进，截图手动同步相机；全页截图与女鬼遭遇时恢复。
  await page.evaluate(() => {
    window.__rafOrig = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = () => 0;
    // 无头软件渲染读回极慢：跑图截图降像素比 0.5（画面内容不变），性能段恢复 cap 再测
    window.__game.renderer.setPixelRatio(0.5);
  });
  const uniqNames = [...new Set(rooms.map((r) => r.name))];
  console.log(`rooms rects=${rooms.length} unique=${uniqNames.length}`);

  function shuffled(arr, s0) {
    const a = [...arr]; let s = s0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  const perfSpots = [];
  for (let pass = 1; pass <= (process.env.SKIP_PASSES ? 0 : 3); pass++) {
    const order = pass === 1 ? rooms : pass === 2 ? [...rooms].reverse() : shuffled(rooms, 4242 + pass);
    let visited = 0, stuck = 0, maxPenAll = 0, black = 0, fell = 0;
    const stuckList = []; const fellList = [];
    for (let ri = 0; ri < order.length; ri++) {
      const r = order[ri];
      const res = await page.evaluate(([r, floorH, pass]) => {
        const g = window.__game;
        const y = r.floor * floorH;
        const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
        // 候选落点：中心→环形→边中点内缩（庭院上空连廊环）→角内缩
        const cand = [[cx, cz]];
        for (const d of [0.9, 1.8, 2.7, 3.6]) {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            cand.push([cx + Math.cos(a) * d, cz + Math.sin(a) * d]);
          }
        }
        cand.push([r.x0 + 1.2, cz], [r.x1 - 1.2, cz], [cx, r.z0 + 1.2], [cx, r.z1 - 1.2],
          [r.x0 + 1.2, r.z0 + 1.2], [r.x1 - 1.2, r.z0 + 1.2], [r.x0 + 1.2, r.z1 - 1.2], [r.x1 - 1.2, r.z1 - 1.2]);
        let placed = false;
        for (const [x, z] of cand) {
          if (x < r.x0 + 0.35 || x > r.x1 - 0.35 || z < r.z0 + 0.35 || z > r.z1 - 0.35) continue;
          if (g.collides(x, z, y) || g.penetration(x, z, y) > 0.02) continue;
          g.player.set(x, y, z);
          g.grounded = true; g.vy = 0; g.jumpGroundY = y; g.hiddenIn = null; g.crouched = false; g.landStun = 0;
          g.joyInput.x = 0; g.joyInput.y = 0;
          for (let i = 0; i < 24; i++) g.movePlayer(1 / 60); // 静置沉降：通天区会掉层
          if (Math.abs(g.player.y - y) > 0.45) continue;
          placed = true;
          break;
        }
        if (!placed) return { placed: false };
        let maxPen = 0, moved = 0, minY = g.player.y;
        const dirs = pass === 2 ? [Math.PI, Math.PI / 2, 0, -Math.PI / 2]
          : pass === 3 ? [Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4, -Math.PI / 4]
            : [0, Math.PI / 2, Math.PI, -Math.PI / 2];
        for (const yaw of dirs) {
          g.yaw = yaw; g.pitch = pass === 3 ? -0.18 : -0.05;
          g.joyInput.x = 0; g.joyInput.y = 0.55;
          const sx = g.player.x, sz = g.player.z;
          for (let i = 0; i < 36; i++) {
            g.movePlayer(1 / 60);
            maxPen = Math.max(maxPen, g.penetration(g.player.x, g.player.z, g.player.y));
            minY = Math.min(minY, g.player.y);
          }
          moved += Math.hypot(g.player.x - sx, g.player.z - sz);
        }
        g.joyInput.y = 0;
        g.yaw = Math.atan2(-(cx - g.player.x), -(cz - g.player.z));
        g.pitch = -0.08;
        return {
          placed: true, maxPen: +maxPen.toFixed(3), moved: +moved.toFixed(2),
          fell: minY < y - 1.2, endY: +g.player.y.toFixed(2),
        };
      }, [r, floorH, pass]);
      const safe = r.name.replace(/[/\\]/g, '_');
      const s = await shot(`pass${pass}-${String(ri).padStart(2, '0')}-${r.floor + 1}F-${safe}`);
      if (s.mean < 1.5 && s.max < 40) black++;
      if (ri % 17 === 0) perfSpots.push({ pass, room: r.name, calls: s.calls, tris: s.tris });
      if (!res.placed || res.moved < 0.4) { stuck++; stuckList.push(`${r.floor + 1}F ${r.name} ${JSON.stringify(res)}`); }
      else visited++;
      if (res.fell) { fell++; fellList.push(`${r.floor + 1}F ${r.name} endY=${res.endY}`); }
      maxPenAll = Math.max(maxPenAll, res.maxPen || 0);
      // 每遍 2 张全页截图（HUD/小地图）：开局 + 中段
      if (ri === 0 || ri === Math.floor(order.length / 2)) {
        await page.evaluate(() => { window.requestAnimationFrame = window.__rafOrig; window.__game.loop(); });
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${outDir}pass${pass}-fullpage-${ri === 0 ? 'start' : 'mid'}.png`, timeout: 60000 });
        await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
        await page.waitForTimeout(300);
      }
    }
    console.log(`PASS${pass} visited=${visited}/${rooms.length} stuck=${stuck} fell=${fell} black=${black} maxPen=${maxPenAll}`);
    for (const s of stuckList) console.log('  STUCK', s);
    for (const s of fellList) console.log('  FELL', s);
    ok(visited === rooms.length && maxPenAll <= 0.06 && black === 0,
      `第${pass}遍全房间走完无卡脚/穿透/黑屏`, `visited=${visited} maxPen=${maxPenAll} black=${black} fell=${fell}`);
  }

  // ---------- 流程：集齐钥匙/卡 + 柜进出 + 回正门 ----------
  const flow = await page.evaluate(([floorH, seed]) => {
    const g = window.__game;
    g.start(0, seed);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 99999;
    const out = { keys: [], cabinets: 0, cabFail: [] };
    for (const k of g.castle.keys) {
      let picked = false;
      for (const [ox, oz] of [[0, 1.15], [0, -1.15], [1.15, 0], [-1.15, 0], [0.8, 0.8], [-0.8, 0.8], [0.8, -0.8], [-0.8, -0.8]]) {
        g.player.set(k.pos.x + ox, k.floor * floorH, k.pos.z + oz);
        g.grounded = true; g.vy = 0; g.hiddenIn = null; g.landStun = 0;
        if (g.penetration(g.player.x, g.player.z, g.player.y) > 0.05) continue;
        const t = g.currentInteractable(false);
        if (t && t.kind === 'key' && t.id === k.id) { g.interact(); picked = k.taken; break; }
      }
      out.keys.push({ id: k.id, picked });
    }
    for (const w of g.castle.wardrobes) {
      g.player.copy(w.front); g.player.y = w.pos.y;
      g.grounded = true; g.vy = 0; g.hiddenIn = null; g.landStun = 0;
      g.toggleHide();
      if (g.hiddenIn) { out.cabinets++; g.toggleHide(); if (g.hiddenIn) out.cabFail.push(w.id); }
      else out.cabFail.push(w.id);
    }
    g.player.set(g.castle.doorPos.x, 0, g.castle.doorPos.z - 1.4);
    g.grounded = true; g.vy = 0; g.hiddenIn = null; g.yaw = Math.PI;
    g.interact();
    out.phase = g.phase;
    out.keysCollected = g.keysCollected;
    return out;
  }, [floorH, seed]);
  console.log('flow', JSON.stringify(flow));
  ok(flow.keys.every((k) => k.picked), '10钥匙/卡逐个拾取', JSON.stringify(flow.keys.filter((k) => !k.picked)));
  ok(flow.cabinets === 12 && flow.cabFail.length === 0, '12柜逐个进出', `ok=${flow.cabinets} fail=${flow.cabFail}`);
  ok(flow.phase === 'win', '集齐回正门逃生', flow.phase);

  // ---------- 女鬼遭遇：近距离追击贴脸抓（恢复主循环实时跑） ----------
  await page.evaluate(() => { window.requestAnimationFrame = window.__rafOrig; window.__game.loop(); });
  await page.evaluate(([spot, seed]) => {
    const g = window.__game;
    g.start(0, seed);
    g.player.set(spot.player[0], spot.player[1], spot.player[2]);
    g.yaw = spot.yaw; g.pitch = 0; g.grounded = true; g.vy = 0; g.hiddenIn = null;
    const gh = g.ghosts[0];
    gh.pos.set(spot.ghost[0], spot.ghost[1], spot.ghost[2]);
    gh.waitTimer = 0; gh.state = 'patrol'; gh.alert = 0; gh.path = []; gh.repathTimer = 0;
    gh.yaw = Math.atan2(-(spot.player[0] - spot.ghost[0]), -(spot.player[2] - spot.ghost[2])); // 面朝玩家
  }, [ghostSpot, seed]);
  let chaseSeen = false, caughtPhase = '';
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const st = await page.evaluate(() => {
      const g = window.__game;
      return {
        phase: g.phase, state: g.ghosts[0].state, alert: +g.ghosts[0].alert.toFixed(2),
        dist: +Math.hypot(g.ghosts[0].pos.x - g.player.x, g.ghosts[0].pos.z - g.player.z).toFixed(2),
      };
    });
    if (st.state === 'chase') chaseSeen = true;
    if (st.phase !== 'playing') { caughtPhase = st.phase; console.log('ghost catch', JSON.stringify(st)); break; }
    if (i % 6 === 5) console.log('ghost', JSON.stringify(st));
  }
  await shot('ghost-encounter');
  ok(chaseSeen, '女鬼近距离进入追击');
  ok(caughtPhase === 'jumpscare' || caughtPhase === 'gameover', '女鬼贴脸抓到玩家', caughtPhase || '未抓到');

  // ---------- 女鬼遭遇：躲柜不抓（未被看见进柜） ----------
  await page.evaluate(([idx, seed]) => {
    const g = window.__game;
    g.start(0, seed);
    const w = g.castle.wardrobes[idx];
    g.player.copy(w.front); g.player.y = w.pos.y;
    g.grounded = true; g.vy = 0; g.hiddenIn = null; g.landStun = 0;
    const gh = g.ghosts[0];
    gh.pos.set(0, -60, 0); gh.waitTimer = 99999; // 先藏好，女鬼不在场
    g.toggleHide();
    // 藏好后把女鬼放到柜前 3m（未看见进柜）
    const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
    const fl = Math.hypot(fx, fz) || 1;
    gh.pos.set(w.front.x + (fx / fl) * 3, w.pos.y, w.front.z + (fz / fl) * 3);
    gh.waitTimer = 0; gh.state = 'patrol'; gh.alert = 0; gh.path = []; gh.repathTimer = 0;
  }, [hideWardrobeIdx, seed]);
  let hidePhase = 'playing';
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(500);
    hidePhase = await page.evaluate(() => window.__game.phase);
    if (hidePhase !== 'playing') break;
  }
  const hideState = await page.evaluate(() => {
    const g = window.__game;
    return { phase: g.phase, hidden: !!g.hiddenIn, ghostState: g.ghosts[0].state };
  });
  console.log('hide', JSON.stringify(hideState));
  ok(hideState.phase === 'playing' && hideState.hidden, '躲柜（未被看见）女鬼不抓', JSON.stringify(hideState));

  // ---------- 性能：drawCalls/三角面/帧时间（headless 软件渲染） ----------
  const perf = await page.evaluate((seed) => {
    const g = window.__game;
    g.renderer.setPixelRatio(g.pixelRatioCap); // 恢复自适应档位再测帧时间
    g.start(0, seed);
    g.ghosts[0].pos.set(0, -60, 0); g.ghosts[0].waitTimer = 99999;
    const spots = [];
    for (const r of g.castle.rooms.filter((_, i) => i % 11 === 0)) {
      g.player.set((r.x0 + r.x1) / 2, r.floor * (g.castle.mapId === 'castle' ? 5.4 : 4), (r.z0 + r.z1) / 2);
      g.yaw = 0.7; g.pitch = -0.05;
      g.camY = g.player.y + 1.62;
      g.camera.position.set(g.player.x, g.camY, g.player.z);
      g.camera.rotation.order = 'YXZ';
      g.camera.rotation.y = g.yaw; g.camera.rotation.x = g.pitch; g.camera.rotation.z = 0;
      if (g.updateCulling) g.updateCulling();
      const t0 = performance.now();
      const N = 12;
      for (let i = 0; i < N; i++) g.renderer.render(g.scene, g.camera);
      const ms = (performance.now() - t0) / N;
      spots.push({
        room: `${r.floor + 1}F ${r.name}`, calls: g.renderer.info.render.calls,
        tris: g.renderer.info.render.triangles, frameMs: +ms.toFixed(1),
      });
    }
    return { spots, pixelRatioCap: g.pixelRatioCap, pixelRatio: g.renderer.getPixelRatio() };
  }, seed);
  console.log('perf', JSON.stringify(perf, null, 1));
  const maxCalls = Math.max(...perf.spots.map((s) => s.calls));
  const maxTris = Math.max(...perf.spots.map((s) => s.tris));
  const avgMs = perf.spots.reduce((a, s) => a + s.frameMs, 0) / perf.spots.length;
  console.log(`perfSummary maxDrawCalls=${maxCalls} maxTriangles=${maxTris} avgHeadlessFrameMs=${avgMs.toFixed(1)} pixelRatioCap=${perf.pixelRatioCap}`);
  ok(perf.pixelRatioCap >= 1 && perf.pixelRatioCap <= 2, '自适应像素比 cap=min(dpr,2) 掉帧降至 1.25（无头 dpr=1 故 cap=1）', String(perf.pixelRatioCap));

  await browser.close();
  console.log(fails === 0 ? 'ALL PASS' : `FAILS=${fails}`);
  return fails;
}
