#!/usr/bin/env node
/** 扩展几何审计：通用悬空/深穿墙/拾取物支撑/航点连通/剔除网格点。两图。 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(new URL('../package.json', import.meta.url).pathname);
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const exe = process.env.CHROME_PATH
  || process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const all = {};
for (const map of ['castle', 'hospital']) {
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', map, e.message));
  await page.goto(`${BASE}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await page.waitForTimeout(600);
  const rep = await page.evaluate((mapId) => {
    const g = window.__game, c = g.castle;
    const F = g.floorH;
    const meshes = c.auditMeshes.filter((m) => !m.transparent);
    const walls = c.colliders.filter((x) => x.tag === 'wall');
    const nameCount = {};
    for (const m of meshes) nameCount[m.name || '(unnamed)'] = (nameCount[m.name || '(unnamed)'] || 0) + 1;

    // 通用悬空：底面离层地面 >8cm、非贴墙、非吊顶、中心点下方无支撑面
    const floating = [];
    let floatChecked = 0;
    for (const m of meshes) {
      const sx = m.max[0] - m.min[0], sy = m.max[1] - m.min[1], sz = m.max[2] - m.min[2];
      if (sx > 7 || sz > 7 || sy > F - 0.4) continue;
      const rel = ((m.min[1] % F) + F) % F;
      if (rel < 0.08) continue; // 落地
      const topRel = ((m.max[1] % F) + F) % F;
      if (m.max[1] > F * 2.9) continue; // 屋顶层
      if (topRel > F - 0.45 || (topRel < 0.45 && m.max[1] > 1)) continue; // 吊顶/楼板底件
      if (rel > F - 1.1) continue; // 近天花板吊挂
      floatChecked++;
      const cx = (m.min[0] + m.max[0]) / 2, cz = (m.min[2] + m.max[2]) / 2;
      // 贴墙豁免（墙饰/壁柜/管道）
      let wallDist = Infinity;
      for (const w of walls) {
        if (m.max[1] < w.minY || m.min[1] > w.maxY) continue;
        const dx = Math.max(w.minX - m.max[0], m.minX - w.maxX, 0);
        const dz = Math.max(w.minZ - m.max[2], m.min[2] - w.maxZ, 0);
        wallDist = Math.min(wallDist, Math.hypot(dx, dz));
      }
      if (wallDist < 0.38) continue;
      let best = Infinity;
      for (const o of meshes) {
        if (o === m) continue;
        if (cx < o.min[0] - 0.04 || cx > o.max[0] + 0.04) continue;
        if (cz < o.min[2] - 0.04 || cz > o.max[2] + 0.04) continue;
        const gap = m.min[1] - o.max[1];
        if (gap > -0.08 && gap < best) best = gap;
      }
      if (best > 0.07) {
        floating.push({
          name: m.name || '(unnamed)', gap: best === Infinity ? 'none' : +best.toFixed(2),
          size: [sx, sy, sz].map((v) => +v.toFixed(2)),
          at: [cx.toFixed(1), m.min[1].toFixed(2), cz.toFixed(1)], wallDist: +wallDist.toFixed(2),
        });
      }
    }
    const floatGroups = {};
    for (const f of floating) {
      const k = `${f.name} ${f.size.join('x')}`;
      (floatGroups[k] ??= []).push(f);
    }
    const floatingSummary = Object.entries(floatGroups)
      .map(([k, v]) => ({ kind: k, count: v.length, examples: v.slice(0, 4) }))
      .sort((a, b) => b.count - a.count);

    // 深穿墙：物件 AABB 与墙碰撞体重叠双轴 >18cm
    const deepWall = [];
    for (const m of meshes) {
      const sx = m.max[0] - m.min[0], sy = m.max[1] - m.min[1], sz = m.max[2] - m.min[2];
      if (sx > 8 || sz > 8 || sy > F) continue;
      for (const w of walls) {
        const ox = Math.min(m.max[0], w.maxX) - Math.max(m.min[0], w.minX);
        const oy = Math.min(m.max[1], w.maxY) - Math.max(m.min[1], w.minY);
        const oz = Math.min(m.max[2], w.maxZ) - Math.max(m.min[2], w.minZ);
        if (ox > 0.18 && oz > 0.18 && oy > 0.3) {
          deepWall.push({
            name: m.name || '(unnamed)', depth: +Math.min(ox, oz).toFixed(2),
            size: [sx, sy, sz].map((v) => +v.toFixed(2)),
            at: [((m.min[0] + m.max[0]) / 2).toFixed(1), ((m.min[1] + m.max[1]) / 2).toFixed(1), ((m.min[2] + m.max[2]) / 2).toFixed(1)],
          });
          break;
        }
      }
    }
    const deepGroups = {};
    for (const f of deepWall) {
      const k = `${f.name} ${f.size.join('x')}`;
      (deepGroups[k] ??= []).push(f);
    }
    const deepSummary = Object.entries(deepGroups)
      .map(([k, v]) => ({ kind: k, count: v.length, examples: v.slice(0, 4) }))
      .sort((a, b) => b.count - a.count);

    // 拾取物支撑：钥匙/纸条 pos 下方最近顶面
    const supportOf = (p) => {
      let best = -Infinity;
      for (const o of meshes) {
        if (p.x < o.min[0] - 0.05 || p.x > o.max[0] + 0.05) continue;
        if (p.z < o.min[2] - 0.05 || p.z > o.max[2] + 0.05) continue;
        if (o.max[1] <= p.y + 0.05 && o.max[1] > best) best = o.max[1];
      }
      const floorY = Math.round(p.y / F) * F;
      if (floorY <= p.y + 0.05 && floorY > best) best = floorY;
      return best === -Infinity ? null : +(p.y - best).toFixed(3);
    };
    const keySupport = c.keys.map((k) => ({ id: k.id, room: k.room, gap: supportOf(k.pos) }));
    const noteSupport = c.notes.map((n) => ({ id: n.id, title: n.title, gap: supportOf(n.pos) }));
    const wardrobeFront = c.wardrobes.map((w) => ({
      id: w.id, floor: w.floor + 1,
      dist: +Math.hypot(w.front.x - w.pos.x, w.front.z - w.pos.z).toFixed(2),
      dy: +(w.front.y - w.pos.y).toFixed(2),
    }));

    // 航点连通 BFS
    const n = c.waypoints.length;
    const seen = new Set([0]);
    const queue = [0];
    while (queue.length) {
      const cur = queue.pop();
      for (const nb of c.edges.get(cur) ?? []) {
        if (!seen.has(nb)) { seen.add(nb); queue.push(nb); }
      }
    }
    const unreachableWp = c.waypoints.filter((_, i) => !seen.has(i))
      .map((w) => [w.x.toFixed(1), w.y.toFixed(1), w.z.toFixed(1), w.floor + 1]);

    // 剔除网格点：每层 5x5
    g.start(0, 777); g.phase = 'playing';
    const S = mapId === 'castle' ? 1.45 : 1;
    let cullBad = 0; const cullExamples = [];
    for (let f = 0; f < 3; f++) {
      for (const gx of [-19, -9.5, 0, 9.5, 19]) {
        for (const gz of [-13, -6.5, 0, 6.5, 13]) {
          const x = gx * S, y = f * F, z = gz * S;
          g.player.set(x, y, z);
          g.updateCulling();
          for (const cu of g.cullables) {
            if (cu.obj.visible) continue;
            const dx = Math.max(cu.min.x - x, 0, x - cu.max.x);
            const dz = Math.max(cu.min.z - z, 0, z - cu.max.z);
            const dy = Math.max(cu.min.y - y, 0, y - cu.max.y);
            if (Math.hypot(dx, dz) <= 22 && dy <= F + 1) {
              cullBad++;
              if (cullExamples.length < 6) cullExamples.push({ at: [x.toFixed(0), y.toFixed(1), z.toFixed(0)], box: [cu.min.x.toFixed(0), cu.min.y.toFixed(1), cu.min.z.toFixed(0), cu.max.x.toFixed(0), cu.max.y.toFixed(1), cu.max.z.toFixed(0)] });
            }
          }
        }
      }
    }
    return {
      meshes: meshes.length, nameCount, floatChecked,
      floatingCount: floating.length, floatingSummary: floatingSummary.slice(0, 30),
      deepWallCount: deepWall.length, deepSummary: deepSummary.slice(0, 30),
      keySupport, noteSupport, wardrobeFront,
      waypoints: n, reachable: seen.size, unreachableWp: unreachableWp.slice(0, 20),
      cullables: g.cullables.length, cullBad, cullExamples,
      drawCalls: g.renderer?.info?.render?.calls, tris: g.renderer?.info?.render?.triangles,
    };
  }, map);
  all[map] = rep;
  console.log(`\n[${map}] meshes=${rep.meshes} 悬空候选查${rep.floatChecked} 悬空=${rep.floatingCount} 深穿墙=${rep.deepWallCount} 航点 ${rep.reachable}/${rep.waypoints} 剔除误隐藏=${rep.cullBad} (网格75点)`);
  console.log(' 悬空分组:', JSON.stringify(rep.floatingSummary.slice(0, 12), null, 0));
  console.log(' 深穿墙分组:', JSON.stringify(rep.deepSummary.slice(0, 12), null, 0));
  console.log(' 钥匙支撑gap:', JSON.stringify(rep.keySupport));
  console.log(' 纸条支撑gap:', JSON.stringify(rep.noteSupport));
  console.log(' 衣柜front距离:', JSON.stringify(rep.wardrobeFront));
  await page.close();
}
writeFileSync('/tmp/qa-geometry.json', JSON.stringify(all, null, 1));
await browser.close();
console.log('QA GEOMETRY DONE');
