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
 * 市立现代综合医院（废弃）——按 Ma 构图图重建。
 * 68×28m（x -34..34，z -14..14，北 z=-14），三层层高 4m，四角安全楼梯。
 * 平面骨架：北带房间 z-14..-9 / 北走廊 z-9..-7 / 中央区 z-7..7
 * （西房 x-34..-15、中央大厅 x-15..15、东房 x15..34，2F/3F 两侧条带房 x±(28..34)）
 * / 南走廊 z7..9 / 南带房间 z9..14；楼梯块四角 x±(28..34)、z 北-14..-7/南7..14。
 * 3F 中央采光天井开口 x-7..7 z-3.5..3.5 + 玻璃护栏（可翻跳下 2F 护士站旁）。
 */
export const HOSP = {
  halfW: 34, halfD: 14, floorH: 4,
  atrium: { x0: -7, x1: 7, z0: -3.5, z1: 3.5 },
  stairs: [
    { name: '西北安全楼梯', sx: -1, sz: -1, x0: -34, x1: -28, z0: -14, z1: -7 },
    { name: '东北安全楼梯', sx: 1, sz: -1, x0: 28, x1: 34, z0: -14, z1: -7 },
    { name: '西南安全楼梯', sx: -1, sz: 1, x0: -34, x1: -28, z0: 7, z1: 14 },
    { name: '东南安全楼梯', sx: 1, sz: 1, x0: 28, x1: 34, z0: 7, z1: 14 },
  ] as const,
};
const F = HOSP.floorH;

// 楼梯局部坐标：u = 自入口端（靠走廊侧）向远端 0..7；v = 自内墙向外墙 0..6。
// 入口平台 u0..1.4；A 跑（内侧 v0.3..2.6）u1.4..5.6 升 2m（10 级×0.2，踏面 0.42）；
// 远端折返平台 u5.6..7（+2m）；B 跑（外侧 v3.4..5.7）u5.6..1.4 再升 2m 到上层入口平台。
// 中间井道 v2.6..3.4。3F 梯井开口通天（A 跑上方不封盖，封盖底面距 A 跑顶仅1.68m 横切头顶，Ma真机截图）；到达平台边护栏防坠，B 跑开口到达。
const ST = { land: 1.4, runEnd: 5.6, tread: 0.42, riser: 0.2, steps: 10, aV: [0.3, 2.6], bV: [3.4, 5.7] } as const;

function stairLocal(x: number, z: number): { sx: number; sz: number; u: number; v: number } | null {
  const ax = Math.abs(x), az = Math.abs(z);
  if (ax < 28 || ax > 34 || az < 7 || az > 14) return null;
  const sx = Math.sign(x), sz = Math.sign(z);
  return { sx, sz, u: az - 7, v: ax - 28 };
}
function flightHeights(u: number, base: number, dir: 1 | -1): number[] {
  // dir=1：A 跑 u 增大升高；dir=-1：B 跑 u 减小升高（base 为远端平台高）
  const w = dir === 1 ? u - ST.land : ST.runEnd - u;
  const idx = Math.max(0, Math.min(ST.steps - 1, Math.floor(w / ST.tread)));
  return [base + (idx + 1) * ST.riser, base + (w / (ST.tread * ST.steps)) * 2];
}

/** 新医院地面候选：四角楼梯台阶/平台 + 3F 天井开口 + 各层楼板 + 家具顶面 */
export function hospitalGroundCandidates(
  x: number, z: number, standables: Standable[], includeFurniture = true,
): number[] {
  const out: number[] = [];
  const st = stairLocal(x, z);
  if (st) {
    const { u, v } = st;
    if (u <= ST.land) {
      out.push(0, F, F * 2); // 入口/到达平台三层叠合
    } else if (u >= ST.runEnd) {
      out.push(2, 6); // 远端折返平台（1F→2F / 2F→3F，上方梯井开口通天）
    } else if (v < 3.0) {
      // A 跑（含内侧墙边条带）：两段叠合（上方无封盖，翻护栏坠落落 A 跑）
      out.push(...flightHeights(u, 0, 1), ...flightHeights(u, F, 1));
    } else if (v > 3.0) {
      // B 跑（含外侧墙边条带）：两段叠合
      out.push(...flightHeights(u, 2, -1), ...flightHeights(u, 6, -1));
    } else {
      out.push(0); // 井道：坠到 1F
    }
  } else if (
    x > HOSP.atrium.x0 && x < HOSP.atrium.x1 && z > HOSP.atrium.z0 && z < HOSP.atrium.z1
  ) {
    out.push(0, F); // 天井开口：3F 无楼板，翻栏杆落 2F
  } else {
    out.push(0, F, F * 2);
  }
  if (includeFurniture) {
    for (const s of standables) {
      const dx = x - s.cx, dz = z - s.cz;
      if (dx * dx + dz * dz > 16) continue;
      const lx = dx * s.cos - dz * s.sin;
      const lz = dx * s.sin + dz * s.cos;
      if (Math.abs(lx) <= s.hw + 0.1 && Math.abs(lz) <= s.hd + 0.1) out.push(s.topY);
    }
  }
  return out;
}

// ---------- 现代医院本地材质 ----------
interface HospMats {
  white: THREE.MeshStandardMaterial; teal: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial; darkMetal: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial; screen: THREE.MeshStandardMaterial;
  screenGlow: THREE.MeshStandardMaterial; red: THREE.MeshStandardMaterial;
  blue: THREE.MeshStandardMaterial; amber: THREE.MeshStandardMaterial;
  carton: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial;
  stair: THREE.MeshStandardMaterial; stairTop: THREE.MeshStandardMaterial;
  soffit: THREE.MeshStandardMaterial; stairSide: THREE.MeshStandardMaterial;
}
function makeMats(b: Builder): HospMats {
  return {
    white: new THREE.MeshStandardMaterial({ color: 0xc9d2cd, roughness: 0.55, metalness: 0.08 }),
    teal: new THREE.MeshStandardMaterial({ color: 0x2e6b66, roughness: 0.6, metalness: 0.1 }),
    steel: b.mats.brass, // 医院主题下 brass=不锈钢
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x39423f, roughness: 0.5, metalness: 0.55 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x9fc4c2, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.32,
      side: THREE.DoubleSide,
    }),
    screen: new THREE.MeshStandardMaterial({
      color: 0x0d1a1c, roughness: 0.25, metalness: 0.3, emissive: 0x123a3a, emissiveIntensity: 0.55,
    }),
    screenGlow: new THREE.MeshStandardMaterial({
      color: 0xbfd9d2, roughness: 0.4, emissive: 0x7fb8a8, emissiveIntensity: 0.85,
    }),
    red: b.redCross,
    blue: new THREE.MeshStandardMaterial({ color: 0x2c5d8a, roughness: 0.6 }),
    amber: new THREE.MeshStandardMaterial({ color: 0xb07a2e, roughness: 0.65 }),
    carton: new THREE.MeshStandardMaterial({ color: 0x8a7a5e, roughness: 0.95 }),
    rubber: b.matteBlack,
    stair: new THREE.MeshStandardMaterial({ color: 0x3d4743, roughness: 0.95 }),
    stairTop: new THREE.MeshStandardMaterial({ color: 0x525f5a, roughness: 0.92 }),
    // 斜板底面/梯帮：做旧暗灰绿粗糙面（旧版 hm.white 亮白+低粗糙，手电一照整片
    // 过曝发白像穿模，Ma 2026-12-28 17:00 西南梯真机截图）
    soffit: new THREE.MeshStandardMaterial({ color: 0x10151a, roughness: 1, metalness: 0 }),
    stairSide: new THREE.MeshStandardMaterial({ color: 0x0b1412, roughness: 1, metalness: 0 }),
  };
}

// ---------- 高清导视/科室牌/叫号屏 Canvas 纹理（512×192） ----------
const signCache = new Map<string, THREE.MeshBasicMaterial>();
/** 切图后清导视牌缓存（材质/纹理已随地图 dispose，避免缓存持有旧资源） */
export function clearHospitalSignCache() { signCache.clear(); }
function signMat(text: string, sub: string, tone: 'teal' | 'dark' | 'red' | 'amber' = 'teal'): THREE.MeshBasicMaterial {
  const key = `${text}|${sub}|${tone}`;
  const hit = signCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 192;
  const g = c.getContext('2d')!;
  const bg = { teal: '#123c3a', dark: '#161e20', red: '#4a1714', amber: '#3d2c10' }[tone];
  const fg = { teal: '#d9f2e8', dark: '#cfe8de', red: '#ffd9d2', amber: '#ffe6bd' }[tone];
  g.fillStyle = bg; g.fillRect(0, 0, 512, 192);
  g.strokeStyle = 'rgba(220,245,235,0.55)'; g.lineWidth = 5; g.strokeRect(8, 8, 496, 176);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 64;
  g.font = `bold ${fs}px sans-serif`;
  while (g.measureText(text).width > 460 && fs > 30) { fs -= 4; g.font = `bold ${fs}px sans-serif`; }
  g.fillText(text, 256, sub ? 78 : 96);
  if (sub) {
    g.font = '34px sans-serif';
    g.fillStyle = 'rgba(215,240,230,0.78)';
    g.fillText(sub, 256, 142);
  }
  // 落灰破损：斜向灰膜 + 污渍（不遮字心）
  g.fillStyle = 'rgba(160,165,150,0.16)';
  g.beginPath(); g.moveTo(0, 192); g.lineTo(210, 192); g.lineTo(60, 0); g.lineTo(0, 0); g.closePath(); g.fill();
  for (let i = 0; i < 10; i++) {
    g.fillStyle = `rgba(18,24,20,${0.08 + ((i * 37) % 10) / 60})`;
    g.beginPath();
    g.ellipse((i * 173) % 512, (i * 97) % 192, 18 + (i % 4) * 14, 7 + (i % 3) * 6, 0.4, 0, 7);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8; // engine 统一开满，此处保底
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  signCache.set(key, mat);
  return mat;
}

// ---------- 房间表（与构图图一致；door 为门洞中心，sign 为门牌英文副题） ----------
interface RoomDef {
  name: string; type: string; floor: number;
  x0: number; x1: number; z0: number; z1: number;
  sign?: string;
}
const R = (name: string, type: string, x0: number, x1: number, z0: number, z1: number, sign = ''): RoomDef =>
  ({ name, type, floor: 0, x0, x1, z0, z1, sign });

const FLOOR_ROOMS: RoomDef[][] = [
  // 1F 现代急诊与影像中心 · 门禁卡 3 张
  [
    R('急诊留观室', 'observation', -28, -17, -14, -9, 'EMERGENCY OBSERVATION'),
    R('CT检查室', 'ct', -17, -10.5, -14, -9, 'CT SCAN'),
    R('MRI磁共振室', 'mri', -10.5, 2.5, -14, -9, 'MRI'),
    R('放射诊断室', 'xray', 2.5, 10, -14, -9, 'RADIOLOGY'),
    R('数字化手术室', 'surgery', 10, 28, -14, -9, 'DIGITAL OPERATING ROOM'),
    R('抢救一室', 'rescue', -34, -15, -7, 0, 'RESUSCITATION 1'),
    R('输液大厅', 'infusion', -34, -15, 0, 7, 'INFUSION HALL'),
    R('急诊药房', 'pharmacy', -15, -11, 0, 7, 'EMERGENCY PHARMACY'),
    R('现代急诊大厅与中央预检分诊', 'hall1', -11, 15, -7, 7, 'EMERGENCY HALL'),
    R('急诊大厅西侧', 'hall1nw', -15, -11, -7, 0),
    R('抢救二室', 'rescue', 15, 34, -7, 0, 'RESUSCITATION 2'),
    R('放射诊断室', 'xray', 15, 34, 0, 7, 'RADIOLOGY'),
    R('输液观察室', 'observation', -28, -21, 9, 14, 'INFUSION OBSERVATION'),
    R('医用库房', 'storage', -21, -15, 9, 14, 'MEDICAL STORE'),
    R('杂物间/值班室', 'duty', -15, -8, 9, 14, 'DUTY ROOM'),
    R('正门大厅/预检分诊', 'entrance', -8, 4, 9, 14, 'MAIN ENTRANCE'),
    R('分诊值班室', 'duty', 4, 11, 9, 14, 'TRIAGE DUTY'),
    R('救护车接驳厅', 'ambulance', 11, 28, 9, 14, 'AMBULANCE BAY'),
  ],
  // 2F 重症监护与层流手术部 · 门禁卡 3 张
  [
    R('数字化层流手术室一', 'surgery', -28, -13, -14, -9, 'LAMINAR FLOW OR 1'),
    R('麻醉复苏室', 'anesthesia', -13, -6, -14, -9, 'PACU'),
    R('手术准备间', 'prep', -6, 5, -14, -9, 'OPERATION PREP'),
    R('无菌耗材库', 'sterile', 5, 12, -14, -9, 'STERILE STORE'),
    R('重症监护室ICU-A', 'icu', 12, 28, -14, -9, 'ICU-A'),
    R('医护更衣室', 'changing', -34, -15, -7, 0, 'STAFF CHANGING'),
    R('医护更衣室', 'changing', -34, -15, 0, 7, 'STAFF CHANGING'),
    R('2F医技中心大厅', 'hall2', -15, 15, -7, 7, 'MEDICAL CENTER'),
    R('重症监护室ICU-B', 'icu', 15, 28, -7, 0, 'ICU-B'),
    R('血液透析室', 'dialysis', 15, 28, 0, 7, 'HEMODIALYSIS'),
    R('数字化手术室二', 'surgery2', 28, 34, -7, 7, 'DIGITAL OR 2'),
    R('术前等待区', 'waiting', -28, -14, 9, 14, 'PRE-OP WAITING'),
    R('值班休息室', 'duty', -14, -7, 9, 14, 'STAFF REST'),
    R('数字化中央监控室', 'monitor', -7, 4, 9, 14, 'CENTRAL MONITORING'),
    R('消毒供应室', 'sterilize', 4, 11, 9, 14, 'CSSD'),
    R('检验科', 'lab', 11, 28, 9, 14, 'LABORATORY'),
  ],
  // 3F 现代住院部与行政中心 · 门禁卡 4 张
  [
    R('特护病房一', 'wardroom', -28, -16, -14, -9, 'SPECIAL WARD 1'),
    R('医患活动室', 'activity', -16, -9, -14, -9, 'ACTIVITY ROOM'),
    R('临床观察室', 'observation', -9, 3, -14, -9, 'CLINICAL OBSERVATION'),
    R('数字化档案室', 'archive', 3, 10, -14, -9, 'DIGITAL ARCHIVE'),
    R('特护病房二', 'wardroom', 10, 28, -14, -9, 'SPECIAL WARD 2'),
    R('阳台休闲区', 'balcony', -34, -28, -7, 7, 'BALCONY LOUNGE'),
    R('1号病房', 'wardroom', -28, -15, -7, 0, 'WARD 1'),
    R('2号病房', 'wardroom', -28, -15, 0, 7, 'WARD 2'),
    R('住院部中央大厅', 'hall3', -15, 15, -7, 7, 'INPATIENT HALL'),
    R('3号病房', 'wardroom', 15, 28, -7, 0, 'WARD 3'),
    R('4号病房', 'wardroom', 15, 28, 0, 7, 'WARD 4'),
    R('医用库房', 'storage', 28, 34, -7, 7, 'MEDICAL STORE'),
    R('医生办公室', 'office', -28, -13, 9, 14, "DOCTORS' OFFICE"),
    R('医护会议室', 'meeting', -13, -6, 9, 14, 'MEETING ROOM'),
    R('院长办公室', 'director', -6, 5, 9, 14, "DIRECTOR'S OFFICE"),
    R('智能化机房', 'server', 5, 13, 9, 14, 'SERVER ROOM'),
    R('观察走廊', 'obscorridor', 13, 28, 9, 14, 'OBSERVATION CORRIDOR'),
  ],
];
FLOOR_ROOMS.forEach((rooms, f) => rooms.forEach((r) => { r.floor = f; }));

interface DoorSpec {
  floor: number; x: number; z: number; // 门洞中心
  nx: number; nz: number; // 法线（指向走廊/大厅侧，门牌朝向）
  room: string; sign: string; width: number;
}

export function buildHospital(b: Builder): CastleData {
  const m = b.mats;
  const hm = makeMats(b);
  const doors: DoorSpec[] = [];
  const gap = (c: number, w = 1.5): [number, number] => [c - w / 2, c + w / 2];
  const doorX = (r: RoomDef) => (r.name.startsWith('正门大厅') ? 0 : (r.x0 + r.x1) / 2);

  // ---------- 楼板（2F 实板；3F 留天井+四角梯井开口；屋面封顶） ----------
  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number) => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return;
    const w = x1 - x0, d = z1 - z0;
    const side = repeatMat(m.plaster, Math.max(0.6, w / 3.2), 0.2);
    side.color.setHex(0x79827e); side.roughness = 0.96; // 楼板侧边/底边做旧压暗，手电下不整片亮白
    const mats = [side, side,
      repeatMat(m.floor, Math.max(0.6, w / 2.4), Math.max(0.6, d / 2.4)),
      repeatMat(m.ceiling, Math.max(0.6, w / 2.6), Math.max(0.6, d / 2.6)),
      side, side];
    b.box(w, 0.32, d, mats, (x0 + x1) / 2, topY - 0.16, (z0 + z1) / 2);
  };
  // 矩形减洞分解（洞口互不重叠）
  const slabWithHoles = (
    x0: number, x1: number, z0: number, z1: number, topY: number,
    holes: [number, number, number, number][],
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
    for (const [rx0, rx1, rz0, rz1] of rects) slab(rx0, rx1, rz0, rz1, topY);
  };
  const stairHoles: [number, number, number, number][] = HOSP.stairs.map(
    (s) => [s.x0, s.x1, s.z0, s.z1] as [number, number, number, number],
  );
  slab(-34, 34, -14, 14, 0); // 1F 地面
  slabWithHoles(-34, 34, -14, 14, F, stairHoles); // 2F（天井下方实板，护士站在此）
  slabWithHoles(-34, 34, -14, 14, F * 2, [
    ...stairHoles,
    [HOSP.atrium.x0, HOSP.atrium.x1, HOSP.atrium.z0, HOSP.atrium.z1],
  ]); // 3F + 采光天井开口
  slab(-34, 34, -14, 14, F * 3); // 屋面

  // 天井开口收边梁 + 3F 玻璃护栏（碰撞高 1.05，跳跃可翻下 2F）
  {
    const a = HOSP.atrium, y = F * 2;
    b.box(a.x1 - a.x0 + 0.3, 0.34, 0.14, hm.steel, 0, y - 0.18, a.z0 - 0.05);
    b.box(a.x1 - a.x0 + 0.3, 0.34, 0.14, hm.steel, 0, y - 0.18, a.z1 + 0.05);
    b.box(0.14, 0.34, a.z1 - a.z0 + 0.3, hm.steel, a.x0 - 0.05, y - 0.18, 0);
    b.box(0.14, 0.34, a.z1 - a.z0 + 0.3, hm.steel, a.x1 + 0.05, y - 0.18, 0);
    const railSeg = (x0: number, x1: number, z0: number, z1: number) => {
      const w = Math.abs(x1 - x0), d = Math.abs(z1 - z0);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      // 玻璃板 + 不锈钢顶扶手 + 立柱
      b.box(Math.max(w, 0.05), 0.92, Math.max(d, 0.05), hm.glass, cx, y + 0.52, cz);
      b.box(Math.max(w, 0.09), 0.07, Math.max(d, 0.09), hm.steel, cx, y + 1.02, cz);
      b.box(Math.max(w, 0.07), 0.09, Math.max(d, 0.07), hm.darkMetal, cx, y + 0.05, cz);
      const len = Math.max(w, d);
      const posts = Math.max(2, Math.round(len / 1.75));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        b.cyl(0.03, 0.03, 1.05, hm.steel, x0 + (x1 - x0) * t, y + 0.525, z0 + (z1 - z0) * t, { seg: 8 });
      }
      b.invisibleCollider(
        Math.min(x0, x1) - 0.06, Math.max(x0, x1) + 0.06,
        Math.min(z0, z1) - 0.06, Math.max(z0, z1) + 0.06, y, y + 1.05, 'rail',
      );
    };
    railSeg(a.x0, a.x1, a.z0, a.z0);
    railSeg(a.x0, a.x1, a.z1, a.z1);
    railSeg(a.x0, a.x0, a.z0, a.z1);
    railSeg(a.x1, a.x1, a.z0, a.z1);
    // 天井上方采光顶（3F 天花玻璃格栅，微光）
    for (let i = 0; i < 5; i++) {
      b.box(0.12, 0.1, a.z1 - a.z0, hm.darkMetal, a.x0 + i * 3.5, F * 3 - 0.42, 0);
    }
    for (let i = 0; i < 3; i++) {
      b.box(a.x1 - a.x0, 0.1, 0.12, hm.darkMetal, 0, F * 3 - 0.42, a.z0 + i * 3.5);
    }
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(a.x1 - a.x0, a.z1 - a.z0),
      new THREE.MeshStandardMaterial({
        color: 0xaecfc4, emissive: 0x5d7d74, emissiveIntensity: 0.5,
        roughness: 0.4, side: THREE.DoubleSide,
      }),
    );
    sky.rotation.x = Math.PI / 2;
    sky.position.set(0, F * 3 - 0.36, 0);
    b.group.add(sky);
  }

  // ---------- 墙体 ----------
  for (let f = 0; f < 3; f++) {
    const y = f * F;
    const rooms = FLOOR_ROOMS[f];
    const north = rooms.filter((r) => r.z1 === -9);
    const south = rooms.filter((r) => r.z0 === 9);
    // 外墙（南墙 1F 中央急诊大门洞口）
    b.wall('x', -14, -34, 34, y, [], m.stone, 0.5);
    b.wall('x', 14, -34, 34, y, f === 0 ? [[-1.4, 1.4]] : [], m.stone, 0.5);
    b.wall('z', -34, -14, 14, y, [], m.stone, 0.5);
    b.wall('z', 34, -14, 14, y, [], m.stone, 0.5);
    // 北带房间南墙（走廊侧开门）+ 隔墙
    b.wall('x', -9, -28, 28, y, north.map((r) => gap(doorX(r))), m.plaster);
    for (const r of north.slice(1)) b.wall('z', r.x0, -14, -9, y, [], m.plaster);
    // 南带房间北墙 + 隔墙
    b.wall('x', 9, -28, 28, y, south.map((r) => gap(doorX(r), r.name.startsWith('救护车') ? 2.2 : 1.5)), m.plaster);
    for (const r of south.slice(1)) b.wall('z', r.x0, 9, 14, y, [], m.plaster);
    // 走廊与中央区之间的墙（大厅三洞口连通走廊）
    const hallGaps = [-10, 0, 10].map((c) => gap(c, 2.0));
    b.wall('x', -7, -28, 28, y, hallGaps, m.plaster);
    b.wall('x', 7, -28, 28, y, hallGaps, m.plaster);
    // 中央区与四角楼梯块之间的墙（西/东房贴梯块段，无门）
    b.wall('x', -7, -34, -28, y, [], m.plaster);
    b.wall('x', -7, 28, 34, y, [], m.plaster);
    b.wall('x', 7, -34, -28, y, [], m.plaster);
    b.wall('x', 7, 28, 34, y, [], m.plaster);
    // 大厅东西墙（西/东房门洞；1F 西南段为药房背墙，输液大厅经药房进）
    b.wall('z', -15, -7, 7, y, [gap(-3.5), gap(3.5)], m.plaster);
    b.wall('z', 15, -7, 7, y, [gap(-3.5), gap(3.5)], m.plaster);
    // 西/东房南北隔墙（z=0）
    if (f === 2) {
      b.wall('x', 0, -28, -15, y, [], m.plaster);
      b.wall('x', 0, 15, 28, y, [], m.plaster);
      // 阳台条带墙（1/2 号病房各一门）+ 东库房条带墙（4 号病房进）
      b.wall('z', -28, -7, 7, y, [gap(-3.5, 1.4), gap(3.5, 1.4)], m.plaster);
      b.wall('z', 28, -7, 7, y, [gap(3.5, 1.4)], m.plaster);
    } else if (f === 1) {
      b.wall('x', 0, -34, -15, y, [], m.plaster);
      b.wall('x', 0, 15, 28, y, [], m.plaster);
      b.wall('z', 28, -7, 7, y, [gap(-3.5, 1.6)], m.plaster); // 手术室二自 ICU-B 进
    } else {
      b.wall('x', 0, -34, -15, y, [], m.plaster);
      b.wall('x', 0, 15, 34, y, [], m.plaster);
      // 急诊药房东墙：宽敞开口柜台（z1.6..5.4 无墙，柜台封下半）
      b.wall('z', -11, 0, 7, y, [[1.6, 5.4]], m.plaster);
    }
    // 楼梯间内墙（走廊端开门；其余段隔北/南带房间）
    for (const sx of [-1, 1] as const) {
      b.wall('z', sx * 28, -14, -7, y, [gap(-8, 1.4)], m.plaster);
      b.wall('z', sx * 28, 7, 14, y, [gap(8, 1.4)], m.plaster);
    }
    // 门洞登记（门牌 + 航点）
    for (const r of north) doors.push({ floor: f, x: doorX(r), z: -9, nx: 0, nz: 1, room: r.name, sign: r.sign ?? '', width: 1.5 });
    for (const r of south) doors.push({ floor: f, x: doorX(r), z: 9, nx: 0, nz: -1, room: r.name, sign: r.sign ?? '', width: 1.5 });
    const west = rooms.filter((r) => r.x1 === -15 && r.z0 >= -7 && r.z1 <= 7);
    const east = rooms.filter((r) => r.x0 === 15 && r.z0 >= -7 && r.z1 <= 7);
    for (const r of west) doors.push({ floor: f, x: -15, z: (r.z0 + r.z1) / 2, nx: 1, nz: 0, room: r.name, sign: r.sign ?? '', width: 1.5 });
    for (const r of east) doors.push({ floor: f, x: 15, z: (r.z0 + r.z1) / 2, nx: -1, nz: 0, room: r.name, sign: r.sign ?? '', width: 1.5 });
    for (const c of [-10, 0, 10]) {
      doors.push({ floor: f, x: c, z: -7, nx: 0, nz: -1, room: '', sign: '', width: 2 });
      doors.push({ floor: f, x: c, z: 7, nx: 0, nz: 1, room: '', sign: '', width: 2 });
    }
    for (const sx of [-1, 1] as const) for (const sz of [-1, 1] as const) {
      doors.push({
        floor: f, x: sx * 28, z: sz * 8, nx: -sx, nz: 0,
        room: HOSP.stairs.find((s) => s.sx === sx && s.sz === sz)!.name,
        sign: 'STAIRS', width: 1.4,
      });
    }
    if (f === 1) doors.push({ floor: f, x: 28, z: -3.5, nx: -1, nz: 0, room: '数字化手术室二', sign: 'DIGITAL OR 2', width: 1.6 });
    if (f === 2) {
      doors.push({ floor: f, x: -28, z: -3.5, nx: 1, nz: 0, room: '阳台休闲区', sign: 'BALCONY', width: 1.4 });
      doors.push({ floor: f, x: -28, z: 3.5, nx: 1, nz: 0, room: '阳台休闲区', sign: 'BALCONY', width: 1.4 });
      doors.push({ floor: f, x: 28, z: 3.5, nx: -1, nz: 0, room: '医用库房', sign: 'MEDICAL STORE', width: 1.4 });
    }
    if (f === 0) doors.push({ floor: f, x: -11, z: 3.5, nx: 1, nz: 0, room: '急诊药房', sign: 'PHARMACY', width: 3.8 });
  }

  // ---------- 四角安全楼梯（折返双跑，每跑升 2m） ----------
  const stairWorld = (sx: number, sz: number, u: number, v: number): [number, number] =>
    [sx * (28 + v), sz * (7 + u)];
  const buildFlight = (
    sx: number, sz: number, v0: number, v1: number, baseY: number, dir: 1 | -1,
  ) => {
    // dir=1 A 跑：u1.4→5.6 升高；dir=-1 B 跑：u5.6→1.4 升高
    const width = v1 - v0;
    const vc = (v0 + v1) / 2;
    const [cx] = stairWorld(sx, sz, 0, vc);
    const stepGeos: THREE.BufferGeometry[] = [];
    const nosingGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < ST.steps; i++) {
      const uMid = dir === 1
        ? ST.land + (i + 0.5) * ST.tread
        : ST.runEnd - (i + 0.5) * ST.tread;
      const top = baseY + (i + 1) * ST.riser;
      const [, cz] = stairWorld(sx, sz, uMid, vc);
      const tread = new THREE.BoxGeometry(width, 0.34, ST.tread + 0.02);
      tread.translate(cx, top - 0.17, cz);
      stepGeos.push(tread);
      const riser = new THREE.BoxGeometry(width, ST.riser, 0.05);
      const uEdge = dir === 1 ? ST.land + i * ST.tread : ST.runEnd - i * ST.tread;
      const [, rz] = stairWorld(sx, sz, uEdge, vc);
      riser.translate(cx, top - ST.riser / 2, rz);
      stepGeos.push(riser);
      const nosing = new THREE.BoxGeometry(width - 0.06, 0.02, 0.06);
      const uNose = dir === 1 ? ST.land + i * ST.tread + 0.05 : ST.runEnd - i * ST.tread - 0.05;
      const [, nz2] = stairWorld(sx, sz, uNose, vc);
      nosing.translate(cx, top + 0.008, nz2);
      nosingGeos.push(nosing);
      // 逐级台阶碰撞（与视觉踏面逐级对齐）
      b.colliders.push({
        minX: Math.min(cx - width / 2, cx + width / 2), maxX: Math.max(cx - width / 2, cx + width / 2),
        minZ: cz - ST.tread / 2, maxZ: cz + ST.tread / 2,
        minY: top - 0.24, maxY: top, blocksSight: true, tag: 'stairbody',
      });
    }
    const stepsMesh = new THREE.Mesh(mergeGeometries(stepGeos)!, hm.stair);
    stepsMesh.castShadow = true; stepsMesh.receiveShadow = true;
    b.group.add(stepsMesh);
    b.group.add(new THREE.Mesh(mergeGeometries(nosingGeos)!, hm.amber));
    // 斜板底面（soffit）+ 两侧梯帮：净高恒定，下层梯段上方 ≥3.4m
    const runLen = ST.tread * ST.steps;
    const slopeLen = Math.hypot(runLen, 2) + 0.15;
    const ang = Math.atan2(2, runLen);
    const uMid = (ST.land + ST.runEnd) / 2;
    const [, zMid] = stairWorld(sx, sz, uMid, vc);
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(width, 0.14, slopeLen), hm.soffit);
    soffit.position.set(cx, baseY + 1 - 0.22, zMid);
    soffit.rotation.x = -sz * dir * ang;
    soffit.receiveShadow = true;
    b.group.add(soffit);
    for (const vEdge of [v0 + 0.03, v1 - 0.03]) {
      const [ex] = stairWorld(sx, sz, 0, vEdge);
      const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, slopeLen), hm.stairSide);
      stringer.position.set(ex, baseY + 1 - 0.05, zMid);
      stringer.rotation.x = -sz * dir * ang;
      b.group.add(stringer);
    }
    // 扶手：井道侧栏杆（立柱落踏面+顶扶手）+ 墙侧壁扶手；碰撞贴合实际高度可翻跳
    const wellV = dir === 1 ? v1 - 0.09 : v0 + 0.09; // A 井道在外侧，B 井道在内侧
    const wallV = dir === 1 ? v0 + 0.12 : v1 - 0.12;
    const railGeos: THREE.BufferGeometry[] = [];
    const heightAt = (u: number) => {
      const w = dir === 1 ? u - ST.land : ST.runEnd - u;
      return baseY + (w / runLen) * 2;
    };
    for (const [vRail, withPosts] of [[wellV, true], [wallV, false]] as const) {
      const [rx] = stairWorld(sx, sz, 0, vRail);
      const rail = new THREE.CylinderGeometry(0.04, 0.04, slopeLen, 8);
      rail.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(sz * dir * (Math.PI / 2 - ang))
        .setPosition(rx, baseY + 1 + 0.92, zMid));
      railGeos.push(rail);
      // 中横杆（与顶扶手平行，立柱之间不断档）
      const midRail = new THREE.CylinderGeometry(0.026, 0.026, slopeLen, 8);
      midRail.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(sz * dir * (Math.PI / 2 - ang))
        .setPosition(rx, baseY + 1 + 0.48, zMid));
      railGeos.push(midRail);
      if (withPosts) {
        for (let i = 0; i < ST.steps; i += 2) {
          const u = dir === 1 ? ST.land + (i + 0.5) * ST.tread : ST.runEnd - (i + 0.5) * ST.tread;
          const treadTop = baseY + (i + 1) * ST.riser;
          const topY = heightAt(u) + 0.92;
          const [, pz] = stairWorld(sx, sz, u, vRail);
          const post = new THREE.CylinderGeometry(0.034, 0.034, topY - treadTop, 8);
          post.translate(rx, (topY + treadTop) / 2, pz);
          railGeos.push(post);
        }
      } else {
        for (const u of [1.9, 3.5, 5.1]) {
          const [, pz] = stairWorld(sx, sz, u, vRail);
          const bracket = new THREE.CylinderGeometry(0.02, 0.02, 0.16, 6);
          bracket.applyMatrix4(new THREE.Matrix4()
            .makeRotationZ(Math.PI / 2)
            .setPosition(rx - sx * 0.06, heightAt(u) + 0.86, pz));
          railGeos.push(bracket);
        }
      }
    }
    b.group.add(new THREE.Mesh(mergeGeometries(railGeos)!, hm.steel));
    // 井道侧栏杆碰撞（分段贴坡面，高出踏面约 1.0m）
    const [railX] = stairWorld(sx, sz, 0, wellV);
    for (let s = 0; s < 7; s++) {
      const u0 = ST.land + (runLen * s) / 7;
      const u1 = ST.land + (runLen * (s + 1)) / 7;
      const [, za] = stairWorld(sx, sz, u0, wellV);
      const [, zb] = stairWorld(sx, sz, u1, wellV);
      const yLow = Math.min(heightAt(u0), heightAt(u1));
      b.invisibleCollider(
        railX - 0.09, railX + 0.09,
        Math.min(za, zb) - 0.05, Math.max(za, zb) + 0.05,
        yLow - 0.1, yLow + 1.02, 'rail',
      );
    }
  };
  for (const st of HOSP.stairs) {
    const { sx, sz } = st;
    // 平台楼板：入口/到达平台（2F/3F）+ 远端折返平台（+2/+6）；3F A 跑上方不封盖（净高）
    const plat = (u0: number, u1: number, v0: number, v1: number, topY: number) => {
      const [xa, za] = stairWorld(sx, sz, u0, v0);
      const [xb, zb] = stairWorld(sx, sz, u1, v1);
      slab(Math.min(xa, xb), Math.max(xa, xb), Math.min(za, zb), Math.max(za, zb), topY);
    };
    plat(0, ST.land, 0, 6, F);
    plat(0, ST.land, 0, 6, F * 2);
    plat(ST.runEnd, 7, 0, 6, 2);
    plat(ST.runEnd, 7, 0, 6, 6);
    // 四跑：A(0→2) B(2→4) A(4→6) B(6→8)
    buildFlight(sx, sz, ST.aV[0], ST.aV[1], 0, 1);
    buildFlight(sx, sz, ST.bV[0], ST.bV[1], 2, -1);
    buildFlight(sx, sz, ST.aV[0], ST.aV[1], F, 1);
    buildFlight(sx, sz, ST.bV[0], ST.bV[1], 6, -1);
    // 平台临井道护栏：远端平台井道边 + 入口平台井道端（防误坠，留梯口）
    const guard = (u: number, v0: number, v1: number, y: number) => {
      const [xa, za] = stairWorld(sx, sz, u, v0);
      const [xb] = stairWorld(sx, sz, u, v1);
      const len = Math.abs(xb - xa);
      b.box(len, 0.06, 0.06, hm.steel, (xa + xb) / 2, y + 1.0, za);
      b.box(len, 0.05, 0.05, hm.steel, (xa + xb) / 2, y + 0.55, za);
      for (let i = 0; i <= 3; i++) {
        b.cyl(0.025, 0.025, 1.0, hm.steel, xa + ((xb - xa) * i) / 3, y + 0.5, za, { seg: 6 });
      }
      b.invisibleCollider(
        Math.min(xa, xb), Math.max(xa, xb), za - 0.08, za + 0.08, y, y + 1.02, 'rail',
      );
    };
    // 远端平台靠井道一侧（v2.6..3.4 上方临空）在平台两端封栏
    guard(ST.runEnd + 0.02, 2.55, 3.45, 2);
    guard(ST.runEnd + 0.02, 2.55, 3.45, 6);
    // 3F 到达平台临梯井边护栏（A 跑+井道开口全宽，留 B 跑出口 v>3.4）
    guard(ST.land, 0, 3.4, F * 2);
    // 楼梯间灯 + EXIT + 楼层牌
    for (let f = 0; f < 3; f++) {
      const [lx, lz] = stairWorld(sx, sz, 0.7, 3);
      b.tubeCeiling(lx, f * F + 3.62, lz, Math.PI / 2);
      const [ex, ez] = stairWorld(sx, sz, 6.3, 3);
      b.candle(ex, f * F + 2.3, ez);
      b.exitSign(sx * 27.72, f * F + 2.78, sz * 8, sx > 0 ? -Math.PI / 2 : Math.PI / 2, 'stairs');
    }
  }

  // ---------- 外窗（现代玻璃幕墙格：玻璃+铝框，部分破损发暗） ----------
  const windowPanel = (x: number, y: number, z: number, ry: number, broken: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.9),
      broken
        ? new THREE.MeshStandardMaterial({ color: 0x2a3436, roughness: 0.35, metalness: 0.2 })
        : m.stainedGlass,
    );
    g.add(glass);
    const frameGeos: THREE.BufferGeometry[] = [];
    for (const [w, h, px, py] of [
      [1.82, 0.08, 0, 0.99], [1.82, 0.08, 0, -0.99], [0.08, 2.02, -0.89, 0],
      [0.08, 2.02, 0.89, 0], [0.05, 1.9, 0, 0], [1.7, 0.05, 0, 0.32],
    ] as const) {
      const bar = new THREE.BoxGeometry(w, h, 0.07);
      bar.translate(px, py, 0.01);
      frameGeos.push(bar);
    }
    g.add(new THREE.Mesh(mergeGeometries(frameGeos)!, hm.darkMetal));
    b.group.add(g);
  };
  for (let f = 0; f < 3; f++) {
    const y = f * F + 2.05;
    let wi = 0;
    for (let wx = -30; wx <= 30; wx += 4) {
      if (Math.abs(wx) > 26) { wi++; continue; } // 四角楼梯间外墙不开大玻璃（与梯段/扶手穿模）
      windowPanel(wx, y, -13.72, 0, (wi + f) % 4 === 2);
      if (!(f === 0 && Math.abs(wx) < 3)) windowPanel(wx, y, 13.72, Math.PI, (wi + f) % 5 === 3);
      wi++;
    }
    for (let wz = -11; wz <= 11; wz += 3.7) {
      if (Math.abs(wz) > 6.5) { wi++; continue; } // 楼梯间侧墙同上
      windowPanel(-33.72, y, wz, Math.PI / 2, (wi + f) % 4 === 1);
      windowPanel(33.72, y, wz, -Math.PI / 2, (wi + f) % 5 === 2);
      wi++;
    }
  }

  // ---------- 现代医疗陈设 helpers ----------
  const sign = (text: string, sub: string, x: number, y: number, z: number, ry: number,
    w = 1.5, tone: 'teal' | 'dark' | 'red' | 'amber' = 'teal') => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), signMat(text, sub, tone));
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    b.group.add(mesh);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, w * 0.375 + 0.06, 0.05), hm.darkMetal);
    back.position.set(x - Math.sin(ry) * 0.035, y, z - Math.cos(ry) * 0.035);
    back.rotation.y = ry;
    b.group.add(back);
  };
  /** 吊挂导视牌（双面） */
  const hangingSign = (text: string, sub: string, x: number, y: number, z: number, ry = 0, w = 2.2) => {
    for (const s of [0, Math.PI]) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), signMat(text, sub));
      mesh.position.set(x + Math.sin(ry + s) * 0.04, y, z + Math.cos(ry + s) * 0.04);
      mesh.rotation.y = ry + s;
      b.group.add(mesh);
    }
    b.box(w + 0.08, w * 0.375 + 0.08, 0.07, hm.darkMetal, x, y, z, { ry });
    // 吊杆只接牌体上沿（杆底=牌顶），绝不穿过牌面文字
    const signTop = y + w * 0.1875 + 0.04;
    for (const off of [-w / 3, w / 3]) {
      b.cyl(0.018, 0.018, 0.6, hm.steel,
        x + Math.cos(ry) * off, signTop + 0.3, z - Math.sin(ry) * off, { seg: 6 });
      b.box(0.09, 0.06, 0.12, hm.darkMetal,
        x + Math.cos(ry) * off, signTop + 0.01, z - Math.sin(ry) * off, { ry });
    }
  };
  /** 办公桌+显示器+椅（桌面高 0.825，可放卡/笔记） */
  const desk = (x: number, y: number, z: number, ry: number, w = 1.8) => {
    b.table(x, y, z, w, 0.85, ry);
    const fx = Math.sin(ry), fz = Math.cos(ry);
    const mon = b.box(0.58, 0.38, 0.05, hm.screen, x - fx * 0.22, y + 1.12, z - fz * 0.22, { ry });
    mon.rotation.x = -0.06;
    b.box(0.08, 0.3, 0.08, hm.darkMetal, x - fx * 0.24, y + 0.95, z - fz * 0.24, { ry });
    b.box(0.5, 0.03, 0.18, hm.rubber, x + fx * 0.12, y + 0.85, z + fz * 0.12, { ry });
    b.chair(x + fx * 0.85, y, z + fz * 0.85, ry + Math.PI);
    return y + 0.825;
  };
  /** 货架/档案架（正面档案盒纹理，顶可站）；scanned=true 时最高档换真实钢架货架
   *  （steel_frame_shelves_02 为窄型单体，按长度并排拼满原货架占地，碰撞/可站顶不变） */
  const shelf = (x: number, y: number, z: number, ry: number, w = 2.4, h = 2.1, scannedShelf = false) => {
    const mats = [hm.darkMetal, hm.darkMetal, hm.darkMetal, hm.darkMetal, m.books, hm.darkMetal];
    const body = b.box(w, h, 0.45, mats, x, y + h / 2, z, { collide: true, ry, shadow: true });
    const top = b.box(w + 0.08, 0.06, 0.52, hm.steel, x, y + h + 0.03, z, { ry });
    if (scannedShelf) {
      b.replaceable(body); b.replaceable(top);
      const n = Math.max(1, Math.round(w / 0.62));
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * (w / n);
        b.scanned('steel_frame_shelves_02',
          x + Math.cos(ry) * off, y, z - Math.sin(ry) * off,
          { ry, targetH: Math.min(h, 1.85), darken: 0.84 });
      }
    }
    b.registerStandable(x, z, w / 2, 0.24, ry, y + h + 0.06);
    return y + h + 0.06;
  };
  /** 监护仪（立杆+屏幕，心电绿线面） */
  const monitor = (x: number, y: number, z: number, ry: number) => {
    b.cyl(0.26, 0.3, 0.05, hm.darkMetal, x, y + 0.03, z, { seg: 12 });
    b.cyl(0.025, 0.025, 1.45, hm.steel, x, y + 0.75, z, { seg: 8 });
    b.box(0.56, 0.42, 0.07, hm.rubber, x, y + 1.62, z, { ry, collide: true });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.34), signMat('72  ♥', 'ECG · SpO2 98', 'dark'));
    scr.position.set(x + Math.sin(ry) * 0.045, y + 1.62, z + Math.cos(ry) * 0.045);
    scr.rotation.y = ry;
    b.group.add(scr);
  };
  /** CT/MRI 圆环机 + 检查床（环面朝 +z，床沿 z 伸入） */
  const scanner = (x: number, y: number, z: number, label: string, ringR = 1.02) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.3, 14, 36), hm.white);
    ring.position.set(x, y + 1.42, z);
    ring.castShadow = true; ring.receiveShadow = true;
    b.group.add(ring);
    const inner = new THREE.Mesh(new THREE.TorusGeometry(ringR - 0.3, 0.05, 8, 32), hm.teal);
    inner.position.set(x, y + 1.42, z + 0.26);
    b.group.add(inner);
    b.box(0.7, 0.5, 0.9, hm.white, x - ringR - 0.25, y + 0.25, z, { collide: true });
    b.box(0.7, 0.5, 0.9, hm.white, x + ringR + 0.25, y + 0.25, z, { collide: true });
    b.box(1.1, 0.28, 0.8, hm.darkMetal, x, y + 0.14, z, { collide: true });
    sign(label, '', x, y + 2.62, z + 0.34, 0, 1.1);
    // 检查床：基座+滑动床板伸入环内
    b.box(0.8, 0.62, 1.1, hm.white, x, y + 0.31, z + 1.75, { collide: true });
    b.box(0.72, 0.12, 2.6, hm.teal, x, y + 0.98, z + 1.15, { collide: true });
    b.registerStandable(x, z + 1.15, 0.36, 1.3, 0, y + 1.04);
    b.aoDisc(x, y, z + 0.6, 3.2, 3.4);
    return y + 1.04;
  };
  /** 手术台（推车式）+ 无影灯由调用方加 */
  const operatingTable = (x: number, y: number, z: number, ry: number) => {
    b.box(0.85, 0.55, 0.85, hm.darkMetal, x, y + 0.28, z, { collide: true, ry });
    const topY = b.gurney(x, y + 0.12, z, ry);
    return topY;
  };
  /** 自助挂号/取药机 */
  const kiosk = (x: number, y: number, z: number, ry: number, label: string) => {
    b.box(0.72, 1.62, 0.5, hm.white, x, y + 0.81, z, { collide: true, ry, shadow: true });
    const fx = Math.sin(ry), fz = Math.cos(ry);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.62), signMat(label, '自助服务 SELF-SERVICE', 'dark'));
    scr.position.set(x + fx * 0.26, y + 1.18, z + fz * 0.26);
    scr.rotation.y = ry;
    scr.rotation.x = -0.1;
    b.group.add(scr);
    b.box(0.4, 0.05, 0.06, hm.rubber, x + fx * 0.27, y + 0.72, z + fz * 0.27, { ry });
    b.box(0.72, 0.16, 0.52, hm.teal, x, y + 1.7, z, { ry });
  };
  /** 连排等候椅 */
  const waitingChairs = (x: number, y: number, z: number, ry: number, n = 5) => {
    const fx = Math.cos(ry), fz = -Math.sin(ry);
    for (let i = 0; i < n; i++) {
      const ox = (i - (n - 1) / 2) * 0.62;
      b.chair(x + fx * ox, y, z + fz * ox, ry);
    }
    b.box(n * 0.62, 0.07, 0.08, hm.steel, x - Math.sin(ry) * 0.24, y + 0.42, z - Math.cos(ry) * 0.24, { ry });
  };
  /** 输液椅排（椅+输液架） */
  const infusionRow = (x: number, y: number, z: number, ry: number, n = 4) => {
    const fx = Math.cos(ry), fz = -Math.sin(ry);
    for (let i = 0; i < n; i++) {
      const ox = (i - (n - 1) / 2) * 1.15;
      b.chair(x + fx * ox, y, z + fz * ox, ry);
      if (i % 2 === 0) b.ivStand(x + fx * (ox + 0.5), y, z + fz * (ox + 0.5));
    }
  };
  /** 透析机 */
  const dialysis = (x: number, y: number, z: number, ry: number) => {
    b.box(0.62, 1.35, 0.62, hm.white, x, y + 0.68, z, { collide: true, ry, shadow: true });
    const fx = Math.sin(ry), fz = Math.cos(ry);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.34), signMat('透析中', 'HD · 03:12', 'dark'));
    scr.position.set(x + fx * 0.32, y + 1.12, z + fz * 0.32);
    scr.rotation.y = ry;
    b.group.add(scr);
    b.cyl(0.09, 0.09, 0.5, hm.red, x + fx * 0.36 - fz * 0.18, y + 0.62, z + fz * 0.36 + fx * 0.18, { seg: 10 });
    b.cyl(0.09, 0.09, 0.5, hm.blue, x + fx * 0.36 + fz * 0.18, y + 0.62, z + fz * 0.36 - fx * 0.18, { seg: 10 });
  };
  /** 玻璃隔断（ICU/手术室观察窗）：中央留 1.9m 自动门开口与房门同轴，
   *  两侧玻璃段挡人通视；移门扇停在开口两侧（开启状态），门头标识。 */
  const glassWall = (x0: number, x1: number, z: number, y: number, doorCx?: number) => {
    const dcx = doorCx ?? (x0 + x1) / 2;
    const half = 0.95; // 开口半宽（净宽 1.9m，可正常走入）
    for (const [sx0, sx1] of [[x0, dcx - half], [dcx + half, x1]] as const) {
      const w = sx1 - sx0;
      if (w < 0.1) continue;
      const cx = (sx0 + sx1) / 2;
      b.box(w, 1.5, 0.06, hm.glass, cx, y + 1.75, z);
      b.box(w, 0.95, 0.14, hm.white, cx, y + 0.48, z, { collide: true });
      b.box(w, 0.08, 0.1, hm.steel, cx, y + 2.54, z);
      const posts = Math.max(1, Math.round(w / 1.6));
      for (let i = 0; i <= posts; i++) {
        b.box(0.07, 2.58, 0.1, hm.darkMetal, sx0 + (w * i) / posts, y + 1.29, z);
      }
      b.invisibleCollider(sx0, sx1, z - 0.09, z + 0.09, y, y + 2.58, 'glass');
    }
    // 自动门门框 + 停在两侧的玻璃移门扇 + 门头导轨/标识
    for (const sx of [-1, 1]) {
      b.box(0.1, 2.58, 0.16, hm.darkMetal, dcx + sx * half, y + 1.29, z);
      b.box(0.88, 2.3, 0.05, hm.glass, dcx + sx * (half + 0.47), y + 1.2, z + 0.09);
      b.box(0.88, 0.14, 0.07, hm.teal, dcx + sx * (half + 0.47), y + 0.12, z + 0.09);
    }
    b.box(half * 2 + 1.9, 0.16, 0.18, hm.darkMetal, dcx, y + 2.62, z);
    sign('自动门', 'AUTO DOOR', dcx, y + 2.86, z + 0.12, 0, 1.15);
  };
  /** 环形分诊台（蹲后可躲视线，碰撞高 1.08） */
  const ringCounter = (x: number, y: number, z: number, r: number, label: string) => {
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      if (i === 3) continue; // 南侧入口缺口
      const a = (i / segs) * Math.PI * 2;
      const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      const segLen = (2 * Math.PI * r) / segs + 0.04;
      b.box(segLen, 1.02, 0.55, hm.white, px, y + 0.51, pz, { collide: true, ry: a, shadow: true });
      b.box(segLen + 0.06, 0.07, 0.68, hm.teal, px, y + 1.06, pz, { ry: a });
      b.registerStandable(px, pz, segLen / 2, 0.34, a, y + 1.1);
      if (i % 3 === 0) {
        b.box(0.5, 0.36, 0.05, hm.screen,
          x + Math.sin(a) * (r - 0.18), y + 1.32, z + Math.cos(a) * (r - 0.18), { ry: a + Math.PI });
      }
    }
    // 标牌双吊杆接天花（hangingSign 杆底=牌顶），不再用中央杆穿牌面
    hangingSign(label, 'TRIAGE', x, y + 2.5, z, 0, 2.2);
    // 地面导视圈
    const ringLine = new THREE.Mesh(new THREE.TorusGeometry(r + 0.85, 0.045, 6, 48), hm.teal);
    ringLine.rotation.x = Math.PI / 2;
    ringLine.position.set(x, y + 0.03, z);
    b.group.add(ringLine);
  };
  /** 直柜台（护士站/导诊/收费，台面可站） */
  const counter = (x: number, y: number, z: number, ry: number, w = 4.2) => {
    b.box(w, 1.02, 0.78, hm.white, x, y + 0.51, z, { collide: true, ry, shadow: true });
    b.box(w + 0.16, 0.07, 0.94, hm.teal, x, y + 1.06, z, { ry });
    const fx = Math.sin(ry), fz = Math.cos(ry);
    b.box(w - 0.4, 0.55, 0.04, hm.teal, x + fx * 0.41, y + 0.52, z + fz * 0.41, { ry });
    for (const off of [-w / 4, w / 4]) {
      const mx = x + Math.cos(ry) * off - fx * 0.16;
      const mz = z - Math.sin(ry) * off - fz * 0.16;
      b.box(0.56, 0.36, 0.05, hm.screen, mx, y + 1.34, mz, { ry });
      b.box(0.07, 0.26, 0.07, hm.darkMetal, mx, y + 1.18, mz, { ry });
    }
    b.registerStandable(x, z, (w + 0.16) / 2, 0.47, ry, y + 1.1);
    return y + 1.1;
  };
  /** 纸箱堆/医疗物资箱 */
  const cartons = (x: number, y: number, z: number, seed: number) => {
    b.box(0.85, 0.62, 0.65, hm.carton, x, y + 0.31, z, { collide: true, ry: seed * 0.13, shadow: true });
    b.box(0.7, 0.5, 0.55, hm.carton, x + 0.75, y + 0.25, z + 0.2, { collide: true, ry: -seed * 0.09 });
    b.box(0.62, 0.45, 0.5, hm.white, x + 0.08, y + 0.85, z - 0.04, { ry: seed * 0.21 });
    b.registerStandable(x, z, 0.42, 0.32, 0, y + 0.62);
  };
  /** 绿植盆（枯萎） */
  const planter = (x: number, y: number, z: number) => {
    b.cyl(0.34, 0.27, 0.55, hm.teal, x, y + 0.28, z, { collide: true, seg: 12 });
    b.cyl(0.035, 0.06, 0.9, hm.carton, x, y + 0.95, z, { seg: 7 });
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.95, 8),
      new THREE.MeshStandardMaterial({ color: 0x3d4a33, roughness: 1 }));
    crown.position.set(x, y + 1.65, z);
    crown.castShadow = true;
    b.group.add(crown);
  };

  // ---------- 真实扫描道具层（最高档，Poly Haven CC0） ----------
  // 程序道具照常建（碰撞/可站/bedSpots 病人登记全不变），扫描件加载成功后
  // 隐藏被标记的程序组；模型朝向偏移集中在此，集成时若朝向差 90°/180° 只改这几个常量。
  const BED_RY_OFF = 0;        // old_bed_frame：床长轴与程序床同为本地 Z（床头 -Z）
  const WHEELCHAIR_RY_OFF = 0; // wheelchair_01：面向与程序轮椅同为本地 +Z
  const CART_RY_OFF = 0;       // industrial_storage_cart
  const DRAWER_RY_OFF = 0;     // drawer_cabinet：抽屉面朝本地 +Z
  /** 病床：保留床垫/枕头/毯子程序布层与病人对齐，只换铁床架为扫描件 */
  const scannedBed = (x: number, y: number, z: number, ry: number) => {
    const before = b.group.children.length;
    b.hospitalBed(x, y, z, ry); // bedSpots 登记在此，病人照常生成
    const g = b.group.children[before] as THREE.Group | undefined;
    if (g?.children?.[0]) b.replaceable(g.children[0]); // 仅床架 mesh，布层保留
    b.scanned('old_bed_frame', x, y, z, { ry: ry + BED_RY_OFF, targetH: 1.12, darken: 0.82 }); // 床长1.87/宽0.84 与保留的床垫病人层对齐
  };
  const scannedWheelchair = (x: number, y: number, z: number, ry: number, fallen = false) => {
    if (fallen) { b.wheelchair(x, y, z, ry, true); return; } // 翻倒姿态扫描件做不出，保留程序件
    const before = b.group.children.length;
    b.wheelchair(x, y, z, ry);
    const g = b.group.children[before];
    if (g) b.replaceable(g);
    b.scanned('wheelchair_01', x, y, z, { ry: ry + WHEELCHAIR_RY_OFF, targetH: 1.0, darken: 0.84 });
  };
  // 以下为纯扫描细节件（无新碰撞，全部靠墙/靠家具，不挡门/走廊/撤离动线；
  // 非最高档或加载失败时只是少一件细节，不缺功能件）
  const scanCart = (x: number, y: number, z: number, ry: number) =>
    b.scanned('industrial_storage_cart', x, y, z, { ry: ry + CART_RY_OFF, targetH: 0.95, darken: 0.8 });
  const scanDrawer = (x: number, y: number, z: number, ry: number) =>
    b.scanned('drawer_cabinet', x, y, z, { ry: ry + DRAWER_RY_OFF, targetH: 1.3, darken: 0.85 }); // 原型为1.88m高柜,压到1.3靠墙
  const scanMedBox = (x: number, y: number, z: number, ry = 0) =>
    b.scanned('medical_box', x, y, z, { ry, scale: 0.9, darken: 0.88 }); // 扁盒0.525x0.098x0.35,禁用targetH
  const scanCrutches = (x: number, y: number, z: number, ry: number) =>
    b.scanned('vintage_crutches_01', x, y, z, { ry, targetH: 1.35, darken: 0.82 });
  const scanTrash = (x: number, y: number, z: number, ry = 0) =>
    b.scanned('metal_trash_can', x, y, z, { ry, targetH: 0.72, darken: 0.8 });
  /** 荧光灯地面光池：真实医院乙烯基地面在灯下有拉长的半光泽反光，
   *  用极淡的拉长渐变贴地模拟（出生轴线/走廊），不做镜面假反光 */
  const lightPool = (x: number, y: number, z: number, w = 2.6, d = 4.2, opacity = 0.1) => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d')!;
    const grad = g2.createRadialGradient(64, 64, 6, 64, 64, 64);
    grad.addColorStop(0, 'rgba(215,238,222,0.85)');
    grad.addColorStop(0.55, 'rgba(190,220,200,0.32)');
    grad.addColorStop(1, 'rgba(180,210,195,0)');
    g2.fillStyle = grad; g2.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({
        map: tex, transparent: true, opacity, depthWrite: false,
        blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2,
      }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y + 0.025, z);
    mesh.renderOrder = 2;
    b.group.add(mesh);
  };

  // ---------- 各科室布置 ----------
  const furnish = (r: RoomDef, idx: number) => {
    const y = r.floor * F;
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const north = r.z1 === -9, south = r.z0 === 9;
    const west = r.x1 === -15 || (r.floor === 2 && r.x1 === -28);
    // 主墙方向：家具贴外墙，朝向室内
    const wallRy = north ? 0 : south ? Math.PI : west ? Math.PI / 2 : -Math.PI / 2;
    const fx = Math.sin(wallRy), fz = Math.cos(wallRy); // 朝室内
    const lx = Math.cos(wallRy), lz = -Math.sin(wallRy); // 沿墙横向
    const at = (along: number, out: number): [number, number] => {
      // out = 离主墙内面的距离
      const bx = north || south ? cx : (west ? r.x0 + 0.28 : r.x1 - 0.28);
      const bz = north ? r.z0 + 0.28 : south ? r.z1 - 0.28 : cz;
      return [bx + lx * along + fx * out, bz + lz * along + fz * out];
    };
    const span = north || south ? w : d;
    // 天花灯（大房间两盏；大厅单独布置）
    if (!r.type.startsWith('hall')) {
      b.tubeCeiling(cx, y + 3.62, cz, span > 9 ? 0 : Math.PI / 2);
      if (span > 14) {
        const [lx2, lz2] = at(-span / 4, (north || south ? d : w) / 2 - 0.3);
        const [rx2, rz2] = at(span / 4, (north || south ? d : w) / 2 - 0.3);
        b.tubeCeiling(lx2, y + 3.62, lz2, 0);
        b.tubeCeiling(rx2, y + 3.62, rz2, 0);
      }
    }
    // 破败层：污渍/纸页/蛛网（贴墙角，不堵门）
    if (idx % 2 === 0) b.stainDecal(cx + ((idx % 3) - 1) * 1.6, y, cz, 2.8, idx * 0.9);
    if (idx % 3 === 0) b.scatterDebris(r.x0 + 1.6, y, r.z1 - 1.6, idx * 7 + 3);
    if (idx % 4 === 1) b.cobweb(r.x0 + 0.55, y + 3.3, r.z0 + 0.55, Math.PI / 4, 1.4);

    switch (r.type) {
      case 'observation': case 'wardroom': {
        const beds = Math.max(2, Math.min(5, Math.floor(span / 3.4)));
        for (let i = 0; i < beds; i++) {
          const along = (i - (beds - 1) / 2) * 3.1;
          const [bx, bz] = at(along, 1.55);
          scannedBed(bx, y, bz, wallRy);
          const [mx, mz] = at(along + 1.05, 0.55);
          monitor(mx, y, mz, wallRy);
          const [tx, tz] = at(along - 1.05, 0.5);
          b.box(0.55, 0.72, 0.45, hm.white, tx, y + 0.36, tz, { collide: true, ry: wallRy });
          b.registerStandable(tx, tz, 0.28, 0.23, wallRy, y + 0.72);
          if (i % 2 === 0) {
            const [ix, iz] = at(along + 0.85, 1.7);
            b.ivStand(ix, y, iz);
          }
        }
        const [sx2, sz2] = at(span / 2 - 1.5, (north || south ? d : w) - 0.85);
        shelf(sx2, y, sz2, wallRy + Math.PI, 2.2, 1.9);
        const [crx, crz] = at(-span / 2 + 0.6, 0.42);
        scanCrutches(crx, y, crz, wallRy);
        const [trx, trz] = at(span / 2 - 1.05, 0.48); // 双桶组合宽约1.47,内收避墙角
        scanTrash(trx, y, trz, wallRy);
        break;
      }
      case 'ct': case 'mri': {
        scanner(cx - 0.6, y, r.z0 + 1.7, r.type === 'ct' ? 'CT' : 'MRI', r.type === 'mri' ? 1.08 : 0.95);
        const [dx, dz] = at(-span / 2 + 1.6, 0.75);
        desk(dx, y, dz, wallRy, 2.0);
        const [ox, oz] = at(span / 2 - 1.1, 0.6);
        b.oxygenTank(ox, y, oz);
        b.curtainScreen(cx + span / 2 - 1.6, y, cz + 1.2, Math.PI / 2);
        sign(r.type === 'ct' ? '辐射警告' : '强磁场警告', r.type === 'ct' ? 'RADIATION' : 'MAGNETIC FIELD',
          cx + 2.2, y + 2.2, r.z0 + 0.32, 0, 1.3, 'amber');
        break;
      }
      case 'xray': {
        scanner(cx - span / 4, y, (north ? r.z0 + 1.7 : cz - 1.6), 'DR', 0.8);
        const [dx, dz] = at(Math.min(span / 4 + 1, span / 2 - 1.6), 0.75);
        desk(dx, y, dz, wallRy, 2.2);
        for (let i = 0; i < 3; i++) {
          const [px, pz] = at(-span / 2 + 1.2 + i * 1.5, 0.35);
          b.portrait(px, y + 2.0, pz, wallRy, i, 0.85, 1.1);
        }
        b.gurney(cx + span / 4, y, cz + (north ? 1.2 : -0.5), 0.3);
        break;
      }
      case 'surgery': case 'surgery2': {
        const tables = r.type === 'surgery2' ? 1 : Math.max(1, Math.min(3, Math.floor(span / 6)));
        for (let i = 0; i < tables; i++) {
          const along = (i - (tables - 1) / 2) * 5.6;
          const [tx, tz] = at(along, (north || south ? d : w) / 2 - 0.2);
          operatingTable(tx, y, tz, wallRy + Math.PI / 2);
          b.operatingLight(tx, y + F - 0.15, tz);
          monitor(tx + lx * 1.5, y, tz + lz * 1.5, wallRy + Math.PI);
          const [ix, iz] = at(along - 1.7, (north || south ? d : w) / 2 - 0.2);
          b.ivStand(ix, y, iz);
          const [ox, oz] = at(along + 1.9, 0.55);
          b.oxygenTank(ox, y, oz);
        }
        const [sx2, sz2] = at(-span / 2 + 1.7, 0.5);
        shelf(sx2, y, sz2, wallRy, 2.6, 2.0);
        const [gx, gz] = at(span / 2 - 1.6, 0.75);
        b.gurney(gx, y, gz, wallRy + Math.PI / 2);
        if (north) glassWall(cx - 3.4, cx + 3.4, r.z1 - 1.15, y, cx);
        sign('层流净化', 'LAMINAR FLOW · 无菌区', cx, y + 2.9, (north ? r.z0 + 0.32 : cz), wallRy, 1.8);
        break;
      }
      case 'rescue': {
        // 西/东房：推车沿外墙竖排（头靠外墙），不溢出南北墙
        const outerX = west ? r.x0 + 1.9 : r.x1 - 1.9;
        for (let i = 0; i < 3; i++) {
          const gz = cz + (i - 1) * 2.25;
          b.gurney(outerX, y, gz, wallRy);
          monitor(outerX + (west ? 1.25 : -1.25), y, gz + 0.75, wallRy + Math.PI / 2);
          b.oxygenTank(west ? r.x0 + 1.05 : r.x1 - 1.05, y, gz - 0.8, i === 2);
        }
        b.operatingLight(cx, y + F - 0.15, cz);
        shelf(west ? r.x0 + 0.55 : r.x1 - 0.55, y, r.z0 + 1.55, wallRy, 2.6, 2.0);
        desk(west ? r.x1 - 2.2 : r.x0 + 2.2, y, r.z0 + 1.15, wallRy + Math.PI, 1.9);
        scannedWheelchair(cx + (west ? 3.2 : -3.2), y, cz + 1.7, 2.4, idx % 2 === 0);
        scanMedBox(cx + (west ? 4.7 : -4.7), y, cz - 2.7, 0.5);
        scanCart(cx + (west ? 5.2 : -5.2), y, cz + 2.55, wallRy + Math.PI / 2);
        break;
      }
      case 'infusion': {
        for (let row = 0; row < 3; row++) {
          infusionRow(cx - 2.5, y, r.z0 + 1.6 + row * 1.9, 0, 5);
          infusionRow(cx + 4.5, y, r.z0 + 1.6 + row * 1.9, 0, 4);
        }
        counter(r.x1 - 2.6, y, r.z0 + 0.75, Math.PI, 3.4);
        hangingSign('输液叫号', 'INFUSION QUEUE', cx, y + 2.7, cz, 0, 2.4);
        break;
      }
      case 'pharmacy': {
        // 药架排（西墙）+ 发药柜台封东开口下半
        for (const sz2 of [1.35, 5.65]) shelf(r.x0 + 0.55, y, r.z0 + sz2, Math.PI / 2, 1.8, 1.9, true); // 中间留输液大厅门洞（z2.75..4.25）
        counter(r.x1 - 0.55, y, 2.55, -Math.PI / 2, 2.1); // 柜台只封开口北段，南段留 1.9m 通道进药房
        scanDrawer(-13.85, y, 0.48, 0); // 抽屉柜靠北墙
        scanDrawer(-12.85, y, 0.48, 0);
        scanMedBox(r.x1 - 0.55, y + 1.1, 2.0, 0.4); // 发药柜台上医疗箱
        scanMedBox(-12.35, y, 5.95, -0.3);
        cartons(cx - 0.4, y, r.z1 - 1.0, idx);
        sign('急诊药房', 'PHARMACY', cx, y + 2.75, r.z0 + 0.32, 0, 1.7);
        break;
      }
      case 'icu': {
        const beds = Math.max(2, Math.min(4, Math.floor(span / 4.2)));
        for (let i = 0; i < beds; i++) {
          const along = (i - (beds - 1) / 2) * 3.9;
          const [bx, bz] = at(along, 1.6);
          scannedBed(bx, y, bz, wallRy);
          const clampA = (v: number) => Math.max(-span / 2 + 0.5, Math.min(span / 2 - 0.5, v));
          const [mx, mz] = at(clampA(along + 1.15), 0.55);
          monitor(mx, y, mz, wallRy);
          const [vx, vz] = at(clampA(along - 1.15), 0.6);
          b.box(0.55, 1.15, 0.55, hm.white, vx, y + 0.58, vz, { collide: true, ry: wallRy }); // 呼吸机
          const [sx3, sz3] = at(clampA(along - 1.15), 0.6);
          const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), signMat('呼吸机', 'VENTILATOR', 'dark'));
          scr.position.set(sx3 + fx * 0.29, y + 0.92, sz3 + fz * 0.29);
          scr.rotation.y = wallRy;
          b.group.add(scr);
        }
        if (north) glassWall(cx - 4.5, cx + 4.5, r.z1 - 1.15, y, cx);
        // 护士柜台偏置到门轴西侧，绝不堵房门/自动门通道
        counter(north ? cx - 5.1 : cx, y, cz + (north ? 0.85 : 0), wallRy + Math.PI, 3.4);
        const [icrx, icrz] = at(span / 2 - 0.6, 0.42);
        scanCrutches(icrx, y, icrz, wallRy);
        const [itrx, itrz] = at(-span / 2 + 1.05, 0.48);
        scanTrash(itrx, y, itrz, wallRy);
        break;
      }
      case 'anesthesia': case 'prep': {
        for (let i = 0; i < 2; i++) {
          const [gx, gz] = at((i - 0.5) * 3.6, 2.05);
          b.gurney(gx, y, gz, wallRy);
          monitor(gx + lx * 1.1, y, gz + lz * 1.1, wallRy);
        }
        const [dx, dz] = at(-span / 2 + 1.2, 0.62);
        desk(dx, y, dz, wallRy, 2.0);
        const [sx2, sz2] = at(span / 2 - 1.6, 0.5);
        shelf(sx2, y, sz2, wallRy, 2.4, 2.0);
        b.curtainScreen(cx, y, cz + 0.9, 0);
        break;
      }
      case 'sterile': case 'storage': case 'archive': {
        const rows = Math.max(2, Math.floor((north || south ? d : w) / 2.2));
        for (let row = 0; row < rows; row++) {
          const out = 0.55 + row * 2.1;
          const [sx2, sz2] = at(-span / 4, out);
          const scanShelf = r.type !== 'archive';
          shelf(sx2, y, sz2, wallRy, Math.min(4.4, span / 2 - 1.0), 2.15, scanShelf);
          const [tx, tz] = at(span / 4, out);
          shelf(tx, y, tz, wallRy, Math.min(4.4, span / 2 - 1.0), 2.15, scanShelf);
        }
        cartons(d > w ? cx : cx + span / 2 - 1.9, y, d > w ? cz + 5.7 : cz + (north ? 1.4 : -1.4), idx);
        if (r.type === 'archive') {
          const [dx, dz] = at(-span / 4, (north || south ? d : w) - 0.9); // 避开南墙门洞正前方
          desk(dx, y, dz, wallRy + Math.PI, 2.0);
        }
        break;
      }
      case 'changing': {
        // 更衣柜排贴西外墙（非躲藏装饰柜）+ 长凳 + 桌
        for (let i = 0; i < 4; i++) {
          const lz2 = r.z0 + 1.1 + i * 1.62;
          b.box(0.55, 2.3, 1.5, hm.teal, r.x0 + 0.58, y + 1.15, lz2, { collide: true, shadow: true });
          b.box(0.04, 1.9, 0.04, hm.steel, r.x0 + 0.88, y + 1.15, lz2);
        }
        b.bench(r.x0 + 2.3, y, cz, Math.PI / 2);
        desk(r.x1 - 2.3, y, r.z0 + 1.2, Math.PI / 2, 1.8);
        b.dustSheet(cx + 4.6, y, cz + 1.9, 0.4, 1.9, 1.0, 0.95);
        shelf(-29, y, r.z1 - 0.55, Math.PI, 2.2, 1.9);
        break;
      }
      case 'dialysis': {
        // 东房：病床头靠东墙竖排 + 透析机贴东墙，全部在房内 z0..7
        for (let i = 0; i < 3; i++) {
          const bz = 1.55 + i * 1.95;
          scannedBed(26.15, y, bz, -Math.PI / 2);
          dialysis(27.42, y, bz + 0.92, -Math.PI / 2);
          monitor(24.6, y, bz + 0.85, -Math.PI / 2);
        }
        counter(17.6, y, 3.5, Math.PI / 2, 3.4);
        break;
      }
      case 'monitor': {
        // 监控大屏墙（南墙整排）+ 控制台排
        for (let i = 0; i < 4; i++) {
          const sx2 = cx - 3.3 + i * 2.2;
          const scr = new THREE.Mesh(
            new THREE.PlaneGeometry(2.0, 1.15),
            signMat(i === 1 ? 'CAM 07 · 3F走廊' : `CAM 0${i + 2}`, i === 1 ? '● REC 02:47' : 'NO SIGNAL', 'dark'),
          );
          scr.position.set(sx2, y + 2.15, r.z1 - 0.3);
          scr.rotation.y = Math.PI;
          b.group.add(scr);
          b.box(2.08, 1.23, 0.07, hm.rubber, sx2, y + 2.15, r.z1 - 0.24);
        }
        counter(cx - 1.8, y, cz + 0.6, 0, 3.6);
        counter(cx + 2.2, y, cz + 0.6, 0, 3.2);
        for (let i = 0; i < 3; i++) b.chair(cx - 2.6 + i * 2.2, y, cz - 0.5, 0);
        shelf(r.x0 + 0.55, y, cz, Math.PI / 2, 2.6, 2.0);
        break;
      }
      case 'lab': case 'sterilize': {
        for (let row = 0; row < 2; row++) {
          const rowOut = r.type === 'sterilize' ? 0.95 + row * 1.9 : 1.1 + row * 2.2;
          const [tx, tz] = at(-span / 4, rowOut);
          b.table(tx, y, tz, Math.min(6.5, span / 2 - 1.2), 1.1, wallRy);
          const [ux, uz] = at(span / 4 + 0.2, rowOut);
          b.table(ux, y, uz, Math.min(6.5, span / 2 - 1.2), 1.1, wallRy);
          for (let i = 0; i < Math.min(4, Math.floor(span / 2.4)); i++) {
            const [ex, ez] = at(-span / 2 + 1.6 + i * 2.4, rowOut);
            b.box(0.55, 0.5, 0.6, hm.white, ex, y + 1.08, ez, { ry: wallRy });
            b.box(0.4, 0.28, 0.04, hm.screen, ex + fx * 0.31, y + 1.12, ez + fz * 0.31, { ry: wallRy });
          }
        }
        const [sx2, sz2] = at(span / 2 - 1.6, 0.42);
        shelf(sx2, y, sz2, wallRy, 2.4, 2.0);
        if (r.type === 'sterilize') {
          const [ax, az] = at(span / 2 - 1.45, (north || south ? d : w) - 0.9);
          b.morgueDrawers(ax, y, az, wallRy + Math.PI, 2.2); // 高压灭菌柜（北墙）
        }
        break;
      }
      case 'waiting': case 'activity': {
        waitingChairs(cx - span / 4, y, cz - 1.2, Math.PI, 6);
        waitingChairs(cx + span / 4, y, cz - 1.2, Math.PI, 6);
        waitingChairs(cx, y, cz + 1.7, 0, 7);
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.95),
          signMat('请等待叫号', 'PLEASE WAIT FOR YOUR NUMBER', 'dark'));
        scr.position.set(cx, y + 2.5, r.z0 + 0.32);
        b.group.add(scr);
        planter(r.x0 + 1.0, y, r.z1 - 1.0);
        planter(r.x1 - 1.0, y, r.z1 - 1.0);
        if (r.type === 'activity') {
          b.table(cx, y, cz + 0.2, 2.4, 1.2, 0.15);
          b.chair(cx - 1.5, y, cz + 0.2, Math.PI / 2);
          b.chair(cx + 1.5, y, cz + 0.2, -Math.PI / 2);
        }
        break;
      }
      case 'duty': case 'office': case 'director': {
        const desks = r.type === 'director' ? 1 : Math.max(1, Math.min(3, Math.floor(span / 4.5)));
        for (let i = 0; i < desks; i++) {
          const [dx, dz] = at((i - (desks - 1) / 2) * 4.2, 1.15);
          desk(dx, y, dz, wallRy, r.type === 'director' ? 2.6 : 2.0);
        }
        const [sx2, sz2] = at(-span / 2 + 1.6, 0.5);
        shelf(sx2, y, sz2, wallRy, 2.4, 2.05);
        const [ax, az] = at(span / 2 - 1.4, 0.5);
        b.morgueDrawers(ax, y, az, wallRy, 2.0);
        if (r.type === 'duty') {
          const [bx, bz] = at(span / 4, 2.6);
          scannedBed(bx, y, bz, wallRy + Math.PI / 2);
        }
        if (r.type === 'director') {
          b.sofa(cx - 3.4, y, cz - 0.6, Math.PI / 2);
          planter(cx + 3.8, y, r.z1 - 1.8);
          sign('市立现代综合医院', 'MUNICIPAL GENERAL HOSPITAL', cx, y + 2.7, r.z1 - 0.32, Math.PI, 3.0);
        }
        break;
      }
      case 'meeting': {
        b.table(cx, y, cz, 4.6, 1.7, 0);
        for (let i = 0; i < 4; i++) {
          b.chair(cx - 1.8 + i * 1.2, y, cz - 1.25, 0);
          b.chair(cx - 1.8 + i * 1.2, y, cz + 1.25, Math.PI);
        }
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.05),
          signMat('医疗质量会议', 'MEETING · 已取消', 'dark'));
        scr.position.set(cx, y + 2.3, r.z1 - 0.32);
        scr.rotation.y = Math.PI;
        b.group.add(scr);
        break;
      }
      case 'server': {
        for (let i = 0; i < 5; i++) {
          const rx = r.x0 + 1.3 + i * 1.35;
          b.box(1.15, 2.25, 0.85, hm.rubber, rx, y + 1.13, r.z1 - 0.75, { collide: true, shadow: true });
          for (let j = 0; j < 6; j++) {
            b.box(0.9, 0.05, 0.03, (i + j) % 3 === 0 ? hm.screenGlow : hm.darkMetal,
              rx, y + 0.45 + j * 0.32, r.z1 - 1.19);
          }
        }
        desk(cx, y, cz - 0.9, Math.PI, 2.0);
        sign('智能化机房', 'SERVER ROOM · 禁止入内', cx, y + 2.85, r.z0 + 0.32, 0, 2.0, 'amber');
        break;
      }
      case 'obscorridor': {
        waitingChairs(cx - 3.6, y, r.z1 - 1.3, Math.PI, 6);
        waitingChairs(cx + 3.6, y, r.z1 - 1.3, Math.PI, 6);
        planter(r.x0 + 1.0, y, cz);
        planter(r.x1 - 1.0, y, cz);
        scannedWheelchair(cx, y, cz + 0.4, -0.7);
        hangingSign('观察走廊', 'OBSERVATION', cx, y + 2.7, cz, 0, 2.2);
        break;
      }
      case 'balcony': {
        b.bench(cx, y, cz - 2.2, Math.PI / 2);
        b.bench(cx, y, cz + 2.2, Math.PI / 2);
        planter(cx, y, cz);
        planter(cx, y, r.z0 + 1.0);
        planter(cx, y, r.z1 - 1.0);
        waitingChairs(cx, y, cz + 4.6, -Math.PI / 2, 3);
        break;
      }
      case 'entrance': {
        // 出生点 (0,11.5) 周边净空：两侧等候椅/自助机/导视
        waitingChairs(-5.6, y, 12.6, Math.PI / 2, 4);
        waitingChairs(2.8, y, 12.6, -Math.PI / 2, 3);
        kiosk(-6.9, y, 10.2, Math.PI / 2, '挂号');
        kiosk(3.1, y, 10.2, -Math.PI / 2, '缴费');
        hangingSign('急诊 · 预检分诊', 'EMERGENCY TRIAGE', -4.4, y + 2.75, 11.2, 0, 2.6);
        planter(-7.2, y, 13.2);
        scannedWheelchair(2.2, y, 13.1, Math.PI + 0.5);
        scanCrutches(3.68, y, 12.95, -Math.PI / 2); // 靠东墙，出生余光可见
        scanTrash(-7.55, y, 10.1, Math.PI / 2); // 双桶沿西墙排
        // 出生第一眼纵深：南走廊轮椅/推车靠墙进画面边缘（不挡门轴 x=0 动线）
        b.scanned('wheelchair_01', 3.3, y, 8.52, { ry: Math.PI - 0.35, targetH: 1.0, darken: 0.84 });
        scanCart(-3.6, y, 7.48, 0.12);
        lightPool(0, y, 8.3, 2.4, 3.4, 0.09); // 南走廊荧光灯光池
        lightPool(0, y, 5.0, 3.2, 4.6, 0.1); // 急诊大厅南排灯
        lightPool(0, y, -5.0, 3.2, 4.6, 0.08); // 大厅北排灯（纵深尽头）
        break;
      }
      case 'ambulance': {
        // 卷帘门视觉（南墙）+ 担架/轮椅/氧气
        for (let i = 0; i < 7; i++) {
          b.box(4.6, 0.42, 0.08, i % 2 ? hm.darkMetal : hm.white, cx, y + 0.35 + i * 0.44, r.z1 - 0.3);
        }
        sign('救护车通道', 'AMBULANCE ONLY', cx, y + 3.45, r.z1 - 0.32, Math.PI, 2.4, 'red');
        b.gurney(cx - 4.6, y, cz, 0.2);
        b.gurney(cx + 4.8, y, cz + 0.6, Math.PI / 2);
        scannedWheelchair(cx - 6.4, y, cz + 1.4, 1.1);
        b.oxygenTank(cx + 6.6, y, r.z1 - 0.8);
        b.oxygenTank(cx + 7.2, y, r.z1 - 0.8, true);
        scanCart(cx + 2.6, y, cz - 1.9, 0.25);
        scanTrash(26.9, y, r.z0 + 0.75, 0);
        b.guideBand(cx, y, cz, 0.5, 4.6, 0x8a2f28);
        cartons(r.x0 + 1.4, y, r.z0 + 1.3, idx);
        break;
      }
      default:
        break;
    }
  };

  // ---------- 中央大厅（三层） ----------
  const furnishHall = (f: number) => {
    const y = f * F;
    // 立柱（现代包柱+导视色带）
    for (const px of [-10, 10]) for (const pz of [-5, 5]) {
      b.box(0.72, F, 0.72, hm.white, px, y + F / 2, pz, { collide: true, shadow: true });
      b.box(0.78, 0.5, 0.78, hm.teal, px, y + 1.55, pz);
      b.box(0.78, 0.18, 0.78, hm.darkMetal, px, y + 0.09, pz);
    }
    // 天花灯阵（3F 天井上方不吊灯，绕天井布置）
    for (const lx of [-12, -6, 0, 6, 12]) {
      for (const lz of [-5.2, 5.2]) b.tubeCeiling(lx, y + 3.62, lz, 0);
    }
    if (f !== 2) for (const lx of [-12, 12]) b.tubeCeiling(lx, y + 3.62, 0, Math.PI / 2);
    // 地面导视带（环大厅 + 通走廊洞口）
    const band = [0x2c5d8a, 0x2e7d6b, 0x8a5a2c][f];
    b.guideBand(0, y, -6.2, 27, 0.32, band);
    b.guideBand(0, y, 6.2, 27, 0.32, band);
    b.guideBand(-13.8, y, 0, 0.32, 12.4, band);
    b.guideBand(13.8, y, 0, 0.32, 12.4, band);
    if (f === 0) {
      // 环形预检分诊台（蹲后躲视线）+ 自助取药/挂号收费（东侧）+ 等候区
      ringCounter(0, y, 0, 2.55, '预检分诊');
      counter(11.8, y, -3.4, -Math.PI / 2, 4.6); // 挂号收费处
      sign('挂号收费处', 'REGISTRATION & CASHIER', 14.68, y + 2.6, -3.4, -Math.PI / 2, 2.2);
      for (let i = 0; i < 3; i++) kiosk(13.9, y, 1.4 + i * 1.5, -Math.PI / 2, i === 1 ? '取药' : '挂号');
      sign('自助取药处', 'SELF-SERVICE PHARMACY', 14.68, y + 2.6, 3.3, -Math.PI / 2, 2.2);
      waitingChairs(-7.5, y, -5.6, 0, 6);
      waitingChairs(7.5, y, 5.6, Math.PI, 6);
      hangingSign('急诊大厅', 'EMERGENCY · 抢救/影像/手术', 0, y + 3.05, -6.2, 0, 3.0);
      hangingSign('急诊药房 ←', 'PHARMACY', -8, y + 2.9, 3.5, Math.PI / 2, 2.2);
      scannedWheelchair(-12.6, y, 5.9, 0.8);
      b.gurney(11.7, y, 6.25, Math.PI / 2);
      scanCart(-14.32, y, 0, Math.PI / 2); // 靠西墙两房门之间
      scanMedBox(2.21, y + 1.1, 1.28, 0.6); // 环形分诊台台面
      scanCrutches(9.52, y, 5.48, Math.PI / 4); // 靠东南立柱
      scanTrash(13.95, y, 6.35, 0);
      planter(-13.9, y, -3.8);
      planter(13.9, y, -3.8);
    } else if (f === 1) {
      // 2F 医技中心：天井下方护士站（南侧）+ 叫号屏 + 等候
      counter(0, y, 5.1, Math.PI, 5.2);
      sign('护士站', 'NURSE STATION', 0, y + 2.55, 6.68, Math.PI, 2.0);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.1),
        signMat('请 128 号到 ICU-A', 'NOW SERVING 128', 'dark'));
      scr.position.set(0, y + 2.95, -6.68);
      b.group.add(scr);
      waitingChairs(-8.5, y, -5.6, 0, 6);
      waitingChairs(8.5, y, -5.6, 0, 6);
      waitingChairs(-11.5, y, 3.4, Math.PI / 2, 5);
      waitingChairs(11.5, y, 3.4, -Math.PI / 2, 5);
      hangingSign('2F 医技中心', '手术部 · ICU · 透析', 0, y + 3.05, -6.2, 0, 3.0);
      // 天井地面导视圈
      const ringLine = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.05, 6, 48), hm.teal);
      ringLine.rotation.x = Math.PI / 2;
      ringLine.position.set(0, y + 0.03, 0);
      b.group.add(ringLine);
      planter(-13.9, y, 6.1);
      planter(13.9, y, 6.1);
      scannedWheelchair(13.2, y, -6.0, -0.6, true);
      scanDrawer(-3.5, y, 6.32, Math.PI); // 护士站后抽屉柜靠南墙
      scanDrawer(3.5, y, 6.32, Math.PI);
      scanMedBox(1.9, y + 1.1, 5.1, -0.4); // 护士站台面
      scanCart(14.32, y, 0, -Math.PI / 2); // 靠东墙两房门之间
      lightPool(0, y, 5.0, 3.2, 4.4, 0.08);
    } else {
      // 3F 住院部：导诊台（天井北侧）+ 等候 + 活动角
      counter(0, y, -5.3, 0, 4.6);
      sign('导诊台', 'INFORMATION', 0, y + 2.55, -6.68, 0, 2.0);
      waitingChairs(-9.5, y, 5.7, Math.PI, 6);
      waitingChairs(9.5, y, 5.7, Math.PI, 6);
      waitingChairs(-13.2, y, 0, Math.PI / 2, 5);
      waitingChairs(13.2, y, 0, -Math.PI / 2, 5);
      hangingSign('住院部中央大厅', 'INPATIENT · 特护病房', 0, y + 3.05, 6.2, Math.PI, 3.2);
      planter(-13.9, y, -3.8);
      planter(13.9, y, -3.8);
      scanCart(-14.32, y, -1.4, Math.PI / 2);
      b.scanned('wheelchair_01', 14.32, y, 2.7, { ry: -Math.PI / 2 + 0.3, targetH: 1.0, darken: 0.84 });
      scanMedBox(-1.7, y + 1.1, -5.3, 0.5); // 导诊台台面
      lightPool(0, y, -5.0, 3.2, 4.4, 0.08);
      b.table(11.8, y, -4.6, 1.9, 1.0, 0.2);
      b.chair(10.7, y, -4.6, Math.PI / 2);
      b.chair(12.9, y, -4.6, -Math.PI / 2);
    }
    b.scatterDebris(-6.5, y, f === 2 ? 5.8 : -5.9, f * 13 + 5);
    b.stainDecal(6.8, y, f === 2 ? -5.8 : 5.9, 3.2, f * 1.7);
  };

  // ---------- 走廊：扶手/导视带/吊牌/灯/灭火器 ----------
  const furnishCorridors = (f: number) => {
    const y = f * F;
    const band = [0x2c5d8a, 0x2e7d6b, 0x8a5a2c][f];
    for (const sz of [-1, 1] as const) {
      const cz = sz * 8;
      b.guideBand(0, y, cz + sz * 0.55, 55, 0.3, band);
      // 墙面扶手（避开门洞分段）：北走廊两壁 z=-8.8/-7.2，南走廊 z=7.2/8.8
      const doorCenters = doors
        .filter((d) => d.floor === f && Math.abs(d.z) === 9 && Math.sign(d.z) === sz)
        .map((d) => d.x);
      const hallCenters = [-10, 0, 10];
      const railRun = (z: number, centers: number[], halfW: number) => {
        const cuts = centers.map((c) => [c - halfW - 0.15, c + halfW + 0.15] as [number, number])
          .sort((a, b2) => a[0] - b2[0]);
        let cur = -27.6;
        const segs: [number, number][] = [];
        for (const [a, b2] of cuts) {
          if (a > cur) segs.push([cur, a]);
          cur = Math.max(cur, b2);
        }
        if (cur < 27.6) segs.push([cur, 27.6]);
        for (const [a, b2] of segs) {
          if (b2 - a < 0.8) continue;
          b.box(b2 - a, 0.09, 0.09, hm.steel, (a + b2) / 2, y + 0.92, z);
          b.box(b2 - a, 0.22, 0.05, hm.teal, (a + b2) / 2, y + 0.55, z + (z > cz ? 0.05 : -0.05));
        }
      };
      railRun(cz + sz * 0.8, doorCenters, 0.75);
      railRun(cz - sz * 0.8, hallCenters, 1.0);
      // 天花风管 + 灯
      b.box(55, 0.32, 0.6, hm.darkMetal, 0, y + 3.62, cz - sz * 0.55);
      for (let lx = -24; lx <= 24; lx += 12) b.tubeCeiling(lx, y + 3.55, cz + sz * 0.35, 0);
      // 吊挂导视
      hangingSign(
        f === 0 ? (sz < 0 ? '影像中心 · 手术室' : '正门大厅 · 救护车接驳') :
        f === 1 ? (sz < 0 ? '层流手术部 · ICU' : '监控室 · 检验科') :
          (sz < 0 ? '特护病房 · 档案室' : '院长办公室 · 机房'),
        `${f + 1}F`, -14, y + 2.85, cz, 0, 3.0,
      );
      hangingSign('安全出口 →', 'EXIT · 四角楼梯', 20, y + 2.85, cz, 0, 2.4);
      // 灭火器+垃圾桶（走廊端部贴墙；垃圾桶最高档换扫描金属桶）
      for (const ex of [-26.8, 26.8]) {
        b.cyl(0.085, 0.095, 0.46, hm.red, ex, y + 0.23, cz + sz * 0.72, { seg: 10 });
        const binX = ex + (ex < 0 ? 0.55 : -0.55);
        const bin = b.cyl(0.19, 0.15, 0.5, hm.darkMetal, binX, y + 0.25, cz + sz * 0.72, { seg: 10 });
        b.replaceable(bin);
        scanTrash(binX, y, cz + sz * 0.68, ex * 0.1);
      }
      // 走廊靠墙扫描件（Ma 明令走廊无衣柜；轮椅/推车贴大厅侧墙，
      // 避开大厅洞口 x=-10/0/10 与房门轴，不加碰撞、不挡通行宽度）
      if (sz < 0) {
        b.scanned('wheelchair_01', f === 1 ? 20.5 : -20.5, y, -7.52,
          { ry: (f === 1 ? -Math.PI / 2 : Math.PI / 2) + 0.25, targetH: 1.0, darken: 0.84 });
        scanCart(f === 1 ? -20.5 : 20.5, y, -7.5, 0.08);
      } else if (f > 0) { // 1F 南走廊已在出生布置里放过，避免重复
        scanCart(f === 1 ? 20.5 : -20.5, y, 7.5, -0.06);
        b.scanned('wheelchair_01', f === 1 ? -20.5 : 20.5, y, 7.52,
          { ry: (f === 1 ? Math.PI / 2 : -Math.PI / 2) - 0.2, targetH: 1.0, darken: 0.84 });
      }
      lightPool(-12, y, cz, 2.6, 2.2, 0.06);
      lightPool(12, y, cz, 2.6, 2.2, 0.06);
    }
  };

  for (let f = 0; f < 3; f++) {
    FLOOR_ROOMS[f].forEach((r, i) => { if (!r.type.startsWith('hall')) furnish(r, f * 20 + i); });
    furnishHall(f);
    furnishCorridors(f);
  }

  // ---------- 门牌（门洞上方走廊/大厅侧，高清纹理） ----------
  for (const d of doors) {
    if (!d.room) continue;
    const ry = Math.atan2(d.nx, d.nz);
    sign(d.room, d.sign, d.x + d.nx * 0.24, d.floor * F + 2.72, d.z + d.nz * 0.24, ry,
      Math.min(2.0, Math.max(1.25, d.room.length * 0.21)));
  }

  // ---------- 10 张门禁卡（按构图编号位置，平躺家具面） ----------
  const keys: KeyItem[] = [];
  {
    // ① MRI磁共振室：控制桌上（furnish 已置桌）
    keys.push(b.key(0, -8.55, 0.825, -12.9, 0, 0.5, '1F MRI磁共振室控制桌'));
    // ② 急诊留观室：床旁柜上（furnish 已置柜，顶高 0.72）
    keys.push(b.key(1, -26.65, 0.72, -13.22, 0, -0.4, '1F 急诊留观室床旁柜'));
    // ③ 数字化手术室：器械推车上
    const s3 = b.gurney(24.6, 0, -12.6, Math.PI / 2);
    keys.push(b.key(2, 24.6, s3, -12.35, 0, 0.8, '1F 数字化手术室器械推车'));
    // ④ 手术准备间（2F）：推车上（furnish 已置）
    keys.push(b.key(3, 1.3, F + 1.01, -11.7, 1, 0.3, '2F 手术准备间推车'));
    // ⑤ 数字化中央监控室（2F）：控制台上
    keys.push(b.key(4, -3.4, F + 1.1, 12.1, 1, -0.6, '2F 数字化中央监控室控制台'));
    // ⑥ 麻醉复苏室（2F）：推车上（furnish 已置）
    keys.push(b.key(5, -11.3, F + 1.01, -11.7, 1, 1.0, '2F 麻醉复苏室推车'));
    // ⑦ 特护病房一（3F）：床旁柜上（furnish 已置柜，顶高 0.72）
    keys.push(b.key(6, -26.15, F * 2 + 0.72, -13.22, 2, 0.45, '3F 特护病房一床旁柜'));
    // ⑧ 临床观察室（3F）：床旁柜上（furnish 已置柜）
    keys.push(b.key(7, -4.05, F * 2 + 0.72, -13.22, 2, -0.35, '3F 临床观察室床旁柜'));
    // ⑨ 院长办公室（3F）：办公桌上
    keys.push(b.key(8, 0.55, F * 2 + 0.825, 12.55, 2, 0.65, '3F 院长办公室办公桌'));
    // ⑩ 2号病房（3F）：床旁桌上
    const s10 = desk(-20.5, F * 2, 6.15, Math.PI, 1.7);
    keys.push(b.key(9, -20.15, s10, 6.05, 2, 1.1, '3F 2号病房床旁桌'));
  }

  // ---------- 8 份病历记录（新房间桌面） ----------
  const notes: NoteItem[] = [];
  {
    const put = (id: number, x: number, y: number, z: number, floor: number,
      title: string, text: string, withTable = true) => {
      if (withTable) b.table(x, y, z, 1.15, 0.8, 0.12 * id);
      notes.push(b.note(id, x, y + 0.825, z, floor, 0.3 + id * 0.17, title, text));
    };
    put(0, 7.5, 0, 10.6, 0, '分诊护士的留言',
      '急诊大门的门禁卡一共十张，院长下令分开保管，位置每晚都换……谁读到这张纸，先想清楚还要不要继续往上走。三楼住院部的东西，不该被放出来。');
    put(1, -15.9, 0, -10.4, 0, 'CT室记录',
      '昨晚给特护病房二号床扫的片子，肋骨后面多了一排不该有的影子。主任让我把影像锁进档案室，说是机器故障。可机器故障不会在片子上留手印。');
    put(2, -16.8, 0, 6.2, 0, '输液大厅巡夜记录',
      '第三夜，走廊里又有拖行的脚步声，从西北楼梯一层层往上。护士长说那是老楼在“沉降”。可沉降不会在输液椅旁停下，站很久，呼吸声透过叫号屏的电流声。');
    put(3, 12.9, F, -10.6, 1, 'ICU-A 监护记录',
      '患者麻醉后心率骤降，监护仪却显示一切正常。主刀说听见她在数数，一级一级，数到手术室门口。手术取消，患者转三楼特护。她的病历最后一页被撕掉了。');
    put(4, 19.6, F, 10.6, 1, '检验科便签',
      '我把三楼的照片都收进了数字化档案室，唯独不敢看特护病房的观察窗。医生说她只是病了，可病了的人不会在深夜数楼梯，数到我们的病房门口。');
    put(5, 4.6, F * 2, -9.9, 2, '档案室登记本',
      '档案少得比登记快。不是实习生拿的——档案盒摆得整整齐齐，只是每晚都少一盒，地上留着湿脚印，从档案架一路到东北楼梯。');
    put(6, -24.5, F * 2, 10.6, 2, '护士长的信',
      '门禁卡一共十张，它们被分开藏在各科室和更衣柜里。若有一天有人集齐它们，请替我把急诊大门打开——然后跑，不要回头看三楼天井的玻璃护栏。');
    put(7, -24.2, F * 2, -5.9, 2, '1号病房的告别',
      '我们撤离那天没带走任何东西。特护病房的门我亲手锁上，卡藏在哪儿我已经记不清了——如果她还在等，就让她等着荧光灯熄灭吧。别替我们开门。');
  }

  // ---------- 躲藏柜（Ma 12-27：医院走廊不要有衣柜）----------
  // 原12个走廊/大厅更衣柜全部删除；只保留房内6个（每层2个，贴房间墙，
  // 不在走廊/大厅/门口/楼梯间），躲藏公平规则与柜内门禁卡照旧。
  // ⚠️ 旧坐标 (±32.7, ±11) 是四角楼梯块内部——柜子悬在梯段上方穿楼板挡梯
  // （Ma 2026-12-28 17:00 西南梯真机截图）。新坐标逐个落在真实房间内贴墙，
  // 避开推车/病床/装饰柜/房门，柜前留躲藏进出空间。
  const wardrobes: Wardrobe[] = [];
  {
    const spots: [number, number, number, number][] = [
      // [floor, x, z, facingAngle] facing 向量 = (sin, cos)
      [0, -24, -6.45, 0],            // 1F 抢救一室北墙，朝南
      [0, 24, 6.45, Math.PI],        // 1F 放射诊断室(东)南墙，朝北
      [1, -15.55, -5.6, -Math.PI / 2], // 2F 医护更衣室(北)东墙，朝西
      [1, 21, 6.45, Math.PI],        // 2F 血液透析室南墙，朝北
      [2, -15.55, -5.6, -Math.PI / 2], // 3F 1号病房东墙，朝西
      [2, 21, 6.45, Math.PI],        // 3F 4号病房南墙，朝北
    ];
    spots.forEach(([f, x, z, a], i) => {
      wardrobes.push(b.wardrobe(x, f * F, z, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), i));
    });
  }

  // ---------- 门禁卡候选池（每局随机：engine 按种子每层抽 3/3/4，其中每层 1 张进随机更衣柜） ----------
  const keySpots: KeySpot[] = keys.map((k) => ({
    floor: k.floor, room: k.room, roomKey: k.room,
    x: k.pos.x, y: k.pos.y - 0.01, z: k.pos.z, ry: 0.5,
  }));
  {
    const extra: [number, number, number, string][] = [
      [0, -16.1, -10.1, '1F CT检查室边桌'], [0, 8.5, -12.8, '1F 放射诊断室边桌'],
      [0, -32, -5.5, '1F 抢救一室边桌'], [0, -32, 5.5, '1F 输液大厅边桌'],
      [0, -13.8, 5.8, '1F 急诊药房边桌'], [0, 32, -5.5, '1F 抢救二室边桌'],
      [0, -26.5, 12.8, '1F 输液观察室边桌'], [0, -19.5, 12.8, '1F 医用库房边桌'],
      [0, 9.5, 12.8, '1F 分诊值班室边桌'],
      [1, -26.5, -12.8, '2F 层流手术室一边桌'], [1, 10.5, -12.8, '2F 无菌耗材库边桌'],
      [1, 26.5, -12.8, '2F ICU-A边桌'], [1, -32, -5.5, '2F 医护更衣室边桌'],
      [1, 24.5, -5.5, '2F ICU-B边桌'], [1, 24.5, 5.5, '2F 血液透析室边桌'],
      [1, -26.5, 12.8, '2F 术前等待区边桌'], [1, 9.5, 12.8, '2F 消毒供应室边桌'],
      [1, 26.5, 12.8, '2F 检验科边桌'],
      [2, -14.5, -12.8, '3F 医患活动室边桌'], [2, 8.5, -12.8, '3F 数字化档案室边桌'],
      [2, 26.5, -12.8, '3F 特护病房二边桌'], [2, -24.5, -5.5, '3F 1号病房边桌'],
      [2, 24.5, -5.5, '3F 3号病房边桌'], [2, 24.5, 5.5, '3F 4号病房边桌'],
      [2, -26.5, 12.8, '3F 医生办公室边桌'], [2, -11.5, 12.8, '3F 医疗会议室边桌'],
      [2, 11.5, 12.8, '3F 智能化机房边桌'],
    ];
    const offsets: [number, number][] = [[0, 0], [1.3, 0], [-1.3, 0], [0, 1.3], [0, -1.3],
      [2.6, 0], [-2.6, 0], [0, 2.6], [0, -2.6], [1.3, 1.3], [-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3]];
    for (const [f, x0, z0, room] of extra) {
      const y = f * F;
      let placed: [number, number] | null = null;
      for (const [ox, oz] of offsets) {
        const x = x0 + ox, z = z0 + oz;
        const hw = 0.55, hd = 0.42;
        const hitCollider = b.colliders.some((c) =>
          c.maxY > y + 0.1 && c.minY < y + 1.6
          && x + hw > c.minX && x - hw < c.maxX && z + hd > c.minZ && z - hd < c.maxZ);
        const nearDoor = doors.some((d) => d.floor === f && Math.hypot(d.x - x, d.z - z) < 1.9);
        if (!hitCollider && !nearDoor) { placed = [x, z]; break; }
      }
      if (!placed) continue;
      b.table(placed[0], y, placed[1], 0.95, 0.65, 0.12);
      keySpots.push({
        floor: f, room, roomKey: room,
        x: placed[0], y: y + 0.825, z: placed[1], ry: 0.45,
      });
    }
    const lockerRooms = [
      '1F 抢救一室更衣柜内', '1F 放射诊断室更衣柜内',
      '2F 医护更衣室更衣柜内', '2F 血液透析室更衣柜内',
      '3F 1号病房更衣柜内', '3F 4号病房更衣柜内',
    ];
    const lockerFloors = [0, 0, 1, 1, 2, 2];
    wardrobes.forEach((w, i) => {
      keySpots.push({
        floor: lockerFloors[i], room: lockerRooms[i], roomKey: lockerRooms[i],
        x: w.front.x, y: w.front.y, z: w.front.z, ry: 0, wardrobeId: w.id,
      });
    });
  }

  // ---------- 房间门（科室/病房装现代门；大厅/走廊/天井/接驳厅等开放空间不加） ----------
  const roomDoors: RoomDoor[] = [];
  {
    const openRooms = new Set(['现代急诊大厅与中央预检分诊', '急诊大厅西侧', '正门大厅/预检分诊',
      '2F医技中心大厅', '住院部中央大厅', '救护车接驳厅', '阳台休闲区', '观察走廊', '']);
    let did = 0;
    for (const d of doors) {
      if (openRooms.has(d.room) || d.width > 1.7) continue;
      const rnd = ((did * 2654435761) >>> 0) / 4294967296;
      const initialAnim = rnd < 0.55 ? 0 : 0.45;
      const swing = (did % 2 === 0 ? 1 : -1) as 1 | -1;
      roomDoors.push(b.roomDoor(did++, d.floor, d.x, d.floor * F, d.z, d.nx, d.nz, d.width, swing, initialAnim));
    }
  }

  // ---------- 病床上的病人（白布盖身/露脸垂手/坐起低头；低多边形不血腥） ----------
  const breathers: THREE.Object3D[] = [];
  {
    const sheetMat = new THREE.MeshStandardMaterial({ color: 0x9a9c8e, roughness: 1 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xb9b3a4, roughness: 0.85 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x23211e, roughness: 1 });
    const gownMat = new THREE.MeshStandardMaterial({ color: 0x6d7d76, roughness: 1 });
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0xcacfc4, roughness: 0.4, transparent: true, opacity: 0.75 });
    // 监护仪平线小屏（canvas 心电：平线/微弱波形）
    const ecgTex = (weak: boolean) => {
      const c = document.createElement('canvas'); c.width = 128; c.height = 64;
      const x = c.getContext('2d')!;
      x.fillStyle = '#04120c'; x.fillRect(0, 0, 128, 64);
      x.strokeStyle = weak ? '#3fae6a' : '#2c7a4c'; x.lineWidth = 2; x.beginPath();
      for (let i = 0; i <= 128; i += 4) {
        const yy = weak
          ? 32 + (i % 32 === 16 ? -9 : i % 32 === 20 ? 5 : Math.sin(i * 0.4) * 1.2)
          : 32 + Math.sin(i * 0.2) * 0.6;
        if (i === 0) x.moveTo(i, yy); else x.lineTo(i, yy);
      }
      x.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    const patient = (bed: { x: number; y: number; z: number; ry: number },
      kind: 'covered' | 'exposed' | 'sitting', breathe: boolean, ecg: 'flat' | 'weak' | null) => {
      const g = new THREE.Group();
      g.position.set(bed.x, bed.y, bed.z);
      g.rotation.y = bed.ry;
      const mound = (sx: number, sy: number, sz: number, px: number, py: number, pz: number,
        mat: THREE.Material) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 9), mat);
        m.scale.set(sx, sy, sz); m.position.set(px, py, pz);
        m.castShadow = true; g.add(m); return m;
      };
      if (kind === 'sitting') {
        mound(0.36, 0.15, 0.78, 0, 0.8, 0.32, sheetMat); // 腿部被单
        const torso = mound(0.3, 0.46, 0.2, 0, 1.18, -0.52, gownMat);
        torso.rotation.x = 0.28; // 坐起前倾
        const head = mound(0.145, 0.17, 0.15, 0, 1.66, -0.38, skinMat);
        head.rotation.x = 0.55; // 低头不动
        const hair = mound(0.155, 0.17, 0.16, 0, 1.72, -0.44, hairMat);
        hair.rotation.x = 0.55;
        for (const sx of [-1, 1]) { // 手臂垂放身侧
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.52, 7), skinMat);
          arm.position.set(sx * 0.34, 1.05, -0.42); arm.rotation.z = sx * 0.12; g.add(arm);
        }
      } else {
        const chest = mound(0.35, 0.17, 0.92, 0, 0.82, 0.08, sheetMat); // 白布盖身轮廓
        if (breathe) breathers.push(chest); // 胸口极轻微起伏（engine 驱动）
        mound(0.09, 0.13, 0.16, -0.13, 0.84, 0.9, sheetMat); // 脚尖顶起
        mound(0.09, 0.12, 0.15, 0.13, 0.83, 0.9, sheetMat);
        if (kind === 'covered') {
          mound(0.17, 0.15, 0.2, 0, 0.86, -0.72, sheetMat); // 头部轮廓（布下）
        } else {
          mound(0.145, 0.16, 0.155, 0, 0.88, -0.74, skinMat); // 苍白脸
          const hair = mound(0.155, 0.13, 0.17, 0, 0.95, -0.8, hairMat);
          hair.rotation.x = -0.3;
          // 一只手垂在床边
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.58, 7), skinMat);
          arm.position.set(0.52, 0.55, -0.25); arm.rotation.z = 0.18; g.add(arm);
          mound(0.055, 0.09, 0.05, 0.57, 0.24, -0.25, skinMat);
          // 输液架 + 输液管连手背
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.9, 6), hm.darkMetal);
          pole.position.set(0.78, 0.95, -0.55); g.add(pole);
          const bag = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.26, 0.05),
            new THREE.MeshStandardMaterial({ color: 0xb9c4b2, roughness: 0.35, transparent: true, opacity: 0.8 }));
          bag.position.set(0.7, 1.72, -0.55); g.add(bag);
          const curve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0.7, 1.58, -0.55),
            new THREE.Vector3(0.78, 1.05, -0.42),
            new THREE.Vector3(0.62, 0.55, -0.3),
            new THREE.Vector3(0.57, 0.3, -0.25),
          ]);
          g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.008, 5), tubeMat));
        }
      }
      if (ecg) { // 床旁监护仪小屏
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.3),
          new THREE.MeshBasicMaterial({ map: ecgTex(ecg === 'weak') }));
        scr.position.set(-0.85, 1.45, -0.75); scr.rotation.y = 0.5; g.add(scr);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.34, 0.05), hm.darkMetal);
        back.position.set(-0.87, 1.45, -0.78); back.rotation.y = 0.5; g.add(back);
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 6), hm.darkMetal);
        stand.position.set(-0.87, 0.65, -0.78); g.add(stand);
      }
      b.group.add(g);
    };
    const beds = [...b.bedSpots].sort((a, b2) => a.y - b2.y || a.x - b2.x || a.z - b2.z);
    let placedPatients = 0; let sittingDone = false; let breatheCount = 0;
    beds.forEach((bed, i) => {
      if (i % 3 !== 1 || placedPatients >= 15) return; // 约三分之一病床有病人
      const floor = Math.round(bed.y / F);
      if (!sittingDone && floor === 2) { // 3F 病房一张坐起低头（靠近才发现）
        patient(bed, 'sitting', false, null); sittingDone = true;
      } else if (placedPatients % 3 === 2) { // 少数露脸垂手+输液
        patient(bed, 'exposed', breatheCount < 2, floor === 1 ? 'weak' : null);
        if (breatheCount < 2) breatheCount++;
      } else { // 多数白布盖全身
        patient(bed, 'covered', breatheCount < 2 && placedPatients % 4 === 0,
          floor === 1 && placedPatients % 2 === 0 ? 'flat' : null);
        if (breatheCount < 2 && placedPatients % 4 === 0) breatheCount++;
      }
      placedPatients++;
    });
  }

  // ---------- 做旧散落物：塌落吊顶板/散落病历/蛛网/歪斜轮椅（不挡门洞通道） ----------
  {
    const tileMat = new THREE.MeshStandardMaterial({ color: 0x8b8d7c, roughness: 1 });
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xa8a894, roughness: 0.95, side: THREE.DoubleSide });
    const scatter: [number, number, number][] = [ // [floor, x, z] 走廊/大厅边
      [0, -12, -8], [0, 18, 8], [0, -24, 8], [1, 12, -8], [1, -18, 8], [1, 24, -8],
      [2, -12, 8], [2, 18, -8], [2, 6, 8], [0, 6, -8], [1, -6, -8], [2, -24, -8],
    ];
    scatter.forEach(([f, x, z], i) => {
      const y = f * F;
      // 塌落吊顶板（斜靠/平落地面）
      const tile = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.035, 1.15), tileMat);
      tile.position.set(x, y + 0.03, z);
      tile.rotation.set((i % 3) * 0.04, i * 0.7, (i % 2) * 0.05);
      tile.receiveShadow = true;
      b.group.add(tile);
      // 散落病历纸
      for (let j = 0; j < 4; j++) {
        const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.32), paperMat);
        paper.rotation.set(-Math.PI / 2, 0, i * 1.3 + j * 0.9);
        paper.position.set(x + Math.sin(i * 7 + j * 2.4) * 1.3, y + 0.035 + j * 0.002,
          z + Math.cos(i * 5 + j * 1.9) * 0.9);
        b.group.add(paper);
      }
      b.stainDecal(x + 1.6, y, z - 0.6, 2.6, i * 0.8); // 漏水污渍
      b.cobweb(x > 0 ? 14.4 : -14.4, y + 3.45, z > 0 ? 6.4 : -6.4, x > 0 ? -Math.PI / 4 : Math.PI / 4, 1.5);
    });
    // 歪斜轮椅（大厅墙边，不挡通道）
    for (const [f, x, z, ry] of [[0, -13.6, 3.5, 0.7], [1, 13.6, -3.5, -2.2], [2, -13.6, -3.5, 1.9]] as const) {
      const g = new THREE.Group();
      g.position.set(x, f * F, z); g.rotation.y = ry; g.rotation.z = 0.06; // 歪斜
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.48), hm.darkMetal);
      seat.position.y = 0.48; g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.55, 0.05), hm.darkMetal);
      back.position.set(0, 0.78, -0.26); g.add(back);
      for (const sx of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.025, 6, 18), hm.darkMetal);
        wheel.position.set(sx * 0.31, 0.31, -0.08); wheel.rotation.y = Math.PI / 2; g.add(wheel);
        const small = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.02, 6, 12), hm.darkMetal);
        small.position.set(sx * 0.24, 0.09, 0.3); small.rotation.y = Math.PI / 2; g.add(small);
      }
      b.group.add(g);
      b.colliders.push({
        minX: x - 0.45, maxX: x + 0.45, minZ: z - 0.45, maxZ: z + 0.45,
        minY: f * F, maxY: f * F + 1.05, blocksSight: false,
      });
    }
  }

  // ---------- 急诊大门（南墙中央出口：玻璃双开门+铁栅栏+刷卡器） ----------
  const doorGroup = new THREE.Group();
  doorGroup.position.set(0, 0, 13.82);
  const chains = new THREE.Group();
  for (const sx of [-1, 1]) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.34, 3.15, 0.09), hm.glass);
    leaf.position.set(sx * 0.69, 1.58, 0);
    doorGroup.add(leaf);
    const frameGeos: THREE.BufferGeometry[] = [];
    for (const [w, h, px, py] of [
      [1.4, 0.14, sx * 0.69, 3.18], [1.4, 0.4, sx * 0.69, 0.2],
      [0.1, 3.15, sx * 1.36, 1.58], [0.1, 3.15, sx * 0.04, 1.58],
      [1.4, 0.09, sx * 0.69, 1.62],
    ] as const) {
      const bar = new THREE.BoxGeometry(w, h, 0.13);
      bar.translate(px, py, -0.02);
      frameGeos.push(bar);
    }
    doorGroup.add(new THREE.Mesh(mergeGeometries(frameGeos)!, hm.darkMetal));
    const push = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 8), hm.steel);
    push.rotation.z = Math.PI / 2;
    push.position.set(sx * 0.69, 1.05, -0.17);
    doorGroup.add(push);
  }
  {
    const grilleGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 11; i++) {
      const bar = new THREE.CylinderGeometry(0.028, 0.028, 3.05, 8);
      bar.translate(-1.28 + i * 0.256, 1.56, -0.26);
      grilleGeos.push(bar);
    }
    for (const gy of [0.35, 1.56, 2.78]) {
      const cross = new THREE.BoxGeometry(2.75, 0.09, 0.07);
      cross.translate(0, gy, -0.26);
      grilleGeos.push(cross);
    }
    chains.add(new THREE.Mesh(mergeGeometries(grilleGeos)!, hm.darkMetal));
    for (const sx of [-0.6, 0.6]) {
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.11), hm.steel);
      lock.position.set(sx, 1.34, -0.34);
      chains.add(lock);
    }
  }
  doorGroup.add(chains);
  const reader = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.1), hm.darkMetal);
  reader.position.set(1.78, 1.35, -0.3);
  doorGroup.add(reader);
  const readerLight = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.03),
    new THREE.MeshStandardMaterial({
      color: 0x3a0d0d, emissive: 0xff2a22, emissiveIntensity: 1.6, roughness: 0.4,
    }));
  readerLight.position.set(1.78, 1.47, -0.36);
  doorGroup.add(readerLight);
  b.group.add(doorGroup);
  b.invisibleCollider(-1.5, 1.5, 13.45, 14.25, 0, 3.4);
  b.exitSign(0, 3.55, 13.55, Math.PI);
  sign('急诊大门', 'EMERGENCY EXIT', 0, 3.05, 13.5, Math.PI, 1.9, 'red');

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
    color: 0xcfe0d2, size: 0.018, map: new THREE.CanvasTexture(dc),
    transparent: true, opacity: 0.14,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  b.group.add(dust);

  // ---------- 房间清单（含走廊/楼梯，小地图 + 女鬼候选池） ----------
  interface HRoom extends MapRoom { type: string }
  const rooms: HRoom[] = [];
  for (let f = 0; f < 3; f++) {
    for (const r of FLOOR_ROOMS[f]) {
      rooms.push({ name: r.name, type: r.type, floor: f, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 });
    }
    rooms.push({ name: '北走廊', type: 'corridor', floor: f, x0: -28, x1: 28, z0: -9, z1: -7 });
    rooms.push({ name: '南走廊', type: 'corridor', floor: f, x0: -28, x1: 28, z0: 7, z1: 9 });
    for (const s of HOSP.stairs) {
      rooms.push({ name: s.name, type: 'stairs', floor: f, x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1 });
    }
  }

  // ---------- 航点图（房间/走廊/大厅/门口/四角楼梯链，全连通） ----------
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
    // 走廊链
    for (const sz of [-1, 1] as const) {
      let prev = -1;
      for (let x = -26; x <= 26; x += 4) {
        const n = addNode(x, y, sz * 8, f);
        if (prev >= 0) link(prev, n);
        prev = n;
      }
    }
    // 大厅网格（避开环形台/天井开口）
    const hallPts: [number, number][] = [
      [-12, -5], [-6, -5], [0, -5], [6, -5], [12, -5],
      [-12, 5], [-6, 5], [0, 5], [6, 5], [12, 5],
      [-12, 0], [12, 0],
      ...(f === 2 ? [[-9.5, 0], [9.5, 0]] as [number, number][] : [[-6, 0], [6, 0]] as [number, number][]),
    ];
    for (const [hx, hz] of hallPts) if (clearAt(hx, y, hz, 0.45)) addNode(hx, y, hz, f);
    // 房间节点：房内找离中心最近的净空点
    for (const r of FLOOR_ROOMS[f]) {
      if (r.type.startsWith('hall')) continue;
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let gx = r.x0 + 1.1; gx <= r.x1 - 1.0; gx += 0.8) {
        for (let gz = r.z0 + 1.1; gz <= r.z1 - 1.0; gz += 0.8) {
          if (!clearAt(gx, y, gz)) continue;
          const dd = Math.hypot(gx - cx, gz - cz);
          if (dd < bestD) { bestD = dd; best = [gx, gz]; }
        }
      }
      if (best) addNode(best[0], y, best[1], f);
    }
    // 门口节点（门洞中心 + 两侧）
    for (const d of doors.filter((dd) => dd.floor === f)) {
      const c = addNode(d.x, y, d.z, f);
      link(c, addNode(d.x + d.nx * 1.1, y, d.z + d.nz * 1.1, f));
      link(c, addNode(d.x - d.nx * 1.1, y, d.z - d.nz * 1.1, f));
    }
  }
  // 四角楼梯航点链：入口平台→A 跑中→折返平台→B 跑中→上层入口平台（两段）
  for (const st of HOSP.stairs) {
    const { sx, sz } = st;
    const P = (u: number, v: number, y: number, floor: number) => {
      const [x, z] = stairWorld(sx, sz, u, v);
      return addNode(x, y, z, floor);
    };
    for (let seg = 0; seg < 2; seg++) {
      const y0 = seg * F;
      const chain = [
        P(0.7, 1.45, y0, seg),
        P(2.2, 1.45, y0 + 0.4, seg),
        P(3.5, 1.45, y0 + 1, seg),
        P(4.8, 1.45, y0 + 1.6, seg),
        P(6.3, 1.45, y0 + 2, seg),
        P(6.3, 3.0, y0 + 2, seg),
        P(6.3, 4.55, y0 + 2, seg),
        P(4.8, 4.55, y0 + 2.4, seg),
        P(3.5, 4.55, y0 + 3, seg),
        P(2.2, 4.55, y0 + 3.6, seg),
        P(0.7, 4.55, y0 + 4, seg + 1),
        P(0.7, 3.0, y0 + 4, seg + 1),
        P(0.7, 1.45, y0 + 4, seg + 1),
      ];
      for (let i = 0; i < chain.length - 1; i++) link(chain[i], chain[i + 1]);
      // 入口平台接走廊端（经楼梯门洞节点）
      const doorNode = addNode(sx * 28, y0, sz * 8, seg);
      link(chain[0], doorNode);
      link(chain[chain.length - 1], addNode(sx * 28, y0 + 4, sz * 8, seg + 1));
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
    for (let iter = 0; iter < 60; iter++) {
      const roots = new Set(waypoints.map((_, i) => find(i)));
      if (roots.size <= 1) break;
      let bestA = -1, bestC = -1, bestScore = Infinity;
      for (let i = 0; i < waypoints.length; i++) {
        for (let j = i + 1; j < waypoints.length; j++) {
          if (find(i) === find(j)) continue;
          const a = waypoints[i], c = waypoints[j];
          if (Math.abs(a.y - c.y) > 2.1) continue;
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

  // ---------- 女鬼随机出生候选池 ----------
  // 1F 离全部玩家出生位 ≥15m 且开局不可见；不进墙/家具/柜/楼梯；与同层最近航点通视。
  const ghostSpawns: GhostSpawnCandidate[] = [];
  {
    const playerSpawns = [0, -1.4, 1.4, -2.8].map((x) => ({ x, z: 11.5 }));
    const fractions = [-0.32, -0.16, 0, 0.16, 0.32];
    for (const room of rooms) {
      if (room.type === 'stairs') continue;
      const y = room.floor * F;
      const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
      const w = room.x1 - room.x0, d = room.z1 - room.z0;
      const points: [number, number][] = [];
      if (room.type.startsWith('hall')) {
        for (const gx of [-12, -8, -4, 4, 8, 12]) {
          for (const gz of [-5, -2.5, 2.5, 5]) points.push([gx, gz]);
        }
      } else if (room.type === 'corridor') {
        for (let gx = -24; gx <= 24; gx += 4) points.push([gx, cz]);
      } else {
        for (const fx of fractions) for (const fz of fractions) {
          points.push([cx + fx * w, cz + fz * d]);
        }
      }
      for (const [x, z] of points) {
        if (x < room.x0 + 1.0 || x > room.x1 - 1.0 || z < room.z0 + 1.0 || z > room.z1 - 1.0) continue;
        // 3F 天井开口内不出生
        if (room.floor === 2 && x > HOSP.atrium.x0 - 0.6 && x < HOSP.atrium.x1 + 0.6
          && z > HOSP.atrium.z0 - 0.6 && z < HOSP.atrium.z1 + 0.6) continue;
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
    for (const br of breathers) if (br.parent) excludedRoots.add(br.parent); // 病人组不合并（呼吸动画）
    for (const rd of roomDoors) excludedRoots.add(rd.pivot); // 门扇可动，不合并
    const flameMeshes = new Set<THREE.Object3D>(b.candles.map((c) => c.flame));
    const isExcluded = (o: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = o;
      while (cur) {
        // replaceable 程序道具不合并：合并后隐藏组无效，扫描件会与方块件重叠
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
      if (Array.isArray(mesh.material)) return;
      tmpBox.setFromObject(mesh);
      if (tmpBox.isEmpty()) return;
      const centerY = (tmpBox.min.y + tmpBox.max.y) / 2;
      const band = Math.max(0, Math.min(2, Math.floor(centerY / F)));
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


  // ---------- 双出口：救护车卸货通道/西翼安全门 + 启动点（发电机房/智能机房）+ 红色应急灯 ----------
  const alarmMats: THREE.MeshStandardMaterial[] = [];
  const sideExits = [
    buildSideExit(b, 0, '西翼安全门', -27.72, 0, 11.5, Math.PI / 2, hm.darkMetal),
    buildSideExit(b, 1, '救护车卸货通道', 27.72, 0, 11.5, -Math.PI / 2, hm.darkMetal),
  ];
  const switchPoints = [
    buildSwitchPoint(b, 0, '备用发电机房启动', -20.72, 0, 13.72, Math.PI),
    buildSwitchPoint(b, 1, '3F智能机房启动', 12.72, F * 2, 13.72, Math.PI),
  ];
  b.exitSign(-18, 3.1, 13.68, Math.PI, 'GENERATOR 备用发电机房');
  for (let f = 0; f < 3; f++) {
    buildAlarmLamp(b, -14, f * F + 3.35, -7.2, 0, alarmMats);
    buildAlarmLamp(b, 14, f * F + 3.35, -7.2, 0, alarmMats);
    buildAlarmLamp(b, -14, f * F + 3.35, 8.8, Math.PI, alarmMats);
    buildAlarmLamp(b, 14, f * F + 3.35, 8.8, Math.PI, alarmMats);
  }
  keys.sort((a, b2) => a.id - b2.id);
  notes.sort((a, b2) => a.id - b2.id);
  return {
    mapId: 'hospital',
    group: b.group,
    colliders: b.colliders,
    candles: b.candles,
    keys,
    keySpots,
    notes,
    wardrobes,
    roomDoors,
    doorPos: new THREE.Vector3(0, 0, 13.35),
    sideExits, switchPoints, alarmMats,
    doorChains: chains,
    waypoints,
    ghostSpawns,
    rooms: rooms.map((r) => ({ name: r.name, floor: r.floor, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 })),
    auditMeshes,
    standables: b.standables,
    edges,
    dust,
    doorways: doors.map((d) => ({ floor: d.floor, x: d.x, z: d.z, nx: d.nx, nz: d.nz })),
    breathers,
  };
}
