import * as THREE from 'three';
import type { MapId } from './config';

/**
 * 程序化 PBR 贴图：全部用 Canvas 在运行时生成，
 * 每种材质都带 diffuse（颜色）+ normal（法线，由高度图 Sobel 求导）
 * + roughness（粗糙度）三张贴图，挂到 MeshStandardMaterial 上。
 * 无任何外部图片资源，零加载失败风险。
 */

const SIZE = 1024; // Ma 2026-12-23：医院不要太糊，程序化纹理 512->1024 近看锐利

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  return [c, c.getContext('2d')!];
}

/** 确定性伪随机，保证每次打开贴图一致 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function toTexture(c: HTMLCanvasElement, srgb = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16; // 斜视角不糊（engine 再按硬件上限开满）
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 由灰度高度图生成法线贴图（Sobel） */
function heightToNormal(height: HTMLCanvasElement, strength = 2.2): HTMLCanvasElement {
  const src = height.getContext('2d')!.getImageData(0, 0, SIZE, SIZE).data;
  const [out, ctx] = makeCanvas();
  const img = ctx.createImageData(SIZE, SIZE);
  const h = (x: number, y: number) =>
    src[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4] / 255;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (h(x - 1, y) - h(x + 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * SIZE + x) * 4;
      img.data[i] = (dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = inv * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** 噪点粗糙度图：base 灰度 + 斑驳 */
function roughCanvas(seed: number, base: number, variance: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas();
  const r = rng(seed);
  ctx.fillStyle = `rgb(${base},${base},${base})`;
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 9000; i++) {
    const v = Math.max(0, Math.min(255, base + (r() - 0.5) * 2 * variance));
    ctx.fillStyle = `rgba(${v | 0},${v | 0},${v | 0},0.5)`;
    ctx.fillRect(r() * SIZE, r() * SIZE, 2 + r() * 14, 2 + r() * 14);
  }
  return c;
}

/** 做旧工具：不规则污渍斑块（霉斑/水渍/烟熏/灰尘） */
function blotches(
  ctx: CanvasRenderingContext2D, r: () => number, n: number,
  colors: string[], rMin: number, rMax: number, alpha: number, yBias = 0,
) {
  for (let i = 0; i < n; i++) {
    const x = r() * SIZE;
    const y = Math.min(SIZE, Math.max(0, r() * SIZE + yBias * SIZE * (r() - 0.3)));
    const rad = rMin + r() * (rMax - rMin);
    const col = colors[(r() * colors.length) | 0];
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, col.replace('A', String(alpha * (0.6 + r() * 0.7))));
    g.addColorStop(1, col.replace('A', '0'));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rad, rad * (0.55 + r() * 0.7), r() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 做旧工具：竖向渗水条纹 */
function streaks(ctx: CanvasRenderingContext2D, r: () => number, n: number, dark = true) {
  for (let i = 0; i < n; i++) {
    const x = r() * SIZE, w = 4 + r() * 22, y0 = r() * SIZE * 0.45, len = SIZE * (0.3 + r() * 0.7);
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    const c = dark ? '18,20,14' : '196,192,178';
    g.addColorStop(0, `rgba(${c},${0.16 + r() * 0.22})`);
    g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y0, w, len);
  }
}

/** 做旧工具：分叉裂缝（diffuse + 高度图同步凹陷） */
function crackLines(
  d: CanvasRenderingContext2D, h: CanvasRenderingContext2D | null,
  r: () => number, n: number, width = 2, alpha = 0.72,
) {
  for (let i = 0; i < n; i++) {
    let x = r() * SIZE, y = r() * SIZE * 0.4;
    const segs = 8 + (r() * 8 | 0);
    d.strokeStyle = `rgba(12,10,8,${alpha})`; d.lineWidth = width;
    if (h) { h.strokeStyle = 'rgba(10,10,10,0.85)'; h.lineWidth = width + 1; }
    d.beginPath(); d.moveTo(x, y);
    if (h) { h.beginPath(); h.moveTo(x, y); }
    for (let s = 0; s < segs; s++) {
      x += (r() - 0.5) * 52; y += SIZE / segs * (0.5 + r() * 0.7);
      d.lineTo(x, y); if (h) h.lineTo(x, y);
      if (r() > 0.72) { // 分叉
        const bx = x + (r() - 0.5) * 70, by = y + 20 + r() * 50;
        d.moveTo(x, y); d.lineTo(bx, by); d.moveTo(x, y);
        if (h) { h.moveTo(x, y); h.lineTo(bx, by); h.moveTo(x, y); }
      }
    }
    d.stroke(); if (h) h.stroke();
  }
}

/** 做旧工具：墙皮/漆面剥落块（不规则多边形 + 深色描边 + 碎屑） */
function peelPatches(
  ctx: CanvasRenderingContext2D, r: () => number, n: number, fill: string, edge = 'rgba(20,16,12,0.65)',
) {
  for (let i = 0; i < n; i++) {
    const cx = r() * SIZE, cy = r() * SIZE, rad = 22 + r() * 74;
    const pts: [number, number][] = [];
    const k = 7 + (r() * 5 | 0);
    for (let j = 0; j < k; j++) {
      const a = (j / k) * Math.PI * 2;
      const rr = rad * (0.45 + r() * 0.75);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.8]);
    }
    ctx.beginPath();
    pts.forEach(([x, y], j) => (j === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = 2.5; ctx.stroke();
    // 剥落边缘的碎屑点
    for (let j = 0; j < 26; j++) {
      const a = r() * Math.PI * 2, rr = rad * (0.7 + r() * 0.6);
      ctx.fillStyle = 'rgba(24,20,16,0.5)';
      ctx.fillRect(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.8, 2 + r() * 4, 2 + r() * 3);
    }
  }
}

/** 做旧工具：细密灰尘/霉点噪点 */
function speckle(ctx: CanvasRenderingContext2D, r: () => number, n: number, light = true) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = light
      ? `rgba(198,192,176,${0.05 + r() * 0.14})`
      : `rgba(14,16,12,${0.1 + r() * 0.25})`;
    ctx.fillRect(r() * SIZE, r() * SIZE, 1 + r() * 3, 1 + r() * 3);
  }
}

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap?: THREE.Texture;
  metalnessMap?: THREE.Texture;
}

/**
 * CC0 高清 PBR 贴图（ambientCG，CC0 1.0 公共领域，见 public/textures/LICENSES.md）。
 * 写实化第二轮（Ma 2026-12-27「还是不够真实」，三图全做）：真实照片扫描贴图
 * 替换程序化 Canvas 贴图做主表面（墙/地/天花/铁/木/石/瓷砖），带
 * color+normalGL+roughness+AO(+metalness)。WebP 压缩 1024，低画质档/file://
 * lite 壳自动降 512。加载失败回退中性灰，不黑屏不报错。
 */
const texLoader = new THREE.TextureLoader();
const pbrCache = new Map<string, PbrSet>();
function storedQuality(): string | null {
  try {
    return localStorage.getItem('nightmare-quality3')
      || localStorage.getItem('nightmare-quality4-android');
  } catch { return null; }
}
function lowTexMode(): boolean {
  try {
    if (window.location.protocol === 'file:') return true;
    return storedQuality() === 'low';
  } catch { return false; }
}
/** 最高档：2K CC0 照片 PBR（color/normal 2048，rough/AO/metal 1024）。
 *  贴图在建图时按存档画质加载，切到最高后刷新/重进生效（防中途爆内存）。 */
function maxTexMode(): boolean {
  try {
    if (window.location.protocol === 'file:') return false;
    return storedQuality() === 'max';
  } catch { return false; }
}
function loadTex(url: string, srgb = false): THREE.Texture {
  const t = texLoader.load(url, undefined, undefined, () => {
    const c = document.createElement('canvas'); c.width = c.height = 4;
    const g = c.getContext('2d')!; g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, 4, 4);
    t.image = c; t.needsUpdate = true;
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const AO_SETS = new Set(['plaster', 'tiles', 'ceiling', 'wood', 'bricks', 'carpet', 'paintedmetal', 'hospfloor']);
const METAL_SETS = new Set(['rust', 'paintedmetal', 'wood']);
export function pbrSet(slug: string): PbrSet {
  const cached = pbrCache.get(slug);
  if (cached) return cached;
  const low = lowTexMode();
  const max = !low && maxTexMode();
  const set: PbrSet = {
    map: loadTex(`textures/${slug}_color${max ? '2k' : low ? '512' : ''}.webp`, true),
    normalMap: loadTex(`textures/${slug}_normal${max ? '2k' : low ? '512' : ''}.webp`),
    roughnessMap: loadTex(`textures/${slug}_rough${max ? '2k' : ''}.webp`),
  };
  if (max) { set.map.anisotropy = 16; set.normalMap.anisotropy = 16; }
  if (AO_SETS.has(slug)) {
    set.aoMap = loadTex(`textures/${slug}_ao${max ? '2k' : ''}.webp`);
    set.aoMap.channel = 0;
  }
  if (METAL_SETS.has(slug)) set.metalnessMap = loadTex(`textures/${slug}_metal${max ? '2k' : ''}.webp`);
  pbrCache.set(slug, set);
  return set;
}

function finish(
  diffuse: HTMLCanvasElement, height: HTMLCanvasElement, rough: HTMLCanvasElement,
  normalStrength = 2.2,
): PbrSet {
  return {
    map: toTexture(diffuse, true),
    normalMap: toTexture(heightToNormal(height, normalStrength)),
    roughnessMap: toTexture(rough),
  };
}

/** 石砖墙：错缝石块 + 加宽深色泥缝（AO 暗角）+ bevel 高光/阴影 + 风化污渍 */
function stoneWall(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const [rgh, rg] = makeCanvas();
  const r = rng(1234);
  const GAP = 7; // 砖面内缩像素（缝宽 = 2*GAP）
  d.fillStyle = '#16140f'; d.fillRect(0, 0, SIZE, SIZE); // 砖缝近黑
  h.fillStyle = '#060606'; h.fillRect(0, 0, SIZE, SIZE); // 高度图砖缝近黑，拉大凹凸对比
  rg.fillStyle = 'rgb(250,250,250)'; rg.fillRect(0, 0, SIZE, SIZE); // 缝最粗糙
  const rows = 6, rh = SIZE / rows;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 ? -SIZE / 8 : 0;
    for (let col = -1; col < 5; col++) {
      const w = SIZE / 4, x = offset + col * w, y = row * rh;
      // 砖缝 AO 暗角：砖外一圈更暗的晕染
      d.fillStyle = 'rgba(0,0,0,0.55)';
      d.fillRect(x + 2, y + 2, w - 4, rh - 4);
      // 逐砖色差拉大：个别砖偏暖、个别偏冷带苔绿
      const tone = 34 + r() * 40; // 几百年没人住：石砖整体再压暗一档
      const warm = (r() - 0.42) * 16;
      const moss = r() > 0.52 ? 19 : 0; // 近半砖面带苔绿
      d.fillStyle = `rgb(${(tone + warm) | 0},${(tone + warm * 0.45 + moss) | 0},${(tone - 8 + moss * 0.4) | 0})`;
      d.fillRect(x + GAP, y + GAP, w - GAP * 2, rh - GAP * 2);
      const hv = 168 + r() * 82; // 砖面高度与近黑砖缝拉开对比
      h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
      h.fillRect(x + GAP, y + GAP, w - GAP * 2, rh - GAP * 2);
      const rv = 195 + r() * 30; // 砖面粗糙度 195-225，与砖缝 250 区分
      rg.fillStyle = `rgb(${rv | 0},${rv | 0},${rv | 0})`;
      rg.fillRect(x + GAP, y + GAP, w - GAP * 2, rh - GAP * 2);
      // 石面风化斑驳（加强）
      for (let i = 0; i < 380; i++) {
        const px = x + GAP + 2 + r() * (w - GAP * 2 - 4);
        const py = y + GAP + 2 + r() * (rh - GAP * 2 - 4);
        const dark = r() > 0.48;
        d.fillStyle = dark ? 'rgba(12,12,9,0.3)' : 'rgba(188,180,160,0.07)';
        d.fillRect(px, py, 2 + r() * 7, 2 + r() * 5);
        h.fillStyle = dark ? 'rgba(40,40,40,0.35)' : 'rgba(245,245,245,0.28)';
        h.fillRect(px, py, 3, 3);
        if (r() > 0.6) {
          const v2 = Math.max(170, Math.min(250, rv + (r() - 0.5) * 50));
          rg.fillStyle = `rgba(${v2 | 0},${v2 | 0},${v2 | 0},0.5)`;
          rg.fillRect(px, py, 3 + r() * 8, 3 + r() * 6);
        }
      }
      // 偶发细裂纹
      if (r() > 0.38) {
        let cx = x + GAP + r() * (w - GAP * 2), cy = y + GAP;
        d.strokeStyle = 'rgba(10,9,7,0.5)'; d.lineWidth = 1.4;
        h.strokeStyle = 'rgba(20,20,20,0.7)'; h.lineWidth = 2;
        d.beginPath(); d.moveTo(cx, cy);
        h.beginPath(); h.moveTo(cx, cy);
        for (let k = 0; k < 5; k++) {
          cx += (r() - 0.5) * 26; cy += (rh - GAP * 2) / 5;
          d.lineTo(cx, cy); h.lineTo(cx, cy);
        }
        d.stroke(); h.stroke();
      }
      // bevel：上/左边缘高光，下/右边缘阴影（diffuse + 高度图同步）
      d.fillStyle = 'rgba(255,246,228,0.16)';
      d.fillRect(x + GAP, y + GAP, w - GAP * 2, 3);
      d.fillRect(x + GAP, y + GAP, 3, rh - GAP * 2);
      d.fillStyle = 'rgba(0,0,0,0.5)';
      d.fillRect(x + GAP, y + rh - GAP - 4, w - GAP * 2, 4);
      d.fillRect(x + w - GAP - 4, y + GAP, 4, rh - GAP * 2);
      h.fillStyle = 'rgba(255,255,255,0.5)';
      h.fillRect(x + GAP, y + GAP, w - GAP * 2, 3);
      h.fillRect(x + GAP, y + GAP, 3, rh - GAP * 2);
      h.fillStyle = 'rgba(0,0,0,0.55)';
      h.fillRect(x + GAP, y + rh - GAP - 4, w - GAP * 2, 4);
      h.fillRect(x + w - GAP - 4, y + GAP, 4, rh - GAP * 2);
    }
  }
  // 潮湿水痕
  for (let i = 0; i < 26; i++) {
    const x = r() * SIZE;
    const g = d.createLinearGradient(x, 0, x, SIZE);
    g.addColorStop(0, 'rgba(12,14,10,0)');
    g.addColorStop(0.5, `rgba(12,14,10,${0.10 + r() * 0.16})`);
    g.addColorStop(1, 'rgba(12,14,10,0)');
    d.fillStyle = g;
    d.fillRect(x, 0, 6 + r() * 26, SIZE);
  }
  // ---- 破败做旧：霉斑/青苔/烟熏/返碱/墙皮剥落/裂缝/墙脚返潮 ----
  blotches(d, r, 84, ['rgba(22,36,22,A)', 'rgba(12,20,14,A)', 'rgba(44,58,34,A)'], 26, 140, 0.46, 0.35); // 青苔霉斑加密
  blotches(d, r, 48, ['rgba(8,8,7,A)', 'rgba(24,20,16,A)'], 40, 170, 0.4, -0.3); // 烟熏
  blotches(d, r, 30, ['rgba(168,166,152,A)', 'rgba(142,144,132,A)'], 12, 54, 0.16); // 返碱积灰
  peelPatches(d, r, 12, 'rgba(92,86,76,0.5)'); // 残存墙皮块
  peelPatches(d, r, 10, 'rgba(48,38,30,0.62)'); // 剥落露出的深色内层
  streaks(d, r, 52);
  crackLines(d, h, r, 16, 2.4);
  const damp = d.createLinearGradient(0, SIZE * 0.42, 0, SIZE); // 墙根潮湿发黑爬高
  damp.addColorStop(0, 'rgba(12,16,10,0)');
  damp.addColorStop(1, 'rgba(8,12,8,0.8)');
  d.fillStyle = damp; d.fillRect(0, SIZE * 0.42, SIZE, SIZE * 0.58);
  speckle(d, r, 9000, false);
  speckle(d, r, 1800, true);
  return finish(diff, hgt, rgh, 3.4); // 石墙法线强度提高
}

/** 旧木地板：长木板 + 木纹 + 板缝 */
function woodFloor(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(5678);
  const planks = 6, pw = SIZE / planks;
  for (let p = 0; p < planks; p++) {
    const x = p * pw;
    const tone = 36 + r() * 22; // 褪色发灰发黑
    d.fillStyle = `rgb(${(tone + 16) | 0},${(tone + 2) | 0},${(tone - 14) | 0})`;
    d.fillRect(x, 0, pw, SIZE);
    const hv = 150 + r() * 60;
    h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
    h.fillRect(x, 0, pw, SIZE);
    // 木纹
    for (let i = 0; i < 46; i++) {
      const gx = x + 4 + r() * (pw - 8);
      d.strokeStyle = r() > 0.5 ? 'rgba(30,16,8,0.35)' : 'rgba(150,105,60,0.25)';
      d.lineWidth = 1 + r() * 2;
      d.beginPath();
      d.moveTo(gx, 0);
      for (let y = 0; y <= SIZE; y += 32) d.lineTo(gx + Math.sin(y * 0.02 + p) * 3 + (r() - 0.5) * 3, y);
      d.stroke();
    }
    // 木节
    for (let i = 0; i < 2; i++) {
      const kx = x + pw * (0.25 + r() * 0.5), ky = r() * SIZE;
      const g = d.createRadialGradient(kx, ky, 1, kx, ky, 12);
      g.addColorStop(0, 'rgba(25,12,5,0.9)');
      g.addColorStop(0.5, 'rgba(70,42,20,0.55)');
      g.addColorStop(1, 'rgba(70,42,20,0)');
      d.fillStyle = g;
      d.beginPath(); d.arc(kx, ky, 12, 0, Math.PI * 2); d.fill();
    }
    // 板缝 + 横向接缝
    d.fillStyle = 'rgba(8,4,2,0.9)'; d.fillRect(x, 0, 3, SIZE);
    h.fillStyle = '#101010'; h.fillRect(x, 0, 4, SIZE);
    const jy = r() * SIZE;
    d.fillRect(x, jy, pw, 3);
    h.fillRect(x, jy, pw, 4);
    // 磨损高光
    d.fillStyle = 'rgba(255,230,190,0.05)'; d.fillRect(x + pw * 0.3, 0, pw * 0.4, SIZE);
  }
  // ---- 破败做旧：霉点/水渍/灰尘/翘板/破洞 ----
  blotches(d, r, 68, ['rgba(16,20,14,A)', 'rgba(10,10,8,A)'], 18, 110, 0.42);
  blotches(d, r, 52, ['rgba(164,158,144,A)', 'rgba(138,134,122,A)'], 24, 130, 0.2); // 灰尘覆盖
  for (let i = 0; i < 9; i++) { // 缺失/塌陷木板破洞
    const p = (r() * planks) | 0, x = p * pw, y = r() * SIZE, len = 70 + r() * 170;
    d.fillStyle = 'rgba(6,4,3,0.92)';
    d.fillRect(x + 3, y, pw - 6, len);
    h.fillStyle = '#050505'; h.fillRect(x + 3, y, pw - 6, len);
    d.fillStyle = 'rgba(150,118,78,0.5)'; // 断口木茬
    for (let j = 0; j < 12; j++) d.fillRect(x + 4 + r() * (pw - 10), y + (r() > 0.5 ? -3 : len), 2, 6 + r() * 10);
  }
  for (let i = 0; i < 12; i++) { // 翘起木板：亮边+暗影
    const p = (r() * planks) | 0, x = p * pw, y = r() * SIZE, len = 90 + r() * 160;
    d.fillStyle = 'rgba(0,0,0,0.55)'; d.fillRect(x + pw - 9, y, 6, len);
    d.fillStyle = 'rgba(206,186,150,0.28)'; d.fillRect(x + pw - 14, y, 4, len);
    h.fillStyle = 'rgba(255,255,255,0.6)'; h.fillRect(x + pw - 14, y, 5, len);
  }
  crackLines(d, h, r, 11, 1.8);
  speckle(d, r, 8000, true);
  speckle(d, r, 6000, false);
  return finish(diff, hgt, roughCanvas(88, 215, 34));
}

/** 深色旧木（家具 / 衣柜 / 门） */
function darkWood(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(9012);
  d.fillStyle = '#241811'; d.fillRect(0, 0, SIZE, SIZE); // 褪色发灰发黑的旧木
  h.fillStyle = '#909090'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 220; i++) {
    const y = r() * SIZE;
    d.strokeStyle = r() > 0.45 ? 'rgba(16,8,3,0.4)' : 'rgba(122,78,42,0.3)';
    d.lineWidth = 1 + r() * 3;
    d.beginPath(); d.moveTo(0, y);
    for (let x = 0; x <= SIZE; x += 32) d.lineTo(x, y + Math.sin(x * 0.015 + i) * 2.5);
    d.stroke();
    h.strokeStyle = 'rgba(70,70,70,0.35)';
    h.lineWidth = 1;
    h.beginPath(); h.moveTo(0, y); h.lineTo(SIZE, y); h.stroke();
  }
  for (let i = 0; i < 1400; i++) {
    d.fillStyle = r() > 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(190,140,90,0.10)';
    d.fillRect(r() * SIZE, r() * SIZE, 2 + r() * 10, 1 + r() * 3);
  }
  // ---- 破败做旧：漆面剥落/灰尘层/木纹开裂/水渍圈 ----
  peelPatches(d, r, 16, 'rgba(110,86,58,0.42)');
  blotches(d, r, 48, ['rgba(172,166,152,A)'], 30, 140, 0.19); // 灰尘发白
  blotches(d, r, 40, ['rgba(12,10,8,A)', 'rgba(20,26,18,A)'], 16, 90, 0.4); // 霉黑
  for (let i = 0; i < 6; i++) { // 水渍圈
    d.strokeStyle = 'rgba(18,12,8,0.5)'; d.lineWidth = 3 + r() * 3;
    d.beginPath(); d.arc(r() * SIZE, r() * SIZE, 16 + r() * 30, 0, Math.PI * 2); d.stroke();
  }
  crackLines(d, h, r, 9, 1.6, 0.5);
  speckle(d, r, 6500, true);
  speckle(d, r, 4000, false);
  return finish(diff, hgt, roughCanvas(99, 205, 30));
}

/** 暗红地毯：底纹 + 菱形花纹 + 金边 */
function carpet(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(3456);
  d.fillStyle = '#2a0c10'; d.fillRect(0, 0, SIZE, SIZE); // 褪色发暗发灰
  h.fillStyle = '#8a8a8a'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 16000; i++) {
    const v = r();
    d.fillStyle = v > 0.6 ? 'rgba(140,30,36,0.35)' : v > 0.3 ? 'rgba(60,6,10,0.4)' : 'rgba(105,20,26,0.35)';
    d.fillRect(r() * SIZE, r() * SIZE, 2, 2);
    h.fillStyle = `rgba(${100 + r() * 80 | 0},0,0,0.6)`.replace(/rgba\((\d+),0,0/, 'rgba($1,$1,$1');
    h.fillRect(r() * SIZE, r() * SIZE, 2, 2);
  }
  // 菱形纹
  d.strokeStyle = 'rgba(196,150,84,0.5)';
  d.lineWidth = 3;
  const step = SIZE / 4;
  for (let i = -4; i < 9; i++) {
    d.beginPath(); d.moveTo(i * step, 0); d.lineTo(i * step + SIZE, SIZE); d.stroke();
    d.beginPath(); d.moveTo(i * step + SIZE, 0); d.lineTo(i * step, SIZE); d.stroke();
  }
  d.strokeStyle = 'rgba(196,150,84,0.85)';
  d.lineWidth = 10; d.strokeRect(14, 14, SIZE - 28, SIZE - 28);
  d.lineWidth = 3; d.strokeRect(34, 34, SIZE - 68, SIZE - 68);
  // ---- 破败做旧：褪色灰化/磨损露底/破洞/污渍/虫蛀 ----
  blotches(d, r, 64, ['rgba(156,148,136,A)', 'rgba(128,120,108,A)'], 30, 150, 0.26); // 灰尘褪色
  blotches(d, r, 52, ['rgba(10,9,8,A)', 'rgba(34,26,18,A)'], 18, 100, 0.46); // 污渍
  peelPatches(d, r, 11, 'rgba(86,74,60,0.34)'); // 磨损露底布
  for (let i = 0; i < 10; i++) { // 破洞
    const x = r() * SIZE, y = r() * SIZE, rad = 9 + r() * 24;
    d.fillStyle = 'rgba(10,8,7,0.78)';
    d.beginPath(); d.ellipse(x, y, rad, rad * 0.62, r() * 3, 0, Math.PI * 2); d.fill();
    h.fillStyle = '#1a1a1a';
    h.beginPath(); h.ellipse(x, y, rad, rad * 0.62, 0, 0, Math.PI * 2); h.fill();
    d.strokeStyle = 'rgba(150,128,96,0.55)'; d.lineWidth = 2;
    d.beginPath(); d.ellipse(x, y, rad + 2, rad * 0.62 + 2, 0, 0, Math.PI * 2); d.stroke();
  }
  speckle(d, r, 7000, true);
  speckle(d, r, 3000, false);
  return finish(diff, hgt, roughCanvas(111, 250, 8));
}

/** 斑驳灰泥墙（内墙上半） */
function plaster(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(7890);
  d.fillStyle = '#3d3830'; d.fillRect(0, 0, SIZE, SIZE); // 发灰发暗
  h.fillStyle = '#969696'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 220; i++) {
    const x = r() * SIZE, y = r() * SIZE, rad = 14 + r() * 70;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() > 0.45;
    g.addColorStop(0, dark ? 'rgba(38,34,28,0.35)' : 'rgba(150,140,122,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(x, y, rad, 0, Math.PI * 2); d.fill();
  }
  // 裂纹
  for (let i = 0; i < 14; i++) {
    let x = r() * SIZE, y = r() * SIZE;
    d.strokeStyle = 'rgba(24,20,16,0.55)';
    h.strokeStyle = 'rgba(40,40,40,0.8)';
    d.lineWidth = 1.4; h.lineWidth = 2;
    d.beginPath(); d.moveTo(x, y);
    h.beginPath(); h.moveTo(x, y);
    for (let s = 0; s < 12; s++) {
      x += (r() - 0.5) * 46; y += r() * 30;
      d.lineTo(x, y); h.lineTo(x, y);
    }
    d.stroke(); h.stroke();
  }
  // 底部返潮
  const g = d.createLinearGradient(0, SIZE * 0.7, 0, SIZE);
  g.addColorStop(0, 'rgba(20,22,16,0)');
  g.addColorStop(1, 'rgba(20,22,16,0.5)');
  d.fillStyle = g; d.fillRect(0, SIZE * 0.7, SIZE, SIZE * 0.3);
  // ---- 破败做旧：大块剥落露砖/霉斑/渗水/烟熏 ----
  peelPatches(d, r, 18, 'rgba(84,52,40,0.78)'); // 露出砖红内层
  for (let i = 0; i < 130; i++) { // 剥落区里的砖缝线
    d.fillStyle = 'rgba(30,22,18,0.35)';
    d.fillRect(r() * SIZE, r() * SIZE, 26 + r() * 40, 3);
  }
  peelPatches(d, r, 12, 'rgba(60,54,46,0.66)');
  blotches(d, r, 80, ['rgba(24,38,24,A)', 'rgba(14,20,14,A)'], 24, 130, 0.46, 0.3); // 霉斑加密
  blotches(d, r, 42, ['rgba(10,9,8,A)'], 50, 180, 0.36, -0.35); // 烟熏
  streaks(d, r, 58);
  crackLines(d, h, r, 20, 2.2);
  const damp2 = d.createLinearGradient(0, SIZE * 0.38, 0, SIZE); // 返潮爬高发黑
  damp2.addColorStop(0, 'rgba(14,18,12,0)');
  damp2.addColorStop(1, 'rgba(10,14,10,0.82)');
  d.fillStyle = damp2; d.fillRect(0, SIZE * 0.38, SIZE, SIZE * 0.62);
  speckle(d, r, 9000, false);
  return finish(diff, hgt, roughCanvas(122, 245, 14));
}

/** 锈铁（栏杆 / 门环 / 铁链） */
function iron(heavyRust = false): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(2468);
  d.fillStyle = '#26262a'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#8c8c8c'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 260; i++) {
    const x = r() * SIZE, y = r() * SIZE, rad = 3 + r() * 26;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() > 0.25 ? 'rgba(128,62,28,0.72)' : 'rgba(62,64,70,0.5)'); // 锈蚀加重
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(x, y, rad, 0, Math.PI * 2); d.fill();
  }
  for (let i = 0; i < 5000; i++) {
    d.fillStyle = r() > 0.5 ? 'rgba(160,165,175,0.16)' : 'rgba(0,0,0,0.3)';
    d.fillRect(r() * SIZE, r() * SIZE, 2, 2);
    const v = 90 + r() * 90;
    h.fillStyle = `rgba(${v | 0},${v | 0},${v | 0},0.6)`;
    h.fillRect(r() * SIZE, r() * SIZE, 2, 2);
  }
  // ---- 破败做旧：大面积锈斑/锈水流痕/剥落 ----
  blotches(d, r, heavyRust ? 96 : 52, ['rgba(140,70,32,A)', 'rgba(96,48,26,A)', 'rgba(60,34,22,A)'], 14, 76, heavyRust ? 0.62 : 0.5);
  streaks(d, r, heavyRust ? 40 : 20);
  speckle(d, r, heavyRust ? 10000 : 6000, false);
  return finish(diff, hgt, roughCanvas(133, 185, 55));
}

/** 书架书脊 */
function books(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(1357);
  d.fillStyle = '#1c120a'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#606060'; h.fillRect(0, 0, SIZE, SIZE);
  const palette = ['#5e1f1f', '#24351f', '#1f2a4a', '#4a3517', '#3c1f3a', '#59331a', '#2a2a2a', '#6b4a1f'];
  const shelves = 4, sh = SIZE / shelves;
  for (let s = 0; s < shelves; s++) {
    let x = 6;
    while (x < SIZE - 14) {
      const w = 14 + r() * 26;
      const bh = sh * (0.72 + r() * 0.2);
      const y = s * sh + sh - bh - 8;
      d.fillStyle = palette[(r() * palette.length) | 0];
      d.fillRect(x, y, w - 2, bh);
      const hv = 140 + r() * 90;
      h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
      h.fillRect(x, y, w - 2, bh);
      // 书脊烫金线
      d.fillStyle = 'rgba(210,170,90,0.75)';
      d.fillRect(x + 2, y + bh * 0.18, w - 6, 2);
      d.fillRect(x + 2, y + bh * 0.8, w - 6, 2);
      d.fillStyle = 'rgba(0,0,0,0.45)';
      d.fillRect(x + w - 4, y, 2, bh);
      x += w;
    }
    d.fillStyle = '#2e1c0e';
    d.fillRect(0, s * sh + sh - 8, SIZE, 8);
    h.fillStyle = '#b0b0b0';
    h.fillRect(0, s * sh + sh - 8, SIZE, 8);
  }
  // ---- 破败做旧：积灰发白/霉斑/褪色 ----
  blotches(d, r, 60, ['rgba(172,166,152,A)'], 26, 130, 0.26);
  blotches(d, r, 50, ['rgba(20,28,18,A)', 'rgba(12,12,10,A)'], 14, 80, 0.42);
  streaks(d, r, 28);
  speckle(d, r, 9500, true);
  return finish(diff, hgt, roughCanvas(144, 235, 20));
}

/** 阴森画像（程序化剪影肖像） */
function portrait(seed: number): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(seed);
  const g = ctx.createRadialGradient(SIZE / 2, SIZE * 0.42, 40, SIZE / 2, SIZE / 2, SIZE * 0.75);
  g.addColorStop(0, '#4a4034');
  g.addColorStop(0.6, '#241d16');
  g.addColorStop(1, '#0d0a07');
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
  // 肩膀与头部剪影
  ctx.fillStyle = '#14100c';
  ctx.beginPath();
  ctx.ellipse(SIZE / 2, SIZE * 1.02, SIZE * 0.34, SIZE * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  const skin = ctx.createRadialGradient(SIZE / 2, SIZE * 0.38, 10, SIZE / 2, SIZE * 0.4, SIZE * 0.2);
  skin.addColorStop(0, '#9a8874');
  skin.addColorStop(1, '#4c3f31');
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(SIZE / 2, SIZE * 0.4, SIZE * 0.115, SIZE * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  // 眼窝阴影（盯着看的人）
  ctx.fillStyle = 'rgba(10,6,4,0.85)';
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(SIZE / 2 + sgn * SIZE * 0.045, SIZE * 0.385, SIZE * 0.02, SIZE * 0.013, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(30,18,14,0.8)';
  ctx.fillRect(SIZE / 2 - SIZE * 0.03, SIZE * 0.5, SIZE * 0.06, 4);
  // 老化裂纹与污渍
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(0,0,0,0.14)' : 'rgba(200,180,140,0.07)';
    ctx.fillRect(r() * SIZE, r() * SIZE, 2, 2);
  }
  // ---- 破败做旧：霉斑/水渍/画布撕裂/积灰 ----
  blotches(ctx, r, 54, ['rgba(24,34,22,A)', 'rgba(12,10,8,A)'], 20, 110, 0.48, 0.3);
  blotches(ctx, r, 36, ['rgba(178,170,154,A)'], 30, 140, 0.18);
  streaks(ctx, r, 24);
  crackLines(ctx, null, r, 10, 1.8);
  ctx.strokeStyle = 'rgba(10,8,6,0.85)'; ctx.lineWidth = 5; // 撕裂口
  ctx.beginPath();
  ctx.moveTo(SIZE * (0.15 + r() * 0.3), SIZE * 0.55);
  ctx.lineTo(SIZE * (0.45 + r() * 0.3), SIZE * 0.78);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(196,182,152,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(SIZE * 0.16, SIZE * 0.57);
  ctx.lineTo(SIZE * 0.52, SIZE * 0.8);
  ctx.stroke();
  return toTexture(c, true);
}

/** 彩色玻璃窗：深蓝夜空 + 月亮 + 远山/塔楼剪影 + 彩色菱形玻璃格 */
function stainedGlass(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(4242);
  const sky = ctx.createLinearGradient(0, 0, 0, SIZE);
  sky.addColorStop(0, '#060d1c');
  sky.addColorStop(0.55, '#101e30');
  sky.addColorStop(1, '#152636');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, SIZE, SIZE);
  // 星点
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(220,232,255,${0.25 + r() * 0.65})`;
    ctx.fillRect(r() * SIZE, r() * SIZE * 0.72, r() > 0.85 ? 3 : 2, r() > 0.85 ? 3 : 2);
  }
  // 月亮（右上，带光晕）
  const halo = ctx.createRadialGradient(SIZE * 0.72, SIZE * 0.2, 8, SIZE * 0.72, SIZE * 0.2, 130);
  halo.addColorStop(0, 'rgba(214,228,248,0.5)');
  halo.addColorStop(1, 'rgba(214,228,248,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = '#e6edf6';
  ctx.beginPath(); ctx.arc(SIZE * 0.72, SIZE * 0.2, 42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(170,186,205,0.55)';
  for (const [mx, my, mr] of [[0.69, 0.17, 9], [0.75, 0.24, 7], [0.71, 0.26, 5]] as const) {
    ctx.beginPath(); ctx.arc(SIZE * mx, SIZE * my, mr, 0, Math.PI * 2); ctx.fill();
  }
  // 远山 + 塔楼尖顶剪影
  ctx.fillStyle = '#0b1522';
  ctx.beginPath();
  ctx.moveTo(0, SIZE);
  ctx.lineTo(0, SIZE * 0.8);
  ctx.lineTo(SIZE * 0.2, SIZE * 0.66);
  ctx.lineTo(SIZE * 0.38, SIZE * 0.78);
  ctx.lineTo(SIZE * 0.55, SIZE * 0.7);
  ctx.lineTo(SIZE * 0.78, SIZE * 0.82);
  ctx.lineTo(SIZE, SIZE * 0.74);
  ctx.lineTo(SIZE, SIZE);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#081020';
  ctx.fillRect(SIZE * 0.13, SIZE * 0.52, SIZE * 0.09, SIZE * 0.3); // 塔身
  ctx.beginPath(); // 尖顶
  ctx.moveTo(SIZE * 0.105, SIZE * 0.52);
  ctx.lineTo(SIZE * 0.175, SIZE * 0.36);
  ctx.lineTo(SIZE * 0.245, SIZE * 0.52);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,196,96,0.9)'; // 塔窗一点灯火
  ctx.fillRect(SIZE * 0.162, SIZE * 0.6, 9, 13);
  // 彩色菱形玻璃格：半透明色片 + 深色铅条
  const tints = ['rgba(122,26,38,0.30)', 'rgba(196,138,44,0.26)', 'rgba(28,92,104,0.30)',
    'rgba(74,44,120,0.28)', 'rgba(36,70,140,0.24)'];
  const step = SIZE / 6;
  for (let row = -1; row < 13; row++) {
    for (let col = -1; col < 7; col++) {
      if ((row + col) % 2 !== 0) continue;
      const cx = col * step + (row % 2 ? step / 2 : 0), cy = row * step * 0.5;
      ctx.fillStyle = tints[((row * 7 + col) % tints.length + tints.length) % tints.length];
      ctx.beginPath();
      ctx.moveTo(cx, cy - step * 0.5);
      ctx.lineTo(cx + step * 0.5, cy);
      ctx.lineTo(cx, cy + step * 0.5);
      ctx.lineTo(cx - step * 0.5, cy);
      ctx.closePath(); ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(8,10,14,0.85)';
  ctx.lineWidth = 5;
  for (let i = -6; i < 13; i++) {
    ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step + SIZE, SIZE); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i * step + SIZE, 0); ctx.lineTo(i * step, SIZE); ctx.stroke();
  }
  // ---- 破败做旧：积尘发灰/破损玻璃洞/裂纹放射 ----
  blotches(ctx, r, 58, ['rgba(158,158,150,A)', 'rgba(116,120,114,A)'], 40, 170, 0.26);
  blotches(ctx, r, 38, ['rgba(16,22,18,A)'], 20, 100, 0.42, 0.35);
  for (let i = 0; i < 8; i++) { // 破洞：近黑不规则块 + 放射裂纹
    const x = SIZE * (0.15 + r() * 0.7), y = SIZE * (0.15 + r() * 0.65), rad = 26 + r() * 52;
    ctx.fillStyle = 'rgba(4,6,10,0.94)';
    ctx.beginPath();
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * Math.PI * 2, rr = rad * (0.5 + r() * 0.7);
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(205,218,232,0.55)'; ctx.lineWidth = 1.6;
    for (let j = 0; j < 7; j++) {
      const a = r() * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * rad * (1.6 + r()), y + Math.sin(a) * rad * (1.6 + r()));
      ctx.stroke();
    }
  }
  streaks(ctx, r, 16, false); // 雨痕灰道
  return toTexture(c, true);
}

/** 旧纸条：泛黄纸面 + 深色字迹线条 */
function notePaper(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(777);
  ctx.fillStyle = '#cbbd9c'; ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(120,96,60,0.12)' : 'rgba(238,228,200,0.14)';
    ctx.fillRect(r() * SIZE, r() * SIZE, 3, 3);
  }
  // 边缘水渍
  const g = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.32, SIZE / 2, SIZE / 2, SIZE * 0.72);
  g.addColorStop(0, 'rgba(110,82,44,0)');
  g.addColorStop(1, 'rgba(110,82,44,0.4)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
  // 字迹：一行标题 + 数行手写短线
  ctx.fillStyle = 'rgba(46,36,28,0.85)';
  ctx.fillRect(SIZE * 0.3, SIZE * 0.1, SIZE * 0.4, 13);
  for (let row = 0; row < 11; row++) {
    let x = SIZE * 0.12 + (row % 3) * 14;
    const y = SIZE * 0.2 + row * SIZE * 0.068;
    const end = SIZE * (0.82 - (row % 4) * 0.09);
    while (x < end) {
      const w = 16 + r() * 34;
      ctx.fillStyle = `rgba(52,40,30,${0.55 + r() * 0.3})`;
      ctx.fillRect(x, y + (r() - 0.5) * 3, w, 6);
      x += w + 9 + r() * 10;
    }
  }
  return toTexture(c, true);
}

/** 墙挂旗帜/挂毯：深红长条 + 金边 + 纹章圆徽（十字） */
function bannerCloth(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(31337);
  ctx.fillStyle = '#2c0d12'; ctx.fillRect(0, 0, SIZE, SIZE); // 褪色发暗
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = r() > 0.55 ? 'rgba(130,26,36,0.3)' : 'rgba(44,5,10,0.35)';
    ctx.fillRect(r() * SIZE, r() * SIZE, 3, 3);
  }
  // 布褶竖向明暗
  for (let i = 0; i < 7; i++) {
    const x = (i / 7) * SIZE;
    const g = ctx.createLinearGradient(x, 0, x + SIZE / 7, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.34)');
    g.addColorStop(0.5, 'rgba(255,210,190,0.07)');
    g.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = g; ctx.fillRect(x, 0, SIZE / 7, SIZE);
  }
  // 金边双线
  ctx.strokeStyle = 'rgba(198,154,74,0.95)'; ctx.lineWidth = 14;
  ctx.strokeRect(20, 20, SIZE - 40, SIZE - 40);
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, SIZE - 96, SIZE - 96);
  // 纹章圆徽：金圈 + 十字 + 中心菱形
  ctx.strokeStyle = 'rgba(214,170,84,0.95)'; ctx.lineWidth = 12;
  ctx.beginPath(); ctx.arc(SIZE / 2, SIZE * 0.4, SIZE * 0.21, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(214,170,84,0.92)';
  ctx.fillRect(SIZE / 2 - 17, SIZE * 0.4 - SIZE * 0.17, 34, SIZE * 0.34);
  ctx.fillRect(SIZE / 2 - SIZE * 0.17, SIZE * 0.4 - 17, SIZE * 0.34, 34);
  ctx.fillStyle = '#4d0d16';
  ctx.beginPath();
  ctx.moveTo(SIZE / 2, SIZE * 0.4 - 30);
  ctx.lineTo(SIZE / 2 + 30, SIZE * 0.4);
  ctx.lineTo(SIZE / 2, SIZE * 0.4 + 30);
  ctx.lineTo(SIZE / 2 - 30, SIZE * 0.4);
  ctx.closePath(); ctx.fill();
  // 下摆燕尾金穗线
  ctx.strokeStyle = 'rgba(198,154,74,0.8)'; ctx.lineWidth = 5;
  for (let i = 0; i <= 10; i++) {
    const x = 40 + i * (SIZE - 80) / 10;
    ctx.beginPath(); ctx.moveTo(x, SIZE - 44); ctx.lineTo(x, SIZE - 14); ctx.stroke();
  }
  // ---- 破败做旧：积灰/霉斑/虫蛀破洞/下摆撕裂 ----
  blotches(ctx, r, 52, ['rgba(168,160,144,A)'], 34, 150, 0.24);
  blotches(ctx, r, 48, ['rgba(20,30,20,A)', 'rgba(10,9,8,A)'], 18, 100, 0.44, 0.4);
  for (let i = 0; i < 30; i++) {
    ctx.fillStyle = 'rgba(8,6,6,0.9)';
    ctx.beginPath();
    ctx.ellipse(r() * SIZE, SIZE * (0.35 + r() * 0.65), 5 + r() * 20, 4 + r() * 14, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(10,8,8,0.92)'; // 下摆撕开的三角缺口
  for (const fx of [0.22, 0.55, 0.8]) {
    ctx.beginPath();
    ctx.moveTo(SIZE * fx, SIZE);
    ctx.lineTo(SIZE * (fx + 0.07), SIZE * (0.8 + r() * 0.08));
    ctx.lineTo(SIZE * (fx + 0.14), SIZE);
    ctx.closePath(); ctx.fill();
  }
  speckle(ctx, r, 5000, true);
  return toTexture(c, true);
}

/** 蜘蛛网：透明底 + 放射丝 + 同心弧（墙角/门框/吊灯面片用） */
function cobwebTex(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(60606);
  ctx.clearRect(0, 0, SIZE, SIZE);
  const cx = SIZE * 0.06, cy = SIZE * 0.06; // 网心贴角
  const spokes = 11;
  ctx.strokeStyle = 'rgba(226,228,222,0.62)';
  for (let i = 0; i <= spokes; i++) {
    const a = (i / spokes) * Math.PI * 0.52;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * SIZE * 1.25, cy + Math.sin(a) * SIZE * 1.25);
    ctx.stroke();
  }
  for (let ring = 1; ring <= 9; ring++) {
    const rad = (ring / 9) * SIZE * 1.08;
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = `rgba(220,222,216,${0.55 - ring * 0.035})`;
    ctx.beginPath();
    for (let i = 0; i <= spokes; i++) {
      const a = (i / spokes) * Math.PI * 0.52;
      const sag = rad * (1 - 0.07 * Math.sin((i / spokes) * Math.PI * spokes)); // 丝间下垂
      const x = cx + Math.cos(a) * sag, y = cy + Math.sin(a) * sag;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // 网上沾的灰尘/小虫点
  for (let i = 0; i < 130; i++) {
    ctx.fillStyle = `rgba(200,196,186,${0.25 + r() * 0.5})`;
    const a = r() * Math.PI * 0.5, rad = r() * SIZE;
    ctx.fillRect(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 2.4, 2.4);
  }
  const t = toTexture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 地面污渍贴花：透明底不规则深色水渍/灰堆（alpha 渐隐边缘） */
function stainTex(heavy = false): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(70707);
  ctx.clearRect(0, 0, SIZE, SIZE);
  blotches(ctx, r, heavy ? 44 : 26, ['rgba(10,12,9,A)', 'rgba(18,21,15,A)', 'rgba(30,27,21,A)'], 50, 210, heavy ? 0.38 : 0.27);
  blotches(ctx, r, heavy ? 28 : 16, ['rgba(142,136,122,A)'], 30, 130, heavy ? 0.3 : 0.22); // 灰堆发白
  for (let i = 0; i < (heavy ? 1700 : 900); i++) { // 碎屑点
    const a = r() * Math.PI * 2, rad = Math.pow(r(), 0.6) * SIZE * 0.46;
    ctx.fillStyle = r() > 0.5 ? 'rgba(20,18,14,0.55)' : 'rgba(170,162,146,0.4)';
    ctx.fillRect(SIZE / 2 + Math.cos(a) * rad, SIZE / 2 + Math.sin(a) * rad, 2 + r() * 5, 2 + r() * 4);
  }
  const t = toTexture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 藤蔓/枯枝：透明底蜿蜒茎 + 枯叶（破窗/墙面面片用） */
function vineTex(heavy = false): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(80808);
  ctx.clearRect(0, 0, SIZE, SIZE);
  for (let v = 0; v < (heavy ? 11 : 7); v++) {
    let x = SIZE * (0.06 + v * (heavy ? 0.088 : 0.13)) + (r() - 0.5) * 40, y = -10;
    ctx.strokeStyle = 'rgba(44,40,28,0.95)';
    ctx.lineWidth = 5 - v * 0.4;
    ctx.beginPath(); ctx.moveTo(x, y);
    const pts: [number, number][] = [];
    while (y < SIZE + 10) {
      y += 34 + r() * 30;
      x += (r() - 0.5) * 74;
      ctx.lineTo(x, y);
      pts.push([x, y]);
    }
    ctx.stroke();
    for (const [px, py] of pts) {
      for (let l = 0; l < 3; l++) {
        if (r() > 0.78) continue;
        const lx = px + (r() - 0.5) * 66, ly = py + (r() - 0.5) * 40;
        ctx.fillStyle = r() > 0.45 ? 'rgba(32,42,26,0.72)' : 'rgba(62,50,32,0.72)'; // 青叶/枯叶（暗沉半透）
        ctx.beginPath();
        ctx.ellipse(lx, ly, 13 + r() * 13, 6 + r() * 6, r() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const t = toTexture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}


/* ============================================================
 *  市立现代综合医院（废弃）材质：冷白 / 青瓷砖 / 浅灰地砖，
 *  与古堡暖石木形成强反差。同样 diffuse+normal+roughness 程序化。
 * ============================================================ */

/** 破损方格地砖：灰白/灰青棋盘格 + 深色砖缝 + 裂纹 + 潮湿反光区（roughness 低） */
function tileFloor(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const [rgh, rg] = makeCanvas();
  const r = rng(90210);
  d.fillStyle = '#232825'; d.fillRect(0, 0, SIZE, SIZE); // 砖缝
  h.fillStyle = '#101010'; h.fillRect(0, 0, SIZE, SIZE);
  rg.fillStyle = 'rgb(210,210,210)'; rg.fillRect(0, 0, SIZE, SIZE);
  const n = 4, ts = SIZE / n, GAP = 3;
  for (let ty = 0; ty < n; ty++) {
    for (let tx = 0; tx < n; tx++) {
      const x = tx * ts, y = ty * ts;
      const light = (tx + ty) % 2 === 0;
      const v = (r() - 0.5) * 22;
      const base = light ? [132 + v, 132 + v, 112 + v] : [78 + v, 92 + v, 80 + v]; // 发黄积灰
      d.fillStyle = `rgb(${base[0] | 0},${base[1] | 0},${base[2] | 0})`;
      d.fillRect(x + GAP, y + GAP, ts - GAP * 2, ts - GAP * 2);
      const hv = 150 + r() * 60;
      h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
      h.fillRect(x + GAP, y + GAP, ts - GAP * 2, ts - GAP * 2);
      // 砖面磨损/污渍
      for (let i = 0; i < 44; i++) {
        d.fillStyle = r() > 0.5 ? 'rgba(40,46,40,0.18)' : 'rgba(210,214,200,0.14)';
        d.fillRect(x + GAP + r() * (ts - GAP * 2), y + GAP + r() * (ts - GAP * 2), 2 + r() * 16, 2 + r() * 10);
      }
      // 偶发整块砖破损缺角（露深色基层）
      if (r() > 0.68) { // 破损缺角更多
        d.fillStyle = 'rgba(34,36,32,0.9)';
        d.beginPath();
        const cxp = x + (r() > 0.5 ? GAP : ts - GAP), cyp = y + (r() > 0.5 ? GAP : ts - GAP);
        d.moveTo(cxp, cyp);
        d.lineTo(cxp + (cxp < x + ts / 2 ? 1 : -1) * (22 + r() * 30), cyp);
        d.lineTo(cxp, cyp + (cyp < y + ts / 2 ? 1 : -1) * (22 + r() * 30));
        d.closePath(); d.fill();
        h.fillStyle = 'rgba(20,20,20,0.9)'; h.fill();
      }
      // 潮湿反光斑：roughness 压低（深色=光滑），手电下泛冷光
      if (r() > 0.45) {
        const wx = x + ts * (0.25 + r() * 0.5), wy = y + ts * (0.25 + r() * 0.5);
        const wr = 26 + r() * 44;
        const g = rg.createRadialGradient(wx, wy, 0, wx, wy, wr);
        g.addColorStop(0, 'rgba(38,38,38,0.92)');
        g.addColorStop(1, 'rgba(38,38,38,0)');
        rg.fillStyle = g;
        rg.beginPath(); rg.arc(wx, wy, wr, 0, Math.PI * 2); rg.fill();
        const g2 = d.createRadialGradient(wx, wy, 0, wx, wy, wr);
        g2.addColorStop(0, 'rgba(28,38,36,0.34)');
        g2.addColorStop(1, 'rgba(28,38,36,0)');
        d.fillStyle = g2;
        d.beginPath(); d.arc(wx, wy, wr, 0, Math.PI * 2); d.fill();
      }
    }
  }
  blotches(d, r, 52, ['rgba(52,64,44,A)', 'rgba(30,36,30,A)', 'rgba(110,92,52,A)', 'rgba(70,52,34,A)'], 26, 130, 0.38);
  crackLines(d, h, r, 16, 1.8, 0.7);
  speckle(d, r, 7000, false);
  speckle(d, r, 3000, true);
  return finish(diff, hgt, rgh, 1.9);
}

/** 医院上半墙：斑驳冷白 + 泛黄水渍 + 剥落露灰泥 + 霉斑 */
function hospitalUpper(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(4711);
  d.fillStyle = '#8d8f7c'; d.fillRect(0, 0, SIZE, SIZE); // 发黄旧墙
  h.fillStyle = '#9a9a9a'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 240; i++) {
    const x = r() * SIZE, y = r() * SIZE, rad = 16 + r() * 80;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() > 0.5 ? 'rgba(196,198,182,0.3)' : 'rgba(104,112,100,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(x, y, rad, 0, Math.PI * 2); d.fill();
  }
  blotches(d, r, 68, ['rgba(156,130,70,A)', 'rgba(122,102,54,A)', 'rgba(96,76,42,A)'], 30, 150, 0.4, -0.3); // 泛黄水渍加重
  blotches(d, r, 60, ['rgba(40,62,44,A)', 'rgba(22,36,26,A)', 'rgba(58,70,40,A)'], 20, 110, 0.44, 0.35); // 霉斑加重
  peelPatches(d, r, 22, 'rgba(104,102,90,0.85)', 'rgba(46,50,42,0.75)');
  peelPatches(d, r, 13, 'rgba(78,90,80,0.8)', 'rgba(38,46,38,0.75)');
  streaks(d, r, 52); // 锈水流痕加密
  crackLines(d, h, r, 10, 1.5, 0.55);
  const damp = d.createLinearGradient(0, SIZE * 0.6, 0, SIZE);
  damp.addColorStop(0, 'rgba(36,48,40,0)');
  damp.addColorStop(1, 'rgba(30,42,34,0.55)');
  d.fillStyle = damp; d.fillRect(0, SIZE * 0.6, SIZE, SIZE * 0.4);
  speckle(d, r, 6000, false);
  return finish(diff, hgt, roughCanvas(311, 238, 16));
}

/** 医院下半墙：病态绿漆（瓷砖感横线）+ 划痕剥落 + 锈水流痕 + 墙脚发黑 */
function hospitalLower(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(4712);
  d.fillStyle = '#354f42'; d.fillRect(0, 0, SIZE, SIZE); // 瓷砖发黄发暗
  h.fillStyle = '#a8a8a8'; h.fillRect(0, 0, SIZE, SIZE);
  // 瓷砖格线（下半墙常见绿瓷砖）
  const rows = 5, cols = 8;
  for (let i = 0; i <= rows; i++) {
    d.fillStyle = 'rgba(16,26,20,0.75)';
    d.fillRect(0, (i * SIZE) / rows - 2, SIZE, 4);
    h.fillStyle = 'rgba(30,30,30,0.9)';
    h.fillRect(0, (i * SIZE) / rows - 2, SIZE, 4);
  }
  for (let i = 0; i <= cols; i++) {
    d.fillStyle = 'rgba(16,26,20,0.55)';
    d.fillRect((i * SIZE) / cols - 1.5, 0, 3, SIZE);
    h.fillStyle = 'rgba(40,40,40,0.8)';
    h.fillRect((i * SIZE) / cols - 1.5, 0, 3, SIZE);
  }
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      if (r() > 0.55) {
        d.fillStyle = r() > 0.5 ? 'rgba(120,150,128,0.16)' : 'rgba(22,36,28,0.22)';
        d.fillRect((tx * SIZE) / cols + 3, (ty * SIZE) / rows + 3, SIZE / cols - 6, SIZE / rows - 6);
      }
    }
  }
  peelPatches(d, r, 26, 'rgba(130,128,110,0.9)', 'rgba(26,38,30,0.8)'); // 瓷砖脱落露灰泥
  blotches(d, r, 56, ['rgba(20,36,26,A)', 'rgba(98,74,40,A)', 'rgba(64,48,30,A)'], 22, 115, 0.46, 0.3); // 霉斑锈痕
  streaks(d, r, 58);
  // 划痕
  for (let i = 0; i < 60; i++) {
    d.strokeStyle = `rgba(190,198,184,${0.1 + r() * 0.22})`;
    d.lineWidth = 1 + r() * 1.6;
    const x = r() * SIZE, y = r() * SIZE;
    d.beginPath(); d.moveTo(x, y);
    d.lineTo(x + (r() - 0.5) * 130, y + (r() - 0.5) * 46);
    d.stroke();
  }
  const damp = d.createLinearGradient(0, SIZE * 0.55, 0, SIZE);
  damp.addColorStop(0, 'rgba(10,18,12,0)');
  damp.addColorStop(1, 'rgba(8,16,10,0.72)');
  d.fillStyle = damp; d.fillRect(0, SIZE * 0.55, SIZE, SIZE * 0.45);
  speckle(d, r, 6500, false);
  return finish(diff, hgt, roughCanvas(312, 196, 42));
}

/**  painted metal：灰青漆面金属（病床架/铁皮柜/推车）锈斑划痕剥落 */
function paintedMetal(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(6006);
  d.fillStyle = '#5d6d66'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#909090'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 160; i++) {
    const x = r() * SIZE, y = r() * SIZE, rad = 12 + r() * 60;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() > 0.5 ? 'rgba(150,164,154,0.26)' : 'rgba(52,66,60,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(x, y, rad, 0, Math.PI * 2); d.fill();
  }
  blotches(d, r, 48, ['rgba(140,76,36,A)', 'rgba(96,52,28,A)', 'rgba(64,40,26,A)'], 10, 64, 0.52);
  peelPatches(d, r, 10, 'rgba(70,76,72,0.8)', 'rgba(34,40,36,0.7)');
  for (let i = 0; i < 90; i++) { // 划痕露金属
    d.strokeStyle = `rgba(196,204,198,${0.12 + r() * 0.3})`;
    d.lineWidth = 1 + r() * 1.4;
    const x = r() * SIZE, y = r() * SIZE;
    d.beginPath(); d.moveTo(x, y);
    d.lineTo(x + (r() - 0.5) * 160, y + (r() - 0.5) * 60);
    d.stroke();
  }
  streaks(d, r, 18);
  speckle(d, r, 6000, false);
  return finish(diff, hgt, roughCanvas(313, 172, 52));
}

/** 褪色油毡/地毯替代：灰绿磨损面（走廊垫/房间地面覆盖） */
function linoleum(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(7171);
  d.fillStyle = '#46544c'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#8a8a8a'; h.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 9000; i++) {
    d.fillStyle = r() > 0.5 ? 'rgba(150,162,150,0.16)' : 'rgba(24,34,28,0.2)';
    d.fillRect(r() * SIZE, r() * SIZE, 2 + r() * 5, 2 + r() * 5);
  }
  blotches(d, r, 36, ['rgba(30,42,34,A)', 'rgba(110,100,66,A)', 'rgba(20,26,22,A)'], 30, 130, 0.36);
  // 磨损破洞露深色底
  peelPatches(d, r, 8, 'rgba(26,30,26,0.9)', 'rgba(140,148,136,0.5)');
  crackLines(d, h, r, 7, 1.6, 0.55);
  return finish(diff, hgt, roughCanvas(314, 214, 36));
}

/** 档案柜/药柜正面：文件盒与药瓶排（替代书脊） */
function fileBoxes(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(8181);
  d.fillStyle = '#2c3530'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#5c5c5c'; h.fillRect(0, 0, SIZE, SIZE);
  const palette = ['#7a7f72', '#5d6d62', '#8a7f62', '#4c5a66', '#6d5a52', '#757a6a', '#54655a'];
  const shelves = 4, sh = SIZE / shelves;
  for (let s = 0; s < shelves; s++) {
    let x = 8;
    while (x < SIZE - 16) {
      const w = 26 + r() * 40;
      const bh = sh * (0.74 + r() * 0.18);
      const y = s * sh + sh - bh - 10;
      d.fillStyle = palette[(r() * palette.length) | 0];
      d.fillRect(x, y, w - 3, bh);
      const hv = 140 + r() * 80;
      h.fillStyle = `rgb(${hv | 0},${hv | 0},${hv | 0})`;
      h.fillRect(x, y, w - 3, bh);
      // 标签贴纸 + 手写线
      d.fillStyle = 'rgba(214,212,196,0.92)';
      d.fillRect(x + 4, y + bh * 0.2, w - 11, bh * 0.3);
      d.fillStyle = 'rgba(52,58,54,0.8)';
      for (let ln = 0; ln < 3; ln++) {
        d.fillRect(x + 7, y + bh * (0.26 + ln * 0.08), (w - 16) * (0.5 + r() * 0.45), 2);
      }
      if (r() > 0.72) { // 红色标记（危险档案）
        d.fillStyle = 'rgba(150,40,36,0.9)';
        d.fillRect(x + 4, y + bh * 0.62, w - 11, 5);
      }
      x += w;
    }
    d.fillStyle = '#39423c';
    d.fillRect(0, s * sh + sh - 10, SIZE, 10);
    h.fillStyle = '#b4b4b4';
    h.fillRect(0, s * sh + sh - 10, SIZE, 10);
  }
  blotches(d, r, 34, ['rgba(190,192,178,A)'], 26, 110, 0.2);
  blotches(d, r, 26, ['rgba(26,40,30,A)'], 14, 64, 0.34);
  streaks(d, r, 12);
  speckle(d, r, 5500, true);
  return finish(diff, hgt, roughCanvas(315, 232, 18));
}

/** X 光片/医疗海报（替代画像）：深蓝黑底 + 肋骨/头骨剪影 + 泛黄霉斑 */
function xrayPoster(seed: number): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(seed * 131 + 7);
  const g = ctx.createRadialGradient(SIZE / 2, SIZE * 0.45, 40, SIZE / 2, SIZE / 2, SIZE * 0.78);
  g.addColorStop(0, '#2c3e46');
  g.addColorStop(0.6, '#16222a');
  g.addColorStop(1, '#0a1014');
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.strokeStyle = 'rgba(196,214,220,0.75)';
  ctx.fillStyle = 'rgba(196,214,220,0.7)';
  if (seed % 3 === 0) {
    // 头骨侧影
    ctx.beginPath(); ctx.ellipse(SIZE * 0.5, SIZE * 0.42, 108, 128, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(16,26,32,0.92)';
    ctx.beginPath(); ctx.ellipse(SIZE * 0.44, SIZE * 0.44, 34, 42, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(SIZE * 0.62, SIZE * 0.5, 18, 26, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(196,214,220,0.7)';
    for (let i = 0; i < 7; i++) ctx.fillRect(SIZE * 0.42 + i * 17, SIZE * 0.66, 9, 44);
    for (let i = 0; i < 5; i++) ctx.fillRect(SIZE * 0.46, SIZE * 0.78 + i * 22, 44, 13);
  } else if (seed % 3 === 1) {
    // 胸腔肋骨
    ctx.lineWidth = 13;
    for (let i = 0; i < 7; i++) {
      const y = SIZE * (0.24 + i * 0.085), wdt = 92 + Math.sin(i / 6 * Math.PI) * 96;
      ctx.beginPath(); ctx.ellipse(SIZE / 2, y, wdt, 34, 0, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(SIZE / 2, y, wdt, 34, 0, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
    }
    ctx.fillRect(SIZE / 2 - 13, SIZE * 0.16, 26, SIZE * 0.68);
    ctx.beginPath(); ctx.ellipse(SIZE * 0.56, SIZE * 0.52, 52, 70, 0.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(170,196,204,0.4)'; ctx.fill();
  } else {
    // 手掌骨骼
    ctx.lineWidth = 15; ctx.lineCap = 'round';
    for (let f = 0; f < 5; f++) {
      const bx = SIZE * (0.3 + f * 0.1), len = SIZE * (0.3 + (f === 2 ? 0.14 : f === 0 ? -0.06 : 0.04));
      ctx.beginPath(); ctx.moveTo(bx, SIZE * 0.72);
      ctx.lineTo(bx + (f - 2) * 22, SIZE * 0.72 - len); ctx.stroke();
      for (let j = 1; j <= 3; j++) {
        ctx.beginPath();
        ctx.arc(bx + (f - 2) * 22 * (j / 3), SIZE * 0.72 - len * (j / 3), 13, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.beginPath(); ctx.ellipse(SIZE * 0.5, SIZE * 0.82, 92, 62, 0, 0, Math.PI * 2); ctx.fill();
  }
  // 泛黄/霉斑/划痕
  blotches(ctx, r, 26, ['rgba(150,128,74,A)', 'rgba(40,60,48,A)'], 24, 110, 0.3);
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = `rgba(210,220,220,${0.06 + r() * 0.14})`;
    ctx.lineWidth = 1;
    const x = r() * SIZE, y = r() * SIZE;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (r() - 0.5) * 160, y + (r() - 0.5) * 160); ctx.stroke();
  }
  return toTexture(c, true);
}

/** 医院窗玻璃：磨砂脏玻璃 + 铁窗格影 + 破洞裂纹（替代彩色玻璃） */
function frostedGlass(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(9911);
  const g = ctx.createLinearGradient(0, 0, 0, SIZE);
  g.addColorStop(0, '#5d6f6a');
  g.addColorStop(0.55, '#42534e');
  g.addColorStop(1, '#2c3a36');
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
  // 月光晕
  const mg = ctx.createRadialGradient(SIZE * 0.72, SIZE * 0.2, 6, SIZE * 0.72, SIZE * 0.2, 170);
  mg.addColorStop(0, 'rgba(220,232,226,0.85)');
  mg.addColorStop(0.25, 'rgba(180,200,192,0.32)');
  mg.addColorStop(1, 'rgba(180,200,192,0)');
  ctx.fillStyle = mg; ctx.fillRect(0, 0, SIZE, SIZE);
  // 远处塔楼/烟囱剪影
  ctx.fillStyle = 'rgba(18,28,26,0.85)';
  ctx.fillRect(SIZE * 0.08, SIZE * 0.52, 54, SIZE * 0.48);
  ctx.beginPath();
  ctx.moveTo(SIZE * 0.08 - 8, SIZE * 0.52); ctx.lineTo(SIZE * 0.08 + 27, SIZE * 0.34);
  ctx.lineTo(SIZE * 0.08 + 62, SIZE * 0.52); ctx.closePath(); ctx.fill();
  ctx.fillRect(SIZE * 0.8, SIZE * 0.44, 30, SIZE * 0.56);
  // 磨砂噪点 + 污渍 + 渗水
  speckle(ctx, r, 9000, true);
  blotches(ctx, r, 30, ['rgba(30,44,38,A)', 'rgba(120,110,70,A)'], 26, 120, 0.34);
  streaks(ctx, r, 26);
  // 破洞放射裂纹
  const cxp = SIZE * 0.34, cyp = SIZE * 0.62;
  ctx.fillStyle = 'rgba(8,12,12,0.95)';
  ctx.beginPath(); ctx.arc(cxp, cyp, 30, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(214,226,222,0.65)';
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + r() * 0.4;
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cxp + Math.cos(a) * 28, cyp + Math.sin(a) * 28);
    ctx.lineTo(cxp + Math.cos(a) * (90 + r() * 110), cyp + Math.sin(a) * (90 + r() * 110));
    ctx.stroke();
  }
  return toTexture(c, true);
}

/** 科室指示牌/红十字布帘（替代旗帜挂毯） */
function hospitalSign(): THREE.Texture {
  const [c, ctx] = makeCanvas();
  const r = rng(5150);
  ctx.fillStyle = '#8b9484'; ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(190,196,182,0.2)' : 'rgba(70,84,74,0.22)';
    ctx.fillRect(r() * SIZE, r() * SIZE, 8 + r() * 40, 6 + r() * 26);
  }
  // 褪色红十字
  ctx.fillStyle = 'rgba(148,44,40,0.82)';
  ctx.fillRect(SIZE / 2 - 42, SIZE * 0.16, 84, SIZE * 0.44);
  ctx.fillRect(SIZE / 2 - SIZE * 0.22, SIZE * 0.16 + SIZE * 0.16, SIZE * 0.44, 84);
  // 指示线条（褪色字迹感）
  ctx.fillStyle = 'rgba(44,56,50,0.75)';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(SIZE * 0.2, SIZE * (0.7 + i * 0.07), SIZE * (0.6 - i * 0.09), 13);
  }
  ctx.strokeStyle = 'rgba(52,66,58,0.85)';
  ctx.lineWidth = 12;
  ctx.strokeRect(14, 14, SIZE - 28, SIZE - 28);
  blotches(ctx, r, 30, ['rgba(120,104,60,A)', 'rgba(40,58,46,A)'], 26, 120, 0.34);
  streaks(ctx, r, 20);
  speckle(ctx, r, 5000, false);
  // 下摆撕裂缺口
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 6; i++) {
    const x = (i / 6) * SIZE + r() * 40;
    ctx.beginPath();
    ctx.moveTo(x, SIZE); ctx.lineTo(x + 26 + r() * 30, SIZE - 40 - r() * 90);
    ctx.lineTo(x + 60 + r() * 40, SIZE); ctx.closePath(); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  return toTexture(c, true);
}

/** 天花板：吸音板格栅 + 水渍塌陷感 */
function ceilingTiles(): PbrSet {
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(1212);
  d.fillStyle = '#6d7468'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#8c8c8c'; h.fillRect(0, 0, SIZE, SIZE);
  const n = 3, ts = SIZE / n;
  for (let ty = 0; ty < n; ty++) {
    for (let tx = 0; tx < n; tx++) {
      const v = (r() - 0.5) * 26;
      d.fillStyle = `rgb(${138 + v | 0},${142 + v | 0},${130 + v | 0})`;
      d.fillRect(tx * ts + 4, ty * ts + 4, ts - 8, ts - 8);
      // 吸音孔点阵
      d.fillStyle = 'rgba(70,76,68,0.55)';
      for (let py = 0; py < 9; py++) {
        for (let px = 0; px < 9; px++) {
          d.beginPath();
          d.arc(tx * ts + 18 + px * (ts - 36) / 8, ty * ts + 18 + py * (ts - 36) / 8, 2.2, 0, Math.PI * 2);
          d.fill();
        }
      }
      if (r() > 0.38) { // 漏水黄圈加密
        const wx = tx * ts + ts / 2, wy = ty * ts + ts / 2;
        const g = d.createRadialGradient(wx, wy, 8, wx, wy, ts * 0.46);
        g.addColorStop(0, 'rgba(122,96,48,0.66)');
        g.addColorStop(0.8, 'rgba(110,88,44,0.34)');
        g.addColorStop(1, 'rgba(110,88,44,0)');
        d.fillStyle = g;
        d.fillRect(tx * ts + 4, ty * ts + 4, ts - 8, ts - 8);
      }
    }
  }
  d.fillStyle = 'rgba(34,40,36,0.9)';
  for (let i = 0; i <= n; i++) {
    d.fillRect(0, (i * SIZE) / n - 3, SIZE, 6);
    d.fillRect((i * SIZE) / n - 3, 0, 6, SIZE);
    h.fillStyle = 'rgba(26,26,26,0.95)';
    h.fillRect(0, (i * SIZE) / n - 3, SIZE, 6);
    h.fillRect((i * SIZE) / n - 3, 0, 6, SIZE);
  }
  blotches(d, r, 26, ['rgba(52,66,52,A)', 'rgba(40,44,38,A)'], 30, 120, 0.34);
  speckle(d, r, 5000, false);
  return finish(diff, hgt, roughCanvas(316, 242, 12));
}


/** 旧化水泥/混凝土（学校主体：墙/地/天花/楼梯/立柱共用同一套可平铺 PBR） */
function concrete(): PbrSet {
  // 学校素水泥：低饱和冷灰暗青灰（#5a6065~#737a80），禁偏黄棕绿、禁竖木纹长条缝
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(60221);
  d.fillStyle = '#666e73'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#8f8f8f'; h.fillRect(0, 0, SIZE, SIZE);
  // 抹灰斑驳（冷灰色差，无方向性竖纹）
  blotches(d, r, 110, ['rgba(90,97,102,A)', 'rgba(72,79,84,A)', 'rgba(112,119,124,A)', 'rgba(84,92,97,A)'], 40, 200, 0.42);
  blotches(d, r, 50, ['rgba(58,65,70,A)', 'rgba(66,73,78,A)'], 24, 120, 0.4, 0.35); // 返潮暗斑（冷灰不发绿）
  // 砂砾骨料颗粒
  for (let i = 0; i < 5200; i++) {
    const v = 78 + r() * 62;
    d.fillStyle = `rgba(${v | 0},${(v + 5) | 0},${(v + 9) | 0},${0.22 + r() * 0.38})`;
    d.fillRect(r() * SIZE, r() * SIZE, 1.5 + r() * 3.5, 1.5 + r() * 3.5);
  }
  // 墙皮剥落露骨料（暗灰粗面）
  peelPatches(d, r, 9, 'rgba(86,93,98,0.45)');
  peelPatches(d, r, 6, 'rgba(70,77,82,0.4)');
  // 水渍：圆斑晕染，不拉竖条
  for (let i = 0; i < 26; i++) {
    const x = r() * SIZE, y = r() * SIZE, rad = 26 + r() * 80;
    const g = d.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(0, 'rgba(52,60,66,0.30)');
    g.addColorStop(1, 'rgba(52,60,66,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(x, y, rad, 0, Math.PI * 2); d.fill();
  }
  crackLines(d, h, r, 7, 1.0); // 少量短细裂纹，禁竖木纹感
  speckle(d, r, 8000, true);
  speckle(d, r, 8000, false);
  // roughness 0.88~0.96：base 235/255≈0.92，斑驳 ±10
  return finish(diff, hgt, roughCanvas(60222, 235, 10));
}

function terrazzo(): PbrSet {
  // 学校地板：哑光暗灰水磨石/粗糙水泥（替绿黑棋盘格），骨料碎点+脚印灰尘
  const [diff, d] = makeCanvas();
  const [hgt, h] = makeCanvas();
  const r = rng(71337);
  d.fillStyle = '#4e555a'; d.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#8a8a8a'; h.fillRect(0, 0, SIZE, SIZE);
  blotches(d, r, 80, ['rgba(70,77,82,A)', 'rgba(56,62,67,A)', 'rgba(88,95,100,A)'], 36, 170, 0.4);
  // 水磨石骨料碎点（冷灰白/暗青灰小石子）
  for (let i = 0; i < 9000; i++) {
    const v = 66 + r() * 96;
    d.fillStyle = `rgba(${v | 0},${(v + 5) | 0},${(v + 10) | 0},${0.35 + r() * 0.45})`;
    const sz = 1 + r() * 3.2;
    d.fillRect(r() * SIZE, r() * SIZE, sz, sz * (0.6 + r() * 0.7));
  }
  // 灰尘脚印（淡灰椭圆串）
  for (let i = 0; i < 30; i++) {
    const x = r() * SIZE, y = r() * SIZE, a = r() * Math.PI;
    d.save(); d.translate(x, y); d.rotate(a);
    d.fillStyle = 'rgba(150,158,162,0.13)';
    d.beginPath(); d.ellipse(0, 0, 7, 15, 0, 0, Math.PI * 2); d.fill();
    d.beginPath(); d.ellipse(10, 22, 7, 15, 0, 0, Math.PI * 2); d.fill();
    d.restore();
  }
  crackLines(d, h, r, 14, 1.3);
  speckle(d, r, 7000, true);
  speckle(d, r, 7000, false);
  // roughness 0.82~0.92：base 222/255≈0.87
  return finish(diff, hgt, roughCanvas(71338, 222, 12));
}

export interface CastleMaterials {
  stone: THREE.MeshStandardMaterial;
  plaster: THREE.MeshStandardMaterial;
  floor: THREE.MeshStandardMaterial;
  darkWood: THREE.MeshStandardMaterial;
  carpet: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  books: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  candleWax: THREE.MeshStandardMaterial;
  clothWhite: THREE.MeshStandardMaterial;
  portraits: THREE.MeshStandardMaterial[];
  stainedGlass: THREE.MeshStandardMaterial;
  paper: THREE.MeshStandardMaterial;
  banner: THREE.MeshStandardMaterial;
  cobweb: THREE.MeshStandardMaterial;
  stain: THREE.MeshStandardMaterial;
  vine: THREE.MeshStandardMaterial;
  /** 墙面下半段（医院=病态绿漆瓷砖；古堡=石墙基座） */
  wallLower: THREE.MeshStandardMaterial;
  /** 天花板（医院=吸音板；古堡=深色木梁面） */
  ceiling: THREE.MeshStandardMaterial;
}

function std(set: PbrSet, rx: number, ry: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  const clone = (t: THREE.Texture) => {
    const c = t.clone();
    c.repeat.set(rx, ry);
    c.needsUpdate = true;
    return c;
  };
  return new THREE.MeshStandardMaterial({
    map: clone(set.map),
    normalMap: clone(set.normalMap),
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: clone(set.roughnessMap),
    ...(set.aoMap ? { aoMap: clone(set.aoMap), aoMapIntensity: 0.85 } : {}),
    ...(set.metalnessMap ? { metalnessMap: clone(set.metalnessMap) } : {}),
    roughness: 1, // 粗糙度下限由 roughnessMap 控制（脏迹/潮湿处略低），防塑料感
    metalness: 0,
    envMapIntensity: 0.5, // 环境反射克制，金属/玻璃单独调高
    ...opts,
  });
}

export function createMaterials(mapId: MapId = 'castle'): CastleMaterials {
  if (mapId === 'hospital') {
    // 市立现代综合医院（废弃）：冷白墙面/青瓷砖裙/浅灰地砖，与古堡暖石木强反差
    // 写实化：CC0 真实 PBR（旧漆剥落墙/瓷砖裙/水磨石地砖/绿漆锈蚀设备/锈铁/吊顶）
    const upper = pbrSet('plaster');
    const lower = pbrSet('tiles');
    const tile = pbrSet('hospfloor');
    const metal = pbrSet('paintedmetal');
    const lino = pbrSet('terrazzo');
    const files = fileBoxes();
    const ironSet = pbrSet('rust');
    const ceil = pbrSet('ceiling');
    return {
      stone: std(upper, 3, 1.4, { color: 0x9aa294 }), // 外墙上半斑驳冷白
      plaster: std(upper, 3, 1.4, { color: 0xa8ada0 }), // 内墙上半冷白
      floor: std(tile, 11, 8, { color: 0x8f948a, roughness: 0.55, envMapIntensity: 0.9 }), // 破损浅灰地砖，潮湿处反光
      darkWood: std(metal, 1, 1, { color: 0x7d8a80, metalness: 0.55, roughness: 0.72, envMapIntensity: 0.7 }), // 设备锈蚀积灰（灰青漆面金属：床架/铁皮柜/推车）
      carpet: std(lino, 2, 6, { color: 0x9aa79c }), // 褪色油毡
      iron: std(ironSet, 1, 1, { metalness: 0.5, roughness: 0.76, envMapIntensity: 0.8 }), // 生锈铁栏/门框
      books: std(files, 1, 1, { color: 0xb4bab0 }), // 档案盒/药瓶排
      brass: new THREE.MeshStandardMaterial({ color: 0x9aa4a2, metalness: 0.8, roughness: 0.45, envMapIntensity: 1.1 }), // 不锈钢
      candleWax: new THREE.MeshStandardMaterial({
        color: 0xdfe8dc, roughness: 0.4, emissive: 0xbfe0cc, emissiveIntensity: 0.55,
      }), // 日光灯管
      clothWhite: new THREE.MeshStandardMaterial({ color: 0x7e7f6e, roughness: 1 }), // 床单发黄破旧
      portraits: [11, 22, 33].map(
        (sd) => new THREE.MeshStandardMaterial({ map: xrayPoster(sd), roughness: 0.6 }),
      ),
      stainedGlass: (() => {
        const tex = frostedGlass();
        return new THREE.MeshStandardMaterial({
          map: tex, emissiveMap: tex, emissive: 0x7d9186, emissiveIntensity: 0.18, // 玻璃积灰
          roughness: 0.5, metalness: 0.05,
        });
      })(),
      paper: new THREE.MeshStandardMaterial({ map: notePaper(), roughness: 0.92, side: THREE.DoubleSide }),
      banner: new THREE.MeshStandardMaterial({ map: hospitalSign(), color: 0x9aa096, roughness: 0.95, side: THREE.DoubleSide }), // 标识褪色
      cobweb: new THREE.MeshStandardMaterial({
        map: cobwebTex(), transparent: true, opacity: 0.85, roughness: 1,
        side: THREE.DoubleSide, depthWrite: false,
      }),
      stain: new THREE.MeshStandardMaterial({
        map: stainTex(), transparent: true, roughness: 1, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2,
      }),
      vine: new THREE.MeshStandardMaterial({
        map: vineTex(), transparent: true, alphaTest: 0.18, roughness: 1,
        side: THREE.DoubleSide,
      }),
      wallLower: std(lower, 3, 0.9, { color: 0x6f968a, roughness: 0.42, envMapIntensity: 0.9 }), // 下半青色瓷砖裙略反光
      ceiling: std(ceil, 10, 7, { color: 0x7e8276, roughness: 0.95 }) // 吊顶发黄,
    };
  }
  if (mapId === 'school') {
    // 午夜废弃学校：主体室内全旧化水泥/混凝土（同一套 PBR 复用，UV 缩放区分），
    // 外立面红砖在 school.ts 单独保留（参考图）；课桌椅少量破旧木板（灰化降饱和）
    // 写实化：CC0 真实 PBR（剥落旧漆墙/混凝土柱梯/湿水磨石/旧木课桌/锈铁门/瓷砖墙裙/吊顶）
    const conc = pbrSet('concrete');
    const wallSet = pbrSet('plaster');
    const terra = pbrSet('terrazzo');
    const woodSet = pbrSet('wood');
    const bookSet = books();
    const ironSet = pbrSet('rust');
    return {
      stone: std(conc, 3, 1.4, { color: 0x9aa4a8, roughness: 0.93, metalness: 0 }), // 立柱/楼梯/护栏冷灰水泥
      plaster: std(wallSet, 3, 1.4, { color: 0x98a2a4, roughness: 0.94, metalness: 0 }), // 室内墙面素水泥
      floor: std(terra, 10, 7, { color: 0x8b979c, roughness: 0.34, metalness: 0.05, envMapIntensity: 1.25 }), // 湿水磨石：低粗糙度拉出灯光纵向高光（十四樓式湿地面）
      darkWood: std(woodSet, 1, 1, { color: 0x8a8578, roughness: 0.92 }), // 破旧木板课桌椅（灰化）
      carpet: std(conc, 2, 6, { color: 0x7e888c, roughness: 0.94, metalness: 0 }),
      iron: std(ironSet, 1, 1, { metalness: 0.45, roughness: 0.82, envMapIntensity: 0.7 }),
      books: std(bookSet, 1, 1, { color: 0x9a9484 }),
      brass: new THREE.MeshStandardMaterial({ color: 0x8a743c, metalness: 0.75, roughness: 0.55, envMapIntensity: 0.9 }),
      candleWax: new THREE.MeshStandardMaterial({
        color: 0xdfe6f0, roughness: 0.4, emissive: 0xcfe4ff, emissiveIntensity: 1.1,
      }), // 走廊残灯管（高亮溢出配合后处理泛光）
      clothWhite: new THREE.MeshStandardMaterial({ color: 0x84826e, roughness: 1 }),
      portraits: [11, 22, 33].map(
        (sd) => new THREE.MeshStandardMaterial({ map: xrayPoster(sd), color: 0x8a8d80, roughness: 0.9 }),
      ),
      stainedGlass: (() => {
        const tex = frostedGlass();
        return new THREE.MeshStandardMaterial({
          map: tex, emissiveMap: tex, emissive: 0x93a8c8, emissiveIntensity: 0.22, // 月光透窗
          roughness: 0.5, metalness: 0.05,
        });
      })(),
      paper: new THREE.MeshStandardMaterial({ map: notePaper(), roughness: 0.92, side: THREE.DoubleSide }),
      banner: new THREE.MeshStandardMaterial({ map: hospitalSign(), color: 0x8f9488, roughness: 0.95, side: THREE.DoubleSide }),
      cobweb: new THREE.MeshStandardMaterial({
        map: cobwebTex(), transparent: true, opacity: 0.9, roughness: 1,
        side: THREE.DoubleSide, depthWrite: false,
      }),
      stain: new THREE.MeshStandardMaterial({
        map: stainTex(), transparent: true, roughness: 1, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2,
      }),
      vine: new THREE.MeshStandardMaterial({
        map: vineTex(), transparent: true, alphaTest: 0.18, roughness: 1,
        side: THREE.DoubleSide,
      }),
      wallLower: std(pbrSet('tiles'), 3, 0.9, { color: 0x74907f, roughness: 0.45, metalness: 0, envMapIntensity: 0.85 }), // 水泥墙裙（暗青灰）
      ceiling: std(pbrSet('ceiling'), 10, 7, { color: 0x84887e, roughness: 0.95, metalness: 0 }), // 水泥天花板
    };
  }
  if (mapId === 'house') {
    // SHE MUST LIVE 旧宅：斑驳墙纸剥落灰泥/做旧木地板/磨损老家具/褪色织物
    // 木质允许覆盖冷灰限制（Ma 定），但整体压暗去饱和、无暖黄温馨感
    const wallSet = pbrSet('plaster');
    const woodSet = pbrSet('wood');
    const carpetSet = pbrSet('carpet');
    const ironSet = pbrSet('rust');
    const bookSet = books();
    return {
      stone: std(pbrSet('bricks'), 3, 1.4, { color: 0x7e7a72, roughness: 0.95 }), // 前院围墙/壁炉砖
      plaster: std(wallSet, 2.2, 1.1, { color: 0x8f867a, roughness: 0.96, normalScale: new THREE.Vector2(1.15, 1.15) }), // 斑驳墙纸+剥落灰泥
      floor: std(woodSet, 5, 4, { color: 0x77685a, roughness: 0.52, envMapIntensity: 1.05 }), // 做旧木地板：潮湿污渍处微反光
      darkWood: std(woodSet, 1, 1, { color: 0x6d5f4f, roughness: 0.88 }), // 磨损老家具
      carpet: std(carpetSet, 2, 3, { color: 0x5f5650, roughness: 1 }), // 褪色织物地毯
      iron: std(ironSet, 1, 1, { metalness: 0.45, roughness: 0.8, envMapIntensity: 0.8 }),
      books: std(bookSet, 1, 1, { color: 0x8d8474 }),
      brass: new THREE.MeshStandardMaterial({ color: 0x77653a, metalness: 0.75, roughness: 0.55, envMapIntensity: 0.9 }),
      candleWax: new THREE.MeshStandardMaterial({
        color: 0xd8d2c2, roughness: 0.45, emissive: 0xcfd8dc, emissiveIntensity: 0.5,
      }), // 实用光灯罩/蜡烛冷白
      clothWhite: new THREE.MeshStandardMaterial({ color: 0x767065, roughness: 1 }), // 窗帘床单发灰褶皱
      portraits: [11, 22, 33].map(
        (sd) => new THREE.MeshStandardMaterial({ map: portrait(sd), color: 0x8a8578, roughness: 0.9 }),
      ),
      stainedGlass: (() => {
        const tex = frostedGlass();
        return new THREE.MeshStandardMaterial({
          map: tex, emissiveMap: tex, emissive: 0x8fa8bc, emissiveIntensity: 0.2,
          roughness: 0.25, metalness: 0.1, envMapIntensity: 1.4, // 窗玻璃反射
        });
      })(),
      paper: new THREE.MeshStandardMaterial({ map: notePaper(), roughness: 0.92, side: THREE.DoubleSide }),
      banner: new THREE.MeshStandardMaterial({ map: bannerCloth(), color: 0x8a8478, roughness: 0.95, side: THREE.DoubleSide }),
      cobweb: new THREE.MeshStandardMaterial({
        map: cobwebTex(), transparent: true, opacity: 0.9, roughness: 1,
        side: THREE.DoubleSide, depthWrite: false,
      }),
      stain: new THREE.MeshStandardMaterial({
        map: stainTex(true), transparent: true, roughness: 1, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2,
      }),
      vine: new THREE.MeshStandardMaterial({
        map: vineTex(true), transparent: true, alphaTest: 0.18, roughness: 1,
        side: THREE.DoubleSide,
      }),
      wallLower: std(woodSet, 3, 0.7, { color: 0x5d5145, roughness: 0.9 }), // 木质墙裙/踢脚
      ceiling: std(wallSet, 6, 4, { color: 0x6b655c, roughness: 0.97 }), // 灰泥天花水渍
    };
  }
  // 写实化：CC0 真实 PBR（中世纪石墙/剥落灰泥/旧木板地/暗红织毯/重锈铁）
  const stone = pbrSet('bricks');
  const plasterSet = pbrSet('plaster');
  const floorSet = pbrSet('wood');
  const woodSet = pbrSet('wood');
  const carpetSet = pbrSet('carpet');
  const ironSet = pbrSet('rust');
  const bookSet = books();
  return {
    // 破败整体色调：冷灰降饱和（color 乘子压暖色），但不压暗到看不清路
    stone: std(stone, 3, 1.4, { normalScale: new THREE.Vector2(1.25, 1.25), color: 0x8d9188 }),
    plaster: std(plasterSet, 3, 1.4, { color: 0x99938a }),
    floor: std(floorSet, 8, 6, { color: 0x8a8074, roughness: 0.85 }),
    darkWood: std(woodSet, 1, 1, { color: 0x7d7466, roughness: 0.9 }),
    carpet: std(carpetSet, 2, 6, { color: 0x6e5a58, roughness: 0.98 }),
    iron: std(ironSet, 1, 1, { metalness: 0.4, roughness: 0.88, envMapIntensity: 0.7 }),
    books: std(bookSet, 1, 1, { color: 0x948d7e }),
    brass: new THREE.MeshStandardMaterial({ color: 0x6e582a, metalness: 0.75, roughness: 0.62, envMapIntensity: 0.9 }), // 黄铜氧化发乌（钥匙另有反光不靠它）
    candleWax: new THREE.MeshStandardMaterial({ color: 0xb8ab8e, roughness: 0.8 }),
    clothWhite: new THREE.MeshStandardMaterial({ color: 0x655f54, roughness: 0.98 }), // 防尘布/床单发灰发霉
    portraits: [11, 22, 33].map(
      (sd) => new THREE.MeshStandardMaterial({ map: portrait(sd), roughness: 0.85 }),
    ),
    stainedGlass: (() => {
      const tex = stainedGlass();
      return new THREE.MeshStandardMaterial({
        map: tex, emissiveMap: tex, emissive: 0x87a2c0, emissiveIntensity: 0.26, // 月光更冷更弱（闪电时 engine 拉满）
        roughness: 0.42, metalness: 0.05,
      });
    })(),
    paper: new THREE.MeshStandardMaterial({ map: notePaper(), roughness: 0.92, side: THREE.DoubleSide }),
    banner: new THREE.MeshStandardMaterial({ map: bannerCloth(), roughness: 0.95, side: THREE.DoubleSide }),
    cobweb: new THREE.MeshStandardMaterial({
      map: cobwebTex(), transparent: true, opacity: 0.96, roughness: 1,
      side: THREE.DoubleSide, depthWrite: false,
    }),
    stain: new THREE.MeshStandardMaterial({
      map: stainTex(true), transparent: true, roughness: 1, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    }),
    vine: new THREE.MeshStandardMaterial({
      map: vineTex(true), transparent: true, alphaTest: 0.18, roughness: 1,
      side: THREE.DoubleSide,
    }),
    wallLower: std(stone, 3, 0.9, { color: 0x767a72 }),
    ceiling: std(woodSet, 6, 4, { color: 0x4c463e, roughness: 0.95 }), // 梁面烟熏发黑
  };
}

/** 克隆一份材质并设置贴图重复（墙面按长度缩放，避免拉伸） */
const repeatMatCache = new Map<string, THREE.MeshStandardMaterial>();

/** 切图时清空 repeat 材质缓存并释放克隆材质/纹理，避免旧图资源残留 */
export function clearRepeatMatCache() {
  for (const m of repeatMatCache.values()) {
    m.map?.dispose();
    m.normalMap?.dispose();
    m.roughnessMap?.dispose();
    m.aoMap?.dispose();
    m.metalnessMap?.dispose();
    m.emissiveMap?.dispose();
    m.dispose();
  }
  repeatMatCache.clear();
}
export function repeatMat(base: THREE.MeshStandardMaterial, rx: number, ry: number) {
  const qx = Math.round(rx * 4) / 4, qy = Math.round(ry * 4) / 4;
  const cacheKey = `${base.uuid}|${qx}|${qy}`;
  const cached = repeatMatCache.get(cacheKey);
  if (cached) return cached;
  const m = base.clone();
  rx = qx; ry = qy;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'metalnessMap'] as const) {
    const t = m[key];
    if (t) {
      const c = t.clone();
      c.repeat.set(rx, ry);
      c.needsUpdate = true;
      m[key] = c;
    }
  }
  repeatMatCache.set(cacheKey, m);
  return m;
}
