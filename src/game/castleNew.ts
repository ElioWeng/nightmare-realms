import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { repeatMat } from './textures';
import {
  hasLineOfSight, buildSideExit, buildSwitchPoint, buildAlarmLamp,
  type AuditMesh, type Builder, type CastleData, type GhostSpawnCandidate,
  type KeyItem, type KeySpot, type MapRoom, type NoteItem, type RoomDoor, type Standable, type Wardrobe,
  type Waypoint,
} from './castle';

/**
 * 山字型中世纪古堡——按 Ma 构图图（2026-12-23 12:42）+ 建筑参数（12:43）重建。
 * 占地约 68×48m：主体 x[-34,34] z[-24,16]（北 z=-24），南护城河 z[16,19.6]、
 * 吊桥、外前庭 z[19.6,24]（出生点 0,22.6）。三层：净高 5.0m + 楼板 0.4m，
 * 单层总高 5.4m，主体总高 16.2m；3F 顶层石质露台 + 1.2m 锯齿女墙；
 * 四角塔楼与中央钟楼高出屋顶约 2.6~2.8m，最高点约 20.4m。
 * 室内门洞统一高 2.8m 宽 1.8m。东西双庭院 x±[8,20] z[-14,6] 通天，
 * 2F/3F 庭院上空环形观景连廊（护栏可翻跳下 1F 庭院）。
 * 五座楼梯（四角塔梯 + 北侧中央大楼梯）均为双跑折返 + 中间休息平台：
 * 每跑升 2.7m，15 级 × 踢面 0.18m / 踏面 0.30m，坡度平缓，净高 ≥2.2m。
 */
export const CN = {
  halfW: 34, zNorth: -24, zSouth: 16, zMoat: 19.6, zFore: 24,
  floorH: 5.4, slabT: 0.4,
  courtyards: [
    { x0: -20, x1: -8, z0: -14, z1: 6 },
    { x0: 8, x1: 20, z0: -14, z1: 6 },
  ],
  terrace: { x0: -8, x1: 8, z0: 4, z1: 16 },
  spawn: { x: 0, z: 22.6 },
};
const F = CN.floorH;

// ---------- 楼梯定义（局部坐标 u 沿梯长 0..8.6，v 横宽） ----------
// u=0 入口/到达平台端（u0..1.7），A 跑 u1.7..6.2 升 2.7m，折返平台 u6.2..8.6，
// B 跑 u6.2..1.7 再升 2.7m 到上层平台。A/B 两跑分居井道两侧。
const ST = { land: 1.7, runEnd: 6.2, len: 8.6, tread: 0.3, riser: 0.18, steps: 15 };
interface StairDef {
  name: string;
  x0: number; x1: number; z0: number; z1: number; // 梯块平面
  entryZ: number; uSign: 1 | -1; // z = entryZ + uSign*u
  vOriginX: number; vSign: 1 | -1; // x = vOriginX + vSign*v
  width: number;
  door: { x: number; z: number; nx: number; nz: number };
}
export const CN_STAIRS: StairDef[] = [
  { name: '西北塔楼梯', x0: -34, x1: -26.8, z0: -24, z1: -15.4, entryZ: -15.4, uSign: -1, vOriginX: -34, vSign: 1, width: 7.2, door: { x: -26.8, z: -16.25, nx: 1, nz: 0 } },
  { name: '东北塔楼梯', x0: 26.8, x1: 34, z0: -24, z1: -15.4, entryZ: -15.4, uSign: -1, vOriginX: 34, vSign: -1, width: 7.2, door: { x: 26.8, z: -16.25, nx: -1, nz: 0 } },
  { name: '西南塔楼梯', x0: -34, x1: -26.8, z0: 7.4, z1: 16, entryZ: 7.4, uSign: 1, vOriginX: -34, vSign: 1, width: 7.2, door: { x: -26.8, z: 8.25, nx: 1, nz: 0 } },
  { name: '东南塔楼梯', x0: 26.8, x1: 34, z0: 7.4, z1: 16, entryZ: 7.4, uSign: 1, vOriginX: 34, vSign: -1, width: 7.2, door: { x: 26.8, z: 8.25, nx: -1, nz: 0 } },
  { name: '中央大楼梯', x0: -4.6, x1: 4.6, z0: -24, z1: -15.4, entryZ: -15.4, uSign: -1, vOriginX: -4.6, vSign: 1, width: 9.2, door: { x: 0, z: -15.4, nx: 0, nz: 1 } },
];
function stairFlights(s: StairDef) {
  const margin = s.width > 8 ? 0.4 : 0.35;
  const well = s.width > 8 ? 0.8 : 0.7;
  const flightW = (s.width - margin * 2 - well) / 2;
  const aV: [number, number] = [margin, margin + flightW];
  const bV: [number, number] = [margin + flightW + well, s.width - margin];
  return { margin, well, flightW, aV, bV, wellMid: (aV[1] + bV[0]) / 2, wellEnd: bV[0] };
}
function stairLocal(s: StairDef, x: number, z: number): { u: number; v: number } | null {
  if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) return null;
  return { u: (z - s.entryZ) * s.uSign, v: s.vSign * (x - s.vOriginX) };
}
function stairWorld(s: StairDef, u: number, v: number): [number, number] {
  return [s.vOriginX + s.vSign * v, s.entryZ + s.uSign * u];
}
function flightHeights(u: number, base: number, dir: 1 | -1): number[] {
  const w = dir === 1 ? u - ST.land : ST.runEnd - u;
  const idx = Math.max(0, Math.min(ST.steps - 1, Math.floor(w / ST.tread)));
  return [base + (idx + 1) * ST.riser, base + (w / (ST.tread * ST.steps)) * 2.7];
}

/** 新古堡地面候选：五座折返梯台阶/平台 + 双庭院通天 + 连廊环 + 露台 + 护城河/吊桥/外前庭 + 家具顶面 */
export function castleGroundCandidates(
  x: number, z: number, standables: Standable[], includeFurniture = true,
): number[] {
  const out: number[] = [];
  let handled = false;
  for (const s of CN_STAIRS) {
    const loc = stairLocal(s, x, z);
    if (!loc) continue;
    handled = true;
    const { u, v } = loc;
    const fl = stairFlights(s);
    if (u <= ST.land) {
      out.push(0, F, F * 2); // 入口/到达平台三层叠合
    } else if (u >= ST.runEnd) {
      out.push(2.7, F + 2.7); // 折返平台（上方梯井开口通天，不封盖）
    } else if (v < fl.wellMid) {
      out.push(...flightHeights(u, 0, 1), ...flightHeights(u, F, 1));
    } else if (v > fl.wellMid) {
      out.push(...flightHeights(u, 2.7, -1), ...flightHeights(u, F + 2.7, -1));
    } else {
      out.push(0); // 井道坠落 1F
    }
    break;
  }
  if (!handled) {
    const inCourt = CN.courtyards.find((c) => x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1);
    if (inCourt) {
      const edgeDist = Math.min(x - inCourt.x0, inCourt.x1 - x, z - inCourt.z0, inCourt.z1 - z);
      if (edgeDist < 2.4) out.push(0, F, F * 2); // 连廊环（2F/3F）+ 1F 庭院地面
      else out.push(0); // 庭院上空通天，翻栏直落 1F
    } else if (z > CN.zSouth && z < CN.zMoat && Math.abs(x) > 1.9) {
      out.push(-1.4); // 护城河水面下（碰撞挡住，不可走）
    } else if (z >= CN.zSouth) {
      out.push(0); // 吊桥 / 外前庭 / 城外地面
    } else {
      out.push(0, F, F * 2);
    }
  }
  if (includeFurniture) {
    for (const s of standables) {
      const dx = x - s.cx, dz = z - s.cz;
      if (dx * dx + dz * dz > 16) continue;
      const lx = dx * s.cos - dz * s.sin;
      const lz = dx * s.sin + dz * s.cos;
      if (Math.abs(lx) <= s.hw + 0.14 && Math.abs(lz) <= s.hd + 0.14) out.push(s.topY);
    }
  }
  return out;
}

// ---------- 本地材质 ----------
interface CastleMats {
  slate: THREE.MeshStandardMaterial; water: THREE.MeshStandardMaterial;
  hay: THREE.MeshStandardMaterial; darkMetal: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial; glowAmber: THREE.MeshStandardMaterial;
  earth: THREE.MeshStandardMaterial; leaf: THREE.MeshStandardMaterial;
}
function makeMats(b: Builder): CastleMats {
  return {
    slate: new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.92, metalness: 0.05 }), // 屋顶石板发黑长苔
    water: new THREE.MeshStandardMaterial({ // 护城河水浑暗发绿黑
      color: 0x0b1c1a, roughness: 0.24, metalness: 0.25, transparent: true, opacity: 0.97,
      emissive: 0x051210, emissiveIntensity: 0.35,
    }),
    hay: new THREE.MeshStandardMaterial({ color: 0x65522c, roughness: 1 }), // 草料霉烂发暗
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x2b2e30, roughness: 0.5, metalness: 0.6 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xa8c4bc, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.3,
      side: THREE.DoubleSide,
    }),
    glowAmber: new THREE.MeshStandardMaterial({
      color: 0x3a2410, emissive: 0xff9a3c, emissiveIntensity: 0.55, roughness: 0.6, // 古堡极暗轮:琥珀自发光压低
    }),
    earth: new THREE.MeshStandardMaterial({ color: 0x171613, roughness: 1 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x1c2617, roughness: 1 }),
  };
}

// ---------- 房间表（构图图房间清单；rects 可多块拼 L 形） ----------
interface RoomDef {
  name: string; type: string; floor: number;
  rects: [number, number, number, number][]; // x0,x1,z0,z1
}
const R = (name: string, type: string, floor: number,
  ...rects: [number, number, number, number][]): RoomDef => ({ name, type, floor, rects });

const ROOMS: RoomDef[] = [
  // 1F 领主大厅与外庭区 · 钥匙 3 把
  R('厨房与酒窖', 'kitchen', 0, [-26.8, -8, -24, -14]),
  R('备餐间', 'prep', 0, [-34, -20, -14, -7], [-34, -26.8, -15.4, -14]),
  R('卫兵营房', 'guard', 0, [-34, -20, -7, 0]),
  R('武器库', 'armory', 0, [-34, -20, 0, 7.4], [-26.8, -8, 7.4, 16], [-20, -8, 6, 7.4]),
  R('西庭院', 'courtyard', 0, [-20, -8, -14, 6]),
  R('领主宴会大厅', 'banquet', 0, [-8, 8, -15.4, -1], [-8, -4.6, -24, -15.4], [4.6, 8, -24, -15.4]),
  R('城堡主门厅', 'mainhall', 0, [-8, 8, -1, 6]),
  R('城堡正门大厅', 'gatehall', 0, [-8, 8, 6, 16]),
  R('东庭院', 'courtyard', 0, [8, 20, -14, 6]),
  R('圣堂/礼拜堂', 'chapel', 0, [8, 26.8, -24, -14]),
  R('祷告室', 'prayer', 0, [20, 34, -14, -7], [26.8, 34, -15.4, -14]),
  R('仆人杂物间', 'servantstore', 0, [20, 34, -7, 0]),
  R('城堡马厩', 'stable', 0, [20, 34, 0, 7.4], [8, 26.8, 7.4, 16], [8, 20, 6, 7.4]),
  // 2F 领主生活与议事厅 · 钥匙 3 把
  R('领主主卧', 'master', 1, [-26.8, -8, -24, -14]),
  R('浴室', 'bath', 1, [-34, -20, -14, -7], [-34, -26.8, -15.4, -14]),
  R('肖像画廊', 'galleryroom', 1, [-34, -20, -7, 0]),
  R('贵宾套房一', 'guest', 1, [-34, -20, 0, 7.4], [-26.8, -8, 7.4, 16], [-20, -8, 6, 7.4]),
  R('西庭院上空', 'courtyard', 1, [-20, -8, -14, 6]),
  R('城堡议事大厅/领主书房', 'council', 1, [-8, 8, -15.4, 1], [-8, -4.6, -24, -15.4], [4.6, 8, -24, -15.4]),
  R('观景连廊', 'terracehall', 1, [-8, 8, 1, 16]),
  R('收藏室', 'collection', 1, [8, 20, -24, -14]),
  R('东庭院上空', 'courtyard', 1, [8, 20, -14, 6]),
  R('城堡大图书馆', 'library', 1, [20, 34, -14, -4], [20, 26.8, -24, -14], [26.8, 34, -15.4, -14]),
  R('礼拜堂楼座', 'choir', 1, [20, 34, -4, 1]),
  R('缝纫间', 'sewing', 1, [20, 34, 1, 6]),
  R('贵宾套房二', 'guest', 1, [20, 34, 6, 7.4], [8, 26.8, 7.4, 16], [8, 20, 6, 7.4]),
  // 3F 塔楼阁楼与密室区 · 钥匙 4 把
  R('标本收藏室', 'specimen', 2, [-26.8, -8, -24, -14]),
  R('旧仆人阁楼', 'servantattic', 2, [-34, -20, -14, -6], [-34, -26.8, -15.4, -14]),
  R('密室走廊', 'secretcorr', 2, [-34, -20, -6, 2]),
  R('储物阁楼', 'storage', 2, [-34, -20, 2, 7.4], [-26.8, -8, 7.4, 16], [-20, -8, 6, 7.4]),
  R('西侧庭院上空', 'courtyard', 2, [-20, -8, -14, 6]),
  R('天文观测台', 'observatory', 2, [-8, 8, -15.4, -4], [-8, -4.6, -24, -15.4], [4.6, 8, -24, -15.4]),
  R('钟塔机械室', 'clockroom', 2, [-8, 8, -4, 4]),
  R('顶层石质露台', 'terrace', 2, [-8, 8, 4, 16]),
  R('东侧庭院上空', 'courtyard', 2, [8, 20, -14, 6]),
  R('女主人卧室', 'mistress', 2, [8, 26.8, -24, -14]),
  R('更衣阁楼', 'dressing', 2, [20, 34, -14, -7], [26.8, 34, -15.4, -14]),
  R('炼金密室', 'alchemy', 2, [20, 34, -7, 0]),
  R('玩偶玩具房', 'doll', 2, [20, 34, 0, 7.4]),
  R('杂物间', 'misc', 2, [20, 26.8, 7.4, 16], [8, 20, 6, 16]),
];

interface DoorSpec { floor: number; x: number; z: number; nx: number; nz: number }

export function buildCastleNew(b: Builder): CastleData {
  const m = b.mats;
  const cm = makeMats(b);
  const doors: DoorSpec[] = [];

  // ---------- 真实扫描陈设（最高档懒加载，Poly Haven CC0） ----------
  // swap：先建程序家具（碰撞/可站面照旧），把本次新增的根节点全部标 replaceable，
  // 扫描件加载成功后程序件隐藏、失败保留。扫描件落在原碰撞足迹内，不挡门/走廊/祭坛动线。
  // 注：Barrel_01 下载到的是红色爆炸桶（带警示三角贴图），放进中世纪酒窖必假，
  // 故酒桶保留程序木桶不换装，等共享层补木桶变体再换。
  type ScanOpts = { ry?: number; targetH?: number; scale?: number; darken?: number; centerY?: boolean };
  type ScanPlace = [string, number, number, number, ScanOpts?];
  const swap = (build: () => void, places: ScanPlace[]) => {
    const before = b.group.children.length;
    build();
    for (const c of b.group.children.slice(before)) {
      b.replaceable(c);
      // 距离剔除每帧按距离写 visible，会盖掉最高档的 replaceable 隐藏（程序件与扫描件重叠）
      c.userData.noCull = true;
    }
    for (const [model, x, y, z, opts] of places) b.scanned(model, x, y, z, opts ?? {});
  };
  const scanExtra = (model: string, x: number, y: number, z: number, opts: ScanOpts = {}) =>
    b.scanned(model, x, y, z, opts);
  // 扶手椅 0.85×1.07×0.77（浅灰布面压暗融入暗厅）；哥特柜 1.72×2.36×1.02；
  // 哥特床 1.49×1.53×2.04 按真实比例 targetH 1.45（压到 1.2 床长只剩 1.6m 像童床）；
  // 木箱 0.83×0.35×0.41 是浅箱，scale 1.15 叠两层才有箱堆量感；
  // 雕像 1.48×1.74×1.56 石像鬼，足迹大只放开阔处；烛台三联宽约 1.2m 原始，桌面 targetH 0.38；
  // 提灯 0.12×0.29，桌面 targetH 0.42。
  const armchair = (x: number, y: number, z: number, ry: number): ScanPlace =>
    ['ArmChair_01', x, y, z, { ry, targetH: 1.1, darken: 0.68 }];
  const cabinet = (x: number, y: number, z: number, ry: number): ScanPlace =>
    ['GothicCabinet_01', x, y, z, { ry, targetH: 2.0, darken: 0.8 }];
  const gothicBed = (x: number, y: number, z: number, ry: number): ScanPlace =>
    ['GothicBed_01', x, y, z, { ry, targetH: 1.45, darken: 0.78 }];
  const crateStack = (x: number, y: number, z: number, ry: number, layers = 2): ScanPlace[] => {
    const out: ScanPlace[] = [];
    for (let i = 0; i < layers; i++) {
      out.push(['wooden_crate_01', x, y + i * 0.4, z,
        { ry: ry + (i % 2 ? 0.22 : 0), scale: 1.15, darken: 0.72 }]);
    }
    return out;
  };
  const statueScan = (x: number, y: number, z: number, ry: number, h = 1.8): ScanPlace =>
    ['gothic_statue', x, y, z, { ry, targetH: h, darken: 0.72 }];
  const candleholders = (x: number, y: number, z: number, ry: number) =>
    scanExtra('brass_candleholders', x, y, z, { ry, targetH: 0.38, darken: 0.85 });
  const lantern = (x: number, y: number, z: number, ry = 0) =>
    scanExtra('Lantern_01', x, y, z, { ry, targetH: 0.42, darken: 0.85 });

  // ---------- 基础 helper ----------
  /** 楼板（厚 0.4：顶面石砖/木地板，底面深色木梁天花） */
  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number, topMat = m.floor) => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return;
    const w = x1 - x0, d = z1 - z0;
    const side = repeatMat(m.stone, Math.max(0.6, w / 3.2), 0.16);
    const mats = [side, side,
      repeatMat(topMat, Math.max(0.6, w / 2.6), Math.max(0.6, d / 2.6)),
      repeatMat(m.ceiling, Math.max(0.6, w / 2.8), Math.max(0.6, d / 2.8)),
      side, side];
    b.box(w, CN.slabT, d, mats, (x0 + x1) / 2, topY - CN.slabT / 2, (z0 + z1) / 2);
  };
  const slabWithHoles = (
    x0: number, x1: number, z0: number, z1: number, topY: number,
    holes: [number, number, number, number][], topMat = m.floor,
  ) => {
    let rects: [number, number, number, number][] = [[x0, x1, z0, z1]];
    for (const [hx0, hx1, hz0, hz1] of holes) {
      const next: [number, number, number, number][] = [];
      for (const [rx0, rx1, rz0, rz1] of rects) {
        if (hx1 <= rx0 || hx0 >= rx1 || hz1 <= rz0 || hz0 >= rz1) { next.push([rx0, rx1, rz0, rz1]); continue; }
        if (hx0 > rx0) next.push([rx0, hx0, rz0, rz1]);
        if (hx1 < rx1) next.push([hx1, rx1, rz0, rz1]);
        const ix0 = Math.max(rx0, hx0), ix1 = Math.min(rx1, hx1);
        if (hz0 > rz0) next.push([ix0, ix1, rz0, hz0]);
        if (hz1 < rz1) next.push([ix0, ix1, hz1, rz1]);
      }
      rects = next;
    }
    for (const [rx0, rx1, rz0, rz1] of rects) slab(rx0, rx1, rz0, rz1, topY, topMat);
  };
  /** 墙（层高 5.4 / 门洞高 2.8）；gaps 为 [中心, 宽]，自动登记门洞航点 */
  const wallX = (z: number, x0: number, x1: number, f: number,
    gaps: [number, number][] = [], mat = m.plaster, thick = 0.36, doorH = 2.8) => {
    b.wall('x', z, x0, x1, f * F, gaps.map(([c, w]) => [c - w / 2, c + w / 2] as [number, number]),
      mat, thick, { height: F, doorH });
    for (const [c] of gaps) doors.push({ floor: f, x: c, z, nx: 0, nz: 1 });
  };
  const wallZ = (x: number, z0: number, z1: number, f: number,
    gaps: [number, number][] = [], mat = m.plaster, thick = 0.36, doorH = 2.8) => {
    b.wall('z', x, z0, z1, f * F, gaps.map(([c, w]) => [c - w / 2, c + w / 2] as [number, number]),
      mat, thick, { height: F, doorH });
    for (const [c] of gaps) doors.push({ floor: f, x, z: c, nx: 1, nz: 0 });
  };
  /** 石砌女墙（基座 + 锯齿垛口，总高 h）；collide 时整段碰撞（tag 可选） */
  const crenellate = (x0: number, z0: number, x1: number, z1: number, baseY: number,
    h = 1.2, collideTag: string | null = null) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const ry = Math.atan2(x1 - x0, z1 - z0) - Math.PI / 2;
    const baseH = h * 0.62;
    b.box(len, baseH, 0.42, repeatMat(m.stone, len / 3.2, 0.3), cx, baseY + baseH / 2, cz, { ry });
    const n = Math.max(1, Math.floor(len / 1.35));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      b.box(0.72, h - baseH, 0.42, m.stone,
        x0 + (x1 - x0) * t, baseY + baseH + (h - baseH) / 2, z0 + (z1 - z0) * t, { ry });
    }
    if (collideTag) {
      b.invisibleCollider(
        Math.min(x0, x1) - 0.24, Math.max(x0, x1) + 0.24,
        Math.min(z0, z1) - 0.24, Math.max(z0, z1) + 0.24,
        baseY, baseY + h, collideTag);
    }
  };
  /** 栏杆段（顶扶手+中横杆+立柱+碰撞，tag=rail 可翻跳） */
  const rail = (x0: number, z0: number, x1: number, z1: number, baseY: number, h = 1.05) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.1) return;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const ry = Math.atan2(x1 - x0, z1 - z0) - Math.PI / 2;
    b.box(len, 0.09, 0.14, m.darkWood, cx, baseY + h, cz, { ry });
    b.box(len, 0.06, 0.08, cm.darkMetal, cx, baseY + h * 0.55, cz, { ry });
    const n = Math.max(2, Math.round(len / 1.5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      b.box(0.11, h, 0.11, m.stone, x0 + (x1 - x0) * t, baseY + h / 2, z0 + (z1 - z0) * t);
    }
    b.invisibleCollider(
      Math.min(x0, x1) - 0.09, Math.max(x0, x1) + 0.09,
      Math.min(z0, z1) - 0.09, Math.max(z0, z1) + 0.09,
      baseY, baseY + h, 'rail');
  };
  /** 外墙/庭院墙面尖拱窗面板（彩玻+石框，贴墙面不穿墙） */
  const archWindow = (x: number, y: number, z: number, ry: number, w = 1.15, h = 2.3) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, -h / 2);
    shape.lineTo(-w / 2, h / 2 - w / 2);
    shape.absarc(0, h / 2 - w / 2, w / 2, Math.PI, 0, true);
    shape.lineTo(w / 2, -h / 2);
    shape.closePath();
    const glass = new THREE.Mesh(new THREE.ShapeGeometry(shape, 10), m.stainedGlass);
    glass.position.z = 0.02;
    g.add(glass);
    const frameGeos: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      const jamb = new THREE.BoxGeometry(0.13, h - w / 2, 0.1);
      jamb.translate(sx * (w / 2 + 0.04), -w / 4, 0.03);
      frameGeos.push(jamb);
    }
    const sill = new THREE.BoxGeometry(w + 0.34, 0.13, 0.16);
    sill.translate(0, -h / 2 - 0.05, 0.04);
    frameGeos.push(sill);
    const mullV = new THREE.BoxGeometry(0.05, h - 0.2, 0.05);
    mullV.translate(0, -0.05, 0.045);
    frameGeos.push(mullV);
    const mullH = new THREE.BoxGeometry(w, 0.05, 0.05);
    mullH.translate(0, 0, 0.045);
    frameGeos.push(mullH);
    const arch = new THREE.TorusGeometry(w / 2 + 0.05, 0.07, 6, 14, Math.PI);
    arch.translate(0, h / 2 - w / 2, 0.03);
    frameGeos.push(arch);
    g.add(new THREE.Mesh(mergeGeometries(frameGeos)!, m.stone));
    b.group.add(g);
  };
  /** 高石柱（庭院回廊/大厅，柱身+柱础+柱头，通层高） */
  const tallPillar = (x: number, y: number, z: number, h = F) => {
    b.cyl(0.34, 0.42, h - 0.7, repeatMat(m.stone, 2, 1.6), x, y + h / 2, z,
      { collide: true, seg: 12, shadow: true });
    b.box(0.95, 0.35, 0.95, m.stone, x, y + 0.17, z);
    b.box(0.95, 0.35, 0.95, m.stone, x, y + h - 0.17, z);
  };

  // ---------- 楼板（1F 地面 / 2F / 3F 留庭院+梯井洞 / 屋面） ----------
  const courtHoles = CN.courtyards.map((c) => [c.x0, c.x1, c.z0, c.z1] as [number, number, number, number]);
  // 梯井洞：梯块除入口平台条（u0..1.7）外全开（B 跑到达口 + A 跑/井道开口通天，不封盖防横板压头）
  const stairHole = (s: StairDef): [number, number, number, number] => {
    const [xa, za] = stairWorld(s, ST.land, 0);
    const [xb, zb] = stairWorld(s, ST.len, s.width);
    return [Math.min(xa, xb), Math.max(xa, xb), Math.min(za, zb), Math.max(za, zb)];
  };
  const stairHoles = CN_STAIRS.map(stairHole);
  slab(-34, 34, -24, 16, 0); // 1F 地面（含庭院地面）
  slabWithHoles(-34, 34, -24, 16, F, [...courtHoles, ...stairHoles]); // 2F
  slabWithHoles(-34, 34, -24, 16, F * 2, [...courtHoles, ...stairHoles]); // 3F
  slabWithHoles(-34, 34, -24, 16, F * 3, [
    ...courtHoles, ...stairHoles,
    [CN.terrace.x0, CN.terrace.x1, CN.terrace.z0, CN.terrace.z1],
  ], m.stone); // 屋面（露台/庭院/塔梯井通天）
  // 连廊环楼板（2F/3F 庭院内圈宽 2.4）；3F 梯井不封盖（同医院横板教训）
  for (const c of CN.courtyards) {
    for (const f of [1, 2]) {
      const y = f * F;
      slab(c.x0, c.x1, c.z0, c.z0 + 2.4, y, m.stone);
      slab(c.x0, c.x1, c.z1 - 2.4, c.z1, y, m.stone);
      slab(c.x0, c.x0 + 2.4, c.z0 + 2.4, c.z1 - 2.4, y, m.stone);
      slab(c.x1 - 2.4, c.x1, c.z0 + 2.4, c.z1 - 2.4, y, m.stone);
      // 连廊内圈护栏（可翻跳下 1F 庭院）
      rail(c.x0 + 2.4, c.z0 + 2.4, c.x1 - 2.4, c.z0 + 2.4, y);
      rail(c.x0 + 2.4, c.z1 - 2.4, c.x1 - 2.4, c.z1 - 2.4, y);
      rail(c.x0 + 2.4, c.z0 + 2.4, c.x0 + 2.4, c.z1 - 2.4, y);
      rail(c.x1 - 2.4, c.z0 + 2.4, c.x1 - 2.4, c.z1 - 2.4, y);
    }
    // 1F 回廊石柱（撑连廊，庭院四边）
    for (const px of [c.x0 + 2.4, (c.x0 + c.x1) / 2, c.x1 - 2.4]) {
      tallPillar(px, 0, c.z0 + 2.4);
      tallPillar(px, 0, c.z1 - 2.4);
    }
    for (const pz of [-7, 0]) {
      tallPillar(c.x0 + 2.4, 0, pz);
      tallPillar(c.x1 - 2.4, 0, pz);
    }
  }
  // ---------- 墙体（每层） ----------
  for (let f = 0; f < 3; f++) {
    const y = f * F;
    // 外墙（石墙厚 0.5）：北/西/东全层；南墙 1F 正门洞，3F 中央露台段改女墙
    wallX(-24, -34, 34, f, [], m.stone, 0.5);
    wallZ(-34, -24, 16, f, [], m.stone, 0.5);
    wallZ(34, -24, 16, f, [], m.stone, 0.5);
    if (f === 0) {
      wallX(16, -34, 34, f, [[0, 3.6]], m.stone, 0.5, 3.6); // 正门洞净宽 3.6m，吊桥直行进厅不蹭边
    } else if (f === 1) {
      wallX(16, -34, 34, f, [], m.stone, 0.5);
    } else {
      wallX(16, -34, -8, f, [], m.stone, 0.5);
      wallX(16, 8, 34, f, [], m.stone, 0.5);
    }
    // 北带南墙 z=-14（北房 ↔ 翼房/庭院/连廊）
    wallX(-14, -26.8, -8, f, [[-24, 1.8], [-14, 1.8]], m.plaster);
    if (f === 1) {
      wallX(-14, 8, 20, f, [[14, 1.8]], m.plaster); // 收藏室南墙
      wallX(-14, 26.8, 34, f, [], m.plaster); // 图书馆北条带南墙
    } else {
      wallX(-14, 8, 26.8, f, [[14, 1.8], [24, 1.8]], m.plaster);
    }
    // 中央北：楼梯间南墙 + 两侧耳房拱口（z=-15.4）
    wallX(-15.4, -8, 8, f, [[-6.3, 2.4], [0, 1.8], [6.3, 2.4]], m.stone, 0.4, 3.2);
    wallZ(-4.6, -24, -15.4, f, [], m.stone, 0.4); // 中央梯西墙
    wallZ(4.6, -24, -15.4, f, [], m.stone, 0.4); // 中央梯东墙
    wallZ(-8, -24, -15.4, f, [], m.plaster); // 西北房 ↔ 中央耳房
    wallZ(8, -24, -15.4, f, [], m.plaster); // 东北房 ↔ 中央耳房
    if (f === 1) wallZ(20, -24, -14, f, [[-19, 1.8]], m.plaster); // 收藏室 ↔ 图书馆
    // 四角塔梯内墙（门洞在入口平台侧）
    wallZ(-26.8, -24, -14, f, [[-16.25, 1.8]], m.stone, 0.4); // 西北塔东墙
    wallZ(26.8, -24, -14, f, [[-16.25, 1.8]], m.stone, 0.4); // 东北塔西墙
    wallZ(-26.8, 7.4, 16, f, [[8.25, 1.8]], m.stone, 0.4); // 西南塔东墙
    wallZ(26.8, 7.4, 16, f, [[8.25, 1.8]], m.stone, 0.4); // 东南塔西墙
    wallX(-15.4, -34, -26.8, f, [], m.stone, 0.4); // 西北塔南墙
    wallX(-15.4, 26.8, 34, f, [], m.stone, 0.4); // 东北塔南墙
    wallX(7.4, -34, -26.8, f, [], m.stone, 0.4); // 西南塔北墙
    wallX(7.4, 26.8, 34, f, [], m.stone, 0.4); // 东南塔北墙
    // 翼房 ↔ 庭院/连廊（x=±20）与中央 ↔ 庭院/连廊（x=±8），门洞按层
    const wingDoorsW: [number, number][] = f === 2
      ? [[-10, 1.8], [-2, 1.8], [4.5, 1.8]] : [[-10.5, 1.8], [-3.5, 1.8], [3, 1.8]];
    const wingDoorsE: [number, number][] = f === 0
      ? [[-10.5, 1.8], [-3.5, 1.8], [3, 1.8]]
      : f === 1 ? [[-9, 1.8], [-1.5, 1.8], [3.5, 1.8]] : [[-10.5, 1.8], [-3.5, 1.8], [3.5, 1.8]];
    wallZ(-20, -14, 6, f, wingDoorsW, m.plaster);
    wallZ(20, -14, 6, f, wingDoorsE, m.plaster);
    const centerDoors: [number, number][] = f === 0
      ? [[-8, 1.8], [2.5, 1.8]] : f === 1 ? [[-8, 1.8], [3.5, 1.8]] : [[-9, 1.8], [0, 1.8], [4.8, 1.8]]; // 3F z4.8 连廊↔露台
    wallZ(-8, -14, 6, f, centerDoors, m.plaster);
    wallZ(8, -14, 6, f, centerDoors, m.plaster);
    // 南带北墙 z=6（庭院/连廊 ↔ 南房）
    wallX(6, -20, -8, f, [[-14, 1.8]], m.plaster);
    wallX(6, 8, 20, f, [[14, 1.8]], m.plaster);
    // 中央南段侧墙 x=±8 z6..16（1F/2F 门洞；3F 露台女墙另建）
    if (f < 2) {
      wallZ(-8, 6, 16, f, [[11, 1.8]], m.plaster);
      wallZ(8, 6, 16, f, [[11, 1.8]], m.plaster);
    }
    // 翼房隔墙（串联门洞）
    if (f === 0) {
      wallX(-7, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(0, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(-7, 20, 34, f, [[27, 1.8]], m.plaster);
      wallX(0, 20, 34, f, [[27, 1.8]], m.plaster);
    } else if (f === 1) {
      wallX(-7, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(0, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(-4, 20, 34, f, [[27, 1.8]], m.plaster);
      wallX(1, 20, 34, f, [[27, 1.8]], m.plaster);
      wallX(6, 20, 34, f, [[23, 1.8]], m.plaster);
    } else {
      wallX(-6, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(2, -34, -20, f, [[-27, 1.8]], m.plaster);
      wallX(-7, 20, 34, f, [[27, 1.8]], m.plaster);
      wallX(0, 20, 34, f, [[27, 1.8]], m.plaster);
      wallX(7.4, 20, 26.8, f, [[23, 1.8]], m.plaster);
    }
    // 中央隔墙
    if (f === 0) {
      wallX(-1, -8, 8, f, [[0, 2.6]], m.plaster, 0.36, 3.2); // 宴会 ↔ 主门厅
      wallX(6, -8, 8, f, [[0, 2.6]], m.plaster, 0.36, 3.2); // 主门厅 ↔ 正门大厅
    } else if (f === 1) {
      wallX(1, -8, 8, f, [[0, 2.6]], m.plaster, 0.36, 3.2); // 议事 ↔ 观景连廊
    } else {
      wallX(-4, -8, 8, f, [[0, 1.8]], m.plaster); // 天文 ↔ 钟塔机械
      wallX(4, -8, 8, f, [[0, 2.6]], m.stone, 0.4, 3.2); // 钟塔机械 ↔ 露台拱门
    }
    // 墙面烛台（走廊/大厅节点，避开门洞）
    for (const [cx2, cz2] of [
      [-19.7, -12.5], [-19.7, 0.5], [19.7, -12.5], [19.7, 0.5],
      [-8.3, -11], [8.3, -11], [-11.5, -13.7], [11.5, -13.7],
    ] as const) b.candle(cx2, y + 2.6, cz2);
  }

  // ---------- 五座折返楼梯（视觉/碰撞/地面逐级对齐） ----------
  const buildFlight = (s: StairDef, v0: number, v1: number, baseY: number, dir: 1 | -1) => {
    const width = v1 - v0;
    const vc = (v0 + v1) / 2;
    const stepGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < ST.steps; i++) {
      const uMid = dir === 1
        ? ST.land + (i + 0.5) * ST.tread
        : ST.runEnd - (i + 0.5) * ST.tread;
      const top = baseY + (i + 1) * ST.riser;
      const [cx, cz] = stairWorld(s, uMid, vc);
      // 实体阶梯剖面：踏面块向下叠到接近下层（无悬空薄板）
      const blockH = 0.95; // 深实体块，梯段底面不露锯齿悬空
      const tread = new THREE.BoxGeometry(width, blockH, ST.tread + 0.03);
      tread.translate(cx, top - blockH / 2, cz);
      stepGeos.push(tread);
      const uEdge = dir === 1 ? ST.land + i * ST.tread : ST.runEnd - i * ST.tread;
      const [, rz] = stairWorld(s, uEdge, vc);
      const riser = new THREE.BoxGeometry(width, ST.riser + 0.1, 0.06);
      riser.translate(cx, top - ST.riser / 2, rz);
      stepGeos.push(riser);
      b.colliders.push({
        minX: cx - width / 2, maxX: cx + width / 2,
        minZ: cz - ST.tread / 2, maxZ: cz + ST.tread / 2,
        minY: top - 0.6, maxY: top, blocksSight: true, tag: 'stairbody',
      });
    }
    const stepsMesh = new THREE.Mesh(mergeGeometries(stepGeos)!,
      repeatMat(m.stone, 2.2, 0.55)); // 石阶磨损缺角感（石纹+霉斑），不再是干净纯色块
    stepsMesh.castShadow = true; stepsMesh.receiveShadow = true;
    b.group.add(stepsMesh);
    // 斜板底面 + 井道侧栏杆（立柱落踏面）+ 墙侧木扶手
    const runLen = ST.tread * ST.steps;
    const slopeLen = Math.hypot(runLen, 2.7) + 0.2;
    const ang = Math.atan2(2.7, runLen);
    const uMid = (ST.land + ST.runEnd) / 2;
    const [mcx, mcz] = stairWorld(s, uMid, vc);
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(width, 0.24, slopeLen),
      repeatMat(m.stone, 1.6, 1.2));
    soffit.position.set(mcx, baseY + 1.35 - 0.34, mcz);
    soffit.rotation.x = -s.uSign * dir * ang;
    soffit.receiveShadow = true;
    b.group.add(soffit);
    // 两侧梯帮斜板：遮住台阶侧面锯齿，梯段呈实体（Ma 真机：台阶悬空感）
    for (const vSide of [v0 + 0.05, v1 - 0.05]) {
      const [sx2] = stairWorld(s, 0, vSide);
      const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, slopeLen),
        repeatMat(m.stone, 1.2, 0.5));
      stringer.position.set(sx2, baseY + 1.35 - 0.18, mcz);
      stringer.rotation.x = -s.uSign * dir * ang;
      stringer.castShadow = true; stringer.receiveShadow = true;
      b.group.add(stringer);
    }
    const fl = stairFlights(s);
    const wellV = dir === 1 ? v1 - 0.1 : v0 + 0.1;
    const wallV = dir === 1 ? v0 + 0.14 : v1 - 0.14;
    const heightAt = (u: number) => {
      const w = dir === 1 ? u - ST.land : ST.runEnd - u;
      return baseY + (w / runLen) * 2.7;
    };
    const railGeos: THREE.BufferGeometry[] = [];
    for (const [vRail, withPosts] of [[wellV, true], [wallV, false]] as const) {
      const [rx] = stairWorld(s, 0, vRail);
      const railBar = new THREE.CylinderGeometry(0.045, 0.045, slopeLen, 8);
      railBar.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(s.uSign * dir * (Math.PI / 2 - ang))
        .setPosition(rx, baseY + 1.35 + 0.95, mcz));
      railGeos.push(railBar);
      const midBar = new THREE.CylinderGeometry(0.028, 0.028, slopeLen, 8);
      midBar.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(s.uSign * dir * (Math.PI / 2 - ang))
        .setPosition(rx, baseY + 1.35 + 0.48, mcz));
      railGeos.push(midBar);
      if (withPosts) {
        for (let i = 0; i < ST.steps; i++) { // 立柱逐级落踏面
          const u = dir === 1 ? ST.land + (i + 0.5) * ST.tread : ST.runEnd - (i + 0.5) * ST.tread;
          const treadTop = baseY + (i + 1) * ST.riser;
          const topY = heightAt(u) + 0.95;
          const [, pz] = stairWorld(s, u, vRail);
          const post = new THREE.CylinderGeometry(0.036, 0.036, topY - treadTop, 8);
          post.translate(rx, (topY + treadTop) / 2, pz);
          railGeos.push(post);
        }
      }
    }
    b.group.add(new THREE.Mesh(mergeGeometries(railGeos)!, cm.darkMetal));
    // 井道侧栏杆碰撞（分段贴坡，高出踏面约 1.0m，不侵入行走通道）
    const [railX] = stairWorld(s, 0, wellV);
    for (let seg = 0; seg < 7; seg++) {
      const u0 = ST.land + (runLen * seg) / 7;
      const u1 = ST.land + (runLen * (seg + 1)) / 7;
      const [, za] = stairWorld(s, u0, wellV);
      const [, zb] = stairWorld(s, u1, wellV);
      const yLow = Math.min(heightAt(u0), heightAt(u1));
      b.invisibleCollider(railX - 0.09, railX + 0.09,
        Math.min(za, zb) - 0.05, Math.max(za, zb) + 0.05,
        yLow - 0.1, yLow + 1.02, 'rail');
    }
    void fl;
  };
  for (const s of CN_STAIRS) {
    const fl = stairFlights(s);
    // 折返平台楼板（+2.7 / +8.1，全宽）
    for (const topY of [2.7, F + 2.7]) {
      const [xa, za] = stairWorld(s, ST.runEnd, 0);
      const [xb, zb] = stairWorld(s, ST.len, s.width);
      slab(Math.min(xa, xb), Math.max(xa, xb), Math.min(za, zb), Math.max(za, zb), topY, m.stone);
    }
    // 四跑：A(0→2.7) B(2.7→5.4) A(5.4→8.1) B(8.1→10.8)
    buildFlight(s, fl.aV[0], fl.aV[1], 0, 1);
    buildFlight(s, fl.bV[0], fl.bV[1], 2.7, -1);
    buildFlight(s, fl.aV[0], fl.aV[1], F, 1);
    buildFlight(s, fl.bV[0], fl.bV[1], F + 2.7, -1);
    // 到达平台临井道边护栏（u=1.7，留 B 跑出口）：2F 只封井道段（A 跑上行口敞开）；
    // 3F 封 A 跑+井道全宽（下方是 A 跑顶/折返平台，防误坠，跳跃可翻）
    {
      const [xa, za] = stairWorld(s, ST.land, fl.aV[1]);
      const [xb] = stairWorld(s, ST.land, fl.bV[0]);
      rail(xa, za, xb, za, F);
      const [xc] = stairWorld(s, ST.land, 0);
      rail(xc, za, xb, za, F * 2);
    }
    // 折返平台井道端护栏（u=6.2 井道宽段，防误坠井道）
    for (const y of [2.7, F + 2.7]) {
      const [xa, za] = stairWorld(s, ST.runEnd, fl.aV[1]);
      const [xb] = stairWorld(s, ST.runEnd, fl.bV[0]);
      rail(xa, za, xb, za, y);
    }
    // 梯间壁烛 + 拱顶装饰
    for (let f = 0; f < 3; f++) {
      const [lx, lz] = stairWorld(s, 0.85, 0.35);
      b.candle(lx, f * F + 3.1, lz);
      if (f < 2) {
        const [fx2, fz2] = stairWorld(s, 7.4, 0.35);
        b.candle(fx2, f * F + 5.3, fz2); // 折返平台上方壁烛
      }
    }
  }

  // ---------- 露台女墙（3F 顶层石质露台，1.2m 锯齿石砌护栏） ----------
  {
    const y = F * 2;
    // 女墙碰撞 tag=rail：跳+前推可翻越（Ma 2026-12-24 要求），走路仍被挡；
    // 东/西翻过去是同层杂物间/储物阁楼可跳回，南翻过去落护城河外前庭地面
    crenellate(-8, 15.78, 8, 15.78, y, 1.2, 'rail'); // 南女墙（俯瞰护城河）
    // 东西女墙（留连廊拱口 z4.8±0.9）
    crenellate(-7.78, 5.7, -7.78, 15.78, y, 1.2, 'rail');
    crenellate(7.78, 5.7, 7.78, 15.78, y, 1.2, 'rail');
    // 露台石板地面纹理带 + 石凳 + 火盆 + 旗杆
    b.box(15.4, 0.06, 11.4, repeatMat(m.stone, 5, 4), 0, y + 0.03, 10);
    for (const sx of [-5.5, 5.5]) {
      b.bench(sx, y, 13.8, 0);
      b.cyl(0.42, 0.3, 0.85, cm.darkMetal, sx * 1.25, y + 0.43, 14.6, { collide: true, seg: 10 });
      b.candle(sx * 1.25, y + 0.9, 14.6, false);
    }
    for (const sx of [-7.2, 7.2]) {
      b.cyl(0.05, 0.07, 4.6, m.darkWood, sx, y + 2.3, 15.1, { seg: 8 });
      b.banner(sx, y + 3.9, 15.1, 0, sx < 0 ? 0.06 : -0.05);
    }
  }

  // ---------- 屋面女墙 + 庭院上口女墙（外观剪影） ----------
  crenellate(-34, -23.78, 34, -23.78, F * 3, 1.2);
  crenellate(-34, 15.78, -8, 15.78, F * 3, 1.2);
  crenellate(8, 15.78, 34, 15.78, F * 3, 1.2);
  crenellate(-33.78, -24, -33.78, 16, F * 3, 1.2);
  crenellate(33.78, -24, 33.78, 16, F * 3, 1.2);
  for (const c of CN.courtyards) {
    crenellate(c.x0, c.z0 + 0.22, c.x1, c.z0 + 0.22, F * 3, 1.0);
    crenellate(c.x0, c.z1 - 0.22, c.x1, c.z1 - 0.22, F * 3, 1.0);
    crenellate(c.x0 + 0.22, c.z0, c.x0 + 0.22, c.z1, F * 3, 1.0);
    crenellate(c.x1 - 0.22, c.z0, c.x1 - 0.22, c.z1, F * 3, 1.0);
  }

  // ---------- 四角塔楼外壳 + 尖顶 / 中央钟楼 ----------
  const towerShell = (cx: number, cz: number, sx: number, sz: number) => {
    // 外凸石壳两面（高 18.8，合并桶包围盒高 >9 不被楼层剔除）
    const h = 18.8;
    b.box(8.4, h, 0.55, repeatMat(m.stone, 2.6, 5.6), cx, h / 2, cz + sz * 4.35, { shadow: true });
    b.box(0.55, h, 9.4, repeatMat(m.stone, 3, 5.6), cx + sx * 4.35, h / 2, cz, { shadow: true });
    // 塔身腰线 + 箭窗
    for (const wy of [5.4, 10.8, 16.2]) {
      b.box(8.6, 0.32, 0.72, m.stone, cx, wy, cz + sz * 4.35);
      b.box(0.72, 0.32, 9.6, m.stone, cx + sx * 4.35, wy, cz);
    }
    for (const wy of [3.2, 8.6, 14.0]) {
      archWindow(cx, wy, cz + sz * 4.66, sz > 0 ? 0 : Math.PI, 0.55, 1.5);
      archWindow(cx + sx * 4.66, wy, cz, sx > 0 ? Math.PI / 2 : -Math.PI / 2, 0.55, 1.5);
    }
    // 塔顶女墙 + 八角尖顶（顶约 20.2m）
    crenellate(cx - 4.2, cz + sz * 4.35, cx + 4.2, cz + sz * 4.35, h, 0.9);
    crenellate(cx + sx * 4.35, cz - 4.7, cx + sx * 4.35, cz + 4.7, h, 0.9);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(5.0, 1.5, 8), cm.slate);
    cone.position.set(cx, h + 0.75, cz);
    cone.rotation.y = Math.PI / 8;
    cone.castShadow = true;
    b.group.add(cone);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), m.brass);
    finial.position.set(cx, h + 1.55, cz);
    b.group.add(finial);
  };
  towerShell(-30.4, -19.7, -1, -1); // 西北塔
  towerShell(30.4, -19.7, 1, -1); // 东北塔
  towerShell(-30.4, 11.7, -1, 1); // 西南塔
  towerShell(30.4, 11.7, 1, 1); // 东南塔
  {
    // 中央钟楼：屋面以上石塔身 + 三面钟面 + 尖顶（最高约 20.4m）
    const base = F * 3, top = 19.0;
    b.box(10.4, top - base, 0.55, repeatMat(m.stone, 3.2, 1), 0, (base + top) / 2, -13.9, { shadow: true });
    b.box(10.4, top - base, 0.55, repeatMat(m.stone, 3.2, 1), 0, (base + top) / 2, -24.1, { shadow: true });
    b.box(0.55, top - base, 10.4, repeatMat(m.stone, 3.2, 1), -5.1, (base + top) / 2, -19, { shadow: true });
    b.box(0.55, top - base, 10.4, repeatMat(m.stone, 3.2, 1), 5.1, (base + top) / 2, -19, { shadow: true });
    const clockFace = (x: number, z: number, ry: number) => {
      const g = new THREE.Group();
      g.position.set(x, 17.7, z);
      g.rotation.y = ry;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.13, 8, 28), m.brass);
      g.add(ring);
      const face = new THREE.Mesh(new THREE.CircleGeometry(1.32, 28), m.clothWhite);
      face.position.z = -0.02;
      g.add(face);
      const handGeos: THREE.BufferGeometry[] = [];
      const h1 = new THREE.BoxGeometry(0.09, 0.95, 0.05);
      h1.applyMatrix4(new THREE.Matrix4().makeRotationZ(2.35).setPosition(0.32, -0.34, 0.05));
      const h2 = new THREE.BoxGeometry(0.07, 1.2, 0.05);
      h2.applyMatrix4(new THREE.Matrix4().makeRotationZ(-0.5).setPosition(-0.28, 0.52, 0.05));
      handGeos.push(h1, h2);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const tick = new THREE.BoxGeometry(0.07, 0.2, 0.04);
        tick.applyMatrix4(new THREE.Matrix4().makeRotationZ(-a)
          .setPosition(Math.sin(a) * 1.12, Math.cos(a) * 1.12, 0.04));
        handGeos.push(tick);
      }
      g.add(new THREE.Mesh(mergeGeometries(handGeos)!, b.matteBlack));
      b.group.add(g);
    };
    clockFace(0, -13.58, 0);
    clockFace(5.42, -19, Math.PI / 2);
    clockFace(-5.42, -19, -Math.PI / 2);
    crenellate(-5.2, -13.9, 5.2, -13.9, top, 0.9);
    crenellate(-5.1, -24, -5.1, -14, top, 0.9);
    crenellate(5.1, -24, 5.1, -14, top, 0.9);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(6.4, 1.5, 4), cm.slate);
    cone.position.set(0, top + 0.75, -19);
    cone.rotation.y = Math.PI / 4;
    cone.castShadow = true;
    b.group.add(cone);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), m.brass);
    finial.position.set(0, top + 1.55, -19);
    b.group.add(finial);
  }

  // ---------- 外墙扶壁 + 尖拱窗（南/北/西/东立面） ----------
  for (const bx of [-24, -14, 14, 24]) {
    b.box(1.0, F * 3, 0.85, repeatMat(m.stone, 0.5, 5), bx, F * 1.5, 16.45, { collide: true, shadow: true });
    b.box(1.0, F * 3, 0.85, repeatMat(m.stone, 0.5, 5), bx, F * 1.5, -24.45, { collide: true, shadow: true });
  }
  for (const bz of [-10, -3, 3]) {
    b.box(0.85, F * 3, 1.0, repeatMat(m.stone, 0.5, 5), -34.45, F * 1.5, bz, { collide: true, shadow: true });
    b.box(0.85, F * 3, 1.0, repeatMat(m.stone, 0.5, 5), 34.45, F * 1.5, bz, { collide: true, shadow: true });
  }
  for (let f = 0; f < 3; f++) {
    const wy = f * F + 3.1;
    for (const wx of [-19, -11, 11, 19]) {
      if (!(f === 2 && Math.abs(wx) < 9)) archWindow(wx, wy, 16.28, 0);
      archWindow(wx, wy, -24.28, Math.PI);
      b.window_(wx, wy, 15.68, Math.PI);
      b.window_(wx, wy, -23.68, 0);
    }
    for (const wx of [-4.8, 4.8]) {
      if (f < 2) { archWindow(wx, wy, 16.28, 0, 1.3, 2.7); b.window_(wx, wy, 15.68, Math.PI); }
      archWindow(wx === -4.8 ? -6.3 : 6.3, wy, -24.28, Math.PI, 1.3, 2.7);
      b.window_(wx === -4.8 ? -6.3 : 6.3, wy, -23.68, 0);
    }
    for (const wz of [-10.5, -3.5, 3]) {
      archWindow(-34.28, wy, wz, -Math.PI / 2);
      archWindow(34.28, wy, wz, Math.PI / 2);
      b.window_(-33.68, wy, wz, Math.PI / 2);
      b.window_(33.68, wy, wz, -Math.PI / 2);
    }
    // 庭院向窗（中央/翼房朝庭院墙面）
    for (const wz of [-11, 0]) {
      b.window_(-8.32, wy, wz, Math.PI / 2);
      b.window_(8.32, wy, wz, -Math.PI / 2);
      archWindow(-7.68, wy, wz, -Math.PI / 2);
      archWindow(7.68, wy, wz, Math.PI / 2);
      b.window_(-19.68, wy, wz, -Math.PI / 2);
      b.window_(19.68, wy, wz, Math.PI / 2);
      archWindow(-20.32, wy, wz, Math.PI / 2);
      archWindow(20.32, wy, wz, -Math.PI / 2);
    }
  }

  // ---------- 正门门楼（双开木门敞开 + 半升铁栅栏 + 十把锁链） ----------
  const doorGroup = new THREE.Group();
  doorGroup.position.set(0, 0, 16);
  const chains = new THREE.Group();
  for (const sx of [-1, 1]) {
    // 门扇向内敞开贴墙
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.55, 3.5, 0.14),
      repeatMat(m.darkWood, 0.8, 1.6));
    leaf.position.set(sx * 2.35, 1.75, -0.55);
    leaf.rotation.y = sx * 0.32;
    leaf.castShadow = true;
    doorGroup.add(leaf);
    const bandGeos: THREE.BufferGeometry[] = [];
    for (const by of [0.6, 1.75, 2.9]) {
      const band = new THREE.BoxGeometry(1.5, 0.14, 0.05);
      band.translate(0, by - 1.75, 0.09);
      bandGeos.push(band);
    }
    const bands = new THREE.Mesh(mergeGeometries(bandGeos)!, cm.darkMetal);
    bands.position.copy(leaf.position);
    bands.rotation.y = leaf.rotation.y;
    doorGroup.add(bands);
    // 门楼小塔（圆塔+锥顶）
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 17.6, 12),
      repeatMat(m.stone, 2.4, 5.4));
    turret.position.set(sx * 2.9, 8.8, 0.55);
    turret.castShadow = true; turret.receiveShadow = true;
    doorGroup.add(turret);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.25, 1.5, 12), cm.slate);
    cap.position.set(sx * 2.9, 18.35, 0.55);
    doorGroup.add(cap);
    b.colliders.push({
      minX: sx * 2.9 - 1.0, maxX: sx * 2.9 + 1.0, minZ: 15.55, maxZ: 17.55,
      minY: 0, maxY: 17.6, blocksSight: true, tag: 'wall',
    });
    archWindow(sx * 2.9, 6.2, 17.52, 0, 0.5, 1.3);
    archWindow(sx * 2.9, 11.6, 17.52, 0, 0.5, 1.3);
    b.banner(sx * 2.9, 4.6, 17.62, 0, sx * 0.05);
  }
  {
    // 半升铁栅栏（底沿 2.95m，人可弯腰钻入；集齐钥匙升起逃生）
    const grilleGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 15; i++) {
      const bar = new THREE.CylinderGeometry(0.035, 0.035, 1.7, 8);
      bar.translate(-1.75 + i * 0.25, 3.8, 0);
      grilleGeos.push(bar);
    }
    for (const gy of [3.05, 3.8, 4.55]) {
      const cross = new THREE.BoxGeometry(3.7, 0.1, 0.08);
      cross.translate(0, gy, 0);
      grilleGeos.push(cross);
    }
    const grille = new THREE.Mesh(mergeGeometries(grilleGeos)!, cm.darkMetal);
    doorGroup.add(grille);
    b.archDecor(0, 3.62, 0.32, 0);
    // 锁链 + 三把立体挂锁（集齐钥匙后消失 = 栅栏升起）：
    // 链环沿下垂弧线贴铁栅下横梁，挂锁=锁梁+锁体+钥匙孔，垂在链上不悬空
    const chainGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 17; i++) {
      const t = i / 16;
      const link = new THREE.TorusGeometry(0.075, 0.022, 6, 10);
      link.applyMatrix4(new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(i % 2 ? Math.PI / 2 : 0.25, 0, i % 2 ? 0 : 0.5))
        .setPosition(-1.55 + t * 3.1, 3.02 - Math.sin(t * Math.PI) * 0.34, 0.13));
      chainGeos.push(link);
    }
    chains.add(new THREE.Mesh(mergeGeometries(chainGeos)!, m.iron));
    for (const lx of [-0.95, 0, 0.95]) {
      const t = (lx + 1.55) / 3.1;
      const chainY = 3.02 - Math.sin(t * Math.PI) * 0.34;
      const lockG = new THREE.Group();
      lockG.position.set(lx, chainY - 0.3, 0.16);
      lockG.rotation.z = (lx === 0 ? 0 : lx < 0 ? 0.1 : -0.1);
      const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.042, 8, 16, Math.PI), m.iron);
      shackle.position.y = 0.16;
      lockG.add(shackle);
      const bodyLock = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.38, 0.16), m.brass);
      bodyLock.castShadow = true;
      lockG.add(bodyLock);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 0.03), m.iron);
      plate.position.z = 0.085;
      lockG.add(plate);
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 10), cm.darkMetal);
      hole.rotation.x = Math.PI / 2;
      hole.position.set(0, 0.03, 0.1);
      lockG.add(hole);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.1, 0.04), cm.darkMetal);
      slot.position.set(0, -0.05, 0.1);
      lockG.add(slot);
      chains.add(lockG);
    }
  }
  doorGroup.add(chains);
  b.group.add(doorGroup);
  doors.push({ floor: 0, x: 0, z: 16, nx: 0, nz: 1 });

  // ---------- 护城河 + 吊桥 + 外前庭 ----------
  {
    // 城外地面 + 护城河水面/河岸
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(150, 130), cm.earth);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.06, 2);
    ground.receiveShadow = true;
    b.group.add(ground);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(72, 3.6), cm.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, -1.05, 17.8);
    b.group.add(water);
    b.box(72, 1.7, 0.5, repeatMat(m.stone, 20, 0.6), 0, -0.85, 16.1); // 城堡侧河岸
    b.box(72, 1.7, 0.5, repeatMat(m.stone, 20, 0.6), 0, -0.85, 19.5); // 前庭侧河岸
    // 河面不可走：碰撞挡住（吊桥段除外）
    b.invisibleCollider(-36, -1.95, 15.9, 19.7, -2, 2.3, 'wall');
    b.invisibleCollider(1.95, 36, 15.9, 19.7, -2, 2.3, 'wall');
    // 吊桥：木板桥面 + 边梁 + 桥桩 + 两侧锁链栏 + 绞盘
    for (let i = 0; i < 14; i++) {
      const pz = 15.55 + i * 0.36;
      // 腐朽桥板：隔板更黑、个别板微翘/错位（±1cm 视觉，不改地面判定）
      const warp = i % 4 === 2 ? 0.012 : i % 5 === 3 ? -0.01 : 0;
      b.box(3.8, 0.14, 0.33, repeatMat(i % 3 === 1 ? m.ceiling : m.darkWood, 1.6, 0.2),
        (i % 4 === 1 ? 0.03 : 0), -0.07 + warp, pz);
    }
    b.stainDecal(0.6, 0.01, 17.9, 3.2, 0.4);
    b.stainDecal(-7.5, 0.03, 21.8, 4.4, 1.1); // 外前庭污渍（避开出生点正前方通道）
    b.stainDecal(8.5, 0.03, 22.4, 4.0, 2.2);
    b.rubble(-11.5, 0.02, 20.6, 53, 1.15);
    b.rubble(12.5, 0.02, 20.9, 59, 1.0);
    b.vinePatch(-5.6, 2.4, 16.32, 0, 2.6, 4.4); // 南墙外藤蔓爬墙（避开正门洞）
    b.vinePatch(6.2, 2.2, 16.32, 0, 2.3, 4.0);
    b.cobweb(-2.1, 3.9, 16.35, 0, 1.7); // 门楼拱角蛛网
    b.cobweb(2.1, 3.9, 16.35, 0, 1.7, Math.PI / 2);
    for (const sx of [-1, 1]) {
      b.box(0.22, 0.3, 5.1, m.darkWood, sx * 1.82, -0.18, 17.85);
      for (const pz of [16.2, 17.8, 19.4]) {
        b.cyl(0.14, 0.17, 1.6, m.darkWood, sx * 1.55, -0.8, pz, { seg: 8 });
        b.box(0.14, 1.05, 0.14, m.darkWood, sx * 1.82, 0.52, pz);
      }
      const chainGeos: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 16; i++) {
        const t = i / 15;
        const link = new THREE.TorusGeometry(0.07, 0.02, 5, 8);
        link.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2)
          .setPosition(sx * 1.82, 1.02 - Math.sin(t * Math.PI) * 0.14, 15.7 + t * 4.3));
        chainGeos.push(link);
      }
      b.group.add(new THREE.Mesh(mergeGeometries(chainGeos)!, m.iron));
      b.invisibleCollider(sx * 1.82 - 0.1, sx * 1.82 + 0.1, 15.5, 20.2, 0, 1.05, 'rail');
      // 吊桥提升链（桥头 → 门楼小塔）
      const liftGeos: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 18; i++) {
        const t = i / 17;
        const link = new THREE.TorusGeometry(0.08, 0.022, 5, 8);
        link.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2)
          .setPosition(sx * 1.82, 0.9 + t * 4.6, 19.9 - t * 3.1));
        liftGeos.push(link);
      }
      b.group.add(new THREE.Mesh(mergeGeometries(liftGeos)!, m.iron));
    }
    // 绞盘（正门大厅内，门侧）
    b.cyl(0.32, 0.32, 1.5, m.darkWood, 3.4, 0.85, 14.6, { seg: 10, collide: true });
    b.box(0.16, 1.3, 0.16, m.darkWood, 2.75, 0.65, 14.6);
    b.box(0.16, 1.3, 0.16, m.darkWood, 4.05, 0.65, 14.6);
    // 外前庭：石板地 + 围墙女墙 + 南门楼（铁栅关闭）+ 火盆/枯树/箱桶
    slab(-34, 34, 19.6, 24, 0.02, m.stone);
    crenellate(-34, 23.78, -2.2, 23.78, 0, 3.1, 'wall');
    crenellate(2.2, 23.78, 34, 23.78, 0, 3.1, 'wall');
    crenellate(-33.78, 19.6, -33.78, 24, 0, 3.1, 'wall');
    crenellate(33.78, 19.6, 33.78, 24, 0, 3.1, 'wall');
    b.box(4.4, 3.4, 0.5, repeatMat(m.stone, 1.4, 1.1), 0, 4.6, 23.9);
    const portGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 15; i++) {
      const bar = new THREE.CylinderGeometry(0.04, 0.04, 3.1, 8);
      bar.translate(-2.0 + i * 0.29, 1.55, 23.9);
      portGeos.push(bar);
    }
    for (const gy of [0.4, 1.6, 2.8]) {
      const cross = new THREE.BoxGeometry(4.3, 0.1, 0.08);
      cross.translate(0, gy, 23.9);
      portGeos.push(cross);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(portGeos)!, cm.darkMetal));
    b.invisibleCollider(-2.2, 2.2, 23.6, 24.2, 0, 3.4, 'wall');
    for (const sx of [-3.2, 3.2]) {
      b.cyl(0.5, 0.36, 1.0, cm.darkMetal, sx, 0.5, 20.6, { collide: true, seg: 10 });
      b.candle(sx, 1.04, 20.6, false);
      // 出生第一眼前景：火盆两侧木箱堆+木桶成组（箱堆换扫描件，桶保留程序木桶）
      swap(() => b.crate(sx * 3.4, 0, 22.9, 0.9, sx * 0.1),
        crateStack(sx * 3.4, 0, 22.9, sx * 0.1, 2));
      b.barrel(sx * 3.4 + (sx < 0 ? -1.1 : 1.1), 0, 22.7);
    }
    // 出生第一眼纵深：吊桥两端桥柱顶提灯成对重复（前景→门洞→大厅吊灯三层光池），
    // 灯内程序蜡烛给真实光源池供光；提灯加载失败时只剩烛光，不缺件
    for (const sx of [-1.82, 1.82]) for (const pz of [19.4, 16.2]) {
      lantern(sx, 1.06, pz, sx > 0 ? 0.4 : -0.3);
      b.candle(sx, 1.1, pz, false);
    }
    const deadTree = (x: number, z: number, s = 1, gnarl = false) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * s, 0.3 * s, 3.4 * s, 7),
        m.darkWood);
      trunk.position.set(x, 1.7 * s, z);
      trunk.rotation.z = 0.08;
      trunk.castShadow = true;
      b.group.add(trunk);
      const nb = gnarl ? 9 : 5;
      for (let i = 0; i < nb; i++) {
        const a = i * (gnarl ? 0.74 : 1.35) + x + (i % 3) * 0.27;
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.02 * s, 0.08 * s, (gnarl ? 2.4 : 1.9) * s, 6),
          m.darkWood);
        branch.position.set(x + Math.cos(a) * 0.85 * s, (3.1 + (i % 4) * 0.4) * s, z + Math.sin(a) * 0.85 * s);
        branch.rotation.z = Math.cos(a) * (0.9 + (i % 3) * 0.2);
        branch.rotation.x = -Math.sin(a) * (0.9 + (i % 2) * 0.28);
        b.group.add(branch);
        if (gnarl) { // 二级枯枝
          const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.01 * s, 0.03 * s, 1.3 * s, 5), m.darkWood);
          twig.position.set(x + Math.cos(a) * 1.55 * s, (3.9 + (i % 3) * 0.45) * s, z + Math.sin(a) * 1.55 * s);
          twig.rotation.z = Math.cos(a + 0.7) * 1.3;
          twig.rotation.x = -Math.sin(a + 0.7) * 1.3;
          b.group.add(twig);
        }
      }
      b.colliders.push({
        minX: x - 0.32 * s, maxX: x + 0.32 * s, minZ: z - 0.32 * s, maxZ: z + 0.32 * s,
        minY: 0, maxY: 3.4 * s, blocksSight: true,
      });
    };
    deadTree(-14, 22.3, 1.15, true);
    deadTree(15, 22.6, 1.3, true);
    deadTree(-26, 21.6, 1.0, true);
    deadTree(27, 21.4, 1.05, true);
    // 城外远景枯树林（视觉，钳制外）
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const r = 52 + (i % 5) * 4;
      deadTree(Math.cos(a) * r, 2 + Math.sin(a) * r * 0.8, 1.7 + (i % 3) * 0.35);
    }
  }

  // ---------- 中世纪陈设 helpers ----------
  const longTable = (x: number, y: number, z: number, len: number, ry: number, chairs = 6) => {
    b.table(x, y, z, len, 1.7, ry);
    const fx = Math.sin(ry), fz = Math.cos(ry); // 桌面法向（侧向）
    const lx = Math.cos(ry), lz = -Math.sin(ry); // 沿桌长向
    for (let i = 0; i < chairs; i++) {
      const along = (i - (chairs - 1) / 2) * (len / chairs);
      b.chair(x + lx * along + fx * 1.35, y, z + lz * along + fz * 1.35, ry + Math.PI);
      b.chair(x + lx * along - fx * 1.35, y, z + lz * along - fz * 1.35, ry);
    }
    for (const off of [-len / 4, len / 4]) {
      b.candle(x + lx * off, y + 0.86, z + lz * off, false);
    }
    b.bookStack(x + lx * len * 0.32, y + 0.825, z + lz * len * 0.32, ry + 0.4);
  };
  /** 武器架（木框+长剑/长矛/圆盾） */
  const weaponRack = (x: number, y: number, z: number, ry: number, len = 3.2) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const frameGeos: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      const post = new THREE.BoxGeometry(0.12, 2.3, 0.4);
      post.translate(sx * (len / 2 - 0.06), 1.15, 0);
      frameGeos.push(post);
    }
    for (const hy of [0.35, 1.15, 2.2]) {
      const bar = new THREE.BoxGeometry(len, 0.1, 0.34);
      bar.translate(0, hy, 0);
      frameGeos.push(bar);
    }
    g.add(new THREE.Mesh(mergeGeometries(frameGeos)!, m.darkWood));
    const bladeGeos: THREE.BufferGeometry[] = [];
    const n = Math.floor(len / 0.42);
    for (let i = 0; i < n; i++) {
      const ox = -len / 2 + 0.3 + i * 0.42;
      if (i % 3 === 2) { // 长矛
        const shaft = new THREE.CylinderGeometry(0.025, 0.025, 2.5, 6);
        shaft.translate(ox, 1.25, 0.16);
        bladeGeos.push(shaft);
        const tip = new THREE.ConeGeometry(0.05, 0.3, 6);
        tip.translate(ox, 2.62, 0.16);
        bladeGeos.push(tip);
      } else { // 长剑
        const blade = new THREE.BoxGeometry(0.07, 1.25, 0.02);
        blade.translate(ox, 1.05, 0.18);
        bladeGeos.push(blade);
        const guard = new THREE.BoxGeometry(0.24, 0.04, 0.04);
        guard.translate(ox, 1.7, 0.18);
        bladeGeos.push(guard);
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(bladeGeos)!, m.iron));
    b.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (len * c + 0.5 * sn) / 2, hd = (len * sn + 0.5 * c) / 2;
    b.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 2.3, blocksSight: true,
    });
  };
  /** 玻璃陈列柜（收藏/标本，柜面可放钥匙） */
  const displayCase = (x: number, y: number, z: number, ry: number, len = 2.6) => {
    b.box(len, 0.85, 0.8, m.darkWood, x, y + 0.43, z, { collide: true, ry, shadow: true });
    b.box(len - 0.15, 0.62, 0.66, cm.glass, x, y + 1.17, z, { ry });
    b.box(len + 0.08, 0.07, 0.88, m.darkWood, x, y + 1.52, z, { ry });
    for (let i = 0; i < 4; i++) {
      const along = (i - 1.5) * (len / 4.2);
      const ox = Math.cos(ry) * along, oz = -Math.sin(ry) * along;
      b.cyl(0.11, 0.13, 0.42, i % 2 ? cm.glowAmber : b.crimson, x + ox, y + 1.07, z + oz, { seg: 9 });
    }
    b.registerStandable(x, z, len / 2, 0.44, ry, y + 1.55);
    return y + 1.55;
  };
  const hayBale = (x: number, y: number, z: number, ry = 0) => {
    b.box(1.25, 0.62, 0.65, cm.hay, x, y + 0.31, z, { collide: true, ry, shadow: true });
    b.registerStandable(x, z, 0.62, 0.32, ry, y + 0.62);
  };
  const mannequin = (x: number, y: number, z: number, ry: number) => {
    b.cyl(0.3, 0.36, 0.06, m.darkWood, x, y + 0.03, z, { seg: 10 });
    b.cyl(0.035, 0.035, 1.0, m.darkWood, x, y + 0.55, z, { seg: 7 });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.85, 10), b.crimson);
    torso.position.set(x, y + 1.45, z);
    torso.rotation.y = ry;
    torso.castShadow = true;
    b.group.add(torso);
    b.colliders.push({
      minX: x - 0.32, maxX: x + 0.32, minZ: z - 0.32, maxZ: z + 0.32,
      minY: y, maxY: y + 1.9, blocksSight: false,
    });
  };
  const doll = (x: number, y: number, z: number, ry: number, dress: THREE.Material) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 9), dress);
    skirt.position.y = 0.21;
    g.add(skirt);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 9), m.clothWhite);
    head.position.y = 0.55;
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 7, 0, Math.PI * 2, 0, 1.5),
      b.matteBlack);
    hair.position.y = 0.57;
    g.add(hair);
    b.group.add(g);
  };
  const gear = (x: number, y: number, z: number, r: number, ry = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.16, 8, 26), m.brass);
    g.add(ring);
    const toothGeos: THREE.BufferGeometry[] = [];
    const teeth = Math.max(8, Math.round(r * 14));
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2;
      const tooth = new THREE.BoxGeometry(r * 0.2, r * 0.24, r * 0.16);
      tooth.applyMatrix4(new THREE.Matrix4().makeRotationZ(a)
        .setPosition(Math.cos(a) * r * 1.08, Math.sin(a) * r * 1.08, 0));
      toothGeos.push(tooth);
    }
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.BoxGeometry(r * 1.85, r * 0.13, r * 0.12);
      spoke.applyMatrix4(new THREE.Matrix4().makeRotationZ((i / 4) * Math.PI));
      toothGeos.push(spoke);
    }
    g.add(new THREE.Mesh(mergeGeometries(toothGeos)!, m.iron));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, r * 0.3, 10), m.brass);
    hub.rotation.x = Math.PI / 2;
    g.add(hub);
    b.group.add(g);
  };
  const telescope = (x: number, y: number, z: number, ry: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.5, 7), m.darkWood);
      leg.position.set(Math.cos(a) * 0.42, 0.72, Math.sin(a) * 0.42);
      leg.rotation.z = Math.cos(a) * 0.5;
      leg.rotation.x = -Math.sin(a) * 0.5;
      g.add(leg);
    }
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 2.3, 12), m.brass);
    tube.position.set(0, 1.75, -0.25);
    tube.rotation.x = Math.PI / 2 - 0.62;
    tube.castShadow = true;
    g.add(tube);
    const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.4, 8), cm.darkMetal);
    eye.position.set(0, 1.12, 0.62);
    eye.rotation.x = Math.PI / 2 - 0.62;
    g.add(eye);
    b.group.add(g);
    b.colliders.push({
      minX: x - 0.55, maxX: x + 0.55, minZ: z - 0.85, maxZ: z + 0.85,
      minY: y, maxY: y + 2.2, blocksSight: false,
    });
  };

  // ---------- 各房间布置 ----------
  const furnish = (r: RoomDef, idx: number) => {
    const y = r.floor * F;
    const [rx0, rx1, rz0, rz1] = r.rects[0];
    const cx = (rx0 + rx1) / 2, cz = (rz0 + rz1) / 2;
    // 几百年没人住：每间房地面污渍/灰堆，半数房间双角蛛网+散落碎屑+墙角瓦砾（无碰撞不堵门）
    if (r.type !== 'courtyard') {
      b.stainDecal(cx + ((idx % 3) - 1) * 1.8, y, cz, 3.8, idx * 0.9);
      if (idx % 2 === 0) b.stainDecal(rx1 - 1.9, y, rz0 + 1.9, 2.6, idx * 1.7);
      if (idx % 2 === 1) b.scatterDebris(rx0 + 1.7, y, rz1 - 1.7, idx * 7 + 3);
      if (idx % 3 === 1) b.rubble(rx1 - 1.35, y, rz1 - 1.3, idx * 11 + 5, 0.95);
      if (idx % 2 === 0) {
        b.cobweb(rx0 + 0.6, y + 4.5, rz0 + 0.6, Math.PI / 4, 2.0);
        b.cobweb(rx1 - 0.6, y + 4.5, rz1 - 0.6, -Math.PI * 0.75, 1.8);
      } else {
        b.cobweb(rx1 - 0.6, y + 4.5, rz0 + 0.6, -Math.PI / 4, 1.9);
      }
    }
    switch (r.type) {
      case 'kitchen': {
        b.stove(-20, y, -23.25, 0); b.stove(-14.5, y, -23.25, 0);
        longTable(-17.4, y, -19, 6.4, 0, 5);
        b.wineRack(-26.25, y, -22.2, Math.PI / 2);
        b.wineRack(-26.25, y, -19.7, Math.PI / 2);
        b.barrel(-9.6, y, -22.6); b.barrel(-10.5, y, -21.8); b.barrel(-9.7, y, -20.9);
        swap(() => b.crate(-11.8, y, -22.7, 0.9, 0.2), crateStack(-11.8, y, -22.7, 0.2, 2));
        swap(() => b.sideboard(-11, y, -14.55, Math.PI), [cabinet(-11, y, -14.72, Math.PI)]);
        lantern(-20.2, y + 0.825, -19, 0.5); // 长桌西端提灯（避开桌上烛台/书堆）
        b.chandelier(-17.4, y + 4.05, -19);
        for (const px of [-21, -17.4, -13.8]) {
          b.cyl(0.02, 0.02, 1.1, cm.darkMetal, px, y + 4.45, -16.6, { seg: 6 });
          b.cyl(0.2, 0.16, 0.28, m.iron, px, y + 3.78, -16.6, { seg: 10 });
        }
        break;
      }
      case 'prep': {
        b.table(-27, y, -10.5, 3.4, 1.2, 0.1);
        b.bookshelf(-33.57, y, -11.5, Math.PI / 2, 3.0);
        swap(() => { b.crate(-22.2, y, -13, 0.9, 0.3); b.crate(-22.2, y + 0.9, -13, 0.75, -0.2); },
          crateStack(-22.2, y, -13, 0.3, 3));
        b.barrel(-31.5, y, -7.9); b.barrel(-30.5, y, -7.8);
        swap(() => b.sideboard(-24.5, y, -7.55, 0), [cabinet(-24.5, y, -7.72, 0)]);
        b.candle(-33.6, y + 2.7, -9); b.candle(-20.4, y + 2.7, -12);
        break;
      }
      case 'guard': {
        for (const bz of [-5.8, -3.4, -1.0]) b.bed(-32.55, y, bz, Math.PI / 2, 0.92);
        weaponRack(-20.55, y, -5.5, -Math.PI / 2, 2.6);
        b.table(-27, y, -3.5, 2.6, 1.2, 0);
        swap(() => b.chair(-27, y, -2.4, Math.PI), [armchair(-27, y, -2.35, Math.PI)]);
        b.chair(-28.2, y, -3.5, Math.PI / 2);
        b.armor(-21.6, y, -6.3, -Math.PI / 2);
        b.shield(-27, y + 2.9, -6.82, 0);
        b.candle(-33.6, y + 2.7, -3.5);
        break;
      }
      case 'armory': {
        weaponRack(-29.5, y, 0.55, 0, 4.4);
        weaponRack(-33.45, y, 3.6, Math.PI / 2, 3.4);
        weaponRack(-14, y, 15.45, Math.PI, 4.2);
        b.table(-27, y, 3.8, 2.8, 1.3, 0.08);
        b.armor(-23.5, y, 14.6, Math.PI); b.armor(-20.8, y, 14.6, Math.PI);
        b.armor(-33, y, 6.4, Math.PI / 2);
        swap(() => { b.crate(-21.5, y, 1.2, 0.95, 0.15); b.crate(-21.5, y + 0.95, 1.2, 0.8, -0.1); },
          crateStack(-21.5, y, 1.2, 0.15, 3));
        b.barrel(-10.2, y, 14.8); b.barrel(-11.2, y, 14.6);
        b.shield(-27, y + 3.0, -0.18 + 0.36, 0);
        b.banner(-17, y + 3.4, 15.72, Math.PI, 0.05);
        b.candle(-33.6, y + 2.7, 3.6); b.candle(-8.4, y + 2.7, 9.5);
        break;
      }
      case 'courtyard': {
        const sx = cx < 0 ? -1 : 1;
        if (r.floor === 0) {
          if (sx < 0) {
            // 西庭院：枯树 + 古井
            const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.42, 4.6, 8), m.darkWood);
            trunk.position.set(cx, 2.3, -4); trunk.rotation.z = 0.07; trunk.castShadow = true;
            b.group.add(trunk);
            for (let i = 0; i < 9; i++) { // 枯枝更密更扭曲，带二级分叉
              const a = i * 0.78 + (i % 3) * 0.31;
              const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.09, 2.9, 6), m.darkWood);
              branch.position.set(cx + Math.cos(a) * 1.15, 4.8 + (i % 4) * 0.42, -4 + Math.sin(a) * 1.15);
              branch.rotation.z = Math.cos(a) * (0.85 + (i % 3) * 0.22);
              branch.rotation.x = -Math.sin(a) * (0.85 + (i % 2) * 0.3);
              b.group.add(branch);
              const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.035, 1.5, 5), m.darkWood);
              twig.position.set(cx + Math.cos(a) * 2.0, 5.7 + (i % 3) * 0.5, -4 + Math.sin(a) * 2.0);
              twig.rotation.z = Math.cos(a + 0.6) * 1.25;
              twig.rotation.x = -Math.sin(a + 0.6) * 1.25;
              b.group.add(twig);
            }
            b.rubble(cx + 1.6, 0, -2.6, 37, 0.9); // 树下碎石枯枝堆
            b.stainDecal(cx, 0, -4, 4.2, 1.9);
            b.colliders.push({ minX: cx - 0.45, maxX: cx + 0.45, minZ: -4.45, maxZ: -3.55, minY: 0, maxY: 4.6, blocksSight: true });
            b.cyl(1.05, 1.15, 0.95, repeatMat(m.stone, 3, 0.5), cx, 0.48, 1.8, { collide: true, seg: 14 });
            b.cyl(0.88, 0.88, 0.1, cm.water, cx, 0.82, 1.8, { seg: 14 });
            b.registerStandable(cx, 1.8, 1.0, 1.0, 0, 0.95);
          } else {
            // 东庭院：干涸开裂喷泉（无水，池底污渍瓦砾）+ 雕像
            b.cyl(2.0, 2.2, 0.75, repeatMat(m.stone, 4, 0.4), cx, 0.38, -4, { collide: true, seg: 18 });
            b.cyl(1.78, 1.78, 0.1, cm.earth, cx, 0.66, -4, { seg: 18 }); // 干裂池底
            b.stainDecal(cx, 0.72, -4, 3.4, 0.7);
            b.rubble(cx + 1.1, 0.7, -3.1, 41, 0.8);
            b.rubble(cx - 2.9, 0, -6.2, 43, 1.05);
            b.registerStandable(cx, -4, 1.9, 1.9, 0, 0.75);
            swap(() => b.statue(cx, 0.75, -4, Math.PI), [statueScan(cx, 0.75, -4, Math.PI, 1.65)]);
          }
          b.bench(cx - 3.4, 0, 3.8, 0); b.bench(cx + 3.4, 0, 3.8, 0);
          swap(() => b.crate(cx + sx * 4.6, 0, -12.6, 0.9, 0.2),
            crateStack(cx + sx * 4.6, 0, -12.6, 0.2, 2));
          b.barrel(cx - sx * 4.7, 0, -12.4);
          b.rubble(cx + 2.6, 0, -9.5, idx * 3 + 1, 1.1);
          b.vinePatch(cx - sx * 5.8, 1.8, -8, sx < 0 ? Math.PI / 2 : -Math.PI / 2, 2.6, 4.0);
          b.vinePatch(cx + sx * 5.8, 1.8, 0, sx < 0 ? -Math.PI / 2 : Math.PI / 2, 2.4, 3.6);
          b.vinePatch(cx - sx * 5.8, 2.1, 3.4, sx < 0 ? Math.PI / 2 : -Math.PI / 2, 2.0, 3.4);
          b.stainDecal(cx - sx * 3.2, 0, -11.5, 3.6, sx * 1.3);
          b.cobweb(cx - sx * 5.6, 4.6, -13.6, sx < 0 ? Math.PI / 4 : -Math.PI / 4, 2.1);
        }
        break;
      }
      case 'banquet': {
        longTable(0, y, -8, 9.5, Math.PI / 2, 7);
        b.fireplace(-6.3, y, -23.38, 0);
        b.sideboard(6.3, y, -23.42, 0);
        b.armor(-7, y, -2.3, Math.PI / 4); b.armor(7, y, -2.3, -Math.PI / 4);
        b.grandClock(7.38, y, -12.5, -Math.PI / 2);
        b.piano(-5.9, y, -4.4, 0.5);
        b.rug(0, y, -8, 5.5, 12);
        b.banner(-7.78, y + 3.6, -11, Math.PI / 2, 0.09);
        b.banner(7.78, y + 3.6, -11, -Math.PI / 2, -0.04);
        b.banner(-7.78, y + 3.6, -5, Math.PI / 2, -0.06);
        b.banner(7.78, y + 3.6, -5, -Math.PI / 2, 0.06);
        b.chandelier(0, y + 4.05, -11.5);
        b.chandelier(0, y + 4.05, -4.5);
        tallPillar(-5.6, y, -8); tallPillar(5.6, y, -8);
        // 宴会厅北段两侧哥特柜成对（边柜作碰撞对照，柜深 0.86 落在边柜足迹内，
        // 两侧通道各剩约 2.5m；北墙边柜上有钥匙不换）
        swap(() => b.sideboard(-7.15, y, -17.5, Math.PI / 2), [cabinet(-7.3, y, -17.5, Math.PI / 2)]);
        swap(() => b.sideboard(7.15, y, -17.5, -Math.PI / 2), [cabinet(7.3, y, -17.5, -Math.PI / 2)]);
        candleholders(0, y + 0.825, -12.15, Math.PI / 2);
        candleholders(0, y + 0.825, -3.85, Math.PI / 2);
        break;
      }
      case 'mainhall': {
        tallPillar(-5.6, y, 2.5); tallPillar(5.6, y, 2.5);
        b.armor(-7, y, 5, Math.PI / 2); b.armor(7, y, 5, -Math.PI / 2);
        swap(() => b.statue(-5.6, y, -0.2, Math.PI / 2), [statueScan(-6.15, y, -0.35, Math.PI / 2)]);
        // 两侧长椅换成对扶手椅朝向厅心（真实大厅靠墙座椅组，碰撞沿用长椅）
        swap(() => b.bench(-6.8, y, 2.5, Math.PI / 2),
          [armchair(-6.75, y, 1.75, Math.PI / 2 - 0.18), armchair(-6.75, y, 3.3, Math.PI / 2 + 0.15)]);
        swap(() => b.bench(6.8, y, 2.5, -Math.PI / 2),
          [armchair(6.75, y, 1.75, -Math.PI / 2 + 0.15), armchair(6.75, y, 3.3, -Math.PI / 2 - 0.18)]);
        // 东侧补一尊石像鬼与西侧对称（程序雕像作碰撞对照）
        swap(() => b.statue(5.6, y, -0.2, -Math.PI / 2), [statueScan(6.15, y, -0.35, -Math.PI / 2)]);
        b.rug(0, y, 2.5, 4.6, 6.4);
        b.banner(-7.78, y + 3.6, 0.2, Math.PI / 2, 0.05);
        b.banner(7.78, y + 3.6, 0.2, -Math.PI / 2, -0.05);
        b.chandelier(0, y + 4.05, 2.5);
        break;
      }
      case 'gatehall': {
        b.armor(-6.6, y, 14.7, Math.PI); b.armor(6.6, y, 14.7, Math.PI);
        b.table(-5.6, y, 9, 2.4, 1.15, 0.1);
        b.fireplace(7.4, y, 8.6, -Math.PI / 2);
        swap(() => b.crate(-6.8, y, 12.6, 0.95, 0.2), crateStack(-6.8, y, 12.6, 0.2, 2));
        b.barrel(-6.9, y, 7.2);
        // 正门内侧石像鬼成对迎客（出生第一眼透过门洞的纵深锚点，中央动线全空）
        swap(() => b.statue(-5.2, y, 14.8, 0), [statueScan(-5.2, y, 14.8, 0.12)]);
        swap(() => b.statue(5.2, y, 14.8, 0), [statueScan(5.2, y, 14.8, -0.12)]);
        candleholders(-5.6, y + 0.825, 9, 0.1);
        lantern(-4.85, y + 0.825, 9.35, 0.7);
        // 壁炉前扶手椅对（斜对炉火，长椅作碰撞对照）
        swap(() => b.bench(6.55, y, 8.6, -Math.PI / 2),
          [armchair(6.35, y, 7.55, Math.PI / 2 - 0.55), armchair(6.35, y, 9.65, Math.PI / 2 + 0.55)]);
        b.rug(0, y, 11, 4.4, 8.5);
        b.banner(-7.78, y + 3.6, 11, Math.PI / 2, -0.04);
        b.banner(7.78, y + 3.6, 12.5, -Math.PI / 2, 0.04);
        b.chandelier(0, y + 4.05, 11);
        b.shield(0, y + 4.3, 15.68, Math.PI);
        break;
      }
      case 'chapel': {
        b.altar(17.4, y, -22.7);
        for (const pz of [-19.2, -16.6]) for (const px of [13.2, 21.6]) {
          b.bench(px, y, pz, Math.PI);
        }
        swap(() => b.statue(10.2, y, -22.4, 0.4), [statueScan(10.35, y, -22.55, 0.4)]);
        swap(() => b.statue(24.6, y, -22.4, -0.4), [statueScan(24.45, y, -22.55, -0.4)]);
        archWindow(12, y + 3.1, -23.7, 0, 1.7, 4.4);
        archWindow(17.4, y + 3.1, -23.7, 0, 1.9, 4.6);
        archWindow(22.8, y + 3.1, -23.7, 0, 1.7, 4.4);
        b.rug(17.4, y, -18, 2.2, 8.5);
        b.table(20.8, y, -15.2, 1.8, 0.95, -0.08);
        b.candle(16.5, y + 1.19, -22.7, false); b.candle(18.3, y + 1.19, -22.7, false);
        candleholders(17.4, y + 1.15, -22.38, 0);
        b.chandelier(17.4, y + 4.05, -18);
        break;
      }
      case 'prayer': {
        b.altar(27, y, -12.9);
        b.bench(24.5, y, -10, Math.PI); b.bench(29.5, y, -10, Math.PI);
        b.portrait(33.78, y + 2.9, -10.5, -Math.PI / 2, idx, 1.2, 1.7);
        b.candle(26.1, y + 1.19, -12.9, false); b.candle(27.9, y + 1.19, -12.9, false);
        b.bookshelf(21.32, y, -13.58, 0, 2.2);
        break;
      }
      case 'servantstore': {
        swap(() => { b.crate(23, y, -5.8, 0.95, 0.2); b.crate(23, y + 0.95, -5.8, 0.8, -0.15); },
          crateStack(23, y, -5.8, 0.2, 3));
        swap(() => b.crate(31, y, -1.2, 0.9, -0.3), crateStack(31, y, -1.2, -0.3, 2));
        b.barrel(32.6, y, -5.9); b.barrel(31.5, y, -6.1);
        swap(() => b.bookshelf(33.57, y, -3.5, -Math.PI / 2, 3.2),
          [cabinet(33.32, y, -3.5, -Math.PI / 2)]);
        b.dustSheet(26.5, y, -3.2, 0.4, 2.0, 1.1, 1.0);
        b.candle(20.4, y + 2.7, -1.5);
        break;
      }
      case 'stable': {
        // 马厩隔栏（东墙一排，z<7.4 避东南塔梯）+ 草料 + 水槽
        for (let i = 0; i < 2; i++) {
          const sz2 = 1.8 + i * 3.1;
          b.box(3.45, 1.35, 0.14, m.darkWood, 32.02, y + 0.68, sz2 - 1.55, { collide: true });
          hayBale(32.6, y, sz2 + 0.6, 0.15);
          b.box(1.7, 0.42, 0.55, m.darkWood, 30.6, y + 0.21, sz2 - 1.1, { collide: true });
        }
        hayBale(23.5, y, 13.8, 0.3); hayBale(25, y, 14.4, -0.2); hayBale(24.2, y + 0.62, 14.1, 0.5);
        b.table(14.5, y, 13.6, 2.2, 1.1, -0.06);
        b.barrel(10, y, 8.2); b.barrel(11.1, y, 8);
        swap(() => b.crate(24, y, 1.1, 0.9, 0.25), crateStack(24, y, 1.1, 0.25, 2));
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.07, 7, 18), m.darkWood);
        wheel.position.set(20.45, y + 0.88, 12.5);
        wheel.rotation.y = Math.PI / 2;
        wheel.rotation.z = 0.12;
        b.group.add(wheel);
        b.candle(20.4, y + 2.7, 5); b.candle(8.4, y + 2.7, 9.5);
        break;
      }
      case 'master': case 'mistress': {
        const sx = cx < 0 ? -1 : 1;
        swap(() => b.bed(cx - sx * 4.5, y, -22.28, 0, 1.12),
          [gothicBed(cx - sx * 4.5, y, -22.75, 0)]);
        b.fireplace(sx < 0 ? -26.18 : 26.18, y, -19, sx < 0 ? Math.PI / 2 : -Math.PI / 2);
        swap(() => b.sideboard(cx + sx * 3.4, y, -14.55, Math.PI), // 避开南墙门洞（原位正堵门）
          [cabinet(cx + sx * 3.4, y, -14.72, Math.PI)]);
        swap(() => b.sofa(cx, y, -18.6, Math.PI),
          [armchair(cx - 0.68, y, -18.6, Math.PI + 0.14), armchair(cx + 0.68, y, -18.6, Math.PI - 0.14)]);
        candleholders(cx, y + 0.825, -16.8, 0.06);
        b.table(cx - sx * 0.2, y, -16.8, 2.2, 1.1, 0.06);
        b.rug(cx, y, -19.5, 6.5, 5.5);
        b.portrait(cx - sx * 4.5, y + 3.3, -23.78, 0, idx, 1.5, 2.0);
        b.portrait(sx < 0 ? -8.22 : 8.22, y + 3.0, -19, sx < 0 ? Math.PI / 2 : -Math.PI / 2, idx + 1, 1.2, 1.7);
        b.chandelier(cx, y + 4.05, -19);
        swap(() => b.crate(cx + sx * 7.6, y, -22.8, 0.85, 0.2),
          crateStack(cx + sx * 7.6, y, -22.8, 0.2, 2));
        break;
      }
      case 'bath': {
        b.bathtub(-27.5, y, -11, 0.12);
        b.barrel(-31.8, y, -13); b.barrel(-30.7, y, -13.2);
        swap(() => b.sideboard(-33.45, y, -11, Math.PI / 2), [cabinet(-33.3, y, -11, Math.PI / 2)]);
        b.dustSheet(-31.5, y, -8.2, 0.9, 1.8, 0.7, 1.5);
        const mirror = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.7), cm.glass);
        mirror.position.set(-21.5, y + 2.5, -13.8);
        b.group.add(mirror);
        b.box(1.24, 1.84, 0.07, m.brass, -21.5, y + 2.5, -13.85);
        b.candle(-33.6, y + 2.7, -10.5);
        break;
      }
      case 'galleryroom': {
        for (const [pz, pi] of [[-5.9, 0], [-3.5, 1], [-1.1, 2]] as const) {
          b.portrait(-33.78, y + 3.0, pz, Math.PI / 2, pi + idx, 1.45, 2.1, pi === 1 ? 0.13 : pi === 2 ? -0.07 : 0.04);
        }
        swap(() => b.statue(-24.5, y, -5.6, Math.PI / 2), // 避开隔墙门洞 x=-27
          [statueScan(-24.5, y, -5.6, Math.PI / 2)]);
        swap(() => b.statue(-24.5, y, -1.4, Math.PI / 2),
          [statueScan(-24.5, y, -1.4, Math.PI / 2)]);
        swap(() => b.bench(-29.5, y, -3.5, Math.PI / 2),
          [armchair(-29.5, y, -4.25, Math.PI / 2 - 0.12), armchair(-29.5, y, -2.75, Math.PI / 2 + 0.12)]);
        b.banner(-20.22, y + 3.6, -6, -Math.PI / 2, 0.05);
        b.banner(-20.22, y + 3.6, -1, -Math.PI / 2, -0.05);
        b.chandelier(-27, y + 4.05, -3.5);
        break;
      }
      case 'guest': {
        const sx = cx < 0 ? -1 : 1;
        swap(() => b.bed(sx < 0 ? -32.38 : 17.2, y, sx < 0 ? 3.2 : 13.9, sx < 0 ? Math.PI / 2 : Math.PI, 1.05),
          [gothicBed(sx < 0 ? -32.8 : 17.2, y, sx < 0 ? 3.2 : 14.7, sx < 0 ? Math.PI / 2 : Math.PI)]);
        swap(() => b.sideboard(sx < 0 ? -24 : 12.5, y, sx < 0 ? 0.55 : 15.45, sx < 0 ? 0 : Math.PI),
          [cabinet(sx < 0 ? -24 : 12.5, y, sx < 0 ? 0.72 : 15.28, sx < 0 ? 0 : Math.PI)]);
        swap(() => b.sofa(sx < 0 ? -16 : 16, y, 11.5, Math.PI),
          [armchair((sx < 0 ? -16 : 16) - 0.68, y, 11.5, Math.PI + 0.14),
           armchair((sx < 0 ? -16 : 16) + 0.68, y, 11.5, Math.PI - 0.14)]);
        b.table(sx < 0 ? -16 : 15.2, y, 13.2, 2.2, 1.1, -0.05);
        b.bookshelf(sx < 0 ? -9.55 : 24.5, y, 15.53, Math.PI, 2.6);
        b.rug(sx < 0 ? -16 : 16, y, 12, 5.5, 4.5);
        b.portrait(sx < 0 ? -24 : 27, y + 3.1, sx < 0 ? -0.22 : 5.78, sx < 0 ? 0 : Math.PI, idx, 1.3, 1.8);
        b.candle(sx < 0 ? -20.4 : 20.4, y + 2.7, 0.5);
        break;
      }
      case 'council': {
        longTable(-1.2, y, -7, 8.5, Math.PI / 2, 6);
        b.fireplace(-6.3, y, -23.38, 0);
        b.bookshelf(6.3, y, -23.57, 0, 3.0);
        b.bookshelf(7.59, y, -19, -Math.PI / 2, 3.0);
        b.table(5.4, y, -1.6, 2.4, 1.15, Math.PI / 2);
        swap(() => b.chair(4.3, y, -1.6, Math.PI / 2), [armchair(4.25, y, -1.6, Math.PI / 2)]);
        candleholders(-1.2, y + 0.825, -10.75, Math.PI / 2);
        candleholders(-1.2, y + 0.825, -3.25, Math.PI / 2);
        b.banner(-7.78, y + 3.6, -8, Math.PI / 2, 0.04);
        b.banner(7.78, y + 3.6, -8, -Math.PI / 2, -0.04);
        b.portrait(-7.78, y + 3.2, -12, Math.PI / 2, idx + 2, 1.6, 2.1);
        b.chandelier(-1.2, y + 4.05, -7);
        b.rug(-1.2, y, -7, 5.5, 11);
        break;
      }
      case 'terracehall': {
        for (const bx of [-5, 0, 5]) b.bench(bx, y, 14.6, Math.PI);
        swap(() => b.statue(-6.8, y, 8, Math.PI / 2), [statueScan(-6.7, y, 8, Math.PI / 2)]);
        swap(() => b.statue(6.8, y, 8, -Math.PI / 2), [statueScan(6.7, y, 8, -Math.PI / 2)]);
        b.armor(-7, y, 3, Math.PI / 2); b.armor(7, y, 3, -Math.PI / 2);
        b.rug(0, y, 9, 6, 11);
        b.banner(-7.78, y + 3.6, 9, Math.PI / 2, 0.05);
        b.banner(7.78, y + 3.6, 9, -Math.PI / 2, -0.05);
        telescope(4.8, y, 13.2, 0.3);
        b.chandelier(0, y + 4.05, 8.5);
        break;
      }
      case 'collection': {
        displayCase(11.2, y, -19, Math.PI / 2, 4.6);
        displayCase(14.6, y, -19, Math.PI / 2, 4.6);
        displayCase(18, y, -19, Math.PI / 2, 4.6);
        b.sideboard(14, y, -23.42, 0);
        b.armor(9.2, y, -23, Math.PI / 4); b.armor(18.8, y, -15.2, -Math.PI * 0.75);
        b.shield(14, y + 3.2, -23.78, 0);
        swap(() => b.crate(9.4, y, -15.3, 0.85, 0.2), crateStack(9.4, y, -15.3, 0.2, 2));
        b.chandelier(14, y + 4.05, -19);
        break;
      }
      case 'library': {
        b.bookshelf(21.6, y, -23.57, 0, 2.8);
        b.bookshelf(24.6, y, -23.57, 0, 2.8);
        b.bookshelf(20.41, y, -21.6, Math.PI / 2, 3.2);
        b.bookshelf(33.57, y, -8.8, -Math.PI / 2, 3.4);
        b.bookshelf(33.57, y, -5.6, -Math.PI / 2, 2.8);
        b.bookshelf(23.6, y, -4.55, Math.PI, 2.8);
        b.bookshelf(30.2, y, -4.55, Math.PI, 2.8);
        b.table(24.2, y, -9.5, 3.2, 1.4, 0.04);
        b.table(29.6, y, -9.5, 3.2, 1.4, -0.04);
        swap(() => b.chair(24.2, y, -8.2, Math.PI), [armchair(24.2, y, -8.15, Math.PI)]);
        swap(() => b.chair(29.6, y, -10.8, 0), [armchair(29.6, y, -10.85, 0)]);
        lantern(28.55, y + 0.825, -9.5, -0.4);
        b.bookStack(25.1, y + 0.825, -9.4, 0.3);
        b.bookStack(28.8, y + 0.825, -9.7, -0.2);
        b.grandClock(20.6, y, -15.6, Math.PI / 2);
        b.chandelier(27, y + 4.05, -9.5);
        b.candle(24.2, y + 0.86, -9.95, false);
        break;
      }
      case 'choir': {
        for (const px of [24, 30]) b.bench(px, y, -1.6, Math.PI);
        b.altar(24, y, -3.1);
        for (let i = 0; i < 7; i++) {
          b.cyl(0.09, 0.11, 2.2 + Math.sin(i / 6 * Math.PI) * 1.3, m.brass,
            33.55, y + 1.6 + Math.sin(i / 6 * Math.PI) * 0.65, -3.4 + i * 0.42, { seg: 8 });
        }
        b.candle(23.1, y + 1.19, -3.1, false); b.candle(24.9, y + 1.19, -3.1, false);
        break;
      }
      case 'sewing': {
        b.table(27, y, 3.5, 3.4, 1.4, 0.05);
        mannequin(23.5, y, 2, 0.4); mannequin(30.5, y, 5, -0.6);
        swap(() => b.sideboard(27, y, 5.5, Math.PI), [cabinet(27, y, 5.32, Math.PI)]);
        for (let i = 0; i < 4; i++) {
          b.cyl(0.16, 0.16, 1.5, i % 2 ? b.crimson : m.clothWhite, 21.2, y + 0.75, 1.8 + i * 0.45, { seg: 9 });
        }
        swap(() => b.chair(27, y, 2.2, 0), [armchair(27, y, 2.15, 0)]);
        b.chair(28.4, y, 4.8, Math.PI);
        b.candle(33.6, y + 2.7, 3.5);
        break;
      }
      case 'specimen': {
        displayCase(-22.5, y, -19, Math.PI / 2, 5.2);
        displayCase(-17.4, y, -19, Math.PI / 2, 5.2);
        displayCase(-12.3, y, -19, Math.PI / 2, 5.2);
        b.table(-17.4, y, -15.6, 3.0, 1.25, 0);
        b.bookshelf(-9.45, y, -23.57, 0, 2.4);
        swap(() => b.crate(-25.4, y, -22.8, 0.9, 0.2), crateStack(-25.4, y, -22.8, 0.2, 2));
        b.chandelier(-17.4, y + 4.05, -19);
        break;
      }
      case 'servantattic': {
        for (const bz of [-12.2, -9.8, -7.4]) b.bed(-32.55, y, bz, Math.PI / 2, 0.88);
        b.table(-26.5, y, -10, 2.0, 1.05, 0.07);
        b.crate(-21.6, y, -13, 0.9, -0.2); b.barrel(-21.8, y, -7.2);
        b.dustSheet(-27.3, y, -12.9, 0.3, 1.9, 1.0, 0.95);
        b.candle(-33.6, y + 2.6, -10);
        break;
      }
      case 'secretcorr': {
        b.crate(-32.6, y, -5, 0.95, 0.15); b.crate(-32.6, y + 0.95, -5, 0.8, -0.1);
        b.barrel(-21.8, y, 1); b.barrel(-22.9, y, 1.2);
        b.portrait(-33.78, y + 3.0, -2, Math.PI / 2, idx, 1.3, 1.8, 0.16);
        b.portrait(-20.22, y + 3.0, -3.5, -Math.PI / 2, idx + 1, 1.3, 1.8, -0.12);
        b.leaningPlanks(-27, y, 1.55, 0, 3);
        b.armor(-30.5, y, -5.2, 0); // 避开北隔墙门洞 x=-27（原位正堵门）
        b.candle(-33.6, y + 2.6, -2); b.candle(-20.4, y + 2.6, -0.5);
        break;
      }
      case 'storage': case 'misc': {
        const sx = cx < 0 ? -1 : 1;
        const bx = sx < 0 ? -27 : 17;
        b.crate(bx - 4, y, 4.5, 1.0, 0.15); b.crate(bx - 4, y + 1.0, 4.5, 0.85, -0.1);
        b.crate(bx + 3.5, y, 12.5, 0.95, -0.25); b.crate(sx < 0 ? -25.8 : bx - 5.5, y, 13.5, 0.9, 0.3);
        b.barrel(bx + 5, y, 8.5); b.barrel(bx + 4, y, 8.3); b.barrel(sx < 0 ? -24.1 : bx - 6.3, y, sx < 0 ? 8.6 : 9.5);
        b.bookshelf(sx < 0 ? -24.9 : bx, y, 15.53, Math.PI, 3.4);
        b.dustSheet(bx + (sx < 0 ? 1.7 : 1), y, 10.5, 0.5, 2.1, 1.1, 1.05);
        b.candle(sx < 0 ? -33.6 : 20.4, y + 2.6, sx < 0 ? 4 : 5.2);
        break;
      }
      case 'observatory': {
        telescope(0, y, -11.5, 0);
        b.table(-5.2, y, -6.8, 2.6, 1.3, 0.35);
        swap(() => b.bookshelf(6.3, y, -23.57, 0, 3.0), [cabinet(6.3, y, -23.5, 0)]);
        b.fireplace(-6.3, y, -23.38, 0);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), m.stainedGlass);
        globe.position.set(5.2, y + 1.55, -6.5);
        b.group.add(globe);
        b.cyl(0.08, 0.3, 1.05, m.darkWood, 5.2, y + 0.53, -6.5, { collide: true, seg: 9 });
        swap(() => b.chair(-3.4, y, -8.6, 2.6), [armchair(-3.4, y, -8.6, 2.6)]);
        b.candle(-7.6, y + 2.7, -6.5); b.candle(7.6, y + 2.7, -6.5);
        break;
      }
      case 'clockroom': {
        gear(-3.4, y + 3.1, -3.72, 1.25, 0);
        gear(-0.6, y + 2.5, -3.72, 0.85, 0);
        gear(1.7, y + 3.3, -3.72, 1.05, 0);
        gear(4.4, y + 2.4, -3.72, 0.7, 0);
        gear(-7.72, y + 2.9, 0, 1.1, Math.PI / 2);
        gear(7.72, y + 2.9, 0, 1.1, Math.PI / 2);
        b.box(3.4, 0.22, 0.5, m.darkWood, -3.4, y + 0.85, -3.5, { collide: true });
        b.cyl(0.05, 0.05, 2.6, m.brass, -3.4, y + 2.2, -3.35, { seg: 7 });
        b.cyl(0.34, 0.34, 0.09, m.brass, -3.4, y + 0.95, -3.35, { seg: 14 });
        for (const wx of [-5.8, 5.8]) {
          b.cyl(0.02, 0.02, 3.4, cm.darkMetal, wx, y + 3.2, -3.4, { seg: 5 });
          b.cyl(0.17, 0.2, 0.85, m.iron, wx, y + 1.15, -3.4, { seg: 10, collide: true });
        }
        b.grandClock(7.38, y, 2.8, -Math.PI / 2);
        b.table(-5.4, y, 2.2, 2.3, 1.15, -0.08);
        swap(() => b.crate(5.6, y, 3.1, 0.85, 0.2), crateStack(5.6, y, 3.1, 0.2, 2));
        b.candle(-7.6, y + 2.7, 2.5); b.candle(7.6, y + 2.7, -2.5);
        break;
      }
      case 'dressing': {
        for (const rx of [27.5, 31]) { // 衣架避开北墙门洞 x=24（原 23.5 正堵门）
          b.box(2.6, 0.08, 0.08, m.darkWood, rx, y + 1.85, -13.3);
          b.box(0.09, 1.85, 0.09, m.darkWood, rx - 1.25, y + 0.93, -13.3);
          b.box(0.09, 1.85, 0.09, m.darkWood, rx + 1.25, y + 0.93, -13.3);
          for (let i = 0; i < 4; i++) {
            b.box(0.42, 1.25, 0.1, i % 2 ? b.crimson : m.clothWhite,
              rx - 0.85 + i * 0.57, y + 1.18, -13.3);
          }
          b.colliders.push({
            minX: rx - 1.35, maxX: rx + 1.35, minZ: -13.55, maxZ: -13.05,
            minY: y, maxY: y + 1.9, blocksSight: true,
          });
        }
        mannequin(27, y, -9.5, 0.3);
        swap(() => b.sideboard(24, y, -7.55, Math.PI), [cabinet(24, y, -7.72, Math.PI)]);
        swap(() => b.crate(32.4, y, -8.2, 0.85, 0.2), crateStack(32.4, y, -8.2, 0.2, 2));
        const mirror = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.0), cm.glass);
        mirror.position.set(33.78, y + 1.9, -10.5);
        mirror.rotation.y = -Math.PI / 2;
        b.group.add(mirror);
        break;
      }
      case 'alchemy': {
        // 东墙炼金台避开藏钥匙⑩衣柜（原位与衣柜重叠、挡柜门前站位）
        b.table(33.15, y, -1.3, 2.2, 1.15, Math.PI / 2);
        b.bottles(33.15, y + 0.825, -1.85, 6);
        b.bottles(33.15, y + 0.825, -0.7, 5);
        b.table(24, y, -6.22, 3.2, 1.1, 0);
        b.bottles(23.2, y + 0.825, -6.22, 6);
        b.bookshelf(20.41, y, -5.5, Math.PI / 2, 2.6);
        const cauldron = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 10, 0, Math.PI * 2, 0.9, 1.9),
          cm.darkMetal);
        cauldron.position.set(27.5, y + 0.78, -3.2);
        cauldron.castShadow = true;
        b.group.add(cauldron);
        b.cyl(0.5, 0.5, 0.08, cm.glowAmber, 27.5, y + 1.02, -3.2, { seg: 14 });
        b.colliders.push({ minX: 26.85, maxX: 28.15, minZ: -3.85, maxZ: -2.55, minY: y, maxY: y + 1.15, blocksSight: false });
        b.candle(27.5, y + 1.25, -3.2, false);
        swap(() => b.crate(31.8, y, -6.2, 0.85, 0.2), crateStack(31.8, y, -6.2, 0.2, 2));
        b.barrel(21.6, y, -1.2);
        break;
      }
      case 'doll': {
        b.bed(24.5, y, 6.1, Math.PI, 0.72);
        b.bed(30.5, y, 6.1, Math.PI, 0.72);
        b.table(27, y, 2.8, 2.6, 1.3, 0.06);
        b.bookshelf(33.57, y, 2.2, -Math.PI / 2, 3.6);
        doll(26.2, y + 0.825, 2.6, 0.4, b.crimson);
        doll(27.8, y + 0.825, 3.0, -0.7, m.clothWhite);
        doll(24.5, y + 0.62, 5.6, 0.2, b.crimson);
        doll(32.9, y + 1.2, 1.2, -Math.PI / 2, m.clothWhite);
        doll(32.9, y + 1.2, 3.2, -Math.PI / 2, b.crimson);
        const horse = new THREE.Group();
        horse.position.set(22.6, y, 4.6);
        horse.rotation.y = 0.7;
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.42, 0.34), m.darkWood);
        body.position.y = 0.78;
        horse.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.26), m.darkWood);
        head.position.set(0.62, 1.05, 0);
        head.rotation.z = -0.5;
        horse.add(head);
        for (const [lx, lz] of [[-0.42, 0.12], [-0.42, -0.12], [0.42, 0.12], [0.42, -0.12]] as const) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.62, 0.09), m.darkWood);
          leg.position.set(lx, 0.36, lz);
          horse.add(leg);
        }
        for (const lz of [0.24, -0.24]) {
          const rocker = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.045, 6, 14, Math.PI * 0.7), m.darkWood);
          rocker.position.set(0, 0.28, lz);
          rocker.rotation.z = Math.PI * 1.15;
          horse.add(rocker);
        }
        b.group.add(horse);
        b.colliders.push({ minX: 21.9, maxX: 23.3, minZ: 3.9, maxZ: 5.3, minY: y, maxY: y + 1.25, blocksSight: false });
        swap(() => b.crate(21.4, y, 0.9, 0.8, 0.3), crateStack(21.4, y, 0.9, 0.3, 2));
        b.candle(20.4, y + 2.6, 1);
        break;
      }
      default:
        break;
    }
  };
  ROOMS.forEach((r, i) => furnish(r, i));

  // ---------- 10 把钥匙（构图编号位置，平躺家具面） ----------
  const keys: KeyItem[] = [
    b.key(0, -19.2, 0.825, -19, 0, 0.5, '1F 厨房与酒窖长桌'),
    b.key(1, -27, 0.825, 3.8, 0, -0.4, '1F 武器库长桌'),
    b.key(2, 6.3, 0.99, -23.42, 0, 0.8, '1F 领主宴会大厅边柜'),
    b.key(3, 5.4, F + 0.825, -1.6, 1, 0.3, '2F 城堡议事大厅书桌'),
    b.key(4, 23.6, F + 0.825, -9.5, 1, -0.6, '2F 城堡大图书馆阅览桌'),
    b.key(5, 14, F + 0.99, -23.42, 1, 1.0, '2F 收藏室边柜'),
    b.key(6, -26.5, F * 2 + 0.825, -10, 2, 0.45, '3F 旧仆人阁楼小桌'),
    b.key(7, -5.2, F * 2 + 0.825, -6.8, 2, -0.35, '3F 天文观测台星图桌'),
    b.key(8, 27, F * 2 + 0.825, 2.8, 2, 0.65, '3F 玩偶玩具房小桌'),
    b.key(9, 33.15, F * 2 + 0.825, -3.5, 2, 1.1, '3F 炼金密室炼金台'),
  ];

  // ---------- 8 张纸条 ----------
  const notes: NoteItem[] = [
    b.note(0, -5.6, 0.825, 9, 0, 0.4, '守门人的留言',
      '正门的铁栅栏被十把锁锁着，钥匙被领主分开藏在城堡各处，每晚位置都不一样……我从栅栏底下钻出去过一次，又回来了。护城河对岸的雾里，有东西在数我的脚步。'),
    b.note(1, -26.3, 0.825, -3.5, 0, -0.3, '卫兵巡夜记录',
      '第三夜，西庭院的枯树下又有拖行的声音，从西北塔楼梯一层层往上。队长说是老城堡在“沉降”。可沉降不会在衣柜门前停下，站很久，呼吸声透过门缝。'),
    b.note(2, 20.8, 0.825, -15.2, 0, 0.2, '神父的祷告词',
      '我为女主人做了最后的弥撒。她下葬那天，钟塔的钟自己敲了十三下。之后每晚，圣堂的长椅上都会多一个湿脚印，从祭坛一路到东庭院。'),
    b.note(3, 14.5, 0.825, 13.6, 0, 0.7, '马夫的便签',
      '马都放走了，只剩空厩和草料。昨夜吊桥的锁链自己响了，像有人从护城河那边走过来，又在正门前停下。我把钥匙的事写在这里——谁读到，先想清楚还要不要上楼。'),
    b.note(4, -17.2, F + 0.825, -16.8, 1, 0.3, '领主的日记',
      '她开始在夜里数楼梯。一级一级，从一楼数到我们的卧房门口。我把十把钥匙分开藏好，锁死正门——不是为了防外面的人，是为了不让她出去。'),
    b.note(5, 29.6, F + 0.825, -9.5, 1, -0.5, '图书管理员的登记本',
      '书少得比登记快。不是仆人拿的——书架摆得整整齐齐，只是每晚都少一本，地上留着湿脚印，从图书馆一路到东北塔楼梯。'),
    b.note(6, -17.4, F * 2 + 0.825, -15.6, 2, 0.15, '标本收藏室标签',
      '最后一件标本没有标签。瓶子里的东西面朝墙放了七年，今早我发现它转过来了。钥匙藏在哪儿我已经记不清了，谁找到都行，别再来三楼。'),
    b.note(7, -5.4, F * 2 + 0.825, 2.2, 2, 0.55, '钟表匠的告别',
      '钟停在十一点五十九分，我修了三天，它只肯往前走一秒——就是她数到露台那一秒。若有人集齐十把钥匙，升起栅栏就跑，不要回头看钟楼。'),
  ];

  // ---------- 12 个衣柜（每层 4 个，图紫方块大致位置） ----------
  const wardrobes: Wardrobe[] = [];
  {
    const spots: [number, number, number, number][] = [
      // [floor, x, z, facingAngle] facing 向量 = (sin, cos)
      [0, -26.15, -15.0, Math.PI / 2], // 厨房西墙
      [0, -20.65, 5.2, Math.PI / 2], // 武器库东墙
      [0, 20.65, 1.2, Math.PI / 2], // 马厩西墙
      [0, 7.38, 13.8, -Math.PI / 2], // 正门大厅东墙
      [1, -9.2, -23.32, 0], // 领主主卧北墙
      [1, -33.32, 6.2, Math.PI / 2], // 贵宾套房一西墙
      [1, 33.32, -12.6, -Math.PI / 2], // 图书馆东墙
      [1, 25.9, 12, -Math.PI / 2], // 贵宾套房二塔墙
      [2, -26.15, -15.0, Math.PI / 2], // 标本收藏室西墙
      [2, 9.2, -23.32, 0], // 女主人卧室北墙
      [2, 22.5, -23.32, 0], // 女主人卧室北墙（原东墙位堵东北塔楼梯门洞，已移开）
      [2, 33.32, 6.4, -Math.PI / 2], // 玩偶玩具房东墙
      [1, 17.5, -23.32, 0], // 收藏室北墙（藏钥匙⑥；原东墙位正堵收藏室↔图书馆门洞）
      [2, 33.32, -3.5, -Math.PI / 2], // 炼金密室东墙（藏钥匙⑩）
    ];
    spots.forEach(([f, x, z, a], i) => {
      wardrobes.push(b.wardrobe(x, f * F, z, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), i));
    });
  }
  // ---------- 钥匙候选池（每局随机：engine 按种子每层抽 3/3/4，其中每层 1 把进随机衣柜） ----------
  // 桌面点 = 原 10 把位置 + 各房间新增小边桌；柜内点 = 全部 14 个衣柜。
  const keySpots: KeySpot[] = keys.map((k) => ({
    floor: k.floor, room: k.room, roomKey: k.room,
    x: k.pos.x, y: k.pos.y - 0.01, z: k.pos.z, ry: 0.5,
  }));
  {
    // 新增边桌候选：[floor, x, z, 房间名]；建图时避让已有碰撞体与门洞自动微移找位
    const extra: [number, number, number, string][] = [
      [0, -32, -12, '1F 备餐间边桌'], [0, -32, -5.5, '1F 卫兵营房边桌'],
      [0, 24, -22.5, '1F 圣堂边桌'], [0, 32, -12, '1F 祷告室边桌'],
      [0, 32, -5.5, '1F 仆人杂物间边桌'], [0, 32, 5.5, '1F 马厩边桌'],
      [1, -24, -22.5, '2F 领主主卧边桌'], [1, -32, -5.5, '2F 肖像画廊边桌'],
      [1, -32, 5.5, '2F 贵宾套房一边桌'], [1, 32, -2.5, '2F 礼拜堂楼座边桌'],
      [1, 32, 4.5, '2F 缝纫间边桌'], [1, 24, 14.5, '2F 贵宾套房二边桌'],
      [2, -24, -22.5, '3F 标本收藏室边桌'], [2, -32, -4, '3F 密室走廊边桌'],
      [2, -32, 5, '3F 储物阁楼边桌'], [2, -6.5, 2.5, '3F 钟塔机械室边桌'],
      [2, 24, -22.5, '3F 女主人卧室边桌'], [2, 32, -12, '3F 更衣阁楼边桌'],
      [2, 24, 14.5, '3F 杂物间边桌'],
    ];
    const offsets: [number, number][] = [[0, 0], [1.3, 0], [-1.3, 0], [0, 1.3], [0, -1.3],
      [2.6, 0], [-2.6, 0], [0, 2.6], [0, -2.6], [1.3, 1.3], [-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3]];
    for (const [f, x0, z0, room] of extra) {
      const y = f * F;
      let placed: [number, number] | null = null;
      for (const [ox, oz] of offsets) {
        const x = x0 + ox, z = z0 + oz;
        const hw = 0.55, hd = 0.42; // 边桌 0.95×0.65 + 余量
        const hitCollider = b.colliders.some((c) =>
          c.maxY > y + 0.1 && c.minY < y + 1.6
          && x + hw > c.minX && x - hw < c.maxX && z + hd > c.minZ && z - hd < c.maxZ);
        const nearDoor = doors.some((d) => d.floor === f && Math.hypot(d.x - x, d.z - z) < 1.9);
        if (!hitCollider && !nearDoor) { placed = [x, z]; break; }
      }
      if (!placed) continue; // 找不到空位宁缺毋滥（候选池仍充足）
      b.table(placed[0], y, placed[1], 0.95, 0.65, 0.12);
      keySpots.push({
        floor: f, room, roomKey: room,
        x: placed[0], y: y + 0.825, z: placed[1], ry: 0.45,
      });
    }
    const wardrobeRooms = [
      '1F 厨房与酒窖衣柜内', '1F 武器库衣柜内', '1F 马厩衣柜内', '1F 正门大厅衣柜内',
      '2F 领主主卧衣柜内', '2F 贵宾套房一衣柜内', '2F 大图书馆衣柜内', '2F 贵宾套房二衣柜内',
      '3F 标本收藏室衣柜内', '3F 女主人卧室衣柜内', '3F 女主人卧室衣柜内', '3F 玩偶玩具房衣柜内',
      '2F 收藏室衣柜内', '3F 炼金密室衣柜内',
    ];
    const wardrobeFloors = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 1, 2];
    wardrobes.forEach((w, i) => {
      keySpots.push({
        floor: wardrobeFloors[i], room: wardrobeRooms[i], roomKey: wardrobeRooms[i],
        x: w.front.x, y: w.front.y, z: w.front.z, ry: 0, wardrobeId: w.id,
      });
    });
  }

  // ---------- 房间门（绝大多数房间装门；大厅/庭院/连廊/露台/正门等开放空间不加） ----------
  const roomDoors: RoomDoor[] = [];
  {
    const openTypes = new Set(['courtyard', 'terrace', 'terracehall',
      'mainhall', 'gatehall']); // 仅庭院/露台/连廊/主门厅等开放空间不加门
    const typeAt = (floor: number, x: number, z: number): string => {
      for (const r of ROOMS) {
        if (r.floor !== floor) continue;
        for (const [x0, x1, z0, z1] of r.rects) {
          if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return r.type;
        }
      }
      return 'stairs'; // 楼梯间/墙外
    };
    let did = 0;
    for (const d of doors) {
      if (d.z === 16 && d.x === 0) continue; // 正门铁栅，不装木门
      const tA = typeAt(d.floor, d.x + d.nx * 1.3, d.z + d.nz * 1.3);
      const tB = typeAt(d.floor, d.x - d.nx * 1.3, d.z - d.nz * 1.3);
      if (openTypes.has(tA) || openTypes.has(tB)) continue;
      if (tA === 'stairs' && tB === 'stairs') continue;
      const rnd = ((did * 2654435761) >>> 0) / 4294967296;
      const initialAnim = rnd < 0.55 ? 0 : 0.45; // 默认关着或半开
      const swing = (did % 2 === 0 ? 1 : -1) as 1 | -1;
      roomDoors.push(b.roomDoor(did++, d.floor, d.x, d.floor * F, d.z, d.nx, d.nz, 1.8, swing, initialAnim));
    }
  }

  // ---------- 灰尘粒子 ----------
  const dustCount = 0; // Ma 12-27晚:浮尘彻底关掉
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 18;
    dustPos[i * 3 + 1] = 0.15 + Math.random() * 3.5;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * 18;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dc = document.createElement('canvas');
  dc.width = dc.height = 64;
  const dctx = dc.getContext('2d')!;
  const dg = dctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  dg.addColorStop(0, 'rgba(255,250,238,1)');
  dg.addColorStop(0.4, 'rgba(255,250,238,0.45)');
  dg.addColorStop(1, 'rgba(255,250,238,0)');
  dctx.fillStyle = dg;
  dctx.fillRect(0, 0, 64, 64);
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xcbbfa4, size: 0.02, map: new THREE.CanvasTexture(dc),
    transparent: true, opacity: 0.16,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  b.group.add(dust);

  // ---------- 房间清单（小地图 + 女鬼候选池；含楼梯/连廊/护城河/吊桥/外前庭） ----------
  interface CRoom extends MapRoom { type: string }
  const rooms: CRoom[] = [];
  for (const r of ROOMS) {
    for (const [x0, x1, z0, z1] of r.rects) {
      rooms.push({ name: r.name, type: r.type, floor: r.floor, x0, x1, z0, z1 });
    }
  }
  for (let f = 0; f < 3; f++) {
    for (const s of CN_STAIRS) {
      rooms.push({ name: s.name, type: 'stairs', floor: f, x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1 });
    }
    if (f > 0) {
      for (const c of CN.courtyards) {
        rooms.push({
          name: c.x0 < 0 ? '西观景连廊' : '东观景连廊', type: 'gallery', floor: f,
          x0: c.x0, x1: c.x1, z0: c.z0, z1: c.z1,
        });
      }
    }
  }
  rooms.push({ name: '护城河', type: 'moat', floor: 0, x0: -34, x1: 34, z0: 16, z1: 19.6 });
  rooms.push({ name: '吊桥', type: 'bridge', floor: 0, x0: -1.9, x1: 1.9, z0: 15.4, z1: 20.2 });
  rooms.push({ name: '城堡外前庭', type: 'forecourt', floor: 0, x0: -34, x1: 34, z0: 19.6, z1: 24 });

  // ---------- 航点图（房间/门口/连廊/庭院/五梯链/吊桥/外前庭/露台，全连通） ----------
  const waypoints: Waypoint[] = [];
  const nodeIndex = new Map<string, number>();
  const addNode = (x: number, y: number, z: number, floor: number): number => {
    const key = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`;
    const existing = nodeIndex.get(key);
    if (existing !== undefined) return existing;
    const idx = waypoints.length;
    waypoints.push({ x, y, z, floor });
    nodeIndex.set(key, idx);
    return idx;
  };
  const edges = new Map<number, number[]>();
  const link = (a: number, c: number) => {
    if (a === c) return;
    if (!edges.has(a)) edges.set(a, []);
    if (!edges.has(c)) edges.set(c, []);
    if (!edges.get(a)!.includes(c)) edges.get(a)!.push(c);
    if (!edges.get(c)!.includes(a)) edges.get(c)!.push(a);
  };
  const clearAt = (x: number, y: number, z: number, rad = 0.55): boolean => {
    for (const c of b.colliders) {
      if (c.tag === 'stairbody' || c.tag === 'rail' || c.tag === 'roomdoor') continue; // 房间门女鬼能推开，寻路不挡
      if (c.maxY <= y + 0.15 || c.minY >= y + 2.05) continue;
      if (x > c.minX - rad && x < c.maxX + rad && z > c.minZ - rad && z < c.maxZ + rad) return false;
    }
    return true;
  };
  for (let f = 0; f < 3; f++) {
    const y = f * F;
    // 房间节点：每块 rect 内找离中心最近的净空点（庭院/连廊另加环节点）
    for (const r of ROOMS.filter((rr) => rr.floor === f)) {
      if (r.type === 'courtyard') continue;
      for (const [x0, x1, z0, z1] of r.rects) {
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        let best: [number, number] | null = null;
        let bestD = Infinity;
        for (let gx = x0 + 1.1; gx <= x1 - 1.0; gx += 0.9) {
          for (let gz = z0 + 1.1; gz <= z1 - 1.0; gz += 0.9) {
            if (!clearAt(gx, y, gz)) continue;
            const dd = Math.hypot(gx - cx, gz - cz);
            if (dd < bestD) { bestD = dd; best = [gx, gz]; }
          }
        }
        if (best) addNode(best[0], y, best[1], f);
        // 大房间补四分点节点（宴会/议事/图书馆等，巡逻覆盖）
        if (x1 - x0 > 13 || z1 - z0 > 13) {
          for (const [qx, qz] of [[0.25, 0.3], [0.75, 0.3], [0.25, 0.72], [0.75, 0.72]] as const) {
            const gx = x0 + (x1 - x0) * qx, gz = z0 + (z1 - z0) * qz;
            if (clearAt(gx, y, gz, 0.45)) addNode(gx, y, gz, f);
          }
        }
      }
    }
    // 庭院地面（1F）/ 连廊环（2F/3F）节点
    for (const c of CN.courtyards) {
      const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2;
      if (f === 0) {
        for (const [gx, gz] of [
          [cx, cz - 6], [cx, cz], [cx, cz + 6],
          [c.x0 + 3.4, cz - 3], [c.x1 - 3.4, cz + 3],
        ] as const) if (clearAt(gx, y, gz, 0.45)) addNode(gx, y, gz, f);
      } else {
        const ring: [number, number][] = [
          [c.x0 + 1.2, c.z0 + 1.2], [cx, c.z0 + 1.2], [c.x1 - 1.2, c.z0 + 1.2],
          [c.x1 - 1.2, cz - 3], [c.x1 - 1.2, cz + 3],
          [c.x1 - 1.2, c.z1 - 1.2], [cx, c.z1 - 1.2], [c.x0 + 1.2, c.z1 - 1.2],
          [c.x0 + 1.2, cz + 3], [c.x0 + 1.2, cz - 3],
        ];
        let prev = -1;
        for (const [gx, gz] of ring) {
          const n = addNode(gx, y, gz, f);
          if (prev >= 0) link(prev, n);
          prev = n;
        }
        link(prev, addNode(ring[0][0], y, ring[0][1], f));
      }
    }
    // 门口节点（门洞中心 + 两侧）
    for (const d of doors.filter((dd) => dd.floor === f)) {
      const c = addNode(d.x, y, d.z, f);
      link(c, addNode(d.x + d.nx * 1.15, y, d.z + d.nz * 1.15, f));
      link(c, addNode(d.x - d.nx * 1.15, y, d.z - d.nz * 1.15, f));
    }
  }
  // 露台节点（3F）
  {
    const y = F * 2;
    for (const [gx, gz] of [[0, 6.5], [0, 10.5], [0, 14], [-4.5, 10.5], [4.5, 10.5]] as const) {
      addNode(gx, y, gz, 2);
    }
  }
  // 吊桥 + 外前庭节点（1F，女鬼追击可达；出生不在此）
  {
    const chain: [number, number][] = [
      [0, 13.5], [0, 15.2], [0, 17.8], [0, 20.4], [0, 22.6], [-6, 21.8], [6, 21.8],
    ];
    let prev = -1;
    for (const [gx, gz] of chain) {
      const n = addNode(gx, 0, gz, 0);
      if (prev >= 0 && Math.abs(gx) < 1) link(prev, n);
      if (Math.abs(gx) < 1) prev = n;
    }
    link(addNode(0, 0, 22.6, 0), addNode(-6, 0, 21.8, 0));
    link(addNode(0, 0, 22.6, 0), addNode(6, 0, 21.8, 0));
  }
  // 五座楼梯航点链：入口平台→A 跑→折返平台→B 跑→上层平台（两段）
  for (const s of CN_STAIRS) {
    const fl = stairFlights(s);
    const aVc = (fl.aV[0] + fl.aV[1]) / 2;
    const bVc = (fl.bV[0] + fl.bV[1]) / 2;
    const P = (u: number, v: number, y: number, floor: number) => {
      const [x, z] = stairWorld(s, u, v);
      return addNode(x, y, z, floor);
    };
    for (let seg = 0; seg < 2; seg++) {
      const y0 = seg * F;
      const chain = [
        P(0.85, aVc, y0, seg),
        P(2.6, aVc, y0 + 0.54, seg),
        P(3.95, aVc, y0 + 1.35, seg),
        P(5.3, aVc, y0 + 2.16, seg),
        P(7.4, aVc, y0 + 2.7, seg),
        P(7.4, s.width / 2, y0 + 2.7, seg),
        P(7.4, bVc, y0 + 2.7, seg),
        P(5.3, bVc, y0 + 3.24, seg),
        P(3.95, bVc, y0 + 4.05, seg),
        P(2.6, bVc, y0 + 4.86, seg),
        P(0.85, bVc, y0 + F, seg + 1),
        P(0.85, s.width / 2, y0 + F, seg + 1),
        P(0.85, aVc, y0 + F, seg + 1),
      ];
      for (let i = 0; i < chain.length - 1; i++) link(chain[i], chain[i + 1]);
      const doorNode = addNode(s.door.x, y0, s.door.z, seg);
      link(chain[0], doorNode);
      link(chain[chain.length - 1], addNode(s.door.x, y0 + F, s.door.z, seg + 1));
      // 入口平台中心节点（门洞两侧航点已由 doors 登记时生成则复用）
      link(chain[0], P(0.85, s.width / 2, y0, seg));
    }
  }
  // 同层自动连边：距离 ≤9.5 且通视（bodyBlock，禁止穿墙/穿家具边）；空间网格加速
  {
    const byFloor = [0, 1, 2].map((f) =>
      b.colliders.filter((c) => c.tag !== 'roomdoor' && c.maxY > f * F + 0.15 && c.minY < f * F + 2.05));
    const cell = 5;
    const grid = new Map<string, number[]>();
    waypoints.forEach((wp, i) => {
      const k = `${Math.floor(wp.x / cell)},${Math.floor(wp.z / cell)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(i);
    });
    for (let i = 0; i < waypoints.length; i++) {
      const a = waypoints[i];
      for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) {
        const bucket = grid.get(`${Math.floor(a.x / cell) + gx},${Math.floor(a.z / cell) + gz}`);
        if (!bucket) continue;
        for (const j of bucket) {
          if (j <= i) continue;
          const c = waypoints[j];
          if (Math.abs(a.y - c.y) > 0.1) continue;
          const d = Math.hypot(a.x - c.x, a.z - c.z);
          if (d > 9.5 || d < 0.01) continue;
          if (hasLineOfSight(byFloor[a.floor], a.x, a.y, a.z, c.x, c.y, c.z, { bodyBlock: true })) {
            link(i, j);
          }
        }
      }
    }
    // 连通修复：不同分量间优先通视对连边，直到全图连通
    const parent = waypoints.map((_, i) => i);
    const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
    for (const [a, list] of edges) for (const c of list) parent[find(a)] = find(c);
    for (let iter = 0; iter < 80; iter++) {
      const roots = new Set(waypoints.map((_, i) => find(i)));
      if (roots.size <= 1) break;
      let bestA = -1, bestC = -1, bestScore = Infinity;
      for (let i = 0; i < waypoints.length; i++) {
        for (let j = i + 1; j < waypoints.length; j++) {
          if (find(i) === find(j)) continue;
          const a = waypoints[i], c = waypoints[j];
          if (Math.abs(a.y - c.y) > 2.8) continue;
          if (Math.abs(a.y - c.y) > 0.1 && Math.hypot(a.x - c.x, a.z - c.z) < 1.5) continue;
          const d = Math.hypot(a.x - c.x, a.z - c.z) + Math.abs(a.y - c.y) * 2;
          const los = hasLineOfSight(b.colliders, a.x, a.y, a.z, c.x, c.y, c.z, { bodyBlock: true, ignoreRoomDoors: true });
          const score = los ? d : 1000 + d;
          if (score < bestScore) { bestScore = score; bestA = i; bestC = j; }
        }
      }
      if (bestA < 0) break;
      link(bestA, bestC);
      parent[find(bestA)] = find(bestC);
    }
  }

  // ---------- 女鬼随机出生候选池（城堡内一层，不进外前庭/吊桥/楼梯/家具/柜） ----------
  const ghostSpawns: GhostSpawnCandidate[] = [];
  {
    const playerSpawns = [0, -1.4, 1.4, -2.8].map((x) => ({ x, z: CN.spawn.z }));
    const fractions = [-0.32, -0.16, 0, 0.16, 0.32];
    for (const room of rooms) {
      if (['stairs', 'gallery', 'moat', 'bridge', 'forecourt', 'terrace'].includes(room.type)) continue;
      const y = room.floor * F;
      const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
      const w = room.x1 - room.x0, d = room.z1 - room.z0;
      const points: [number, number][] = [];
      if (room.type === 'courtyard') {
        if (room.floor > 0) continue; // 庭院上空不出生（连廊已排除）
        for (const gx of [-3.5, 0, 3.5]) for (const gz of [-9, -4, 1]) points.push([cx + gx, gz]);
      } else {
        for (const fx of fractions) for (const fz of fractions) {
          points.push([cx + fx * w, cz + fz * d]);
        }
      }
      for (const [x, z] of points) {
        if (x < room.x0 + 1.0 || x > room.x1 - 1.0 || z < room.z0 + 1.0 || z > room.z1 - 1.0) continue;
        if (!clearAt(x, y, z)) continue;
        let clear = true;
        for (const wd of wardrobes) {
          if (wd.floor !== room.floor) continue;
          if (Math.hypot(x - wd.pos.x, z - wd.pos.z) < 1.8
            || Math.hypot(x - wd.front.x, z - wd.front.z) < 1.8) { clear = false; break; }
        }
        if (!clear) continue;
        if (room.floor === 0) {
          for (const ps of playerSpawns) {
            if (Math.hypot(x - ps.x, z - ps.z) < 15) { clear = false; break; }
            if (hasLineOfSight(b.colliders, ps.x, 0, ps.z, x, y, z)) { clear = false; break; }
          }
          if (!clear) continue;
        }
        let nearest: Waypoint | null = null;
        let nearestD = Infinity;
        for (const wp of waypoints) {
          if (wp.floor !== room.floor || Math.abs(wp.y - y) > 0.1) continue;
          const dd = Math.hypot(x - wp.x, z - wp.z);
          if (dd < nearestD) { nearestD = dd; nearest = wp; }
        }
        if (!nearest || nearestD > 8) continue;
        if (!hasLineOfSight(b.colliders, x, y, z, nearest.x, nearest.y, nearest.z, { ignoreRoomDoors: true })) continue;
        ghostSpawns.push({ x, y, z, floor: room.floor, room: room.name });
      }
    }
  }

  // ---------- 穿模审计登记（合并前逐物件包围盒） ----------
  const auditMeshes: AuditMesh[] = [];
  {
    b.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    b.group.children.forEach((root, rootIdx) => {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        box.setFromObject(mesh);
        if (box.isEmpty() || !Number.isFinite(box.min.x)) return;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        auditMeshes.push({
          min: [box.min.x, box.min.y, box.min.z],
          max: [box.max.x, box.max.y, box.max.z],
          root: rootIdx,
          transparent: !!(mat as THREE.Material)?.transparent,
          name: mesh.name || root.name || '',
        });
      });
    });
  }

  // ---------- 静态几何合并（材质+楼层+11m 空间分格，防距离剔除误隐近墙） ----------
  {
    const excludedRoots = new Set<THREE.Object3D>([chains, dust]);
    for (const k of keys) excludedRoots.add(k.group);
    for (const n of notes) excludedRoots.add(n.group);
    for (const w of wardrobes) if (w.doorL.parent) excludedRoots.add(w.doorL.parent);
    for (const rd of roomDoors) excludedRoots.add(rd.pivot); // 门扇可动，不合并
    const flameMeshes = new Set<THREE.Object3D>(b.candles.map((c) => c.flame));
    const isExcluded = (o: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = o;
      while (cur) {
        // replaceable 程序家具不合并：合并进空间桶后最高档隐藏会整格消失
        if (excludedRoots.has(cur) || cur.name === 'portrait' || cur.userData.replaceable) return true;
        cur = cur.parent;
      }
      return false;
    };
    b.group.updateMatrixWorld(true);
    const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();
    const toRemove: THREE.Mesh[] = [];
    const tmpBox = new THREE.Box3();
    b.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || flameMeshes.has(mesh) || isExcluded(mesh)) return;
      if (Array.isArray(mesh.material)) return; // 多材质楼板/书架保留原样（数量少）
      tmpBox.setFromObject(mesh);
      if (tmpBox.isEmpty()) return;
      const centerY = (tmpBox.min.y + tmpBox.max.y) / 2;
      const band = Math.max(0, Math.min(3, Math.floor(centerY / F)));
      const mat = mesh.material as THREE.Material;
      const cellX = Math.floor(((tmpBox.min.x + tmpBox.max.x) / 2) / 11);
      const cellZ = Math.floor(((tmpBox.min.z + tmpBox.max.z) / 2) / 11);
      const key = `${mat.uuid}|${band}|${cellX}|${cellZ}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { mat, geos: [], cast: mesh.castShadow, receive: mesh.receiveShadow };
        buckets.set(key, bucket);
      }
      let geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      if (geo.index) geo = geo.toNonIndexed();
      bucket.geos.push(geo);
      toRemove.push(mesh);
    });
    for (const mesh of toRemove) mesh.parent?.remove(mesh);
    for (const bucket of buckets.values()) {
      if (bucket.geos.length === 0) continue;
      const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, bucket.mat);
      mesh.castShadow = bucket.cast;
      mesh.receiveShadow = bucket.receive;
      b.group.add(mesh);
    }
  }


  // ---------- 双出口：东西庭院暗门/水门 + 机关（厨窖暗阀/钟塔机关）+ 警报火盆灯 ----------
  const alarmMats: THREE.MeshStandardMaterial[] = [];
  const sideExits = [
    buildSideExit(b, 0, '西庭院水门暗道', -19.72, 0, -10, Math.PI / 2, m.darkWood),
    buildSideExit(b, 1, '东庭院水门暗道', 19.72, 0, -10, -Math.PI / 2, m.darkWood),
  ];
  const switchPoints = [
    buildSwitchPoint(b, 0, '厨窖暗阀机关', -25, 0, -23.72, 0),
    buildSwitchPoint(b, 1, '钟塔机械室机关', 7.72, F * 2, 0, -Math.PI / 2),
  ];
  for (let f = 0; f < 3; f++) {
    buildAlarmLamp(b, -14, f * F + 4.6, -13.7, 0, alarmMats);
    buildAlarmLamp(b, 14, f * F + 4.6, -13.7, 0, alarmMats);
    buildAlarmLamp(b, 0, f * F + 4.6, 5.7, Math.PI, alarmMats);
  }
  keys.sort((a, b2) => a.id - b2.id);
  notes.sort((a, b2) => a.id - b2.id);
  return {
    mapId: 'castle',
    group: b.group,
    colliders: b.colliders,
    candles: b.candles,
    keys,
    keySpots,
    notes,
    wardrobes,
    roomDoors,
    doorPos: new THREE.Vector3(0, 0, 15.1),
    sideExits, switchPoints, alarmMats,
    doorChains: chains,
    waypoints,
    ghostSpawns,
    rooms: rooms.map((r) => ({ name: r.name, floor: r.floor, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 })),
    auditMeshes,
    standables: b.standables,
    edges,
    dust,
    windowGlass: m.stainedGlass,
    doorways: doors,
  };
}
