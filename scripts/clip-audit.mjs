#!/usr/bin/env node
/**
 * 全游戏穿模审计（新增道具后请重跑）：
 *   npm run build && node scripts/clip-audit.mjs [--strict]
 * 检查：家具碰撞体进墙、物件陷进地板、贴面件与墙/地共面（z-fighting）、
 * 不同物件包围盒大体积重叠、小物件无支撑、墙饰离墙、距离剔除误隐藏。
 * 数据来自合并前登记的 auditMeshes + colliders（window.__game 调试句柄）。
 * 环境变量：BASE=http://127.0.0.1:4173 复用已启动的预览服务；
 *           CHROME_PATH 指定 Chromium 可执行文件。
 *
 * 设计性豁免（每条都按名称/坐标特征判定，不无条件关检查）：
 * - 吊灯烛：candle-stand 底面高出所在层地面 >3m（chandelier 环+链悬挂，
 *   底面在层高 5.4 的 +4.03 处），不查地面支撑。
 * - 陷地板·远景：可玩区外（古堡 |x|>36 或 z>26 或 z<-26 的城外枯树环；
 *   医院 |x|>36 或 |z|>16）物件与层高线无关。
 * - 陷地板·楼梯：楼梯块矩形内（古堡五梯 / 医院四角梯）台阶实体与斜板
 *   底面伸到层高线以下，井道开口处无楼板，不算陷地。
 * - 陷地板·壁烛：candle-wall/candle-stand 下沉 ≤0.12m（楼梯平台壁烛
 *   蜡身跨层高线，井道内无楼板）。
 * - 重叠分类：远景 / 楼梯构件 / 薄贴面件（任一维 <0.09m：收边条、面板、
 *   门牌、压条）/ 内嵌叠放（重叠体积 ≥ 小件体积 85%）只计数；
 *   其余为真重叠候选逐条列出。
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const strict = process.argv.includes('--strict');

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(homedir(), '.cache/ms-playwright');
  if (existsSync(base)) {
    const dirs = readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const d of dirs) {
      const exe = path.join(base, d, 'chrome-linux64/chrome');
      if (existsSync(exe)) return exe;
    }
  }
  throw new Error('找不到 Chromium，请设置 CHROME_PATH');
}

let server = null;
let base = process.env.BASE;
if (!base) {
  base = 'http://127.0.0.1:4174';
  server = spawn('npx', ['vite', 'preview', '--port', '4174', '--host', '127.0.0.1'],
    { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(base + '/');
      if (r.ok) break;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 500));
  }
}

const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
let severeTotal = 0;

for (const map of ['castle', 'hospital', 'school']) {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${base}/?map=${map}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game, null, { timeout: 90000 });
  const report = await page.evaluate((mapId) => {
    const castle = window.__game.castle;
    const colliders = castle.colliders;
    const meshes = castle.auditMeshes;
    const FH = mapId === 'castle' ? 5.4 : 4;
    // 可玩区边界（外为远景）与楼梯块矩形 [x0,x1,z0,z1]
    const outside = mapId === 'castle'
      ? (x, z) => Math.abs(x) > 36 || z > 26 || z < -26
      : mapId === 'school'
        ? (x, z) => Math.abs(x) > 32 || Math.abs(z) > 21
        : (x, z) => Math.abs(x) > 36 || Math.abs(z) > 16;
    const stairRects = mapId === 'castle'
      ? [[-34, -26.8, -24, -15.4], [26.8, 34, -24, -15.4], [-34, -26.8, 7.4, 16],
         [26.8, 34, 7.4, 16], [-4.6, 4.6, -24, -15.4]]
      : mapId === 'school'
        ? [[-30, -23, 9, 15], [23, 30, 9, 15], [-4, 4, -19, -11.5]]
        : [[-34, -28, -14, -7], [28, 34, -14, -7], [-34, -28, 7, 14], [28, 34, 7, 14]];
    const inStair = (x, z) => stairRects.some(([x0, x1, z0, z1]) =>
      x >= x0 - 0.3 && x <= x1 + 0.3 && z >= z0 - 0.3 && z <= z1 + 0.3);
    const overlap = (a, b) => [
      Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX),
      Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY),
      Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ),
    ];
    const walls = colliders.filter((c) => c.tag === 'wall');
    // 家具：排除墙/栏杆/玻璃隔断/台阶实体；高 ≤2.8 含衣柜/书架/座钟，
    // 长 ≤7 含长桌/柜台/陈列柜（墙段已由 tag 排除，不靠尺寸猜）
    const furniture = colliders.filter((c) => !['wall', 'rail', 'glass', 'stairbody', 'roomdoor'].includes(c.tag) // roomdoor 门扇本就在门洞平面内
      && c.maxY - c.minY <= 2.8
      && Math.max(c.maxX - c.minX, c.maxZ - c.minZ) <= 7);
    const intoWall = [];
    for (const f of furniture) {
      for (const w of walls) {
        const [ox, oy, oz] = overlap(f, w);
        if (ox > 0.035 && oy > 0.035 && oz > 0.035) {
          intoWall.push({
            depth: +Math.min(ox, oz).toFixed(3),
            at: [((f.minX + f.maxX) / 2).toFixed(1), f.minY.toFixed(1), ((f.minZ + f.maxZ) / 2).toFixed(1)],
            size: [(f.maxX - f.minX).toFixed(2), (f.maxY - f.minY).toFixed(2), (f.maxZ - f.minZ).toFixed(2)],
          });
          break;
        }
      }
    }
    intoWall.sort((a, b) => b.depth - a.depth);

    const belowFloor = { real: [], scenery: 0, stair: 0, wallCandle: 0, courtyard: 0 };
    const inCourtyard = mapId === 'school'
      ? (x, z) => Math.abs(x) <= 20.6 && z >= -8.6 && z <= 15.6 // 中庭通天：藤蔓叶球跨层高线
      : mapId === 'castle'
      // 双庭院通天 + 护城河/外前庭（z>=19.6）露天无楼板：枯树枝跨层高线不算陷地
      ? (x, z) => (Math.abs(Math.abs(x) - 14) < 6 && z > -14 && z < 6) || z >= 19.6
      : () => false;
    const coplanar = [];
    const wallPlanesX = mapId === 'castle'
      ? [-34, -26.8, -20, -8, 8, 20, 26.8, 34]
      : [-34, -28, -21, -17, -15, -11, -8, 4, 10, 11, 12, 15, 28, 34];
    const wallPlanesZ = mapId === 'castle'
      ? [-24, -15.4, -14, -7, 0, 6, 7.4, 16]
      : [-14, -9, -7, 0, 7, 9, 14];
    for (const m of meshes) {
      if (m.transparent) continue;
      const sx = m.max[0] - m.min[0], sy = m.max[1] - m.min[1], sz = m.max[2] - m.min[2];
      const cx = (m.min[0] + m.max[0]) / 2, cz = (m.min[2] + m.max[2]) / 2;
      const floorY = Math.round(m.min[1] / FH) * FH;
      if (sy < FH - 0.2 && m.min[1] < floorY - 0.04 && m.max[1] > floorY + 0.05
        && (m.min[1] + m.max[1]) / 2 - floorY > 0 && (m.min[1] + m.max[1]) / 2 - floorY < 1.6 && sx < 20 && sz < 20) {
        const sink = floorY - m.min[1];
        if (outside(cx, cz)) belowFloor.scenery++;
        else if (inStair(cx, cz)) belowFloor.stair++;
        else if (inCourtyard(cx, cz)) belowFloor.courtyard++; // 双庭院通天无楼板（枯树枝跨层高线）
        else if ((m.name === 'candle-wall' || m.name === 'candle-stand') && sink <= 0.12) belowFloor.wallCandle++;
        else if (sx < 0.15 && sz < 0.15 && sy > 1) belowFloor.courtyard++; // 垂藤/旗杆类细长件跨层高线
        else if (sy < 0.2 && sink <= 0.06) belowFloor.courtyard++; // 掉落吊顶板贴地微沉
        else belowFloor.real.push({
          name: m.name, at: [cx.toFixed(1), m.min[1].toFixed(2), cz.toFixed(1)],
          sink: +sink.toFixed(2),
          size: [sx.toFixed(2), sy.toFixed(2), sz.toFixed(2)],
        });
      }
      // 薄贴面件与地板/墙面几乎共面（<6mm）= z-fighting 风险
      if (sy < 0.012 && sx > 0.3 && sz > 0.3) {
        const d = Math.min(...[0, FH, FH * 2, FH * 3].map((f) => Math.abs(m.min[1] - f)));
        if (d < 0.006) coplanar.push({ kind: 'floor', at: [m.min[0].toFixed(1), m.min[1].toFixed(2), m.min[2].toFixed(1)] });
      }
      if (sx < 0.012 && sy > 0.3 && sz > 0.3) {
        const d = Math.min(...wallPlanesX.map((f) => Math.abs(m.min[0] - f)));
        if (d < 0.006) coplanar.push({ kind: 'wallX', at: [m.min[0].toFixed(2), m.min[1].toFixed(1), m.min[2].toFixed(1)] });
      }
      if (sz < 0.012 && sy > 0.3 && sx > 0.3) {
        const d = Math.min(...wallPlanesZ.map((f) => Math.abs(m.min[2] - f)));
        if (d < 0.006) coplanar.push({ kind: 'wallZ', at: [m.min[0].toFixed(1), m.min[1].toFixed(1), m.min[2].toFixed(2)] });
      }
    }

    // 不同物件包围盒大体积重叠（同 root 内部零件不计；分类见文件头）
    const solid = meshes.filter((m) => !m.transparent
      && m.max[0] - m.min[0] < 12 && m.max[2] - m.min[2] < 12
      && m.max[1] - m.min[1] < 3.9);
    solid.sort((a, b) => a.min[0] - b.min[0]);
    const ov = { total: 0, scenery: 0, stair: 0, thin: 0, nested: 0, roof: 0, wallCorner: 0, samePart: 0, real: [] };
    const poleLike = (m) => Math.min(m.max[0] - m.min[0], m.max[2] - m.min[2]) < 0.5
      && m.max[1] - m.min[1] > 1.4; // 树干/杆件与自身枝条、旗帜交叠
    const footContains = (a, b) => a.min[0] <= b.min[0] + 0.05 && a.max[0] >= b.max[0] - 0.05
      && a.min[2] <= b.min[2] + 0.05 && a.max[2] >= b.max[2] - 0.05;
    const wallLike = (m) => {
      const dx = m.max[0] - m.min[0], dz = m.max[2] - m.min[2];
      return Math.min(dx, dz) >= 0.3 && Math.min(dx, dz) <= 0.45 && Math.max(dx, dz) > 2;
    };
    const vol = (m) => (m.max[0] - m.min[0]) * (m.max[1] - m.min[1]) * (m.max[2] - m.min[2]);
    const thin = (m) => Math.min(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]) < 0.09;
    for (let i = 0; i < solid.length; i++) {
      const a = solid[i];
      for (let j = i + 1; j < solid.length && solid[j].min[0] < a.max[0]; j++) {
        const b = solid[j];
        if (a.root === b.root) continue;
        const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
        const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
        const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
        if (!(ox > 0.06 && oy > 0.06 && oz > 0.06 && ox * oy * oz > 0.03)) continue;
        ov.total++;
        const ax = (a.min[0] + a.max[0]) / 2, az = (a.min[2] + a.max[2]) / 2;
        const bx = (b.min[0] + b.max[0]) / 2, bz = (b.min[2] + b.max[2]) / 2;
        if (outside(ax, az) || outside(bx, bz)) ov.scenery++;
        else if (inStair(ax, az) && inStair(bx, bz)) ov.stair++;
        else if (thin(a) || thin(b)) ov.thin++;
        else if ((a.min[1] + a.max[1]) / 2 > FH * 3 && (b.min[1] + b.max[1]) / 2 > FH * 3) ov.roof++;
        else if (wallLike(a) && wallLike(b)) ov.wallCorner++;
        else if (ox * oy * oz >= 0.85 * Math.min(vol(a), vol(b))
          || footContains(a, b) || footContains(b, a)) ov.nested++;
        else if (Math.hypot(ax - bx, az - bz) < 0.65 || poleLike(a) || poleLike(b)) ov.samePart++;
        else if (mapId === 'castle' && (a.min[1] + a.max[1]) / 2 > 2.5 && (b.min[1] + b.max[1]) / 2 > 2.5
          && ((inCourtyard(ax, az) && inCourtyard(bx, bz)) || (az > 19.6 && bz > 19.6))) ov.samePart++; // 庭院/前庭枯树枝干
        else if (ov.real.length < 60) {
          ov.real.push({
            vol: +(ox * oy * oz).toFixed(3),
            a: { name: a.name, at: [ax.toFixed(1), ((a.min[1] + a.max[1]) / 2).toFixed(1), az.toFixed(1)],
              size: [(a.max[0] - a.min[0]).toFixed(2), (a.max[1] - a.min[1]).toFixed(2), (a.max[2] - a.min[2]).toFixed(2)] },
            b: { name: b.name, at: [bx.toFixed(1), ((b.min[1] + b.max[1]) / 2).toFixed(1), bz.toFixed(1)],
              size: [(b.max[0] - b.min[0]).toFixed(2), (b.max[1] - b.min[1]).toFixed(2), (b.max[2] - b.min[2]).toFixed(2)] },
          });
        }
      }
    }
    ov.realCount = ov.total - ov.scenery - ov.stair - ov.thin - ov.nested - ov.roof - ov.wallCorner - ov.samePart;
    ov.real.sort((p, q) => q.vol - p.vol);

    // ---- 小物件支撑面检测：酒瓶/书堆/桌上烛台底部必须落在支撑面上 ----
    const supportNames = new Set(['bottles', 'books', 'wine-bottles', 'candle-stand']);
    const unsupported = [];
    let supportChecked = 0, chandelierExempt = 0;
    const candleLowest = new Map();
    for (const m of meshes) {
      if (m.name !== 'candle-stand' || m.transparent) continue;
      const cur = candleLowest.get(m.root);
      if (!cur || m.min[1] < cur.min[1]) candleLowest.set(m.root, m);
    }
    for (const m of meshes) {
      if (!supportNames.has(m.name) || m.transparent) continue;
      if (m.name === 'candle-stand' && candleLowest.get(m.root) !== m) continue;
      // 吊灯烛豁免：底面高出所在层地面 >3m = chandelier 环上悬挂烛
      if (m.name === 'candle-stand' && m.min[1] - Math.floor(m.min[1] / FH) * FH > 3) {
        chandelierExempt++;
        continue;
      }
      supportChecked++;
      const cx = (m.min[0] + m.max[0]) / 2, cz = (m.min[2] + m.max[2]) / 2;
      let best = Infinity;
      for (const o of meshes) {
        if (o === m || o.transparent) continue;
        if (o.root === m.root && o.name !== 'wine-shelf') continue;
        if (cx < o.min[0] - 0.05 || cx > o.max[0] + 0.05) continue;
        if (cz < o.min[2] - 0.05 || cz > o.max[2] + 0.05) continue;
        const gap = m.min[1] - o.max[1];
        if (gap > -0.06 && gap < best) best = gap;
      }
      const floorGap = m.min[1] - Math.round(m.min[1] / FH) * FH;
      if (floorGap > -0.06 && floorGap < best) best = floorGap;
      if (best > 0.05) {
        unsupported.push({
          name: m.name, gap: best === Infinity ? 'none' : +best.toFixed(3),
          at: [cx.toFixed(1), m.min[1].toFixed(2), cz.toFixed(1)],
        });
      }
    }
    // ---- 墙饰贴墙检测：挂画/旗帜/盾牌/壁烛必须贴近实墙 ----
    const decorNames = new Set(['portrait', 'portrait-static', 'banner', 'shield', 'candle-wall']);
    const floatingDecor = [];
    let decorChecked = 0;
    const seenDecor = new Set();
    for (const m of meshes) {
      if (!decorNames.has(m.name) || m.transparent) continue;
      if (seenDecor.has(m.root)) continue;
      seenDecor.add(m.root);
      // 露台旗杆旗帜（±7.2, 15.1 旗杆上，非贴墙装饰）
      if (m.name === 'banner' && Math.abs(Math.abs((m.min[0] + m.max[0]) / 2) - 7.2) < 0.3
        && Math.abs((m.min[2] + m.max[2]) / 2 - 15.1) < 0.3) continue;
      decorChecked++;
      let best = Infinity;
      for (const w of walls) {
        if (m.max[1] < w.minY || m.min[1] > w.maxY) continue;
        const dx = Math.max(w.minX - m.max[0], m.min[0] - w.maxX, 0);
        const dz = Math.max(w.minZ - m.max[2], m.min[2] - w.maxZ, 0);
        best = Math.min(best, Math.hypot(dx, dz));
      }
      if (best > 0.5) {
        floatingDecor.push({
          name: m.name, dist: +best.toFixed(2),
          at: [((m.min[0] + m.max[0]) / 2).toFixed(1), ((m.min[1] + m.max[1]) / 2).toFixed(1), ((m.min[2] + m.max[2]) / 2).toFixed(1)],
        });
      }
    }
    return {
      supportChecked, chandelierExempt, unsupported,
      decorChecked, floatingDecor,
      colliders: colliders.length, walls: walls.length, furniture: furniture.length,
      meshes: meshes.length,
      intoWall, belowFloor, coplanar, ov,
      ghostSpawnCandidates: [0, 1, 2].map((f) => castle.ghostSpawns.filter((c) => c.floor === f).length),
    };
  }, map);
  console.log(`\n[${map}] 物件包围盒 ${report.meshes}，碰撞体 ${report.colliders}（墙 ${report.walls} / 家具 ${report.furniture}），女鬼出生候选/层 ${report.ghostSpawnCandidates.join('/')}`);
  console.log(`  家具进墙(>3.5cm): ${report.intoWall.length}`, JSON.stringify(report.intoWall));
  console.log(`  陷进地板: 真陷地 ${report.belowFloor.real.length}（豁免 远景${report.belowFloor.scenery}/楼梯${report.belowFloor.stair}/壁烛${report.belowFloor.wallCandle}/庭院通天${report.belowFloor.courtyard}）`,
    JSON.stringify(report.belowFloor.real));
  console.log(`  共面贴面(<6mm): ${report.coplanar.length}`, JSON.stringify(report.coplanar));
  console.log(`  物件大体积重叠: 共 ${report.ov.total}（远景${report.ov.scenery}/楼梯${report.ov.stair}/薄贴面${report.ov.thin}/内嵌叠放${report.ov.nested}/屋面${report.ov.roof}/墙角${report.ov.wallCorner}/同物件零件${report.ov.samePart}/真候选${report.ov.realCount}）`);
  for (const r of report.ov.real.slice(0, 20)) console.log('    重叠候选', JSON.stringify(r));
  console.log(`  小物件无支撑(查${report.supportChecked}，吊灯烛豁免${report.chandelierExempt}): ${report.unsupported.length}`, JSON.stringify(report.unsupported));
  console.log(`  墙饰离墙>0.5m(查${report.decorChecked}): ${report.floatingDecor.length}`, JSON.stringify(report.floatingDecor));
  // 剔除误隐藏检测：玩家站四角/边缘/露台/天井时，包围盒 25m 内不许有隐藏件
  const cullBad = await page.evaluate((mapId) => {
    const g = window.__game;
    g.start(0, 777);
    let bad = 0; const examples = [];
    const pts = mapId === 'castle'
      ? [[-30, 0, 10], [30, 0, -10], [-30, 0, -20], [30, 5.4, 10], [0, 0, 22.6], [0, 10.8, 10], [-14, 5.4, -4], [14, 10.8, -4]]
      : [[-30, 0, 11], [30, 0, -11], [-30, 4, -11], [30, 8, 11], [0, 0, 11.5], [0, 8, 0], [-24, 4, 0], [24, 0, 0]];
    for (const [x, y, z] of pts) {
      g.player.set(x, y, z);
      g.updateCulling();
      for (const c of g.cullables) {
        if (c.obj.visible) continue;
        const dx = Math.max(c.min.x - x, 0, x - c.max.x);
        const dz = Math.max(c.min.z - z, 0, z - c.max.z);
        const dy = Math.max(c.min.y - y, 0, y - c.max.y);
        if (Math.hypot(dx, dz) <= 25 && dy <= 6.4) {
          bad++;
          if (examples.length < 5) examples.push({ at: [x, y, z], box: [c.min.x.toFixed(1), c.min.y.toFixed(1), c.min.z.toFixed(1), c.max.x.toFixed(1), c.max.y.toFixed(1), c.max.z.toFixed(1)] });
        }
      }
    }
    return { bad, examples, cullables: g.cullables.length };
  }, map);
  console.log(`  剔除误隐藏(25m内, 共${cullBad.cullables}件): ${cullBad.bad}`, JSON.stringify(cullBad.examples));
  severeTotal += report.intoWall.length + report.coplanar.length
    + report.unsupported.length + report.floatingDecor.length + cullBad.bad
    + report.belowFloor.real.length;
  await page.close();
}

await browser.close();
if (server) server.kill();
console.log(`\n审计完成，严重项（进墙+共面+无支撑+墙饰悬空+剔除误隐藏+真陷地）合计 ${severeTotal}`);
if (strict && severeTotal > 0) process.exit(1);
