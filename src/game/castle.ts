import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CASTLE, STAIRS, type MapId } from './config';
import { createMaterials, repeatMat, type CastleMaterials } from './textures';
import { buildHospital, hospitalGroundCandidates } from './hospital';
import { buildSchool, schoolGroundCandidates } from './school';
import { buildHouse, houseGroundCandidates } from './house';
import { buildCastleNew, castleGroundCandidates } from './castleNew';
import type { ScannedPlacement } from './scanned';

export const DOOR_OPEN_ANGLE = 2.88; // 165°贴墙开足,不挡过道
export interface Collider {
  minX: number; maxX: number; minZ: number; maxZ: number;
  minY: number; maxY: number;
  blocksSight: boolean;
  tag?: string; // 'wall' | 'rail'（穿模审计分类用）
  seg?: [number, number, number, number]; // 门扇线段碰撞(斜开时不用包围盒堵过道)
}

export interface Candle { pos: THREE.Vector3; flame: THREE.Mesh; glow: THREE.Sprite; phase: number; kind: 'candle' | 'tube' }
export interface KeyItem { id: number; group: THREE.Group; pos: THREE.Vector3; taken: boolean; floor: number; room: string; glint?: THREE.MeshStandardMaterial; inWardrobe?: number }
/** 钥匙/门禁卡候选点（每局按种子抽取摆放）：家具面平躺或柜内（wardrobeId） */
export interface KeySpot {
  floor: number; room: string; roomKey: string;
  x: number; y: number; z: number; ry: number; // y=家具表面高度（柜内为柜前点，摆放时用 keySpot）
  wardrobeId?: number;
}
export interface NoteItem {
  id: number; group: THREE.Group; pos: THREE.Vector3; floor: number;
  title: string; text: string; taken: boolean;
}
export interface RoomDoor {
  id: number; floor: number; x: number; z: number; nx: number; nz: number;
  width: number; leafW?: number; leafH?: number; pivot: THREE.Group; swing: 1 | -1; initialAnim: number;
  collider: Collider; // 动态碰撞：关门挡人挡视线，开门缩到铰链侧
  lockMesh?: THREE.Group; // 学校解谜挂锁视觉（engine 按锁定状态显隐）
}
export interface Wardrobe {
  id: number; pos: THREE.Vector3; front: THREE.Vector3; floor: number;
  doorL: THREE.Object3D; doorR: THREE.Object3D; // 铰链枢轴组（开柜动画旋转）
  keySpot: THREE.Vector3; // 柜内搁板面世界坐标（藏钥匙用）
  facing: THREE.Vector3;
  kind?: 'wardrobe' | 'bed'; // bed=床底躲藏（旧宅），复用躲藏公平规则
}
export interface Waypoint { x: number; y: number; z: number; floor: number }

/** 女鬼随机出生候选点（已避开墙/家具/躲藏柜/楼梯，并保证与玩家出生点公平距离） */
export interface GhostSpawnCandidate {
  x: number; y: number; z: number; floor: number; room: string;
}

/** 可站立家具顶面（统一登记表）：定向矩形 + 顶高，跳上桌/沙发/箱子靠它采样地面 */
export interface Standable {
  cx: number; cz: number; // 世界中心
  hw: number; hd: number; // 本地半宽/半深
  cos: number; sin: number; // 朝向 ry 的 cos/sin
  topY: number;
}

/** 房间平面矩形（小地图绘制用） */
export interface MapRoom {
  name: string; floor: number;
  x0: number; x1: number; z0: number; z1: number;
}

export interface AuditMesh {
  min: [number, number, number]; max: [number, number, number];
  root: number; transparent: boolean; name: string;
}

/** 双出口：分支侧门（合闸解锁）与合闸点（>=7 把长按读条） */
export interface SideExit {
  id: number; name: string; pos: THREE.Vector3;
  lampMat: THREE.MeshStandardMaterial; // 红=锁定 绿=解锁（engine 改 emissive）
}
export interface SwitchPoint {
  id: number; name: string; pos: THREE.Vector3;
  lampMat: THREE.MeshStandardMaterial;
}

export interface CastleData {
  mapId: MapId;
  group: THREE.Group;
  colliders: Collider[];
  candles: Candle[];
  keys: KeyItem[];
  keySpots: KeySpot[]; // 每局随机候选池（engine 按种子抽 3/3/4）
  notes: NoteItem[];
  wardrobes: Wardrobe[];
  roomDoors: RoomDoor[]; // 房间门（交互开/关，女鬼能推开，联机同步）
  doorPos: THREE.Vector3;
  doorChains: THREE.Group;
  waypoints: Waypoint[];
  ghostSpawns: GhostSpawnCandidate[];
  rooms: MapRoom[]; // 45 间房平面（小地图房间轮廓/房名）
  doorways: { floor: number; x: number; z: number; nx: number; nz: number }[]; // 全部房门门洞（审计可开可进）
  auditMeshes: AuditMesh[]; // 合并前逐物件包围盒（穿模审计脚本用）
  standables: Standable[];
  edges: Map<number, number[]>;
  dust: THREE.Points;
  windowGlass?: THREE.MeshStandardMaterial; // 窗户玻璃材质（闪电时同步骤亮）
  breathers?: THREE.Object3D[]; // 医院病人胸口（极轻微呼吸起伏）
  sideExits?: SideExit[]; // 双出口分支侧门
  switchPoints?: SwitchPoint[]; // 合闸点
  alarmMats?: THREE.MeshStandardMaterial[]; // 警报灯材质（合闸后频闪）
  puzzle?: PuzzleData; // 学校 5 节点解谜（仅学校图）
  fxGroup?: THREE.Group; // 重画质效果组（湿反光条/体积光/暖窗光）：低/中档整组关保帧率
  rain?: THREE.Points; // 学校室外雨丝（engine 下落动画+画质分档减量）
  houseWindows?: { id: number; sash: THREE.Group; baseY: number }[]; // 旧宅可开关窗扇
  houseAnomaly?: THREE.Group; // 旧宅阶段空间异变组
  scannedPlacements?: ScannedPlacement[]; // 最高档真实扫描道具登记（engine 懒加载）
  studentStats?: { // 学校教室坐满学生审计（每间教室座位数/学生数）
    rooms: { code: string; name: string; seats: number; students: number }[];
    totalSeats: number; totalStudents: number;
  };
}

/** 学校解谜交互点（engine 状态机按 id 推进） */
export interface PuzzlePoint { id: string; pos: THREE.Vector3; label: string }
export interface PuzzleData {
  points: PuzzlePoint[];
  doorIdByCode: Record<string, number>; // 房间号 -> roomDoor id
  stairDoorIds: { floor: number; id: number }[]; // 各层楼梯铁门
  uvDigitsMat: THREE.MeshBasicMaterial; // UV 荧光数字（engine 按 UV 模式/距离改 opacity，贴图按种子重绘）
  uvDigitsCanvas: HTMLCanvasElement;
  uvChemMat?: THREE.MeshBasicMaterial;
  uvChemCanvas?: HTMLCanvasElement;
  sideDoorColliders: Collider[]; // 1F 通往操场侧门碰撞（解锁后 engine 移除）
  sideDoorLeaves: THREE.Group[]; // 侧门门扇（解锁后旋转打开）
  gatePos: THREE.Vector3; // 操场中央铁门
  gateCollider: Collider;
  gateLeaf: THREE.Group;
  gateLampMats: THREE.MeshStandardMaterial[]; // 门顶警示灯
  propGroups: Record<string, THREE.Group>; // 关键道具模型（拾取后隐藏）
}

/** 侧门视觉：门框+门扇+EXIT 灯箱+状态灯，贴墙面（ry 为朝向室内的法线方向） */
export function buildSideExit(
  b: Builder, id: number, name: string,
  x: number, y: number, z: number, ry: number, leafMat: THREE.Material,
): SideExit {
  const g = new THREE.Group();
  g.position.set(x, y, z); g.rotation.y = ry;
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3f42, roughness: 0.6, metalness: 0.5 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.7, 0.18), frameMat);
  frame.position.y = 1.35; g.add(frame);
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.45, 0.1), leafMat);
  leaf.position.set(0, 1.23, 0.08); leaf.castShadow = true; g.add(leaf);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.09, 0.07),
    new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.35, metalness: 0.8 }));
  bar.position.set(0, 1.05, 0.17); g.add(bar); // 推杆
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x330d0d, emissive: 0xff2a1e, emissiveIntensity: 1.6, roughness: 0.4,
  });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.1), lampMat);
  lamp.position.set(0, 2.88, 0.1); g.add(lamp);
  b.group.add(g);
  b.exitSign(x + Math.sin(ry) * 0.16, y + 3.15, z + Math.cos(ry) * 0.16, ry);
  return { id, name, pos: new THREE.Vector3(x, y, z), lampMat };
}

/** 警报灯（合闸后全楼频闪，engine 驱动 emissiveIntensity） */
export function buildAlarmLamp(
  b: Builder, x: number, y: number, z: number, ry: number,
  mats: THREE.MeshStandardMaterial[],
) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x2a0d0d, emissive: 0xff2015, emissiveIntensity: 0.06, roughness: 0.4,
  });
  mats.push(mat);
  const g = new THREE.Group();
  g.position.set(x, y, z); g.rotation.y = ry;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.6, metalness: 0.5 }));
  g.add(base);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), mat);
  dome.position.set(0, -0.08, 0.06); dome.scale.y = 0.8; g.add(dome);
  b.group.add(g);
}

/** 合闸点视觉：配电箱+大闸刀+状态灯，贴墙面 */
export function buildSwitchPoint(
  b: Builder, id: number, name: string,
  x: number, y: number, z: number, ry: number,
): SwitchPoint {
  const g = new THREE.Group();
  g.position.set(x, y, z); g.rotation.y = ry;
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x4a4238, roughness: 0.55, metalness: 0.55 });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.5, 0.22), boxMat);
  panel.position.y = 1.45; panel.castShadow = true; g.add(panel);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.8 }));
  slot.position.set(0, 1.45, 0.13); g.add(slot);
  const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8),
    new THREE.MeshStandardMaterial({ color: 0x9a3b2e, roughness: 0.5, metalness: 0.4 }));
  lever.position.set(0, 1.72, 0.2); lever.rotation.x = 0.5; g.add(lever);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xb03a2a, roughness: 0.45 }));
  knob.position.set(0, 1.95, 0.36); g.add(knob);
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x33240d, emissive: 0xffa51e, emissiveIntensity: 0.25, roughness: 0.4,
  });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.1), lampMat);
  lamp.position.set(0, 2.38, 0.12); g.add(lamp);
  b.group.add(g);
  return { id, name, pos: new THREE.Vector3(x, y, z), lampMat };
}

const F = CASTLE.floorH;
/** 新古堡（山字型 68×48m）：真实坐标建模不再缩放，单层总高 5.4m（净高 5.0+楼板 0.4） */
export const CASTLE_SCALE = { xz: 1, y: 1 };
export const castleFloorH = 5.4;

/** 家具顶面登记表（buildCastle 时填充，groundHeightAt 采样用） */
let STANDABLES: Standable[] = [];
/** 当前地图（地面采样分支：古堡蓝图庭院/大楼梯 vs 医院原布局） */
let CURRENT_MAP: MapId = 'castle';

/**
 * 某平面位置所有可能的地面高度（各层楼板 + 楼梯台阶 + 家具顶面）。
 * 正常狭窄折返楼梯（参考老式住宅/城堡仆人梯/医院后勤梯）：
 * 每段宽 1.05m、20 级踢面（高 0.20m）+ 19 级踏面（进深 0.27m），
 * 水平长度 5.13m 升一层 4m，坡度约 36.5°；两段之间是开放井道+栏杆，
 * 折返平台深度远大于梯段宽。台阶为实体阶梯剖面（非悬空薄板）。
 * 西梯：外段 x[-21.75,-20.70] 1F→2F 南低（z=0.93）北高（z=-4.20）；
 *       内段 x[-18.83,-17.78] 2F→3F 北低（z=-4.20）南高（z=0.93）；
 *       中间井道 x[-20.70,-18.83] 上下通透（栏杆防坠）。
 * 东梯镜像：外段 x[20.70,21.75] 1F→2F 北低（z=-0.93）南高（z=4.20）；
 *       内段 x[17.78,18.83] 2F→3F 南低（z=4.20）北高（z=-0.93）。
 */
const STAIR_RUN = 5.13; // 19 级踏面 × 0.27m
const STAIR_TREAD = 0.27;
const STAIR_RISER = 0.2;
function stairHeights(u: number, y0: number): number[] {
  if (u <= 0) return [y0];
  if (u >= STAIR_RUN) return [y0 + F];
  const idx = Math.min(18, Math.floor(u / STAIR_TREAD));
  // 同时给台阶顶面与连续坡面：走路贴台阶、跳跃落地不穿层（选高逻辑按容差取）
  return [y0 + (idx + 1) * STAIR_RISER, y0 + (u / STAIR_RUN) * F];
}
export function groundCandidates(x: number, z: number, includeFurniture = true): number[] {
  if (CURRENT_MAP === 'castle') {
    return castleGroundCandidates(x, z, STANDABLES, includeFurniture);
  }
  if (CURRENT_MAP === 'school') {
    return schoolGroundCandidates(x, z, STANDABLES, includeFurniture);
  }
  if (CURRENT_MAP === 'house') {
    return houseGroundCandidates(x, z, STANDABLES, includeFurniture);
  }
  return hospitalGroundCandidates(x, z, STANDABLES, includeFurniture);
}

function groundCandidatesInner(x: number, z: number, includeFurniture = true): number[] {
  const out = [0];
  if (CURRENT_MAP === 'castle') {
    // 蓝图中央庭院：2F/3F 楼板开口，庭院内只有 1F 地面（翻栏杆跳下直落庭院）
    if (Math.abs(x) < 7 && Math.abs(z) < 7) {
      if (includeFurniture) {
        for (const st of STANDABLES) {
          const dx = x - st.cx, dz = z - st.cz;
          if (dx * dx + dz * dz > 9) continue;
          const lx = dx * st.cos - dz * st.sin;
          const lz = dx * st.sin + dz * st.cos;
          if (Math.abs(lx) <= st.hw + 0.1 && Math.abs(lz) <= st.hd + 0.1) out.push(st.topY);
        }
      }
      return out;
    }
    // 蓝图正门大楼梯：宽 4.6m，z 14.5(低,1F) -> 9.4(高,2F)，台阶+坡面双候选
    if (Math.abs(x) < 2.3 && z > 9.0 && z < 14.6) {
      const u = Math.min(5.1, Math.max(0, 14.5 - z));
      const idx = Math.min(19, Math.floor(u / 0.255));
      out.push((idx + 1) * 0.2, (u / 5.1) * F);
      if (z <= 9.4) out.push(F);
      return out;
    }
  }
  const inWest = x >= STAIRS.west.xMin && x <= STAIRS.west.xMax && z >= STAIRS.west.zMin && z <= STAIRS.west.zMax;
  const inEast = x >= STAIRS.east.xMin && x <= STAIRS.east.xMax && z >= STAIRS.east.zMin && z <= STAIRS.east.zMax;
  if (!inWest && !inEast) {
    for (let f = 1; f < CASTLE.floors; f++) out.push(F * f);
  }
  if (inWest) {
    if (x < -20.7) { // 外段 1F→2F
      if (z >= 0.93) { /* 南入口地面：只有 1F */ }
      else if (z >= -4.2) out.push(...stairHeights(0.93 - z, 0));
      else out.push(F); // 北折返平台 2F
    } else if (x > -18.83) { // 内段 2F→3F
      if (z >= 0.93) out.push(F * 2); // 南到达平台 3F
      else if (z >= -4.2) out.push(...stairHeights(z + 4.2, F));
      else out.push(F); // 北折返平台 2F
    } else { // 中间开放井道：南北两端有平台楼板，中间直通 1F 地面
      if (z <= -4.2) out.push(F);
      else if (z >= 0.93) out.push(F * 2);
    }
  }
  if (inEast) {
    if (x > 20.7) { // 外段 1F→2F
      if (z <= -0.93) { /* 北入口地面 */ }
      else if (z <= 4.2) out.push(...stairHeights(z + 0.93, 0));
      else out.push(F); // 南折返平台 2F
    } else if (x < 18.83) { // 内段 2F→3F
      if (z <= -0.93) out.push(F * 2); // 北到达平台 3F
      else if (z <= 4.2) out.push(...stairHeights(4.2 - z, F));
      else out.push(F); // 南折返平台 2F
    } else {
      if (z >= 4.2) out.push(F);
      else if (z <= -0.93) out.push(F * 2);
    }
  }
  if (includeFurniture) {
    for (const st of STANDABLES) {
      const dx = x - st.cx, dz = z - st.cz;
      if (dx * dx + dz * dz > 9) continue; // 粗筛：家具半对角 < 3m
      const lx = dx * st.cos - dz * st.sin;
      const lz = dx * st.sin + dz * st.cos;
      // 中心略出边缘（+0.1）仍算站在上面，窄家具不掉边
      if (Math.abs(lx) <= st.hw + 0.1 && Math.abs(lz) <= st.hd + 0.1) out.push(st.topY);
    }
  }
  return out;
}

/**
 * 结合当前高度选地面：取不超过当前高度+容差的最高面，避免瞬移楼层。
 * tolerance：走路步上台阶/家具救援用大值；空中落地用小值，
 * 防止跳不到的高度（钢琴盖等）把玩家吸上去。
 */
export function groundHeightAt(
  x: number, z: number, currentY: number,
  opts: { tolerance?: number; furniture?: boolean } = {},
): number {
  const tol = opts.tolerance ?? 0.55;
  const cands = groundCandidates(x, z, opts.furniture ?? true).sort((a, b) => b - a);
  for (const c of cands) if (c <= currentY + tol) return c;
  return cands[cands.length - 1];
}

/** 2D 线段与 AABB 相交（视线检测） */
function segHitsBox(x1: number, z1: number, x2: number, z2: number, c: Collider): boolean {
  const dx = x2 - x1, dz = z2 - z1;
  let tMin = 0, tMax = 1;
  if (Math.abs(dx) < 1e-8) {
    if (x1 < c.minX || x1 > c.maxX) return false;
  } else {
    let t1 = (c.minX - x1) / dx, t2 = (c.maxX - x1) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  if (Math.abs(dz) < 1e-8) {
    if (z1 < c.minZ || z1 > c.maxZ) return false;
  } else {
    let t1 = (c.minZ - z1) / dz, t2 = (c.maxZ - z1) / dz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  // 只忽略贴着端点 0.4m 内的命中（站在门口不算被挡）；
  // 旧版按比例忽略 9%，长边上离节点 1m 的书架/墙会被误判通视，女鬼朝墙直行卡住
  const len = Math.hypot(dx, dz);
  return tMax * len > 0.4 && tMin * len < len - 0.4;
}

export function hasLineOfSight(
  colliders: Collider[],
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  opts: { coverHeight?: number; bodyBlock?: boolean; ignoreRoomDoors?: boolean } = {},
): boolean {
  if (Math.abs(ay - by) > 2.2) return false; // 不同楼层互不可见（楼梯口近距离由距离感知兜底）
  const y = Math.min(ay, by);
  for (const c of colliders) {
    if (c.tag === 'stairbody') continue; // 台阶实体不挡视线（楼梯上抓人判定）
    if (opts.ignoreRoomDoors && c.tag === 'roomdoor') continue; // 建图寻路：门女鬼能推开
    // 蹲下时低矮家具（柜台/病床/桌子，顶高 ≥ coverHeight）也能挡住女鬼视线；
    // 站立时只有高件（墙/衣柜/书架，blocksSight）挡视线
    const blocks = c.blocksSight
      || (opts.bodyBlock && c.maxY >= y + 1.05 && c.minY <= y + 1.9)
      || (opts.coverHeight !== undefined && c.maxY >= y + opts.coverHeight && c.minY <= y + 1.1);
    if (!blocks) continue;
    if (c.maxY < y + 0.5 || c.minY > y + 1.7) continue;
    if (segHitsBox(ax, az, bx, bz, c)) return false;
  }
  return true;
}

export class Builder {
  readonly mapId: MapId;
  get hosp() { return this.mapId === 'hospital'; }
  get school() { return this.mapId === 'school'; }
  group = new THREE.Group();
  colliders: Collider[] = [];
  standables: Standable[] = [];
  /** 最高档真实扫描道具登记（碰撞仍走原碰撞体，加载失败保留程序道具） */
  scannedPlacements: ScannedPlacement[] = [];
  scanned(model: string, x: number, y: number, z: number, opts: Omit<ScannedPlacement, 'model' | 'x' | 'y' | 'z'> = {}) {
    this.scannedPlacements.push({ model, x, y, z, ...opts });
  }
  /** 标记程序道具组：扫描模型加载成功后隐藏（被真实模型替换），失败则保留 */
  replaceable<T extends THREE.Object3D>(obj: T): T {
    obj.userData.replaceable = true;
    return obj;
  }

  /** 登记可站立顶面：本地偏移 (offX,offZ) 按 ry 旋转到世界坐标 */
  registerStandable(
    x: number, z: number, hw: number, hd: number, ry: number, topY: number,
    offX = 0, offZ = 0,
  ) {
    const cos = Math.cos(ry), sin = Math.sin(ry);
    this.standables.push({
      cx: x + offX * cos + offZ * sin,
      cz: z - offX * sin + offZ * cos,
      hw, hd, cos, sin, topY,
    });
  }
  candles: Candle[] = [];
  bedSpots: { x: number; y: number; z: number; ry: number }[] = []; // 病床登记（放病人用）
  mats: CastleMaterials;
  private glowTex: THREE.Texture;
  private geoCache = new Map<string, THREE.BufferGeometry>();
  // 小件共享材质（钥匙 / 书本 / 盾牌纹章）
  readonly keyBrass = new THREE.MeshStandardMaterial({ color: 0xb08a3e, metalness: 0.85, roughness: 0.38, envMapIntensity: 1.0 });
  readonly matteBlack = new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.3, roughness: 0.5 });
  readonly crimson: THREE.MeshStandardMaterial; // 古堡褪色暗红 / 医院病态灰绿（床单/窗帘）
  readonly redCross = new THREE.MeshStandardMaterial({ color: 0x8e2f2a, roughness: 0.7 });
  readonly bookMats = [0x4c2a28, 0x2c3628, 0x2a3040, 0x453723].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }),
  );
  private flameMat: THREE.MeshBasicMaterial;

  private boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
    const k = `b${w},${h},${d}`;
    let g = this.geoCache.get(k);
    if (!g) { g = new THREE.BoxGeometry(w, h, d); this.geoCache.set(k, g); }
    return g;
  }
  private cylGeo(rT: number, rB: number, h: number, seg: number): THREE.BufferGeometry {
    const k = `c${rT},${rB},${h},${seg}`;
    let g = this.geoCache.get(k);
    if (!g) { g = new THREE.CylinderGeometry(rT, rB, h, seg); this.geoCache.set(k, g); }
    return g;
  }

  constructor(mapId: MapId = 'castle') {
    this.mapId = mapId;
    this.crimson = new THREE.MeshStandardMaterial({
      color: this.hosp ? 0x46584c : 0x471820, roughness: 0.92,
    });
    this.flameMat = new THREE.MeshBasicMaterial({ color: this.hosp ? 0xd8f2e2 : 0xffc266 });
    this.mats = createMaterials(mapId);
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    if (this.school) {
      g.addColorStop(0, 'rgba(220,235,255,1)');
      g.addColorStop(0.35, 'rgba(160,190,225,0.4)');
      g.addColorStop(1, 'rgba(130,165,210,0)');
    } else if (this.hosp) {
      g.addColorStop(0, 'rgba(205,240,220,1)');
      g.addColorStop(0.35, 'rgba(140,210,180,0.4)');
      g.addColorStop(1, 'rgba(110,190,160,0)');
    } else {
      g.addColorStop(0, 'rgba(255,190,110,1)');
      g.addColorStop(0.35, 'rgba(255,140,50,0.45)');
      g.addColorStop(1, 'rgba(255,110,30,0)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this.glowTex = new THREE.CanvasTexture(c);
  }

  box(
    w: number, h: number, d: number,
    mat: THREE.Material | THREE.Material[],
    x: number, y: number, z: number,
    opts: { collide?: boolean; blocksSight?: boolean; ry?: number; shadow?: boolean; tag?: string } = {},
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.boxGeo(w, h, d), mat);
    mesh.position.set(x, y, z);
    if (opts.ry) mesh.rotation.y = opts.ry;
    mesh.receiveShadow = true;
    mesh.castShadow = opts.shadow ?? false;
    this.group.add(mesh);
    if (opts.collide) {
      const c = Math.abs(Math.cos(opts.ry ?? 0)), s = Math.abs(Math.sin(opts.ry ?? 0));
      const hw = (w * c + d * s) / 2, hd = (w * s + d * c) / 2;
      this.colliders.push({
        minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
        minY: y - h / 2, maxY: y + h / 2,
        blocksSight: opts.blocksSight ?? h > 1.35,
        tag: opts.tag,
      });
    }
    return mesh;
  }

  cyl(
    rTop: number, rBot: number, h: number, mat: THREE.Material,
    x: number, y: number, z: number,
    opts: { collide?: boolean; seg?: number; shadow?: boolean } = {},
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.cylGeo(rTop, rBot, h, opts.seg ?? 12), mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    mesh.castShadow = opts.shadow ?? false;
    this.group.add(mesh);
    if (opts.collide) {
      const r = Math.max(rTop, rBot);
      this.colliders.push({
        minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
        minY: y - h / 2, maxY: y + h / 2, blocksSight: h > 1.35,
      });
    }
    return mesh;
  }

  invisibleCollider(minX: number, maxX: number, minZ: number, maxZ: number, minY: number, maxY: number, tag?: string) {
    this.colliders.push({ minX, maxX, minZ, maxZ, minY, maxY, blocksSight: false, tag });
  }

  /**
   * 一段带门洞的墙。axis='x' 表示墙沿 x 方向延伸（固定 z），'z' 反之。
   * gaps 为沿墙方向的门洞区间，洞口上方自动加门楣。
   */
  wall(
    axis: 'x' | 'z', fixed: number, from: number, to: number,
    baseY: number, gaps: [number, number][], mat: THREE.MeshStandardMaterial,
    thickness = 0.36,
    opts: { height?: number; doorH?: number } = {},
  ) {
    const wallH = opts.height ?? F; // 新古堡 5.4m；医院默认 4m 不变
    const doorH = opts.doorH ?? 2.45; // 新古堡门洞高 2.8m；医院默认不变
    const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
    const segments: [number, number][] = [];
    let cur = from;
    for (const [a, b] of sorted) {
      if (a > cur) segments.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < to) segments.push([cur, to]);

    const place = (a: number, b: number, y0: number, y1: number, useMat = mat) => {
      const len = b - a, mid = (a + b) / 2, h = y1 - y0;
      const m = repeatMat(useMat, Math.max(0.6, len / 3.2), h / 3);
      if (axis === 'x') {
        this.box(len, h, thickness, m, mid, y0 + h / 2, fixed, { collide: true, blocksSight: h > 1.2, tag: 'wall' });
      } else {
        this.box(thickness, h, len, m, fixed, y0 + h / 2, mid, { collide: true, blocksSight: h > 1.2, tag: 'wall' });
      }
    };
    for (const [a, b] of segments) {
      if (this.hosp) {
        // 医院墙面分段：下半 1.3m 病态绿漆瓷砖 + 上半斑驳冷白，中间压条
        place(a, b, baseY, baseY + 1.3, this.mats.wallLower);
        place(a, b, baseY + 1.3, baseY + wallH);
        const len = b - a, mid = (a + b) / 2;
        if (axis === 'x') this.box(len, 0.07, thickness + 0.05, this.mats.iron, mid, baseY + 1.32, fixed);
        else this.box(thickness + 0.05, 0.07, len, this.mats.iron, fixed, baseY + 1.32, mid);
      } else {
        place(a, b, baseY, baseY + wallH);
      }
    }
    for (const [a, b] of sorted) {
      place(a, b, baseY + doorH, baseY + wallH); // 门楣
      // 门框：古堡木门框 / 医院金属门框
      const frameMat = this.hosp || this.school ? this.mats.iron : this.mats.darkWood; // 学校门洞框生锈铁/冷灰
      for (const edge of [a + 0.06, b - 0.06]) {
        if (axis === 'x') this.box(0.12, doorH, thickness + 0.1, frameMat, edge, baseY + doorH / 2, fixed);
        else this.box(thickness + 0.1, doorH, 0.12, frameMat, fixed, baseY + doorH / 2, edge);
      }
    }
  }

  // ---- 写实度升级：假 AO 接触阴影 / 月光光束 / 细节道具（静态合并，几乎不加 draw call） ----
  private aoMat: THREE.MeshBasicMaterial | null = null;
  private shaftMat: THREE.MeshBasicMaterial | null = null;

  /** 家具底部接触阴影（径向渐变暗斑），让家具落地不漂浮 */
  aoDisc(x: number, y: number, z: number, w: number, d: number, ry = 0) {
    if (!this.aoMat) {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 8, 64, 64, 64);
      grad.addColorStop(0, 'rgba(0,0,0,0.55)');
      grad.addColorStop(0.7, 'rgba(0,0,0,0.32)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
      this.aoMat = new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false,
      });
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.35, d * 1.5), this.aoMat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = ry;
    m.position.set(x, y + 0.012, z);
    m.renderOrder = 1;
    this.group.add(m);
  }

  private signMat(text: string, sub: string): THREE.MeshBasicMaterial {
    const c = document.createElement('canvas'); c.width = 512; c.height = 192;
    const g = c.getContext('2d')!;
    g.fillStyle = '#20282a'; g.fillRect(0, 0, 512, 192);
    g.strokeStyle = 'rgba(180,205,195,0.5)'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 176);
    g.fillStyle = '#cfe3da'; g.textAlign = 'center';
    g.font = 'bold 68px sans-serif'; g.fillText(text, 256, 88);
    g.font = '40px sans-serif'; g.fillStyle = 'rgba(190,215,205,0.75)';
    g.fillText(sub, 256, 148);
    // 污渍
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(20,26,22,${0.1 + Math.random() * 0.2})`;
      g.beginPath(); g.ellipse(Math.random() * 512, Math.random() * 192, 8 + Math.random() * 26, 5 + Math.random() * 12, 0, 0, 7); g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({ map: tex });
  }

  /** 细节道具批量：医院管道/扶手/门牌/灭火器/暖气/通风口/排水口；古堡挂毯/烛泪/地毯边 */
  detailProps() {
    const iron = this.mats.iron;
    for (let f = 0; f < 3; f++) {
      const y = f * F;
      if (this.hosp) {
        // 走廊墙面扶手栏（大厅南北墙，避开门洞分段）
        for (const sz of [-1, 1]) for (const segX of [-11, -3.3, 3.3, 11]) {
          this.box(4.6, 0.09, 0.09, iron, segX, y + 0.92, sz * 8.72);
          for (const bx of [-2, 0, 2]) this.box(0.05, 0.05, 0.16, iron, segX + bx, y + 0.88, sz * 8.8);
        }
        // 天花管道 + 阀门（大厅北侧）
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 17, 8), iron);
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0, y + 3.42, -8.55);
        this.group.add(pipe);
        const pipe2 = pipe.clone(); pipe2.scale.setScalar(0.65); pipe2.position.z = -8.3;
        this.group.add(pipe2);
        for (const vx of [-6, 0.5, 6.5]) {
          const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.03, 6, 14), this.redCross);
          wheel.position.set(vx, y + 3.18, -8.5);
          this.group.add(wheel);
          this.cyl(0.035, 0.035, 0.24, iron, vx, y + 3.3, -8.52, { seg: 6 });
        }
        // 科室门牌（大厅墙面）
        const signs: [string, string][] = [
          ['急诊科', 'EMERGENCY'], ['放射科', 'RADIOLOGY'], ['手术室', 'OPERATING'],
          ['精神科', 'PSYCHIATRY'], ['药 房', 'PHARMACY'], ['停尸间', 'MORGUE'],
        ];
        const [t1, s1] = signs[(f * 2) % signs.length];
        const [t2, s2] = signs[(f * 2 + 1) % signs.length];
        const sign1 = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.43), this.signMat(t1, s1));
        sign1.position.set(-3.3, y + 2.15, -8.8);
        this.group.add(sign1);
        const sign2 = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.43), this.signMat(t2, s2));
        sign2.position.set(3.3, y + 2.15, 8.8);
        sign2.rotation.y = Math.PI;
        this.group.add(sign2);
        // 公告栏（大厅西墙）
        const board = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.15),
          this.signMat('通 知', 'NOTICE · 1997'));
        board.position.set(-8.8, y + 1.95, 0);
        board.rotation.y = Math.PI / 2;
        this.group.add(board);
        // 灭火器 + 垃圾桶（大厅角落）
        for (const [ex, ez] of [[-8.35, -8.35], [8.35, 8.35]] as const) {
          this.cyl(0.085, 0.095, 0.46, this.redCross, ex, y + 0.23, ez, { seg: 10 });
          this.cyl(0.03, 0.03, 0.12, this.matteBlack, ex, y + 0.52, ez, { seg: 6 });
          this.cyl(0.19, 0.15, 0.5, iron, ex + 0.55, y + 0.25, ez, { seg: 10 });
        }
        // 暖气片（北带房间窗下）
        for (const wx of [-13.2, -6.6, 6.6, 13.2]) {
          for (let i = 0; i < 7; i++) {
            this.box(0.16, 0.62, 0.12, iron, wx - 0.66 + i * 0.22, y + 0.45, -15.55);
          }
          this.box(1.6, 0.07, 0.14, iron, wx, y + 0.79, -15.55);
        }
        // 吊顶通风口 + 地面排水口
        for (const vx of [-5.5, 5.5]) {
          this.box(1.1, 0.05, 0.6, this.matteBlack, vx, y + F - 0.06, 0);
          for (let i = 0; i < 5; i++) this.box(1.0, 0.02, 0.05, iron, vx, y + F - 0.1, -0.2 + i * 0.1);
        }
        for (const [dx, dz] of [[-7.5, -7.5], [7.5, 7.5]] as const) {
          this.cyl(0.22, 0.22, 0.02, this.matteBlack, dx, y + 0.012, dz, { seg: 14 });
          for (let i = 0; i < 4; i++) this.box(0.36, 0.012, 0.04, iron, dx, y + 0.026, dz - 0.12 + i * 0.08);
        }
      } else {
        // 古堡：大厅挂毯（南北墙）+ 地毯磨损边框
        for (const sz of [-1, 1]) {
          const tap = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 2.5), this.mats.banner);
          tap.position.set(sz * 3.3, y + 2.0, sz * 8.8);
          tap.rotation.y = sz < 0 ? 0 : Math.PI;
          tap.rotation.z = (f - 1) * 0.03;
          this.group.add(tap);
          this.cyl(0.035, 0.035, 1.7, this.mats.brass, sz * 3.3, y + 3.28, sz * 8.78, { seg: 6 })
            .rotation.z = Math.PI / 2;
        }
        // 踢脚线（大厅四墙基座压暗收边）
        for (const sz of [-1, 1]) {
          this.box(17.6, 0.22, 0.06, this.mats.darkWood, 0, y + 0.11, sz * 8.8);
          this.box(0.06, 0.22, 17.6, this.mats.darkWood, sz * 8.8, y + 0.11, 0);
        }
      }
      // 两图：开关插座（大厅门洞旁）+ 墙角假 AO 竖条
      for (const dx of [-6.6, 0, 6.6]) for (const sz of [-1, 1]) {
        this.box(0.14, 0.2, 0.04, this.mats.clothWhite, dx + 1.05, y + 1.25, sz * 8.8);
      }
    }
  }

  candle(x: number, y: number, z: number, wallMount = true) {
    if (this.hosp) { this.tubeWall(x, y, z, wallMount); return; }
    const g = new THREE.Group();
    g.name = wallMount ? 'candle-wall' : 'candle-stand';
    g.position.set(x, y, z);
    if (wallMount) {
      const bracket = new THREE.Mesh(this.boxGeo(0.06, 0.34, 0.06), this.mats.iron);
      bracket.position.y = -0.1;
      g.add(bracket);
    }
    if (!wallMount) {
      // 烛台底盘：向下探 0.04 落到桌面（调用点 y+0.86、桌面 0.825）
      const dish = new THREE.Mesh(this.cylGeo(0.075, 0.09, 0.04, 10), this.mats.brass);
      dish.position.y = -0.02;
      g.add(dish);
    }
    const wax = new THREE.Mesh(this.cylGeo(0.035, 0.045, 0.24, 8), this.mats.candleWax);
    wax.position.y = 0.14;
    g.add(wax);
    const flame = new THREE.Mesh(this.geoCache.get('flame') ?? (() => {
      const fg = new THREE.SphereGeometry(0.045, 8, 8);
      this.geoCache.set('flame', fg);
      return fg;
    })(), this.flameMat);
    flame.scale.set(0.7, 1.9, 0.7);
    flame.position.y = 0.34;
    g.add(flame);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(0.95, 0.95, 1);
    glow.position.y = 0.34;
    g.add(glow);
    this.group.add(g);
    this.candles.push({
      pos: new THREE.Vector3(x, y + 0.34, z),
      flame, glow, phase: Math.random() * Math.PI * 2, kind: 'candle',
    });
  }

  /** 医院壁挂荧光灯：金属罩 + 竖直灯管（独立 emissive 材质供闪烁）+ 冷绿光晕 */
  private tubeWall(x: number, y: number, z: number, wallMount: boolean) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const housing = new THREE.Mesh(this.boxGeo(0.16, wallMount ? 0.92 : 0.3, 0.1), this.mats.darkWood);
    housing.position.y = 0.18;
    g.add(housing);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xe8f0f4, roughness: 0.35, emissive: this.school ? 0xdcebff : 0xbfe6cc, emissiveIntensity: this.school ? 0.9 : 1.5, // 学校昏暗轮:壁灯自发光压低
    });
    const tube = new THREE.Mesh(
      this.cylGeo(0.032, 0.032, wallMount ? 0.8 : 0.22, 10), tubeMat);
    tube.position.set(0, 0.18, 0.07);
    g.add(tube);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: this.school ? 0xdcebff : 0xcfe8d8, transparent: true, opacity: this.school ? 0.2 : 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(1.15, 1.5, 1);
    glow.position.set(0, 0.18, 0.1);
    g.add(glow);
    this.group.add(g);
    this.candles.push({
      pos: new THREE.Vector3(x, y + 0.18, z),
      flame: tube, glow, phase: Math.random() * Math.PI * 2, kind: 'tube',
    });
  }

  /** 医院天花日光灯管：吊杆 + 灯罩 + 双管，冷白点光源池成员 */
  tubeCeiling(x: number, y: number, z: number, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const housing = new THREE.Mesh(this.boxGeo(1.45, 0.07, 0.34), this.mats.darkWood);
    g.add(housing);
    for (const sx of [-0.55, 0.55]) {
      const rod = new THREE.Mesh(this.cylGeo(0.018, 0.018, 0.42, 6), this.mats.iron);
      rod.position.set(sx, 0.24, 0);
      g.add(rod);
    }
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xeaf2f6, roughness: 0.3, emissive: this.school ? 0xe2f0ff : 0xc8ecd4,
      emissiveIntensity: this.school ? 1.6 : 1.7, // 学校昏暗轮:灯管不再高亮溢出,光池局部化
    });
    let firstTube: THREE.Mesh | null = null;
    for (const sz of [-0.09, 0.09]) {
      const tube = new THREE.Mesh(this.cylGeo(0.028, 0.028, 1.3, 10), tubeMat);
      tube.rotation.z = Math.PI / 2;
      tube.position.set(0, -0.06, sz);
      g.add(tube);
      if (!firstTube) firstTube = tube;
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: this.school ? 0xdcebff : 0xcfe8d8, transparent: true, opacity: this.school ? 0.22 : 0.36,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(1.5, 0.75, 1); // Ma白点:灯光晕缩小减弱
    glow.position.y = -0.12;
    g.add(glow);
    this.group.add(g);
    this.candles.push({
      pos: new THREE.Vector3(x, y - 0.15, z),
      flame: firstTube!, glow, phase: Math.random() * Math.PI * 2, kind: 'tube',
    });
  }

  private exitTexCache: THREE.Texture | null = null;
  private exitMatCache: THREE.MeshStandardMaterial | null = null;

  /** 安全出口灯箱：微弱绿光 EXIT/楼梯（楼梯口与正门方向的视觉引导） */
  exitSign(x: number, y: number, z: number, ry: number, text = 'EXIT 出口') {
    if (!this.exitTexCache) {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 160;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#0d2b1a'; ctx.fillRect(0, 0, 512, 160);
      ctx.strokeStyle = 'rgba(120,255,170,0.85)'; ctx.lineWidth = 7;
      ctx.strokeRect(10, 10, 492, 140);
      ctx.fillStyle = '#8dffb4';
      ctx.font = 'bold 74px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('EXIT 出口 →', 256, 84);
      // 做旧：污渍遮挡一部分发光面
      ctx.fillStyle = 'rgba(20,26,20,0.4)';
      ctx.fillRect(330, 0, 90, 60); ctx.fillRect(40, 110, 130, 50);
      this.exitTexCache = new THREE.CanvasTexture(c);
      this.exitTexCache.colorSpace = THREE.SRGBColorSpace;
      this.exitMatCache = new THREE.MeshStandardMaterial({
        map: this.exitTexCache, emissiveMap: this.exitTexCache,
        emissive: 0x53ff8f, emissiveIntensity: 0.75, roughness: 0.6,
      });
    }
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const boxMesh = new THREE.Mesh(this.boxGeo(1.15, 0.38, 0.1), this.mats.darkWood);
    g.add(boxMesh);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 0.33), this.exitMatCache!);
    face.position.z = 0.055;
    g.add(face);
    if (text !== 'EXIT 出口') face.scale.x = -1; // 楼梯方向镜像箭头
    this.group.add(g);
  }

  /** 褪色导视色带（地面贴条，颜色按楼层区分，磨损半透明） */
  guideBand(x: number, y: number, z: number, w: number, d: number, color: number) {
    const mat = new THREE.MeshStandardMaterial({
      color, roughness: 0.85, transparent: true, opacity: 0.7,
      polygonOffset: true, polygonOffsetFactor: -3,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y + 0.045, z);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  portrait(x: number, y: number, z: number, ry: number, idx: number, w = 1.15, h = 1.55, tilt = 0) {
    const g = new THREE.Group();
    // 静态歪画不参与随机事件（改名后会被静态合并），正常画像保留事件歪斜
    g.name = tilt !== 0 ? 'portrait-static' : 'portrait';
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.rotation.z = tilt;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.07), this.mats.brass);
    g.add(frame);
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.mats.portraits[idx % 3]);
    art.position.z = 0.045;
    g.add(art);
    this.group.add(g);
  }

  private windowGeos: { glass: THREE.BufferGeometry; bars: THREE.BufferGeometry;
    roundGlass: THREE.BufferGeometry; roundBars: THREE.BufferGeometry } | null = null;

  window_(x: number, y: number, z: number, ry: number, round = false) {
    if (!this.windowGeos && this.hosp) {
      const plane = new THREE.PlaneGeometry(1.35, 1.95);
      const bars: THREE.BufferGeometry[] = [];
      for (const bx of [-0.45, 0, 0.45]) {
        const bar = new THREE.BoxGeometry(0.045, 1.95, 0.045);
        bar.translate(bx, 0, 0.04);
        bars.push(bar);
      }
      for (const by of [-0.65, 0, 0.65]) {
        const bar = new THREE.BoxGeometry(1.35, 0.045, 0.045);
        bar.translate(0, by, 0.04);
        bars.push(bar);
      }
      const frame = new THREE.BoxGeometry(1.47, 0.09, 0.08); frame.translate(0, 1.02, 0.02);
      const sill = new THREE.BoxGeometry(1.47, 0.09, 0.12); sill.translate(0, -1.02, 0.04);
      bars.push(frame, sill);
      const ring = new THREE.TorusGeometry(0.72, 0.07, 8, 24);
      const rb1 = new THREE.BoxGeometry(0.05, 1.44, 0.05);
      const rb2 = new THREE.BoxGeometry(1.44, 0.05, 0.05);
      this.windowGeos = {
        glass: plane,
        bars: mergeGeometries(bars)!,
        roundGlass: new THREE.CircleGeometry(0.72, 24),
        roundBars: mergeGeometries([ring, rb1, rb2])!,
      };
    }
    if (!this.windowGeos) {
      const plane = new THREE.PlaneGeometry(1.15, 2.1);
      const arch = new THREE.CircleGeometry(0.575, 16, 0, Math.PI);
      arch.translate(0, 1.05, 0);
      const barV = new THREE.BoxGeometry(0.05, 2.15, 0.05); barV.translate(0, 0, 0.04);
      const barH = new THREE.BoxGeometry(1.15, 0.05, 0.05); barH.translate(0, 0, 0.04);
      const ring = new THREE.TorusGeometry(0.95, 0.09, 8, 24);
      const rb1 = new THREE.BoxGeometry(0.05, 1.9, 0.05);
      rb1.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 4).setPosition(0, 0, 0.03));
      const rb2 = new THREE.BoxGeometry(0.05, 1.9, 0.05);
      rb2.applyMatrix4(new THREE.Matrix4().makeRotationZ(-Math.PI / 4).setPosition(0, 0, 0.03));
      this.windowGeos = {
        glass: mergeGeometries([plane, arch])!,
        bars: mergeGeometries([barV, barH])!,
        roundGlass: new THREE.CircleGeometry(0.95, 24),
        roundBars: mergeGeometries([ring, rb1, rb2])!,
      };
    }
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    // 彩色玻璃：夜空月亮 + 菱形格，emissive 微光（材质共享）
    g.add(new THREE.Mesh(round ? this.windowGeos.roundGlass : this.windowGeos.glass, this.mats.stainedGlass));
    g.add(new THREE.Mesh(round ? this.windowGeos.roundBars : this.windowGeos.bars,
      round ? this.mats.stone : this.mats.iron));
    // 月光体积光感面片：加法混合渐变斜射入室（静态合并，不加光源）
    if (!this.shaftMat) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 128;
      const ctx = c.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, 'rgba(170,200,235,0.20)');
      grad.addColorStop(1, 'rgba(170,200,235,0)');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 64, 128);
      const side = ctx.createLinearGradient(0, 0, 64, 0);
      side.addColorStop(0, 'rgba(0,0,0,1)');
      side.addColorStop(0.25, 'rgba(0,0,0,0)');
      side.addColorStop(0.75, 'rgba(0,0,0,0)');
      side.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = side; ctx.fillRect(0, 0, 64, 128);
      this.shaftMat = new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(c), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
    }
    // 光束面片收短收淡：原 3.6 长斜插整间房、穿家具像实体刀片（逐间巡检多处可见）
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.3), this.shaftMat);
    shaft.position.set(0, -0.62, 0.95);
    shaft.rotation.x = 0.92;
    shaft.renderOrder = 2;
    g.add(shaft);
    this.group.add(g);
  }

  table(x: number, y: number, z: number, w = 2.2, d = 1.1, ry = 0) {
    const geos: THREE.BufferGeometry[] = [];
    const top = new THREE.BoxGeometry(w, 0.09, d);
    top.translate(0, 0.78, 0);
    geos.push(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.1, 0.78, 0.1);
      leg.translate(sx * (w / 2 - 0.12), 0.39, sz * (d / 2 - 0.12));
      geos.push(leg);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.darkWood);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (w * c + d * sn) / 2, hd = (w * sn + d * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 0.85, blocksSight: false,
    });
    this.registerStandable(x, z, w / 2, d / 2, ry, y + 0.825); // 桌面可站
    this.aoDisc(x, y, z, w, d, ry);
  }

  private chairGeo: THREE.BufferGeometry | null = null;

  chair(x: number, y: number, z: number, ry: number, fallen = false) {
    if (!this.chairGeo) {
      const geos: THREE.BufferGeometry[] = [];
      const seat = new THREE.BoxGeometry(0.46, 0.06, 0.44); seat.translate(0, 0.46, 0);
      const back = new THREE.BoxGeometry(0.46, 0.62, 0.05); back.translate(0, 0.8, -0.2);
      geos.push(seat, back);
      for (const sx of [-1, 1]) {
        const leg = new THREE.BoxGeometry(0.05, 0.46, 0.4);
        leg.translate(sx * 0.19, 0.23, 0);
        geos.push(leg);
      }
      this.chairGeo = mergeGeometries(geos)!;
    }
    const mesh = new THREE.Mesh(this.chairGeo, this.mats.darkWood);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    if (fallen) { mesh.rotation.z = Math.PI / 2.15; mesh.position.y = y + 0.4; }
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    if (!fallen) {
      // 椅子不设碰撞：围桌椅子与桌面间隙小于玩家直径，设碰撞会形成卡脚口袋；
      // 椅面仍可跳上站（小件只做视觉+可站，和碎石纸页同规则）
      this.registerStandable(x, z, 0.23, 0.22, ry, y + 0.49); // 椅面可站
    }
  }

  bookshelf(x: number, y: number, z: number, ry: number, w = 2.4) {
    const mats = [this.mats.darkWood, this.mats.darkWood, this.mats.darkWood,
      this.mats.darkWood, this.mats.books, this.mats.darkWood];
    this.box(w, 2.7, 0.42, mats, x, y + 1.35, z, { collide: true, ry, shadow: true });
    this.box(w + 0.16, 0.12, 0.52, this.mats.darkWood, x, y + 2.76, z, { ry });
  }

  bed(x: number, y: number, z: number, ry: number, s = 1) {
    if (this.hosp) { this.hospitalBed(x, y, z, ry, s); return; }
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.scale.setScalar(s);
    const woodGeos: THREE.BufferGeometry[] = [];
    const frame = new THREE.BoxGeometry(1.5, 0.42, 2.5); frame.translate(0, 0.32, 0);
    const head = new THREE.BoxGeometry(1.5, 1.5, 0.1); head.translate(0, 0.95, -1.28);
    woodGeos.push(frame, head);
    for (const sx of [-1, 1]) {
      const post = new THREE.CylinderGeometry(0.05, 0.05, 2.1, 8);
      post.translate(sx * 0.7, 1.05, -1.24);
      woodGeos.push(post);
    }
    const wood = new THREE.Mesh(mergeGeometries(woodGeos)!, this.mats.darkWood);
    wood.castShadow = true; wood.receiveShadow = true;
    g.add(wood);
    const clothGeos: THREE.BufferGeometry[] = [];
    const mattress = new THREE.BoxGeometry(1.38, 0.24, 2.36); mattress.translate(0, 0.64, 0);
    const pillow = new THREE.BoxGeometry(0.9, 0.16, 0.5); pillow.translate(0, 0.8, -0.88);
    clothGeos.push(mattress, pillow);
    g.add(new THREE.Mesh(mergeGeometries(clothGeos)!, this.mats.clothWhite));
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 1.6), this.crimson);
    blanket.position.set(0, 0.76, 0.36);
    g.add(blanket);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = ((1.5 * c + 2.6 * sn) / 2) * s, hd = ((1.5 * sn + 2.6 * c) / 2) * s;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 1.0 * s, blocksSight: false,
    });
    this.registerStandable(x, z, 0.69 * s, 1.18 * s, ry, y + 0.76 * s); // 床面可站
  }

  crate(x: number, y: number, z: number, size = 0.85, ry = 0) {
    this.registerStandable(x, z, size / 2, size / 2, ry, y + size); // 箱盖可站（叠箱可逐级跳）
    this.box(size, size, size, this.mats.darkWood, x, y + size / 2, z, { collide: true, ry, shadow: true });
    // 箱体边框
    this.box(size + 0.04, 0.09, size + 0.04, this.mats.iron, x, y + size - 0.05, z, { ry });
  }

  private barrelHoops: THREE.BufferGeometry | null = null;

  barrel(x: number, y: number, z: number) {
    this.registerStandable(x, z, 0.34, 0.34, 0, y + 0.92); // 桶盖可站
    this.cyl(0.34, 0.34, 0.92, this.mats.darkWood, x, y + 0.46, z, { collide: true, seg: 14, shadow: true });
    if (!this.barrelHoops) {
      const geos: THREE.BufferGeometry[] = [];
      for (const hy of [0.18, 0.5, 0.82]) {
        const hoop = new THREE.TorusGeometry(0.355, 0.022, 6, 18);
        hoop.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, hy, 0));
        geos.push(hoop);
      }
      this.barrelHoops = mergeGeometries(geos)!;
    }
    const hoops = new THREE.Mesh(this.barrelHoops, this.mats.iron);
    hoops.position.set(x, y, z);
    this.group.add(hoops);
  }

  private _schoolDoorMats: THREE.MeshStandardMaterial[] = [];
  private _doorVariant = 0;
  private _castleDoorMat: THREE.MeshStandardMaterial | null = null;
  private _schoolDoorTrim: THREE.MeshStandardMaterial | null = null;
  private _schoolDoorGlass: THREE.MeshStandardMaterial | null = null;
  private _doorPlateCache = new Map<string, THREE.MeshStandardMaterial>();
  /** 传统教学楼旧漆木门面：青灰绿油漆剥落露木、竖木纹、底部踢痕污渍（Ma 12-27 换门） */
  private schoolDoorMat(next = false): THREE.MeshStandardMaterial {
    if (this._schoolDoorMats.length === 3 && !next) return this._schoolDoorMats[0];
    if (this._schoolDoorMats.length === 3 && next) return this._schoolDoorMats[this._doorVariant++ % 3];
    for (let variant = 0; variant < 3; variant++) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 512;
    const cx = cv.getContext('2d')!;
    cx.fillStyle = ['#39434e', '#3d4752', '#363f4a'][variant]; cx.fillRect(0, 0, 256, 512); // 深灰蓝钢制平门(Ma参考图)
    let seed = 7 + variant * 131; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 260; i++) { // 钢面细噪/污渍云(无木纹)
      cx.fillStyle = `rgba(${52 + rnd() * 30},${62 + rnd() * 30},${74 + rnd() * 30},${0.05 + rnd() * 0.1})`;
      cx.beginPath(); cx.ellipse(rnd() * 256, rnd() * 512, 4 + rnd() * 26, 3 + rnd() * 16, rnd() * 3, 0, 7); cx.fill();
    }
    for (let i = 0; i < 130; i++) { // 真实旧漆剥落:小片不规则、低饱和灰木色、多在边缘/下部,不再黄色椭圆斑
      const edge = rnd();
      const px = edge < 0.45 ? (rnd() < 0.5 ? rnd() * 26 : 230 + rnd() * 26) : rnd() * 256;
      const py = edge < 0.45 ? rnd() * 512 : 300 + rnd() * 212;
      const r = 1.5 + rnd() * 5;
      cx.fillStyle = `rgba(${96 + rnd() * 26},${104 + rnd() * 24},${112 + rnd() * 24},${0.18 + rnd() * 0.3})`; // 钢面磨痕露银灰,无黄色
      cx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2, rr = r * (0.5 + rnd());
        const vx = px + Math.cos(a) * rr, vy = py + Math.sin(a) * rr * 1.6;
        if (k === 0) cx.moveTo(vx, vy); else cx.lineTo(vx, vy);
      }
      cx.closePath(); cx.fill();
      cx.strokeStyle = 'rgba(18,24,22,0.35)'; cx.lineWidth = 0.7; cx.stroke();
    }
    for (let i = 0; i < 240; i++) { // 漆面刷痕/积灰细纹
      cx.fillStyle = `rgba(${140 + rnd() * 40},${150 + rnd() * 35},${140 + rnd() * 30},${0.03 + rnd() * 0.06})`;
      cx.fillRect(rnd() * 256, rnd() * 512, 1, 8 + rnd() * 42);
    }
    for (let i = 0; i < 60; i++) { // 划痕
      cx.strokeStyle = `rgba(20,26,24,${0.15 + rnd() * 0.3})`; cx.lineWidth = 1;
      const px = rnd() * 256, py = rnd() * 512;
      cx.beginPath(); cx.moveTo(px, py); cx.lineTo(px + (rnd() - 0.5) * 30, py + rnd() * 60); cx.stroke();
    }
    const grad = cx.createLinearGradient(0, 380, 0, 512); // 底部踢痕污黑
    grad.addColorStop(0, 'rgba(12,14,13,0)'); grad.addColorStop(1, 'rgba(12,14,13,0.72)');
    cx.fillStyle = grad; cx.fillRect(0, 380, 256, 132);
    for (let i = 0; i < 26; i++) {
      cx.fillStyle = `rgba(10,12,11,${0.2 + rnd() * 0.4})`;
      cx.beginPath(); cx.ellipse(rnd() * 256, 450 + rnd() * 62, 6 + rnd() * 22, 2 + rnd() * 5, 0, 0, 7); cx.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._schoolDoorMats.push(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.74, metalness: 0.16 }));
    }
    this._schoolDoorTrim = new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.38, metalness: 0.8 }); // 银色窗框/把手
    this._schoolDoorGlass = new THREE.MeshStandardMaterial({
      color: 0x10161e, roughness: 0.18, metalness: 0.35,
      emissive: 0x0a1018, emissiveIntensity: 0.5, // 窄竖窗深色玻璃
    });
    return this._schoolDoorMats[this._doorVariant++ % 3];
  }
  /** 学校钢门细节(Ma参考图):右侧窄竖长玻璃窗+银框/银色杠杆把手+钥匙孔/底部金属踢脚板/合页 */
  private schoolDoorDetail(pivot: THREE.Group, w: number, h: number, label?: string) {
    void label; // 房号牌改挂门边墙上(roomDoor 处理)
    this.schoolDoorMat();
    const silver = this._schoolDoorTrim!;
    const glass = this._schoolDoorGlass!;
    const cx0 = w / 2 + 0.03;
    // 窄竖窗:右侧,银框+深色玻璃(双面)
    const winX = w - 0.3, winW = 0.24, winY0 = 1.32, winY1 = h - 0.34;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(winW, winY1 - winY0, 0.085), glass);
    pane.position.set(winX, (winY0 + winY1) / 2, 0); pivot.add(pane);
    const frameParts: THREE.BufferGeometry[] = [];
    const fb = (bw: number, bh: number, x: number, y: number) => {
      const g = new THREE.BoxGeometry(bw, bh, 0.095); g.translate(x, y, 0); frameParts.push(g);
    };
    fb(winW + 0.05, 0.035, winX, winY1 + 0.017);
    fb(winW + 0.05, 0.035, winX, winY0 - 0.017);
    fb(0.035, winY1 - winY0, winX - winW / 2 - 0.017, (winY0 + winY1) / 2);
    fb(0.035, winY1 - winY0, winX + winW / 2 + 0.017, (winY0 + winY1) / 2);
    pivot.add(new THREE.Mesh(mergeGeometries(frameParts)!, silver));
    for (const side of [1, -1]) {
      // 底部金属踢脚板
      const kick = new THREE.Mesh(new THREE.BoxGeometry(w - 0.1, 0.26, 0.015),
        new THREE.MeshStandardMaterial({ color: 0x6a747e, roughness: 0.42, metalness: 0.75 }));
      kick.position.set(cx0, 0.15, side * 0.052); pivot.add(kick);
      // 银色杠杆把手:圆座+横杆+钥匙孔(把手下方)
      const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.02, 16), silver);
      rose.rotation.x = Math.PI / 2;
      rose.position.set(w - 0.16, 1.06, side * 0.055); pivot.add(rose);
      const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.17, 10), silver);
      lever.rotation.z = Math.PI / 2;
      lever.position.set(w - 0.24, 1.06, side * 0.095); lever.castShadow = true; pivot.add(lever);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8), silver);
      neck.rotation.x = Math.PI / 2;
      neck.position.set(w - 0.16, 1.06, side * 0.078); pivot.add(neck);
      const keyRose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.016, 14), silver);
      keyRose.rotation.x = Math.PI / 2;
      keyRose.position.set(w - 0.16, 0.95, side * 0.052); pivot.add(keyRose);
      const keyhole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 8),
        new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.7 }));
      keyhole.rotation.x = Math.PI / 2;
      keyhole.position.set(w - 0.16, 0.95, side * 0.058); pivot.add(keyhole);
    }
    // 合页两只(铰链侧,参考图上下)
    for (const hy of [0.42, h - 0.5]) {
      const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 10), silver);
      hinge.position.set(0.045, hy, 0.05); pivot.add(hinge);
    }
  }

  /**
   * 房间门扇：铰链枢轴在门洞一侧，默认半开或关着（initialAnim 0=关/0.45=半开）。
   * 古堡木门+铁带+铁环；医院现代门+小窗+把手+踢脚板。碰撞体动态由 engine 改写。
   */
  roomDoor(id: number, floor: number, x: number, y: number, z: number,
    nx: number, nz: number, width: number, swing: 1 | -1, initialAnim: number,
    label?: string): RoomDoor {
    const tx = -nz, tz = nx;
    const house = this.mapId === 'house';
    // 正常比例:住宅0.92x2.08/教学楼1.0x2.12/医院1.1x2.12/古堡1.25x2.35(双开大门保留宽)
    const capW = house ? 0.92 : this.school ? 1.0 : this.hosp ? 1.1 : 1.25;
    const leafW = width > 1.9 ? width - 0.1 : Math.min(width - 0.04, capW);
    const holeH = house ? 2.2 : this.school ? 2.5 : this.hosp ? 2.45 : 2.8;
    const h = house ? 2.08 : this.school || this.hosp ? 2.12 : 2.35;
    const hingeX = x - tx * (leafW / 2), hingeZ = z - tz * (leafW / 2);
    // 开门侧选择:门扇贴墙平放段被家具挡住的一侧避开(墙本身不算)
    const flatBlocked = (sg: number) => {
      let score = 0;
      for (let t = 0.25; t < leafW; t += 0.25) {
        const px = hingeX - tx * t + nx * sg * 0.26, pz = hingeZ - tz * t + nz * sg * 0.26;
        if (this.colliders.some((c) => c.tag !== 'wall' && c.maxY > y + 0.2 && c.minY < y + 2
          && px > c.minX && px < c.maxX && pz > c.minZ && pz < c.maxZ)) score++;
      }
      return score;
    };
    if (flatBlocked(swing) > flatBlocked(-swing)) swing = (-swing) as 1 | -1;
    const pivot = new THREE.Group();
    // 枢轴偏到开门侧墙面外0.24,开165°门扇贴墙不钻墙不挡过道
    pivot.position.set(hingeX + nx * swing * 0.24, y, hingeZ + nz * swing * 0.24);
    const baseRy = Math.atan2(-nx, -nz);
    pivot.rotation.y = baseRy + swing * initialAnim * DOOR_OPEN_ANGLE;
    pivot.userData.baseRy = baseRy;
    pivot.userData.swing = swing;
    const w = leafW;
    const geos: THREE.BufferGeometry[] = [];
    const slab = new THREE.BoxGeometry(w, h, 0.07);
    slab.translate(w / 2, h / 2, 0);
    geos.push(slab);
    if (this.hosp || this.school) {
      const kick = new THREE.BoxGeometry(w - 0.1, 0.32, 0.09);
      kick.translate(w / 2, 0.18, 0); geos.push(kick);
    }
    const leafMat = this.school ? this.schoolDoorMat(true)
      : this.hosp ? this.mats.wallLower
      : house ? this.mats.darkWood
      : (() => {
          if (!this._castleDoorMat) {
            this._castleDoorMat = this.mats.darkWood.clone();
            this._castleDoorMat.color.setHex(0x4c3a28);
            this._castleDoorMat.roughness = 0.94;
          }
          return this._castleDoorMat;
        })();
    const leaf = new THREE.Mesh(mergeGeometries(geos)!, leafMat);
    leaf.castShadow = true; leaf.receiveShadow = true;
    pivot.add(leaf);
    // 门框填充:洞口比门扇宽/高的部分用门框+门楣补齐(门扇正常尺寸)
    // Ma 12-28 12:29「每个门都有缝隙」:门扇枢轴偏出墙面0.24m,旧填充深仅0.3m
    // 在墙内,叶边与门框间留5cm深斜视通缝(105食堂门顶/侧透视房间)。
    // 修:填充加深到0.46m + 叶边全深门洞衬板(侧/顶)贴住叶边封斜视,只留毫米门缝。
    const frameMat = this.hosp || this.school ? this.mats.iron : this.mats.darkWood;
    const jamb = (off: number, jw: number) => {
      if (jw < 0.03) return;
      const jm = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(tx) > 0.5 ? jw : 0.46, holeH, Math.abs(tz) > 0.5 ? jw : 0.46), frameMat);
      jm.position.set(x + tx * off, y + holeH / 2, z + tz * off);
      this.group.add(jm);
    };
    jamb(-(leafW / 2 + (width - leafW) / 4), (width - leafW) / 2);
    jamb(leafW / 2 + (width - leafW) / 4, (width - leafW) / 2);
    if (holeH - h > 0.03) { // 门楣/亮子填充
      const tr = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(tx) > 0.5 ? width : 0.46, holeH - h, Math.abs(tz) > 0.5 ? width : 0.46), frameMat);
      tr.position.set(x, y + (h + holeH) / 2, z);
      this.group.add(tr);
    }
    // 门洞衬板:内面与叶边齐平,深度盖过叶面(枢轴偏0.24+叶厚),斜视无通缝
    for (const sgn of [1, -1]) {
      const off = sgn * (leafW / 2 + 0.03);
      const rv = new THREE.Mesh(new THREE.BoxGeometry(
        Math.abs(tx) > 0.5 ? 0.06 : 0.46, h + 0.06, Math.abs(tz) > 0.5 ? 0.06 : 0.46), frameMat);
      rv.position.set(x + tx * off, y + (h + 0.06) / 2, z + tz * off);
      this.group.add(rv);
    }
    const rvTop = new THREE.Mesh(new THREE.BoxGeometry(
      Math.abs(tx) > 0.5 ? leafW + 0.12 : 0.46, 0.06, Math.abs(tz) > 0.5 ? leafW + 0.12 : 0.46), frameMat);
    rvTop.position.set(x, y + h + 0.03, z);
    this.group.add(rvTop);
    if (this.school) {
      this.schoolDoorDetail(pivot, w, h, label);
      if (label) {
        let mat = this._doorPlateCache.get(label);
        if (!mat) {
          const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
          const c2 = cv.getContext('2d')!;
          c2.fillStyle = '#1c2733'; c2.fillRect(0, 0, 256, 128);
          c2.fillStyle = '#aeb9c4'; c2.fillRect(0, 100, 256, 16);
          c2.fillStyle = '#e8eef4'; c2.textAlign = 'center';
          c2.font = 'bold 56px sans-serif';
          c2.fillText(label.replace(/[^0-9]/g, '') || label, 128, 72);
          const tex = new THREE.CanvasTexture(cv);
          tex.colorSpace = THREE.SRGBColorSpace;
          mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.3 });
          this._doorPlateCache.set(label, mat);
        }
        const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.21, 0.02), mat);
        plateMesh.position.set(x + tx * (width / 2 + 0.42) + nx * 0.14, y + 1.95, z + tz * (width / 2 + 0.42) + nz * 0.14);
        plateMesh.rotation.y = Math.atan2(nx, nz);
        this.group.add(plateMesh);
      }
    } else if (this.hosp) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.55, 0.09),
        new THREE.MeshStandardMaterial({ color: 0x2c3a36, roughness: 0.35, metalness: 0.2 }));
      win.position.set(w - 0.28, 1.5, 0); pivot.add(win);
      for (const side of [1, -1]) {
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 6), this.mats.brass);
        handle.rotation.z = Math.PI / 2; handle.position.set(w - 0.2, 1.02, side * 0.09); pivot.add(handle);
      }
    } else if (house) { // 住宅木门:镶板+球形锁双面
      for (const side of [1, -1]) {
        for (const [py, ph] of [[1.45, 0.85], [0.55, 0.75]] as const) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(w - 0.28, ph, 0.02), this.mats.darkWood);
          panel.position.set(w / 2, py, side * 0.045); pivot.add(panel);
        }
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), this.mats.brass);
        knob.position.set(w - 0.13, 1.0, side * 0.09); pivot.add(knob);
      }
    } else { // 古堡重木门铁箍铆钉铁环
      const ironGeos: THREE.BufferGeometry[] = [];
      for (const by of [0.38, h / 2, h - 0.38]) {
        const band = new THREE.BoxGeometry(w - 0.02, 0.12, 0.105);
        band.translate(w / 2, by, 0); ironGeos.push(band);
        for (let i = 0; i < 5; i++) {
          for (const sz of [0.055, -0.055]) {
            const stud = new THREE.SphereGeometry(0.026, 8, 6);
            stud.translate(0.13 + (i * (w - 0.2)) / 4, by, sz); ironGeos.push(stud);
          }
        }
      }
      for (const hy of [0.38, h - 0.38]) {
        const hinge = new THREE.BoxGeometry(0.32, 0.09, 0.11);
        hinge.translate(0.16, hy, 0); ironGeos.push(hinge);
      }
      const ironMesh = new THREE.Mesh(mergeGeometries(ironGeos)!, this.mats.iron);
      ironMesh.castShadow = true;
      pivot.add(ironMesh);
      for (const sz of [1, -1]) {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 12), this.mats.iron);
        plate.rotation.x = Math.PI / 2;
        plate.position.set(w - 0.17, 1.18, sz * 0.055); pivot.add(plate);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.017, 7, 16), this.mats.iron);
        ring.position.set(w - 0.17, 1.06, sz * 0.1); pivot.add(ring);
      }
    }
    this.group.add(pivot);
    const collider: Collider = {
      minX: x - 0.1, maxX: x + 0.1, minZ: z - 0.1, maxZ: z + 0.1,
      minY: y, maxY: y + h, blocksSight: true, tag: 'roomdoor',
    };
    this.colliders.push(collider);
    const door: RoomDoor = {
      id, floor, x, z, nx, nz, width, leafW, leafH: h, pivot, swing, initialAnim, collider,
    };
    this.syncRoomDoorCollider(door, initialAnim);
    return door;
  }

  syncRoomDoorCollider(door: RoomDoor, anim: number) { syncRoomDoorCollider(door, anim); }
  private syncRoomDoorColliderInner(door: RoomDoor, anim: number) {
    const c = door.collider;
    const y = c.minY;
    if (anim < 0.3) { // 关着：挡人+挡视线（隔声靠视线判定）
      const hw = Math.abs(door.nx) > 0.5 ? 0.14 : door.width / 2;
      const hd = Math.abs(door.nz) > 0.5 ? 0.14 : door.width / 2;
      c.minX = door.x - hw; c.maxX = door.x + hw;
      c.minZ = door.z - hd; c.maxZ = door.z + hd;
      c.blocksSight = true;
    } else { // 开着：只剩铰链侧一小条，不挡通道
      const tx = -door.nz, tz = door.nx;
      const hx = door.x - tx * (door.width / 2), hz = door.z - tz * (door.width / 2);
      c.minX = hx - 0.16; c.maxX = hx + 0.16;
      c.minZ = hz - 0.16; c.maxZ = hz + 0.16;
      c.blocksSight = false;
    }
    c.minY = y;
  }

  wardrobe(x: number, y: number, z: number, facing: THREE.Vector3, id: number): Wardrobe {
    if (this.hosp) return this.locker(x, y, z, facing, id);
    const ry = Math.atan2(facing.x, facing.z); // 柜门朝向 facing
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    // 空心柜体：两侧板/背板/顶板/底板/搁板（开门能看见里面，躲藏时人站在柜内）
    const bodyGeos: THREE.BufferGeometry[] = [];
    const addBox = (w: number, h: number, d: number, px: number, py: number, pz: number) => {
      const geo = new THREE.BoxGeometry(w, h, d); geo.translate(px, py, pz); bodyGeos.push(geo);
    };
    addBox(0.08, 2.5, 0.72, -0.71, 1.25, 0); // 左侧板
    addBox(0.08, 2.5, 0.72, 0.71, 1.25, 0); // 右侧板
    addBox(1.5, 2.5, 0.07, 0, 1.25, -0.325); // 背板
    addBox(1.5, 0.09, 0.72, 0, 2.455, 0); // 顶板
    addBox(1.5, 0.12, 0.72, 0, 0.06, 0); // 底板
    addBox(1.34, 0.05, 0.58, 0, 1.02, -0.02); // 中搁板（钥匙放这层）
    addBox(1.66, 0.16, 0.86, 0, 2.58, 0); // 檐口
    addBox(1.62, 0.18, 0.84, 0, 0.09, 0); // 底座
    const body = new THREE.Mesh(mergeGeometries(bodyGeos)!, this.mapId === 'school' ? this.mats.iron : this.mats.darkWood); // 学校储物柜=旧铁皮
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    // 柜内挂衣杆 + 旧衣物（开门可见；靠背板不挡躲藏站位中心）
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.3, 8), this.mats.iron);
    rod.rotation.z = Math.PI / 2; rod.position.set(0, 2.28, -0.12);
    g.add(rod);
    const clothCols = [0x4a3a34, 0x39424a, 0x51463a];
    for (let i = 0; i < 2; i++) { // 衣物靠两侧，中间搁板留给藏的钥匙
      const cloth = new THREE.Mesh(
        new THREE.ConeGeometry(0.19, 1.0, 7),
        new THREE.MeshStandardMaterial({ color: clothCols[(id + i) % 3], roughness: 1 }),
      );
      cloth.position.set(i === 0 ? -0.46 : 0.46, 1.74, -0.16);
      cloth.scale.z = 0.55;
      g.add(cloth);
    }
    // 两扇柜门（铰链枢轴在门外侧，开门向外翻 ~105°，中间留门缝）
    const makeDoor = (sx: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.71, 0, 0.39);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.2, 0.06), this.mats.darkWood);
      door.position.set(-sx * 0.35, 1.32, 0);
      door.castShadow = true;
      pivot.add(door);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.7, 0.03), this.mats.darkWood);
      panel.position.set(-sx * 0.35, 1.32, 0.045);
      pivot.add(panel);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), this.mats.brass);
      knob.position.set(-sx * 0.62, 1.3, 0.07);
      pivot.add(knob);
      g.add(pivot);
      return pivot;
    };
    const doorL = makeDoor(-1);
    const doorR = makeDoor(1);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (1.6 * c + 0.85 * sn) / 2, hd = (1.6 * sn + 0.85 * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 2.65, blocksSight: true, tag: 'wardrobe',
    });
    return {
      id,
      pos: new THREE.Vector3(x, y, z),
      front: new THREE.Vector3(x + facing.x * 1.15, y, z + facing.z * 1.15),
      floor: Math.round(y / (this.mapId === 'castle' ? castleFloorH : 4)),
      doorL, doorR,
      keySpot: new THREE.Vector3(x + facing.x * 0.08, y + 1.05, z + facing.z * 0.08),
      facing: facing.clone(),
    };
  }

  /**
   * 现实钥匙：老式黄铜钥匙平躺在家具表面（约 0.21m，圆环柄+杆+齿），
   * 无发光无悬浮，靠手电反光被发现。surfaceY 为家具表面高度。
   */
  key(id: number, x: number, surfaceY: number, z: number, floor: number, ry = 0.5, room = ''): KeyItem {
    if (this.hosp) return this.accessCard(id, x, surfaceY, z, floor, ry, room);
    const g = new THREE.Group();
    g.position.set(x, surfaceY + 0.012, z);
    g.rotation.y = ry; // 略转角度，自然摆放
    const brass = new THREE.MeshStandardMaterial({
      color: 0xb08a3e, metalness: 0.85, roughness: 0.38, envMapIntensity: 1.0,
      emissive: 0xa86a08, emissiveIntensity: 0.15, // 本体微光：走近手电扫过能发现，无穿墙标记
    });
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.011, 8, 20), brass);
    bow.rotation.x = Math.PI / 2; // 平躺
    bow.position.set(-0.085, 0, 0);
    g.add(bow);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.13, 10), brass);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.set(0.01, 0, 0);
    g.add(shaft);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.007, 6, 14), brass);
    collar.rotation.y = Math.PI / 2;
    collar.position.set(-0.025, 0, 0);
    g.add(collar);
    for (const [tx, tl] of [[0.052, 0.038], [0.074, 0.03]] as const) {
      const tooth = new THREE.Mesh(this.boxGeo(0.013, 0.009, tl), brass);
      tooth.position.set(tx, 0, tl / 2);
      g.add(tooth);
    }
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.group.add(g);
    return { id, group: g, pos: new THREE.Vector3(x, surfaceY + 0.01, z), taken: false, floor, room, glint: brass };
  }

  /** 纸条：泛黄纸面平放在家具表面，略倾斜，字迹纹理 */
  note(id: number, x: number, surfaceY: number, z: number, floor: number,
    ry: number, title: string, text: string): NoteItem {
    const g = new THREE.Group();
    g.position.set(x, surfaceY + 0.01, z);
    g.rotation.y = ry;
    const under = new THREE.Mesh(this.boxGeo(0.24, 0.004, 0.32), this.mats.paper);
    under.rotation.y = 0.16;
    under.position.y = 0.002;
    g.add(under);
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.32), this.mats.paper);
    paper.rotation.x = -Math.PI / 2 + 0.035; // 一边微微翘起
    paper.position.y = 0.007;
    paper.receiveShadow = true;
    g.add(paper);
    this.group.add(g);
    return { id, group: g, pos: new THREE.Vector3(x, surfaceY + 0.01, z), floor, title, text, taken: false };
  }


  private bannerRodGeo: THREE.BufferGeometry | null = null;

  /** 墙挂旗帜/挂毯：深红布面（纹理含金边+纹章）+ 横杆 */
  banner(x: number, y: number, z: number, ry: number, tilt = 0) {
    const g = new THREE.Group();
    g.name = 'banner';
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.rotation.z = tilt; // 破败：旗帜歪斜垂落
    const cloth = new THREE.Mesh(
      this.hosp ? new THREE.PlaneGeometry(1.55, 1.05) : new THREE.PlaneGeometry(0.92, 2.15),
      this.mats.banner);
    cloth.position.y = this.hosp ? 0.28 : -0.12;
    g.add(cloth);
    if (!this.bannerRodGeo) {
      const geos: THREE.BufferGeometry[] = [];
      const rod = new THREE.CylinderGeometry(0.028, 0.028, 1.18, 8);
      rod.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, 0.98, 0));
      geos.push(rod);
      for (const sx of [-1, 1]) {
        const finial = new THREE.SphereGeometry(0.05, 8, 8);
        finial.translate(sx * 0.6, 0.98, 0);
        geos.push(finial);
      }
      this.bannerRodGeo = mergeGeometries(geos)!;
    }
    g.add(new THREE.Mesh(this.bannerRodGeo, this.mats.brass));
    this.group.add(g);
  }

  private shieldCrossGeo: THREE.BufferGeometry | null = null;

  /** 盾牌纹章摆件：扁圆盾 + 黄铜边 + 深红十字 */
  shield(x: number, y: number, z: number, ry: number) {
    const g = new THREE.Group();
    g.name = 'shield';
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 20),
      this.hosp ? this.mats.clothWhite : this.mats.iron);
    disc.rotation.x = Math.PI / 2;
    g.add(disc);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 6, 24), this.mats.brass);
    rim.position.z = 0.02;
    g.add(rim);
    if (!this.shieldCrossGeo) {
      const v = new THREE.BoxGeometry(0.13, 0.72, 0.03); v.translate(0, 0, 0.045);
      const hbar = new THREE.BoxGeometry(0.72, 0.13, 0.03); hbar.translate(0, 0, 0.045);
      this.shieldCrossGeo = mergeGeometries([v, hbar])!;
    }
    g.add(new THREE.Mesh(this.shieldCrossGeo, this.hosp ? this.redCross : this.crimson));
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), this.mats.brass);
    boss.scale.z = 0.55;
    boss.position.z = 0.06;
    g.add(boss);
    this.group.add(g);
  }

  private archGeo: THREE.BufferGeometry | null = null;

  /** 门洞上方尖拱石框（半环拉高成尖拱感） */
  archDecor(x: number, y: number, z: number, ry = 0) {
    if (this.hosp) {
      const g = new THREE.Group();
      g.position.set(x, y + 0.28, z);
      g.rotation.y = ry;
      const housing = new THREE.Mesh(this.boxGeo(1.9, 0.34, 0.12), this.mats.darkWood);
      g.add(housing);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.26), this.mats.banner);
      face.position.z = 0.07;
      g.add(face);
      this.group.add(g);
      return;
    }
    if (!this.archGeo) {
      const geos: THREE.BufferGeometry[] = [];
      const arch = new THREE.TorusGeometry(0.88, 0.1, 7, 18, Math.PI);
      arch.applyMatrix4(new THREE.Matrix4().makeScale(1, 1.28, 1));
      geos.push(arch);
      for (const sx of [-1, 1]) {
        const corbel = new THREE.BoxGeometry(0.22, 0.3, 0.22);
        corbel.translate(sx * 0.88, -0.12, 0);
        geos.push(corbel);
      }
      this.archGeo = mergeGeometries(geos)!;
    }
    const mesh = new THREE.Mesh(this.archGeo, this.mats.stone);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    this.group.add(mesh);
  }

  /** 骑士盔甲摆件 */
  armor(x: number, y: number, z: number, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const ironGeos: THREE.BufferGeometry[] = [];
    const torso = new THREE.CylinderGeometry(0.3, 0.42, 1.25, 12); torso.translate(0, 0.85, 0);
    const helm = new THREE.SphereGeometry(0.27, 12, 10);
    helm.applyMatrix4(new THREE.Matrix4().makeScale(1, 1.25, 1).setPosition(0, 1.85, 0));
    const sword = new THREE.BoxGeometry(0.05, 1.05, 0.02); sword.translate(0, 0.62, 0.44);
    ironGeos.push(torso, helm, sword);
    const iron = new THREE.Mesh(mergeGeometries(ironGeos)!, this.mats.iron);
    iron.castShadow = true;
    g.add(iron);
    const visor = new THREE.Mesh(this.boxGeo(0.3, 0.05, 0.05), this.matteBlack);
    visor.position.set(0, 1.88, 0.25);
    g.add(visor);
    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.55, 8), this.crimson);
    plume.position.y = 2.35;
    g.add(plume);
    const guard = new THREE.Mesh(this.boxGeo(0.3, 0.045, 0.045), this.mats.brass);
    guard.position.set(0, 1.12, 0.44);
    g.add(guard);
    const base = new THREE.Mesh(this.boxGeo(0.8, 0.25, 0.8), this.mats.stone);
    base.position.y = 0.12;
    g.add(base);
    this.group.add(g);
    this.colliders.push({
      minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.42, maxZ: z + 0.42,
      minY: y, maxY: y + 2.2, blocksSight: true,
    });
  }

  /** 石柱（柱身+柱础+柱头） */
  pillar(x: number, y: number, z: number) {
    if (this.hosp) {
      this.box(0.86, 1.3, 0.86, repeatMat(this.mats.wallLower, 1.4, 0.8), x, y + 0.65, z,
        { collide: true, shadow: true });
      this.box(0.86, F - 1.3, 0.86, repeatMat(this.mats.plaster, 1.4, 1.2), x, y + 1.3 + (F - 1.3) / 2, z,
        { collide: true, shadow: true });
      this.box(0.98, 0.09, 0.98, this.mats.iron, x, y + 1.32, z);
      return;
    }
    this.cyl(0.42, 0.5, F, repeatMat(this.mats.stone, 2, 1.4), x, y + F / 2, z,
      { collide: true, seg: 14, shadow: true });
    this.box(1.15, 0.35, 1.15, this.mats.stone, x, y + 0.17, z);
    this.box(1.15, 0.35, 1.15, this.mats.stone, x, y + F - 0.17, z);
  }

  /** 壁炉（local +z 为炉口朝向），含炉内烛火；返回壁炉台面高度 */
  fireplace(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(2.4, 2.2, 0.7), repeatMat(this.mats.stone, 1, 1));
    body.position.y = 1.1;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const opening = new THREE.Mesh(this.boxGeo(1.3, 1.05, 0.3),
      new THREE.MeshBasicMaterial({ color: 0x1a0b04 }));
    opening.position.set(0, 0.55, 0.28);
    g.add(opening);
    const shelf = new THREE.Mesh(this.boxGeo(2.65, 0.12, 0.88), this.mats.darkWood);
    shelf.position.y = 2.26;
    shelf.castShadow = true;
    g.add(shelf);
    // 余烬：炉膛内暗红发光炭块
    const emberMat = new THREE.MeshBasicMaterial({ color: 0x903410 });
    for (let i = 0; i < 7; i++) {
      const ember = new THREE.Mesh(new THREE.SphereGeometry(0.05 + (i % 3) * 0.02, 6, 5), emberMat);
      ember.position.set(-0.4 + i * 0.13, 0.1 + (i % 2) * 0.05, 0.4);
      g.add(ember);
    }
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.5 * c + 0.8 * sn) / 2, hd = (2.5 * sn + 0.8 * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 2.32, blocksSight: true,
    });
    // 炉内烛火（世界坐标按朝向换算）
    for (const [lx, ly] of [[0, 0.04], [-0.35, 0.05], [0.35, 0.05]] as const) {
      const off = new THREE.Vector3(lx, 0, 0.42).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
      this.candle(x + off.x, y + ly, z + off.z, false);
    }
    return y + 2.32; // 壁炉台面
  }

  /** 铁环吊灯 + 一圈蜡烛 */
  chandelier(x: number, y: number, z: number) {
    if (this.hosp) {
      this.tubeCeiling(x, y + 0.55, z, 0);
      this.tubeCeiling(x - 3.4, y + 0.55, z, Math.PI / 2);
      this.tubeCeiling(x + 3.4, y + 0.55, z, Math.PI / 2);
      return;
    }
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 8, 28), this.mats.iron);
    ringMesh.rotation.x = Math.PI / 2;
    g.add(ringMesh);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), this.mats.iron);
    rod.position.y = 0.45;
    g.add(rod);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.15, 5), this.mats.iron);
      chain.position.set(Math.cos(a) * 0.52, 0.42, Math.sin(a) * 0.52);
      chain.rotation.z = Math.cos(a) * 0.85;
      chain.rotation.x = -Math.sin(a) * 0.85;
      g.add(chain);
    }
    this.group.add(g);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.candle(x + Math.cos(a) * 1.05, y + 0.02, z + Math.sin(a) * 1.05, false);
    }
  }

  /** 桌上书堆（几本叠放的书，合并为书体+书页 2 件） */
  bookStack(x: number, surfaceY: number, z: number, ry = 0.3) {
    const bookGeos: THREE.BufferGeometry[] = [];
    const pageGeos: THREE.BufferGeometry[] = [];
    let y = surfaceY;
    for (let i = 0; i < 3; i++) {
      const w = 0.36 - i * 0.045, d = 0.26 - i * 0.03, h = 0.055;
      const rot = ry + (i - 1) * 0.22;
      const book = new THREE.BoxGeometry(w, h, d);
      book.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition(x, y + h / 2, z));
      bookGeos.push(book);
      const pages = new THREE.BoxGeometry(w * 0.92, h * 0.7, d * 1.01);
      pages.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition(x, y + h / 2, z));
      pageGeos.push(pages);
      y += h;
    }
    const books = new THREE.Mesh(mergeGeometries(bookGeos)!, this.bookMats[0]);
    books.name = 'books';
    books.castShadow = true;
    this.group.add(books);
    this.group.add(new THREE.Mesh(mergeGeometries(pageGeos)!, this.mats.clothWhite));
  }

  /** 边柜（宴会厅靠墙长柜） */
  sideboard(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(2.6, 0.92, 0.55), this.mats.darkWood);
    body.position.y = 0.46;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const top = new THREE.Mesh(this.boxGeo(2.72, 0.07, 0.64), this.mats.darkWood);
    top.position.y = 0.955;
    g.add(top);
    for (const sx of [-0.62, 0.62]) {
      const door = new THREE.Mesh(this.boxGeo(1.05, 0.68, 0.04), this.mats.darkWood);
      door.position.set(sx, 0.46, 0.29);
      g.add(door);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), this.mats.brass);
      knob.position.set(sx + (sx < 0 ? 0.42 : -0.42), 0.46, 0.33);
      g.add(knob);
    }
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.7 * c + 0.65 * sn) / 2, hd = (2.7 * sn + 0.65 * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 0.99, blocksSight: false,
    });
    this.registerStandable(x, z, 1.36, 0.32, ry, y + 0.99); // 边柜面可站
    return y + 0.99; // 柜面高度
  }


  // ---------- 杂物道具（低面数、合并几何、复用材质） ----------

  /** 沙发（local +z 为正面） */
  sofa(x: number, y: number, z: number, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const geos: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(2.1, 0.45, 0.95); seat.translate(0, 0.42, 0);
    const back = new THREE.BoxGeometry(2.1, 0.85, 0.24); back.translate(0, 0.95, -0.38);
    geos.push(seat, back);
    for (const sx of [-1, 1]) {
      const arm = new THREE.BoxGeometry(0.26, 0.62, 0.95);
      arm.translate(sx * 0.95, 0.72, 0);
      geos.push(arm);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.crimson);
    mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.2 * c + 1.0 * sn) / 2, hd = (2.2 * sn + 1.0 * c) / 2;
    // 碰撞顶高按扶手算（1.35 的靠背会挡住跳上沙发/站在座面上移动）
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 0.95, blocksSight: false });
    this.registerStandable(x, z, 0.82, 0.36, ry, y + 0.645, 0, 0.1); // 座面
    this.registerStandable(x, z, 0.13, 0.475, ry, y + 1.03, -0.95, 0); // 左扶手
    this.registerStandable(x, z, 0.13, 0.475, ry, y + 1.03, 0.95, 0); // 右扶手
    this.registerStandable(x, z, 1.05, 0.12, ry, y + 1.375, 0, -0.38); // 靠背顶
  }

  /** 钢琴（三角钢琴简化形，local +z 为键盘侧）；返回琴盖高度 */
  piano(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const geos: THREE.BufferGeometry[] = [];
    const body = new THREE.BoxGeometry(1.5, 0.34, 2.2); body.translate(0, 0.82, 0);
    const lid = new THREE.BoxGeometry(1.54, 0.07, 2.24); lid.translate(0, 1.02, 0);
    geos.push(body, lid);
    for (const [lx, lz] of [[-0.62, 0.95], [0.62, 0.95], [0, -0.95]] as const) {
      const leg = new THREE.BoxGeometry(0.11, 0.66, 0.11);
      leg.translate(lx, 0.33, lz);
      geos.push(leg);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.darkWood);
    mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
    const keysStrip = new THREE.Mesh(this.boxGeo(1.28, 0.05, 0.3), this.mats.clothWhite);
    keysStrip.position.set(0, 0.78, 1.18);
    g.add(keysStrip);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (1.6 * c + 2.5 * sn) / 2, hd = (1.6 * sn + 2.5 * c) / 2;
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 1.06, blocksSight: false });
    this.registerStandable(x, z, 0.77, 1.12, ry, y + 1.06); // 钢琴盖可站
    return y + 1.06;
  }

  /** 浴缸；返回缸沿高度 */
  bathtub(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const outer = new THREE.Mesh(this.boxGeo(1.85, 0.68, 0.88), this.mats.clothWhite);
    outer.position.y = 0.42;
    outer.castShadow = true; outer.receiveShadow = true;
    g.add(outer);
    const inner = new THREE.Mesh(this.boxGeo(1.62, 0.1, 0.66),
      new THREE.MeshStandardMaterial({ color: 0x1c2622, roughness: 0.25, metalness: 0.1 }));
    inner.position.y = 0.72;
    g.add(inner);
    const rimGeos: THREE.BufferGeometry[] = [];
    for (const sz of [-1, 1]) {
      const rim = new THREE.BoxGeometry(1.95, 0.07, 0.12);
      rim.translate(0, 0.79, sz * 0.42);
      rimGeos.push(rim);
    }
    for (const sx of [-1, 1]) {
      const rim = new THREE.BoxGeometry(0.12, 0.07, 0.72);
      rim.translate(sx * 0.92, 0.79, 0);
      rimGeos.push(rim);
      const foot = new THREE.BoxGeometry(0.12, 0.16, 0.6);
      foot.translate(sx * 0.75, 0.08, 0);
      rimGeos.push(foot);
    }
    g.add(new THREE.Mesh(mergeGeometries(rimGeos)!, this.mats.brass));
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (1.95 * c + 0.95 * sn) / 2, hd = (1.95 * sn + 0.95 * c) / 2;
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 0.83, blocksSight: false });
    this.registerStandable(x, z, 0.975, 0.475, ry, y + 0.83); // 浴缸沿/缸内可站
    return y + 0.83;
  }

  /** 酒架（local +z 为正面，瓶口朝外）；返回架顶高度 */
  wineRack(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const frameGeos: THREE.BufferGeometry[] = [];
    const top = new THREE.BoxGeometry(2.4, 0.09, 0.5); top.translate(0, 1.92, 0);
    const backP = new THREE.BoxGeometry(2.4, 1.95, 0.06); backP.translate(0, 0.98, -0.22);
    frameGeos.push(top, backP);
    for (const sx of [-1.16, -0.39, 0.39, 1.16]) {
      const upright = new THREE.BoxGeometry(0.08, 1.95, 0.5);
      upright.translate(sx, 0.98, 0);
      frameGeos.push(upright);
    }
    const frame = new THREE.Mesh(mergeGeometries(frameGeos)!, this.mats.darkWood);
    frame.castShadow = true; frame.receiveShadow = true;
    g.add(frame);
    // 层板独立成件（支撑面审计要能找到板顶；顶面 0.71/1.31，底板顶 0.125）
    for (const sy of [0.08, 0.68, 1.28]) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.4, sy === 0.08 ? 0.09 : 0.06, 0.5), this.mats.darkWood);
      shelf.position.y = sy;
      shelf.name = 'wine-shelf';
      shelf.castShadow = true; shelf.receiveShadow = true;
      g.add(shelf);
    }
    // 瓶身横躺在层板上：层板顶面 0.125/0.71/1.31，瓶半径 0.075，
    // 中心高 = 板顶 + 半径（旧值 0.42/1.02/1.62 让整排瓶悬空 0.22m）
    for (const sy of [0.2, 0.785, 1.385]) {
      const bottleGeos: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 7; i++) {
        if ((i + Math.round(sy * 10)) % 5 === 3) continue; // 缺几瓶，更真实
        const bx = -0.95 + i * 0.32;
        const bottle = new THREE.CylinderGeometry(0.075, 0.075, 0.42, 8);
        bottle.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(bx, sy, 0.02));
        bottleGeos.push(bottle);
        const neck = new THREE.CylinderGeometry(0.028, 0.05, 0.14, 6);
        neck.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(bx, sy, 0.28));
        bottleGeos.push(neck);
      }
      const rowMesh = new THREE.Mesh(mergeGeometries(bottleGeos)!,
        new THREE.MeshStandardMaterial({ color: 0x1e3320, roughness: 0.3, metalness: 0.1 }));
      rowMesh.name = 'wine-bottles';
      g.add(rowMesh);
    }
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.45 * c + 0.55 * sn) / 2, hd = (2.45 * sn + 0.55 * c) / 2;
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 1.97, blocksSight: true });
    return y + 1.97;
  }

  /** 雕像（基座 + 人形轮廓） */
  statue(x: number, y: number, z: number, ry = 0) {
    const geos: THREE.BufferGeometry[] = [];
    const pedestal = new THREE.BoxGeometry(0.85, 0.9, 0.85); pedestal.translate(0, 0.45, 0);
    const robe = new THREE.CylinderGeometry(0.2, 0.42, 1.25, 10); robe.translate(0, 1.52, 0);
    const torso = new THREE.CylinderGeometry(0.24, 0.2, 0.55, 10); torso.translate(0, 2.35, 0);
    const head = new THREE.SphereGeometry(0.19, 10, 8); head.translate(0, 2.82, 0);
    const arm = new THREE.CylinderGeometry(0.07, 0.09, 0.85, 6);
    arm.applyMatrix4(new THREE.Matrix4().makeRotationZ(0.7).setPosition(0.38, 2.25, 0.1));
    geos.push(pedestal, robe, torso, head, arm);
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, repeatMat(this.mats.stone, 1, 1));
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    this.colliders.push({ minX: x - 0.45, maxX: x + 0.45, minZ: z - 0.45, maxZ: z + 0.45, minY: y, maxY: y + 3.0, blocksSight: true });
  }

  /** 瓶罐簇（桌上/地上杂物，合并一件） */
  bottles(x: number, surfaceY: number, z: number, n = 5) {
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < n; i++) {
      const a = i * 2.4, r = 0.09 + (i % 3) * 0.07;
      const bx = x + Math.cos(a) * r, bz = z + Math.sin(a) * r;
      // 瓶身收小：原高 0.31~0.45（古堡缩放后 0.42~0.61）桌上像炮弹（巡检多间可见）
      const h = 0.15 + (i % 3) * 0.045;
      const body = new THREE.CylinderGeometry(0.034, 0.038, h, 8);
      body.translate(bx, surfaceY + h / 2, bz);
      geos.push(body);
      const neck = new THREE.CylinderGeometry(0.012, 0.024, 0.07, 6);
      neck.translate(bx, surfaceY + h + 0.03, bz);
      geos.push(neck);
    }
    const cluster = new THREE.Mesh(mergeGeometries(geos)!,
      new THREE.MeshStandardMaterial({ color: 0x27351f, roughness: 0.35, metalness: 0.1 }));
    cluster.name = 'bottles';
    this.group.add(cluster);
  }

  /** 长椅/教堂长凳 */
  bench(x: number, y: number, z: number, ry = 0) {
    const geos: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(2.3, 0.09, 0.5); seat.translate(0, 0.46, 0);
    const back = new THREE.BoxGeometry(2.3, 0.55, 0.07); back.translate(0, 0.85, -0.24);
    geos.push(seat, back);
    for (const sx of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.09, 0.46, 0.46);
      leg.translate(sx * 1.02, 0.23, 0);
      geos.push(leg);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.darkWood);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.35 * c + 0.55 * sn) / 2, hd = (2.35 * sn + 0.55 * c) / 2;
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 0.8, blocksSight: false });
    this.registerStandable(x, z, 1.15, 0.25, ry, y + 0.505); // 长椅座面可站
  }

  /** 祭坛（礼拜堂） */
  altar(x: number, y: number, z: number): number {
    this.box(2.4, 1.05, 0.95, repeatMat(this.mats.stone, 1, 0.6), x, y + 0.53, z, { collide: true, shadow: true });
    this.box(2.6, 0.09, 1.1, this.crimson, x, y + 1.1, z);
    const crossGeos: THREE.BufferGeometry[] = [];
    const v = new THREE.BoxGeometry(0.07, 0.85, 0.07); v.translate(0, 0.55, 0);
    const hbar = new THREE.BoxGeometry(0.5, 0.07, 0.07); hbar.translate(0, 0.72, 0);
    crossGeos.push(v, hbar);
    const cross = new THREE.Mesh(mergeGeometries(crossGeos)!, this.mats.brass);
    cross.position.set(x, y + 1.15, z - 0.25);
    this.group.add(cross);
    this.registerStandable(x, z, 1.3, 0.55, 0, y + 1.15); // 祭坛台面可站
    return y + 1.15;
  }

  /** 灶台（厨房，local +z 正面）；返回台面高度 */
  stove(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(1.9, 0.92, 0.85), this.mats.iron);
    body.position.y = 0.46;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const top = new THREE.Mesh(this.boxGeo(2.0, 0.07, 0.95), this.mats.iron);
    top.position.y = 0.955;
    g.add(top);
    for (const sx of [-0.45, 0.45]) {
      const burner = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 14), this.matteBlack);
      burner.position.set(sx, 1.01, 0);
      g.add(burner);
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.24, 12), this.mats.iron);
      pot.position.set(sx, 1.15, 0);
      g.add(pot);
    }
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.6, 10), this.mats.iron);
    chimney.position.set(0, 1.8, -0.28);
    g.add(chimney);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (2.0 * c + 0.95 * sn) / 2, hd = (2.0 * sn + 0.95 * c) / 2;
    this.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, minY: y, maxY: y + 1.0, blocksSight: false });
    this.registerStandable(x, z, 1.0, 0.475, ry, y + 0.99); // 灶台面可站
    return y + 0.99;
  }

  /** 座钟；返回钟顶高度 */
  grandClock(x: number, y: number, z: number, ry = 0): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(0.78, 2.6, 0.46), this.mats.darkWood);
    body.position.y = 1.3;
    body.castShadow = true;
    g.add(body);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.29, 20), this.mats.clothWhite);
    face.position.set(0, 2.2, 0.24);
    g.add(face);
    const handGeos: THREE.BufferGeometry[] = [];
    const h1 = new THREE.BoxGeometry(0.035, 0.2, 0.02);
    h1.applyMatrix4(new THREE.Matrix4().makeRotationZ(-2.2).setPosition(0.05, 2.26, 0.26));
    const h2 = new THREE.BoxGeometry(0.025, 0.27, 0.02);
    h2.applyMatrix4(new THREE.Matrix4().makeRotationZ(0.7).setPosition(-0.07, 2.3, 0.26));
    handGeos.push(h1, h2);
    g.add(new THREE.Mesh(mergeGeometries(handGeos)!, this.matteBlack));
    const pendulum = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 14), this.mats.brass);
    pendulum.rotation.x = Math.PI / 2;
    pendulum.position.set(0, 0.75, 0.2);
    g.add(pendulum);
    this.group.add(g);
    this.colliders.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.42, maxZ: z + 0.42, minY: y, maxY: y + 2.6, blocksSight: true });
    return y + 2.6;
  }

  // ---------- 医院道具（低面数、合并几何、带碰撞、可站顶面登记） ----------

  private collideBox(x: number, y: number, z: number, w: number, d: number, ry: number,
    topY: number, blocksSight = false) {
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (w * c + d * sn) / 2, hd = (w * sn + d * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: topY, blocksSight,
    });
  }

  /** 病床：生锈铁床架 + 栏杆床头/床尾 + 薄床垫脏床单 + 灰绿毯（可跳上床面） */
  hospitalBed(x: number, y: number, z: number, ry: number, s = 1) {
    this.bedSpots.push({ x, y, z, ry });
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.scale.setScalar(s);
    const ironGeos: THREE.BufferGeometry[] = [];
    const rail = (w: number, h: number, d: number, px: number, py: number, pz: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      geo.translate(px, py, pz);
      ironGeos.push(geo);
    };
    // 床框
    rail(1.02, 0.07, 2.15, 0, 0.52, 0);
    for (const sx of [-1, 1]) {
      rail(0.06, 0.52, 0.06, sx * 0.47, 0.26, -1.02);
      rail(0.06, 0.52, 0.06, sx * 0.47, 0.26, 1.02);
      // 侧护栏（半放下，歪斜）
      rail(0.04, 0.05, 1.1, sx * 0.53, 0.78, 0.18);
      rail(0.04, 0.05, 1.1, sx * 0.53, 0.62, 0.18);
    }
    // 床头/床尾栏杆排
    for (const [pz, top] of [[-1.06, 1.12], [1.06, 0.92]] as const) {
      rail(1.02, 0.06, 0.06, 0, top, pz);
      rail(1.02, 0.05, 0.05, 0, 0.56, pz);
      for (let i = 0; i < 6; i++) {
        rail(0.035, top - 0.52, 0.035, -0.42 + i * 0.168, (top + 0.52) / 2, pz);
      }
      for (const sx of [-1, 1]) rail(0.06, top, 0.06, sx * 0.49, top / 2, pz);
    }
    const frame = new THREE.Mesh(mergeGeometries(ironGeos)!, this.mats.darkWood);
    frame.castShadow = true; frame.receiveShadow = true;
    g.add(frame);
    const clothGeos: THREE.BufferGeometry[] = [];
    const mattress = new THREE.BoxGeometry(0.94, 0.16, 2.04); mattress.translate(0, 0.63, 0);
    const pillow = new THREE.BoxGeometry(0.62, 0.13, 0.42); pillow.translate(0, 0.76, -0.74);
    clothGeos.push(mattress, pillow);
    g.add(new THREE.Mesh(mergeGeometries(clothGeos)!, this.mats.clothWhite));
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.07, 1.35), this.crimson);
    blanket.position.set(0.03, 0.73, 0.3);
    blanket.rotation.y = 0.05;
    g.add(blanket);
    this.group.add(g);
    this.collideBox(x, y, z, 1.12 * s, 2.2 * s, ry, y + 0.82 * s);
    this.registerStandable(x, z, 0.47 * s, 1.02 * s, ry, y + 0.71 * s); // 床面可站
    this.aoDisc(x, y, z, 1.15 * s, 2.25 * s, ry);
  }

  /** 推车/担架车：不锈钢台面 + 下层架 + 万向轮（可跳上台面）；fallen=翻倒 */
  gurney(x: number, y: number, z: number, ry = 0, fallen = false): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    if (fallen) { g.rotation.z = Math.PI / 2.2; g.position.y = y + 0.42; }
    const geos: THREE.BufferGeometry[] = [];
    const top = new THREE.BoxGeometry(0.78, 0.07, 1.95); top.translate(0, 0.88, 0);
    const shelf = new THREE.BoxGeometry(0.66, 0.04, 1.7); shelf.translate(0, 0.34, 0);
    geos.push(top, shelf);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.CylinderGeometry(0.03, 0.03, 0.82, 8);
      leg.translate(sx * 0.32, 0.45, sz * 0.85);
      geos.push(leg);
      const wheel = new THREE.CylinderGeometry(0.09, 0.09, 0.045, 12);
      wheel.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2)
        .setPosition(sx * 0.32, 0.09, sz * 0.85));
      geos.push(wheel);
    }
    for (const sx of [-1, 1]) { // 侧栏
      const bar = new THREE.CylinderGeometry(0.022, 0.022, 1.5, 6);
      bar.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)
        .setPosition(sx * 0.4, 1.02, 0));
      geos.push(bar);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.darkWood);
    mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
    const pad = new THREE.Mesh(this.boxGeo(0.72, 0.09, 1.86), this.crimson);
    pad.position.y = 0.96;
    g.add(pad);
    this.group.add(g);
    if (!fallen) {
      this.collideBox(x, y, z, 0.86, 2.0, ry, y + 1.02);
      this.registerStandable(x, z, 0.39, 0.97, ry, y + 1.005); // 推车台面可站
    } else {
      this.collideBox(x, y, z, 1.1, 2.0, ry, y + 0.8);
    }
    return y + 1.01;
  }

  /** 轮椅：座面靠背 + 大轮 + 脚踏（座面可站） */
  wheelchair(x: number, y: number, z: number, ry = 0, fallen = false) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    if (fallen) { g.rotation.z = Math.PI / 2.1; g.position.y = y + 0.34; }
    const geos: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(0.52, 0.06, 0.48); seat.translate(0, 0.5, 0);
    const back = new THREE.BoxGeometry(0.52, 0.55, 0.06); back.translate(0, 0.82, -0.25);
    geos.push(seat, back);
    for (const sx of [-1, 1]) {
      const bigWheel = new THREE.TorusGeometry(0.31, 0.028, 8, 22);
      bigWheel.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2)
        .setPosition(sx * 0.31, 0.32, -0.08));
      geos.push(bigWheel);
      const hub = new THREE.CylinderGeometry(0.05, 0.05, 0.06, 10);
      hub.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2)
        .setPosition(sx * 0.31, 0.32, -0.08));
      geos.push(hub);
      for (let i = 0; i < 4; i++) { // 辐条
        const spoke = new THREE.CylinderGeometry(0.012, 0.012, 0.6, 5);
        spoke.applyMatrix4(new THREE.Matrix4()
          .makeRotationFromEuler(new THREE.Euler((i * Math.PI) / 4, 0, 0))
          .setPosition(sx * 0.31, 0.32, -0.08));
        geos.push(spoke);
      }
      const small = new THREE.CylinderGeometry(0.085, 0.085, 0.04, 12);
      small.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2)
        .setPosition(sx * 0.24, 0.09, 0.34));
      geos.push(small);
      const armrest = new THREE.BoxGeometry(0.06, 0.04, 0.44);
      armrest.translate(sx * 0.3, 0.72, 0);
      geos.push(armrest);
      const handle = new THREE.CylinderGeometry(0.02, 0.02, 0.34, 6);
      handle.applyMatrix4(new THREE.Matrix4().makeRotationX(0.5)
        .setPosition(sx * 0.24, 1.12, -0.34));
      geos.push(handle);
      const foot = new THREE.BoxGeometry(0.16, 0.03, 0.24);
      foot.translate(sx * 0.14, 0.14, 0.44);
      geos.push(foot);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.iron);
    mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh);
    const cushion = new THREE.Mesh(this.boxGeo(0.48, 0.05, 0.44), this.crimson);
    cushion.position.y = 0.55;
    g.add(cushion);
    this.group.add(g);
    this.collideBox(x, y, z, 0.72, 0.95, ry, y + (fallen ? 0.6 : 1.0));
    if (!fallen) this.registerStandable(x, z, 0.26, 0.24, ry, y + 0.575); // 座面可站
  }

  /** 输液架：底座 + 立杆 + 挂钩 + 输液袋 */
  ivStand(x: number, y: number, z: number) {
    const geos: THREE.BufferGeometry[] = [];
    const base = new THREE.CylinderGeometry(0.27, 0.3, 0.05, 14); base.translate(0, 0.03, 0);
    const pole = new THREE.CylinderGeometry(0.022, 0.022, 1.95, 8); pole.translate(0, 1.0, 0);
    geos.push(base, pole);
    for (const sx of [-1, 1]) {
      const hook = new THREE.CylinderGeometry(0.014, 0.014, 0.3, 6);
      hook.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2)
        .setPosition(sx * 0.15, 1.96, 0));
      geos.push(hook);
    }
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, this.mats.iron);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    const bag = new THREE.Mesh(this.boxGeo(0.17, 0.26, 0.05),
      new THREE.MeshStandardMaterial({
        color: 0xb8c4ae, roughness: 0.35, transparent: true, opacity: 0.82,
      }));
    bag.position.set(x + 0.27, y + 1.78, z);
    bag.rotation.z = 0.06;
    this.group.add(bag);
    const tubeLine = new THREE.Mesh(this.cylGeo(0.006, 0.006, 0.85, 5), this.mats.clothWhite);
    tubeLine.position.set(x + 0.27, y + 1.24, z);
    this.group.add(tubeLine);
    this.collideBox(x, y, z, 0.4, 0.4, 0, y + 1.9);
  }

  /** 氧气瓶：深绿瓶身 + 瓶阀压力表（可站瓶顶附近的阀座，实际登记小顶面） */
  oxygenTank(x: number, y: number, z: number, fallen = false) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (fallen) { g.rotation.z = Math.PI / 2; g.position.y = y + 0.17; }
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.25, 16),
      new THREE.MeshStandardMaterial({ color: 0x2e4a3a, metalness: 0.5, roughness: 0.55 }));
    body.position.y = 0.66;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 10), body.material);
    shoulder.scale.y = 0.62;
    shoulder.position.y = 1.28;
    g.add(shoulder);
    const valve = new THREE.Mesh(this.boxGeo(0.11, 0.13, 0.11), this.mats.brass);
    valve.position.y = 1.42;
    g.add(valve);
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 14),
      this.mats.clothWhite);
    gauge.rotation.x = Math.PI / 2;
    gauge.position.set(0, 1.46, 0.09);
    g.add(gauge);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.02, 6, 20), this.mats.iron);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.92;
    g.add(band);
    this.group.add(g);
    if (fallen) this.collideBox(x, y, z, 1.5, 0.4, 0, y + 0.36);
    else {
      this.collideBox(x, y, z, 0.38, 0.38, 0, y + 1.5);
      this.registerStandable(x, z, 0.15, 0.15, 0, y + 1.36); // 瓶肩可站（跳跃链）
    }
  }

  /** 手术灯：天花吊臂 + 碟形灯头（冷白发光，计入点光源池） */
  operatingLight(x: number, y: number, z: number) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const mount = new THREE.Mesh(this.cylGeo(0.16, 0.2, 0.14, 14), this.mats.darkWood);
    mount.position.y = -0.05;
    g.add(mount);
    // 吊臂加粗：原 0.035 细杆在暗处几乎看不见，灯碟看着悬空（巡检手术室/X光）
    const arm = new THREE.Mesh(this.cylGeo(0.055, 0.055, 1.05, 8), this.mats.iron);
    arm.position.set(0.32, -0.42, 0);
    arm.rotation.z = 0.62;
    g.add(arm);
    const drop = new THREE.Mesh(this.cylGeo(0.045, 0.045, 0.55, 8), this.mats.iron);
    drop.position.set(0.62, -0.85, 0);
    g.add(drop);
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xe9f2e4, roughness: 0.35, emissive: 0xcfead2, emissiveIntensity: 0.85,
      side: THREE.DoubleSide,
    });
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.24, 0.18, 22, 1, true), lampMat);
    dish.position.set(0.62, -1.18, 0);
    dish.rotation.z = 0.16;
    g.add(dish);
    const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.35, 22), lampMat);
    bulb.rotation.x = Math.PI / 2;
    bulb.position.set(0.64, -1.26, 0);
    g.add(bulb);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(1.25, 1.25, 1);
    glow.position.set(0.62, -1.3, 0);
    g.add(glow);
    this.group.add(g);
    this.candles.push({
      pos: new THREE.Vector3(x + 0.62, y - 1.35, z),
      flame: dish, glow, phase: Math.random() * Math.PI * 2, kind: 'tube',
    });
  }

  /** 屏风拉帘：金属框 + 脏布帘褶（挡视线） */
  curtainScreen(x: number, y: number, z: number, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const geos: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      const post = new THREE.CylinderGeometry(0.028, 0.028, 1.95, 8);
      post.translate(sx * 0.95, 0.98, 0);
      geos.push(post);
      const foot = new THREE.BoxGeometry(0.07, 0.05, 0.55);
      foot.translate(sx * 0.95, 0.03, 0);
      geos.push(foot);
    }
    const railTop = new THREE.CylinderGeometry(0.02, 0.02, 1.95, 6);
    railTop.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, 1.92, 0));
    geos.push(railTop);
    const frame = new THREE.Mesh(mergeGeometries(geos)!, this.mats.iron);
    frame.castShadow = true;
    g.add(frame);
    const clothGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const pleat = new THREE.BoxGeometry(0.27, 1.78, 0.035);
      pleat.applyMatrix4(new THREE.Matrix4()
        .makeRotationY((i % 2 ? 1 : -1) * 0.24)
        .setPosition(-0.82 + i * 0.27, 1.0, (i % 2 ? 0.045 : -0.045)));
      clothGeos.push(pleat);
    }
    const cloth = new THREE.Mesh(mergeGeometries(clothGeos)!, this.crimson);
    cloth.castShadow = true; cloth.receiveShadow = true;
    g.add(cloth);
    this.group.add(g);
    this.collideBox(x, y, z, 2.0, 0.34, ry, y + 1.95, true);
  }

  /** 停尸柜/标本柜：不锈钢抽屉墙 + 拉手 + 标签（柜顶可站） */
  morgueDrawers(x: number, y: number, z: number, ry = 0, w = 3.2): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(w, 1.95, 0.78), this.mats.darkWood);
    body.position.y = 0.98;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const frontGeos: THREE.BufferGeometry[] = [];
    const cols = Math.max(2, Math.round(w / 1.05));
    for (let cxI = 0; cxI < cols; cxI++) {
      for (let ryI = 0; ryI < 3; ryI++) {
        const px = -w / 2 + (cxI + 0.5) * (w / cols);
        const py = 0.36 + ryI * 0.62;
        const door = new THREE.BoxGeometry(w / cols - 0.09, 0.54, 0.045);
        door.translate(px, py, 0.41);
        frontGeos.push(door);
        const handle = new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6);
        handle.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2)
          .setPosition(px, py + 0.14, 0.47));
        frontGeos.push(handle);
        const tag = new THREE.BoxGeometry(0.2, 0.11, 0.02);
        tag.translate(px, py - 0.13, 0.445);
        frontGeos.push(tag);
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(frontGeos)!, this.mats.brass)); // 不锈钢抽屉面
    // 一格抽屉半开，露出担架板
    const tray = new THREE.Mesh(this.boxGeo(0.92, 0.05, 1.15), this.mats.brass);
    tray.position.set(-w / 2 + 0.55, 0.36, 0.95);
    g.add(tray);
    this.group.add(g);
    this.collideBox(x, y, z, w, 0.86, ry, y + 1.95, true);
    this.registerStandable(x, z, w / 2, 0.39, ry, y + 1.96); // 柜顶可站
    return y + 1.96;
  }

  /** 护士站/挂号台：长柜台 + 台面 + 显示器/病历架（台面可站） */
  counterDesk(x: number, y: number, z: number, ry = 0, w = 3.6): number {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(w, 1.02, 0.78), this.mats.darkWood);
    body.position.y = 0.51;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const top = new THREE.Mesh(this.boxGeo(w + 0.18, 0.07, 0.95), this.mats.clothWhite);
    top.position.y = 1.06;
    g.add(top);
    const front = new THREE.Mesh(this.boxGeo(w - 0.3, 0.6, 0.04), this.mats.wallLower);
    front.position.set(0, 0.52, 0.41);
    g.add(front);
    for (const ox of [-w / 4, w / 4]) { // 老式显示器（黑屏）
      const mon = new THREE.Mesh(this.boxGeo(0.52, 0.4, 0.42), this.matteBlack);
      mon.position.set(ox, 1.32, -0.12);
      mon.rotation.y = ox < 0 ? 0.18 : -0.14;
      g.add(mon);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3),
        new THREE.MeshStandardMaterial({ color: 0x18241e, roughness: 0.25, metalness: 0.2 }));
      screen.position.set(ox, 1.33, 0.1);
      screen.rotation.y = mon.rotation.y;
      g.add(screen);
    }
    this.group.add(g);
    this.collideBox(x, y, z, w + 0.18, 0.95, ry, y + 1.1);
    this.registerStandable(x, z, (w + 0.18) / 2, 0.475, ry, y + 1.1); // 柜台面可站
    return y + 1.1;
  }

  /** 铁皮更衣柜（医院躲藏点）：双开门 + 横向百叶 + 编号牌；门缝视角在 App 层 */
  locker(x: number, y: number, z: number, facing: THREE.Vector3, id: number): Wardrobe {
    const ry = Math.atan2(facing.x, facing.z);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    // 空心铁皮柜体：侧板/背板/顶底/搁板（开门可见里面）
    const bodyGeos: THREE.BufferGeometry[] = [];
    const addBox = (w: number, h: number, d: number, px: number, py: number, pz: number) => {
      const geo = new THREE.BoxGeometry(w, h, d); geo.translate(px, py, pz); bodyGeos.push(geo);
    };
    addBox(0.07, 2.5, 0.72, -0.715, 1.25, 0);
    addBox(0.07, 2.5, 0.72, 0.715, 1.25, 0);
    addBox(1.5, 2.5, 0.06, 0, 1.25, -0.33);
    addBox(1.5, 0.08, 0.72, 0, 2.46, 0);
    addBox(1.5, 0.1, 0.72, 0, 0.05, 0);
    addBox(1.36, 0.04, 0.58, 0, 1.02, -0.02); // 中搁板
    addBox(1.58, 0.09, 0.8, 0, 2.54, 0);
    addBox(1.58, 0.14, 0.8, 0, 0.07, 0);
    const body = new THREE.Mesh(mergeGeometries(bodyGeos)!, this.mats.darkWood);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    // 柜内：挂钩上的白大褂 + 搁板杂物盒
    for (let i = 0; i < 2; i++) {
      const coat = new THREE.Mesh(
        new THREE.ConeGeometry(0.2, 1.0, 7),
        new THREE.MeshStandardMaterial({ color: i ? 0x9aa39c : 0xb8beb4, roughness: 1 }),
      );
      coat.position.set(-0.3 + i * 0.55, 1.74, -0.15);
      coat.scale.z = 0.5;
      g.add(coat);
    }
    const crateIn = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x6d7a72, roughness: 0.9 }));
    crateIn.position.set(0.38, 0.28, -0.05);
    g.add(crateIn);
    // 双开门（铰链枢轴）+ 百叶/把手/编号牌随门转动
    const makeDoor = (sx: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.71, 0, 0.385);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.24, 0.05), this.mapId === 'school' ? this.mats.iron : this.mats.darkWood);
      door.position.set(-sx * 0.35, 1.32, 0);
      door.castShadow = true;
      pivot.add(door);
      const louverGeos: THREE.BufferGeometry[] = [];
      for (const baseY of [1.86, 0.62]) {
        for (let i = 0; i < 5; i++) {
          const slat = new THREE.BoxGeometry(0.46, 0.035, 0.02);
          slat.applyMatrix4(new THREE.Matrix4().makeRotationX(0.7)
            .setPosition(-sx * 0.35, baseY + i * 0.085, 0.035));
          louverGeos.push(slat);
        }
      }
      const handle = new THREE.CylinderGeometry(0.02, 0.02, 0.34, 8);
      handle.translate(-sx * 0.62, 1.28, 0.06);
      louverGeos.push(handle);
      const plate = new THREE.BoxGeometry(0.2, 0.13, 0.02);
      plate.translate(-sx * 0.35, 2.28, 0.04);
      louverGeos.push(plate);
      pivot.add(new THREE.Mesh(mergeGeometries(louverGeos)!, this.mats.iron));
      g.add(pivot);
      return pivot;
    };
    const doorL = makeDoor(-1);
    const doorR = makeDoor(1);
    this.group.add(g);
    this.collideBox(x, y, z, 1.6, 0.85, ry, y + 2.6, true);
    return {
      id,
      pos: new THREE.Vector3(x, y, z),
      front: new THREE.Vector3(x + facing.x * 0.85, y, z + facing.z * 0.85),
      floor: Math.round(y / F),
      doorL, doorR,
      keySpot: new THREE.Vector3(x + facing.x * 0.08, y + 1.05, z + facing.z * 0.08),
      facing: facing.clone(),
    };
  }

  /**
   * 金属门禁卡：平躺在家具表面（约 0.17m），磁条+芯片+红十字，
   * 带微弱反光脉动（glint 材质由 engine 驱动 emissiveIntensity）。
   */
  accessCard(id: number, x: number, surfaceY: number, z: number, floor: number,
    ry = 0.5, room = ''): KeyItem {
    const g = new THREE.Group();
    g.position.set(x, surfaceY + 0.008, z);
    g.rotation.y = ry;
    const glint = new THREE.MeshStandardMaterial({
      color: 0xc9d2c8, metalness: 0.75, roughness: 0.4, envMapIntensity: 1.0,
      emissive: 0x9fd8b8, emissiveIntensity: 0.12,
    });
    const card = new THREE.Mesh(this.boxGeo(0.17, 0.006, 0.108), glint);
    g.add(card);
    const stripe = new THREE.Mesh(this.boxGeo(0.17, 0.003, 0.026), this.matteBlack);
    stripe.position.set(0, 0.0045, -0.034);
    g.add(stripe);
    const chip = new THREE.Mesh(this.boxGeo(0.032, 0.004, 0.026), this.keyBrass);
    chip.position.set(-0.052, 0.005, 0.018);
    g.add(chip);
    const crossGeos: THREE.BufferGeometry[] = [];
    const cv = new THREE.BoxGeometry(0.016, 0.004, 0.05); cv.translate(0.048, 0.005, 0.012);
    const ch = new THREE.BoxGeometry(0.05, 0.004, 0.016); ch.translate(0.048, 0.005, 0.012);
    crossGeos.push(cv, ch);
    g.add(new THREE.Mesh(mergeGeometries(crossGeos)!, this.redCross));
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.group.add(g);
    return {
      id, group: g, pos: new THREE.Vector3(x, surfaceY + 0.01, z),
      taken: false, floor, room, glint,
    };
  }

  /** 杂物堆：木箱+酒桶+书堆/瓶罐组合（seed 决定样式，确定性） */
  clutterPile(x: number, y: number, z: number, seed: number) {
    const r = (n: number) => {
      const v = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const kind = seed % 4;
    if (kind === 0) {
      this.crate(x, y, z, 0.9, r(1) * 0.6);
      this.crate(x + 0.82, y, z + 0.25, 0.75, r(2) * 0.6);
      this.crate(x + 0.1, y + 0.9, z - 0.05, 0.7, r(3) * 0.8);
      this.barrel(x - 0.85, y, z + 0.4);
    } else if (kind === 1) {
      this.barrel(x, y, z);
      this.barrel(x + 0.78, y, z + 0.3);
      this.crate(x - 0.82, y, z + 0.35, 0.8, r(1) * 0.5);
      this.bottles(x - 0.82, y + 0.8, z + 0.35, 4);
    } else if (kind === 2) {
      this.crate(x, y, z, 0.85, r(1) * 0.4);
      this.bookStack(x, y + 0.85, z, r(2));
      this.chair(x + 0.88, y, z + 0.5, r(3) * 3, r(4) > 0.5);
      this.barrel(x - 0.88, y, z - 0.3);
    } else {
      this.table(x, y, z, 1.5, 0.85, r(1) * 0.5);
      this.bottles(x - 0.35, y + 0.825, z, 5);
      this.bookStack(x + 0.4, y + 0.825, z + 0.1, r(2));
      this.crate(x + 1.02, y, z - 0.4, 0.75, r(3) * 0.6);
    }
  }

  /** 地毯（房间用） */
  rug(x: number, y: number, z: number, w: number, d: number) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), repeatMat(this.mats.carpet, w / 3, d / 3));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y + 0.02, z);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ---------- 破败荒废道具（无碰撞、不堵路、低面数、静态合并） ----------

  /** 墙角蛛网面片（网心在左上角，ry 朝向室内，rz 决定贴哪侧墙角） */
  cobweb(x: number, y: number, z: number, ry: number, s = 1.5, rz = 0) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s, s), this.mats.cobweb);
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, ry, rz);
    this.group.add(mesh);
  }

  /** 地面污渍/灰堆贴花 */
  stainDecal(x: number, y: number, z: number, s = 2.6, ry = 0) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s, s), this.mats.stain);
    mesh.rotation.set(-Math.PI / 2, 0, ry);
    mesh.position.set(x, y + 0.032, z);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /** 藤蔓/枯枝面片（破窗伸入、墙面爬藤） */
  vinePatch(x: number, y: number, z: number, ry: number, w = 1.7, h = 2.6) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.mats.vine);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    this.group.add(mesh);
  }

  /** 瓦砾石块堆（墙皮/砖块碎块 + 断木条，低矮无碰撞） */
  rubble(x: number, y: number, z: number, seed: number, scale = 1) {
    const r = (n: number) => {
      const v = Math.sin(seed * 91.7 + n * 271.3) * 28001.8;
      return v - Math.floor(v);
    };
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 11; i++) {
      const s = (0.09 + r(i) * 0.2) * scale;
      const chunk = i % 3 === 0
        ? new THREE.DodecahedronGeometry(s * 0.75, 0)
        : new THREE.BoxGeometry(s * 1.5, s * 0.7, s);
      const a = r(i + 20) * Math.PI * 2, rad = r(i + 40) * 0.55 * scale;
      chunk.applyMatrix4(new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(r(i + 60) * 0.35, r(i + 80) * 3, r(i + 100) * 0.35))
        .setPosition(x + Math.cos(a) * rad, y + s * 0.95, z + Math.sin(a) * rad));
      geos.push(chunk);
    }
    // Dodecahedron 无索引、Box 有索引，合并前统一转非索引
    const mesh = new THREE.Mesh(
      mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)))!,
      repeatMat(this.mats.stone, 1, 1),
    );
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    // 混在瓦砾里的断木条
    const plank = new THREE.Mesh(this.boxGeo(1.15 * scale, 0.05, 0.17), this.mats.darkWood);
    plank.position.set(x + 0.2, y + 0.13, z - 0.15);
    plank.rotation.set(0.06, r(7) * 2.6, 0.1);
    plank.castShadow = true;
    this.group.add(plank);
  }

  /** 散落一地的纸页/书本/碎陶片 */
  scatterDebris(x: number, y: number, z: number, seed: number) {
    const r = (n: number) => {
      const v = Math.sin(seed * 57.3 + n * 193.9) * 36472.1;
      return v - Math.floor(v);
    };
    const paperGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const sheet = new THREE.BoxGeometry(0.24, 0.006, 0.32);
      sheet.applyMatrix4(new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler((r(i) - 0.5) * 0.14, r(i + 9) * 3.1, (r(i + 18) - 0.5) * 0.14))
        .setPosition(x + (r(i + 27) - 0.5) * 1.7, y + 0.035 + i * 0.002, z + (r(i + 36) - 0.5) * 1.7));
      paperGeos.push(sheet);
    }
    this.group.add(new THREE.Mesh(mergeGeometries(paperGeos)!, this.mats.paper));
    for (let i = 0; i < 3; i++) { // 掉地上的书（摊开/扣着）
      const book = new THREE.Mesh(this.boxGeo(0.34, 0.055, 0.25), this.bookMats[(seed + i) % 4]);
      book.position.set(x + (r(i + 50) - 0.5) * 1.9, y + 0.14, z + (r(i + 60) - 0.5) * 1.9);
      book.rotation.set((r(i + 70) - 0.5) * 0.22, r(i + 80) * 3.1, (r(i + 90) - 0.5) * 0.22);
      book.castShadow = true;
      this.group.add(book);
    }
    const shardGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) { // 碎玻璃/碎陶片
      const shard = new THREE.TetrahedronGeometry(0.05 + r(i + 110) * 0.07);
      shard.applyMatrix4(new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler(r(i + 120) * 3, r(i + 130) * 3, 0))
        .setPosition(x + (r(i + 140) - 0.5) * 1.5, y + 0.15, z + (r(i + 150) - 0.5) * 1.5));
      shardGeos.push(shard);
    }
    this.group.add(new THREE.Mesh(mergeGeometries(shardGeos)!, this.mats.iron));
  }

  /** 靠墙斜搭的断裂木板/木梁 */
  leaningPlanks(x: number, y: number, z: number, ry: number, n = 3) {
    for (let i = 0; i < n; i++) {
      const len = 2.1 + (i % 3) * 0.45;
      const plank = new THREE.Mesh(this.boxGeo(0.24, len, 0.055), this.mats.darkWood);
      const off = (i - (n - 1) / 2) * 0.34;
      plank.position.set(
        x + Math.cos(ry) * off + Math.sin(ry) * 0.52,
        y + len * 0.485,
        z - Math.sin(ry) * off + Math.cos(ry) * 0.52,
      );
      plank.rotation.set(-0.42, ry, (i - 1) * 0.07); // 顶端靠墙（-z 侧）
      plank.castShadow = true; plank.receiveShadow = true;
      this.group.add(plank);
    }
  }

  /** 防尘布罩住的家具（久无人住的标志）：布面箱体 + 垂边 */
  dustSheet(x: number, y: number, z: number, ry: number, w = 1.9, d = 1.0, h = 0.95) {
    const geos: THREE.BufferGeometry[] = [];
    const body = new THREE.BoxGeometry(w, h, d); body.translate(0, h / 2, 0);
    const top = new THREE.BoxGeometry(w * 0.82, h * 0.34, d * 0.8); top.translate(0, h + h * 0.15, 0);
    const skirt = new THREE.BoxGeometry(w + 0.16, 0.16, d + 0.16); skirt.translate(0, 0.08, 0);
    geos.push(body, top, skirt);
    // 布面垂褶：前后斜搭面 + 两侧垂边，打破箱体感
    for (const sz of [-1, 1]) {
      const drape = new THREE.BoxGeometry(w * 0.94, h * 0.92, 0.05);
      drape.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(sz * 0.16).setPosition(0, h * 0.52, sz * (d / 2 + 0.03)));
      geos.push(drape);
    }
    for (const sx of [-1, 1]) {
      const drape = new THREE.BoxGeometry(0.05, h * 0.88, d * 0.9);
      drape.applyMatrix4(new THREE.Matrix4()
        .makeRotationZ(-sx * 0.14).setPosition(sx * (w / 2 + 0.03), h * 0.5, 0));
      geos.push(drape);
    }
    // 斑驳灰泥贴图当脏布面（霉斑/水渍/裂纹），比纯色布更像久置防尘布
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, repeatMat(this.mats.plaster, 1.2, 0.8));
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (w * c + d * sn) / 2, hd = (w * sn + d * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + h, blocksSight: false,
    });
    this.registerStandable(x, z, w / 2, d / 2, ry, y + h + h * 0.32); // 布面顶可站
  }

  /** 掉在地上靠墙的画框 */
  fallenPortrait(x: number, y: number, z: number, ry: number, idx: number) {
    const g = new THREE.Group();
    g.position.set(x, y + 0.7, z);
    g.rotation.set(-0.34, ry, 0.06); // 斜靠墙根
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.4, 0.07), this.mats.brass);
    frame.castShadow = true;
    g.add(frame);
    const art = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.27), this.mats.portraits[idx % 3]);
    art.position.z = 0.045;
    g.add(art);
    this.group.add(g);
  }

  /** 敞开的抽屉柜（抽屉拉出/歪斜，有的掉在地上） */
  openDrawers(x: number, y: number, z: number, ry: number) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(this.boxGeo(1.35, 1.15, 0.55), this.mats.darkWood);
    body.position.y = 0.58;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const drawerGeos: THREE.BufferGeometry[] = [];
    for (const [dy, pull, tilt] of [[0.92, 0.34, 0.05], [0.56, 0.12, 0], [0.2, 0.44, -0.13]] as const) {
      const drawer = new THREE.BoxGeometry(1.16, 0.27, 0.5);
      drawer.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(tilt).setPosition(0, dy, 0.28 + pull));
      drawerGeos.push(drawer);
    }
    g.add(new THREE.Mesh(mergeGeometries(drawerGeos)!, this.mats.darkWood));
    const fallen = new THREE.Mesh(this.boxGeo(1.16, 0.27, 0.5), this.mats.darkWood);
    fallen.position.set(0.5, 0.28, 1.15);
    fallen.rotation.set(0.2, 0.7, 0.12);
    fallen.castShadow = true;
    g.add(fallen);
    this.group.add(g);
    const c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (1.4 * c + 1.1 * sn) / 2, hd = (1.4 * sn + 1.1 * c) / 2;
    this.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 1.16, blocksSight: false,
    });
    this.registerStandable(x, z, 0.68, 0.28, ry, y + 1.16);
  }

  /** 垂落的破布帘（撕裂旗帜布面，歪斜悬挂） */
  tornCurtain(x: number, y: number, z: number, ry: number, tilt = 0.1) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.3),
      this.hosp ? this.crimson : this.mats.banner);
    mesh.position.set(x, y, z);
    mesh.rotation.set(0.05, ry, tilt);
    mesh.castShadow = true;
    this.group.add(mesh);
  }

  /** 断裂木梁斜搭（天花塌落感，贴墙角不堵路） */
  brokenBeam(x: number, y: number, z: number, ry: number) {
    const beam = new THREE.Mesh(this.boxGeo(0.3, 3.6, 0.34), this.mats.darkWood);
    beam.position.set(x, y + 1.64, z);
    beam.rotation.set(0.62, ry, 0.08);
    beam.castShadow = true; beam.receiveShadow = true;
    this.group.add(beam);
    const stub = new THREE.Mesh(this.boxGeo(0.3, 1.1, 0.34), this.mats.darkWood);
    stub.position.set(x + Math.sin(ry) * 1.15, y + 3.45, z + Math.cos(ry) * 1.15);
    stub.rotation.set(0.3, ry, 0.16);
    this.group.add(stub);
  }
}

/** 构建一张地图：新古堡（山字型 68×48，四角塔梯+中央梯，见 castleNew.ts）/ 市立现代综合医院（68×28，四角楼梯，见 hospital.ts） */
export function buildMap(mapId: MapId): CastleData {
  CURRENT_MAP = mapId;
  const b = new Builder(mapId);
  const finish = (data: CastleData) => {
    data.scannedPlacements = b.scannedPlacements;
    STANDABLES = data.standables;
    return data;
  };
  if (mapId === 'hospital') return finish(buildHospital(b));
  if (mapId === 'castle') return finish(buildCastleNew(b));
  if (mapId === 'school') return finish(buildSchool(b));
  if (mapId === 'house') return finish(buildHouse(b));
  // 以下为旧蓝图古堡实现（已停用，保留作回滚参考，不再被 buildMap 调用）
  const hosp = b.hosp;
  const m = b.mats;
  const wardrobes: Wardrobe[] = [];
  const keys: KeyItem[] = [];
  const notes: NoteItem[] = [];
  const NF = CASTLE.floors; // 3 层大地图：44m × 32m，每层 15 间房 + 楼梯间

  // ---------- 楼板（2F/3F 留出两条楼梯井洞口） ----------
  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number) => {
    const w = x1 - x0, d = z1 - z0;
    if (hosp) {
      // 顶面破损地砖 / 底面吸音板天花（多材质盒，静态合并时保留，数量少）
      const side = repeatMat(m.plaster, w / 3.2, 0.2);
      const mats = [side, side,
        repeatMat(m.floor, w / 2.4, d / 2.4),
        repeatMat(m.ceiling, w / 2.6, d / 2.6),
        side, side];
      b.box(w, 0.32, d, mats, (x0 + x1) / 2, topY - 0.16, (z0 + z1) / 2);
      return;
    }
    b.box(w, 0.32, d, repeatMat(m.floor, w / 2.4, d / 2.4),
      (x0 + x1) / 2, topY - 0.16, (z0 + z1) / 2);
  };
  slab(-22, 22, -16, 16, 0); // 1F 地面
  for (let f = 1; f < NF; f++) {
    const topY = F * f;
    if (!hosp) {
      // 蓝图中央庭院开口 x[-7,7] z[-7,7]：回廊环绕，2F/3F 俯瞰庭院
      slab(-17.6, 17.6, -16, -7, topY);
      if (f === 1) {
        // 南带留大楼梯开口 x[-2.3,2.3] z[9,14.6]
        slab(-17.6, -2.3, 7, 16, topY);
        slab(2.3, 17.6, 7, 16, topY);
        slab(-2.3, 2.3, 7, 9, topY);
        slab(-2.3, 2.3, 14.6, 16, topY);
      } else {
        slab(-17.6, 17.6, 7, 16, topY);
      }
      slab(-17.6, -7, -7, 7, topY);
      slab(7, 17.6, -7, 7, topY);
    } else {
      slab(-17.6, 17.6, -16, 16, topY);
    }
    slab(-22, -17.6, -16, -10, topY); // 西梯北平台
    slab(-22, -17.6, 6, 16, topY); // 西梯南平台
    slab(17.6, 22, -16, -6, topY); // 东梯北平台
    slab(17.6, 22, 10, 16, topY); // 东梯南平台
  }
  // 狭窄折返梯平台（平台深度远大于 1.05m 梯段宽，与最后一级齐平衔接）：
  slab(-22, -17.6, -10, -4.2, F); // 西梯 2F 北折返平台（全宽，深 5.8m）
  slab(-20.7, -17.6, 0.93, 6, F * 2); // 西梯 3F 南到达平台（内段+井道宽）
  slab(17.6, 22, 4.2, 10, F); // 东梯 2F 南折返平台（全宽）
  slab(17.6, 20.7, -6, -0.93, F * 2); // 东梯 3F 北到达平台
  // 3F 天花：井道上方封顶（2F 抬头仍能看到 3F 平台与栏杆，通透观景保留）
  slab(-17.6, 17.6, -16, 16, F * NF);
  slab(-22, -17.6, -16, 16, F * NF);
  slab(17.6, 22, -16, 16, F * NF);
  // 天花：古堡木梁 / 医院风管+明管
  for (let f = 0; f < NF; f++) {
    for (const z of [-12.5, -4.5, 4.5, 12.5]) {
      if (hosp) {
        b.box(35.2, 0.34, 0.62, m.darkWood, 0, (f + 1) * F - 0.55, z); // 风管
        for (const dz of [-0.55, 0.55]) {
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 35.2, 8), m.iron);
          pipe.rotation.z = Math.PI / 2;
          pipe.position.set(0, (f + 1) * F - 0.48, z + dz);
          b.group.add(pipe);
        }
      } else if (f === 0 && z === 12.5) {
        // 1F 南梁横跨正门大楼梯开口：上楼时梁底正切镜头/头顶，改两段避开梯口净空
        b.box(14.9, 0.38, 0.34, m.darkWood, -10.15, (f + 1) * F - 0.51, z);
        b.box(14.9, 0.38, 0.34, m.darkWood, 10.15, (f + 1) * F - 0.51, z);
      } else {
        b.box(35.2, 0.38, 0.34, m.darkWood, 0, (f + 1) * F - 0.51, z);
      }
    }
  }

  // ---------- 外墙（石砖）+ 窗户 ----------
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    b.wall('x', -16, -22, 22, y, [], m.stone, 0.5);
    b.wall('x', 16, -22, 22, y, f === 0 ? [[-1.15, 1.15]] : [], m.stone, 0.5);
    b.wall('z', -22, -16, 16, y, [], m.stone, 0.5);
    b.wall('z', 22, -16, 16, y, [], m.stone, 0.5);
    for (const wx of [-19.8, -13.2, -6.6, 0, 6.6, 13.2, 19.8]) {
      b.window_(wx, y + 2.1, -15.72, 0);
      if (!(f === 0 && wx === 0)) b.window_(wx, y + 2.1, 15.72, Math.PI);
      // 破败：部分破窗藤蔓伸入 + 窗角蛛网（确定性分布）
      const wi = Math.round((wx + 19.8) / 6.6);
      if (!hosp && (wi + f) % 2 === 0) b.vinePatch(wx + 0.55, y + 2.0, -15.66, 0, 1.5, 2.9);
      if ((wi + f) % 3 === 1) b.cobweb(wx - 0.72, y + 3.15, -15.64, 0, 1.35);
      if (!hosp && (wi + f) % 3 === 0 && !(f === 0 && wx === 0)) b.vinePatch(wx - 0.55, y + 2.0, 15.66, Math.PI, 1.5, 2.9);
      if ((wi + f) % 2 === 1 && !(f === 0 && wx === 0)) b.cobweb(wx + 0.72, y + 3.15, 15.64, Math.PI, 1.35, Math.PI / 2);
    }
    for (const wz of [-12.5, -4.5, 4.5, 12.5]) {
      b.window_(-21.72, y + 2.1, wz, Math.PI / 2);
      b.window_(21.72, y + 2.1, wz, -Math.PI / 2);
      if (!hosp && (Math.round(wz) + f) % 2 === 0) b.vinePatch(-21.66, y + 2.0, wz + 0.55, Math.PI / 2, 1.5, 2.9);
      if ((Math.round(wz) + f) % 3 === 0) b.cobweb(21.64, y + 3.15, wz - 0.72, -Math.PI / 2, 1.35);
    }
  }
  // 3F 塔楼/观星台圆窗
  b.window_(13.2, F * 2 + 2.2, -15.7, 0, true);
  b.window_(0, F * 2 + 2.2, -15.7, 0, true);

  // ---------- 内墙（灰泥）：15 间房/层，中心大厅连通四周 ----------
  const doorXs = [-13.2, -6.6, 0, 6.6, 13.2];
  const gapsAt = (centers: number[]): [number, number][] =>
    centers.map((c) => [c - 0.8, c + 0.8] as [number, number]);
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    // 楼梯间与内区之间的墙：平台处开门；2F/3F 另开大观景口（带栏杆，
    // 下方楼梯口抬头能看到上层走廊/房间，女鬼飘过也能瞥见）
    if (f === 0) {
      b.wall('z', -17.6, -16, 16, y, gapsAt([-13, 12]), m.plaster);
      b.wall('z', 17.6, -16, 16, y, gapsAt([-12, 13]), m.plaster);
    } else {
      b.wall('z', -17.6, -16, 16, y, [...gapsAt([-13, 12]), [-7, 3]], m.plaster);
      b.wall('z', 17.6, -16, 16, y, [...gapsAt([-12, 13]), [-3, 7]], m.plaster);
    }
    // 北/南房间带与中心区之间的墙
    b.wall('x', -9, -17.6, 17.6, y, gapsAt(doorXs), m.plaster);
    b.wall('x', 9, -17.6, 17.6, y, gapsAt(doorXs), m.plaster);
    // 北带房间隔墙
    for (const wx of [-8.8, -4.4, 4.4, 8.8]) {
      b.wall('z', wx, -16, -9, y, gapsAt([-12.5]), m.plaster);
      b.wall('z', wx, 9, 16, y, gapsAt([12.5]), m.plaster);
    }
    // 中心大厅东西墙 + 两侧房间南北隔墙
    b.wall('z', -9, -9, 9, y, gapsAt([-4.5, 4.5]), m.plaster);
    b.wall('z', 9, -9, 9, y, gapsAt([-4.5, 4.5]), m.plaster);
    b.wall('x', 0, -17.6, -9, y, gapsAt([-13.3]), m.plaster);
    b.wall('x', 0, 9, 17.6, y, gapsAt([13.3]), m.plaster);
    // 中心大厅门洞尖拱石框
    for (const dx of [-6.6, 0, 6.6]) {
      b.archDecor(dx, y + 2.42, -8.76, 0);
      b.archDecor(dx, y + 2.42, 8.76, 0);
    }
    // 大厅旗帜/盾牌
    b.banner(-8.78, y + 2.05, 0, Math.PI / 2, f === 1 ? 0.09 : -0.05);
    b.banner(8.78, y + 2.05, 0, -Math.PI / 2, f === 2 ? -0.11 : 0.04);
    b.shield(-3.3, y + 2.1, -8.76, 0);
    b.shield(3.3, y + 2.1, 8.76, Math.PI);
    // 石柱列（中心大厅）
    for (const px of [-5.5, 5.5]) for (const pz of [-4.5, 4.5]) b.pillar(px, y, pz);
    if (hosp) b.chandelier(0, y + 3.1, 0); // 古堡中央是庭院开口，不吊灯
    // 壁挂烛台：大厅四角 + 平台
    for (const [cx, cz] of [[-8.7, -7], [8.7, -7], [-8.7, 7], [8.7, 7]] as const) {
      b.candle(cx, y + 2.15, cz);
    }
    b.candle(-21.6, y + 2.15, -13);
    b.candle(-21.6, y + 2.15, 12);
    b.candle(21.6, y + 2.15, -12);
    b.candle(21.6, y + 2.15, 13);
    if (hosp) {
      // 导视色带：1F 暗蓝 / 2F 暗绿 / 3F 暗红，沿大厅主走廊成环 + 通向楼梯门
      const bandColor = [0x2c4a72, 0x2e5c42, 0x6e2f2c][f];
      b.guideBand(0, y, -7.9, 17.6, 0.34, bandColor);
      b.guideBand(0, y, 7.9, 17.6, 0.34, bandColor);
      b.guideBand(-7.9, y, 0, 0.34, 15.8, bandColor);
      b.guideBand(7.9, y, 0, 0.34, 15.8, bandColor);
      b.guideBand(-13.3, y, -4.5, 9.4, 0.3, bandColor); // 西侧走廊
      b.guideBand(13.3, y, 4.5, 9.4, 0.3, bandColor); // 东侧走廊
      b.guideBand(0, y, 12.5, 0.34, 7.0, bandColor); // 指向正门/急诊
      // EXIT 灯箱：楼梯间门上方 + 大厅四向
      b.exitSign(-17.35, y + 2.85, -13, Math.PI / 2, 'stairs');
      b.exitSign(-17.35, y + 2.85, 12, Math.PI / 2, 'stairs');
      b.exitSign(17.35, y + 2.85, -12, -Math.PI / 2, 'stairs');
      b.exitSign(17.35, y + 2.85, 13, -Math.PI / 2, 'stairs');
      b.exitSign(-6.6, y + 2.85, -8.72, 0);
      b.exitSign(6.6, y + 2.85, 8.72, Math.PI);
      // 走廊天花日光灯（与大厅灯阵一起受点光源池控制）
      b.tubeCeiling(-13.3, y + 3.62, -4.5, 0);
      b.tubeCeiling(13.3, y + 3.62, 4.5, 0);
      b.tubeCeiling(0, y + 3.62, -12.5, 0);
      b.tubeCeiling(0, y + 3.62, 12.5, 0);
    }
  }

  // ---------- 两条正常狭窄折返楼梯（参考老式住宅/仆人梯/医院后勤梯） ----------
  // 每段宽 1.05m、20 级踢面（0.20m）+19 级踏面（0.27m）、水平长 5.13m、
  // 坡度约 36.5°；实体阶梯剖面挤出成型（踏面+踢面连成实体，底面为斜板 soffit，
  // 不是悬空薄板）；靠墙侧实墙+壁托扶手，靠井道侧立柱栏杆+扶手（高 0.90m）；
  // 中间开放井道上下通透，折返平台深度远大于梯段宽。
  // 穿模标准：台阶侧面与墙面/井道边齐平贴合不穿入，防滑条坐落在踏面上，
  // 栏杆立柱落在踏面上，扶手支架接墙面，平台开口边缘加收边梁、面不共面。
  const stairRun = (
    cx: number, zStart: number, zEnd: number, yStart: number, wallSide: -1 | 1,
  ) => {
    const dir = Math.sign(zEnd - zStart); // +1 向南上行 / -1 向北上行
    const run = STAIR_RUN, tread = STAIR_TREAD, riser = STAIR_RISER, steps = 19;
    const wellSide = -wallSide as -1 | 1;
    const slopeAt = (u: number) => yStart + riser + u * ((F - riser) / run); // 踏口连线高度

    // 实体阶梯剖面：阶梯顶面 + 斜板底面，一次挤出成整段实体
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(0, riser);
    for (let i = 0; i < steps; i++) {
      shape.lineTo((i + 1) * tread, (i + 1) * riser);
      if (i < steps - 1) shape.lineTo((i + 1) * tread, (i + 2) * riser);
    }
    shape.lineTo(run, F - 0.32); // 顶端斜板底面（与踏口线垂直距离约 0.25m）
    shape.lineTo(0.162, 0); // 斜板底面落到地面
    shape.closePath();
    const flightGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 1.05, bevelEnabled: false, curveSegments: 1,
    });
    { // 挤出 UV 为米制坐标，缩放到贴图尺度
      const uv = flightGeo.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.5, uv.getY(i) * 0.5);
    }
    flightGeo.rotateY(-dir * Math.PI / 2);
    flightGeo.translate(cx + dir * 0.525, yStart, zStart);
    const flight = new THREE.Mesh(
      flightGeo,
      hosp ? repeatMat(m.floor, 0.5, 0.5) : repeatMat(m.stone, 0.5, 0.5),
    );
    flight.castShadow = true;
    flight.receiveShadow = true;
    b.group.add(flight);

    // 踏口防滑条（医院金属/古堡木石棱）：坐落在踏面前缘上表面，不嵌入台阶
    const nosingGeos: THREE.BufferGeometry[] = [];
    const stainGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < steps; i++) {
      const treadTop = yStart + (i + 1) * riser;
      const nosing = new THREE.BoxGeometry(1.01, 0.018, 0.05);
      nosing.translate(cx, treadTop + 0.009, zStart + dir * (i * tread + 0.04));
      nosingGeos.push(nosing);
      // 踢面污渍贴面：离踢面 0.007m + polygonOffset，不共面闪烁
      const stain = new THREE.PlaneGeometry(0.92, 0.13);
      if (dir > 0) stain.rotateY(Math.PI);
      stain.translate(cx, yStart + i * riser + 0.1, zStart + dir * i * tread - dir * 0.007);
      stainGeos.push(stain);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(nosingGeos)!, hosp ? m.iron : m.darkWood));
    b.group.add(new THREE.Mesh(mergeGeometries(stainGeos)!, m.stain));

    // 两侧斜向收边：井道侧闭式梯帮（stringer）+ 靠墙侧踢脚斜板，面与台阶侧面齐平
    const trimGeos: THREE.BufferGeometry[] = [];
    const trimLen = Math.hypot(run, F - riser) + 0.08;
    const trimAngle = -Math.atan(dir * ((F - riser) / run));
    for (const [side, h] of [[wellSide, 0.3], [wallSide, 0.22]] as const) {
      const trim = new THREE.BoxGeometry(0.035, h, trimLen);
      trim.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(trimAngle)
        .setPosition(
          cx + side * (0.525 + 0.0175),
          yStart + (riser + F) / 2 - 0.16,
          (zStart + zEnd) / 2,
        ));
      trimGeos.push(trim);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(trimGeos)!, m.darkWood));

    // 扶手：靠墙侧壁托扶手 + 靠井道侧栏杆（顶扶手+中横杆+逐级立柱+两端大柱）
    const railMat = hosp ? m.iron : m.darkWood; // 古堡木扶手 / 医院金属扶手
    const railGeos: THREE.BufferGeometry[] = [];
    const balusterGeos: THREE.BufferGeometry[] = [];
    const railLen = Math.hypot(run, F - riser) + 0.3;
    const railAngle = Math.PI / 2 - Math.atan2(F - riser, run) * dir;
    const mkRail = (x: number, yOff: number) => {
      const rail = new THREE.CylinderGeometry(0.042, 0.042, railLen, 8);
      rail.applyMatrix4(new THREE.Matrix4()
        .makeRotationX(railAngle)
        .setPosition(x, yStart + (riser + F) / 2 + yOff, (zStart + zEnd) / 2));
      railGeos.push(rail);
    };
    const wallRailX = cx + wallSide * 0.435; // 离墙面约 0.09m
    mkRail(wallRailX, 0.9);
    for (const u of [0.35, 1.65, 2.95, 4.25, 4.95]) { // 壁托支架：扶手接墙面
      const bracket = new THREE.CylinderGeometry(0.022, 0.022, 0.1, 6);
      bracket.applyMatrix4(new THREE.Matrix4()
        .makeRotationZ(Math.PI / 2)
        .setPosition(cx + wallSide * 0.48, slopeAt(u) + 0.84, zStart + dir * u));
      balusterGeos.push(bracket);
    }
    const wellRailX = cx + wellSide * 0.465; // 栏杆内缩于井道边 0.06m
    mkRail(wellRailX, 0.9);
    mkRail(wellRailX, 0.45); // 中横杆
    for (let i = 0; i < steps; i++) { // 逐级立柱，柱脚落在踏面中心
      const u = (i + 0.5) * tread;
      const treadTop = yStart + (i + 1) * riser;
      const topY = slopeAt(u) + 0.88;
      const post = new THREE.CylinderGeometry(0.024, 0.024, topY - treadTop, 6);
      post.translate(wellRailX, (treadTop + topY) / 2, zStart + dir * u);
      balusterGeos.push(post);
    }
    for (const [z, baseY] of [[zStart + dir * 0.07, yStart], [zEnd - dir * 0.07, yStart + F]] as const) {
      const newel = new THREE.BoxGeometry(0.09, 1.0, 0.09); // 起步/到达大柱
      newel.translate(wellRailX, baseY + 0.5, z);
      balusterGeos.push(newel);
      const cap = new THREE.SphereGeometry(0.055, 8, 6);
      cap.translate(wellRailX, baseY + 1.03, z);
      balusterGeos.push(cap);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(railGeos)!, railMat));
    b.group.add(new THREE.Mesh(mergeGeometries(balusterGeos)!, m.iron));

    // 梯身实体碰撞：逐级台阶盒（blocksSight 防地面自动迈上逻辑放行侧面进入；
    // 上下楼梯时脚高差一级 0.2m 在跨步容差内不挡；女鬼/视线跳过 stairbody）
    for (let i = 0; i < steps; i++) {
      const za = zStart + dir * i * tread, zb = zStart + dir * (i + 1) * tread;
      b.colliders.push({
        minX: cx - 0.525, maxX: cx + 0.525,
        minZ: Math.min(za, zb), maxZ: Math.max(za, zb),
        minY: yStart, maxY: yStart + (i + 1) * riser,
        blocksSight: true, tag: 'stairbody',
      });
    }
    // 井道侧栏杆碰撞：贴合栏杆实际高度（高出踏面约 0.9m），
    // 走动挡住防误坠，跳跃+向前可翻过跳下井道（逃命捷径）
    const edgeX = cx + wellSide * 0.525;
    for (let s = 0; s < 10; s++) {
      const u0 = (run * s) / 10, u1 = (run * (s + 1)) / 10;
      const z0 = zStart + dir * u0, z1 = zStart + dir * u1;
      b.invisibleCollider(
        edgeX - 0.07, edgeX + 0.07,
        Math.min(z0, z1), Math.max(z0, z1),
        slopeAt(u0) - 0.25, slopeAt(u1) + 0.82, 'rail',
      );
    }
  };
  // 西梯：外段 1F→2F 南进北上，内段 2F→3F 北折返南上；东梯镜像
  stairRun(-21.225, 0.93, -4.2, 0, -1);
  stairRun(-18.305, -4.2, 0.93, F, 1);
  stairRun(21.225, -0.93, 4.2, 0, 1);
  stairRun(18.305, 4.2, -0.93, F, -1);
  // 楼板开口收边梁：遮住平台楼板截面，顶面低于楼板面、侧面凸出不共面闪烁
  const slabTrimX = (x0: number, x1: number, z: number, y: number) => {
    b.box(x1 - x0, 0.36, 0.1, m.darkWood, (x0 + x1) / 2, y - 0.2, z);
  };
  const slabTrimZ = (x: number, z0: number, z1: number, y: number) => {
    b.box(0.1, 0.36, z1 - z0, m.darkWood, x, y - 0.2, (z0 + z1) / 2);
  };
  slabTrimX(-22, -17.6, 6.04, F); // 西梯 2F 南平台北缘
  slabTrimX(-22, -20.7, 6.04, F * 2); // 西梯 3F 南平台西段北缘
  slabTrimZ(-20.74, 0.93, 6, F * 2); // 西梯 3F 到达平台西缘（临井道）
  slabTrimX(-22, -17.6, -10.04, F * 2); // 西梯 3F 北平台南缘
  slabTrimX(-20.7, -18.83, -4.16, F); // 西梯 2F 折返平台临井道边
  slabTrimX(-20.7, -18.83, 0.89, F * 2); // 西梯 3F 到达平台临井道边
  slabTrimX(17.6, 22, -6.04, F); // 东梯 2F 北平台南缘
  slabTrimX(20.7, 22, -6.04, F * 2); // 东梯 3F 北平台东段南缘
  slabTrimZ(20.74, -6, -0.93, F * 2); // 东梯 3F 到达平台东缘
  slabTrimX(17.6, 22, 10.04, F * 2); // 东梯 3F 南平台北缘
  slabTrimX(18.83, 20.7, 4.16, F); // 东梯 2F 折返平台临井道边
  slabTrimX(18.83, 20.7, -0.89, F * 2); // 东梯 3F 到达平台临井道边
  // 平台临空护栏：走动防误坠（视觉栏杆 + 实际高度碰撞，跳跃可翻过）
  const guardRail = (x0: number, x1: number, z: number, y: number) => {
    const geos: THREE.BufferGeometry[] = [];
    const len = x1 - x0;
    const top = new THREE.CylinderGeometry(0.045, 0.045, len, 8);
    top.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition((x0 + x1) / 2, y + 1.02, z));
    geos.push(top);
    const mid = new THREE.CylinderGeometry(0.03, 0.03, len, 6);
    mid.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition((x0 + x1) / 2, y + 0.55, z));
    geos.push(mid);
    const posts = Math.max(2, Math.round(len / 1.1));
    for (let i = 0; i <= posts; i++) {
      const post = new THREE.CylinderGeometry(0.035, 0.035, 1.02, 6);
      post.translate(x0 + (len * i) / posts, y + 0.51, z);
      geos.push(post);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(geos)!, m.iron));
    b.invisibleCollider(x0 - 0.35, x1 + 0.35, z - 0.09, z + 0.09, y, y + 1.05, 'rail'); // 栏杆实际高度：可翻跳；端部延长堵角缝
  };
  const guardRailZ = (x: number, z0: number, z1: number, y: number) => {
    const geos: THREE.BufferGeometry[] = [];
    const len = z1 - z0;
    for (const [ry, r] of [[1.02, 0.045], [0.55, 0.03]] as const) {
      const bar = new THREE.CylinderGeometry(r, r, len, 7);
      bar.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)
        .setPosition(x, y + ry, (z0 + z1) / 2));
      geos.push(bar);
    }
    const posts = Math.max(2, Math.round(len / 1.1));
    for (let i = 0; i <= posts; i++) {
      const post = new THREE.CylinderGeometry(0.035, 0.035, 1.02, 6);
      post.translate(x, y + 0.51, z0 + (len * i) / posts);
      geos.push(post);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(geos)!, m.iron));
    b.invisibleCollider(x - 0.09, x + 0.09, z0 - 0.35, z1 + 0.35, y, y + 1.05, 'rail'); // 栏杆实际高度：可翻跳；端部延长堵角缝
  };
  guardRail(-21.75, -17.6, 6, F); // 西梯 2F 南平台北缘（下方陡梯入口/井道）
  guardRail(-21.75, -20.7, 6, F * 2); // 西梯 3F 南平台西段（内段为到达口）
  guardRail(-21.75, -17.6, -10, F * 2); // 西梯 3F 北平台南缘（下方折返平台）
  guardRailZ(-20.7, 0.93, 6, F * 2); // 西梯 3F 到达平台西缘（下方入口井道）
  guardRail(17.6, 21.75, -6, F); // 东梯 2F 北平台南缘
  guardRail(20.7, 21.75, -6, F * 2); // 东梯 3F 北平台东段
  guardRail(17.6, 21.75, 10, F * 2); // 东梯 3F 南平台北缘
  guardRailZ(20.7, -6, -0.93, F * 2); // 东梯 3F 到达平台东缘
  // 观景口栏杆：2F/3F 楼梯间墙大开口处，走动防误坠、跳跃可翻下楼梯井
  const openingRail = (x: number, z0: number, z1: number, y: number) => {
    const geos: THREE.BufferGeometry[] = [];
    const len = z1 - z0;
    for (const [ry, r] of [[1.04, 0.045], [0.58, 0.03], [0.16, 0.025]] as const) {
      const bar = new THREE.CylinderGeometry(r, r, len, 7);
      bar.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)
        .setPosition(x, y + ry, (z0 + z1) / 2));
      geos.push(bar);
    }
    const posts = Math.max(2, Math.round(len / 1.6));
    for (let i = 0; i <= posts; i++) {
      const post = new THREE.CylinderGeometry(0.034, 0.034, 1.06, 6);
      post.translate(x, y + 0.53, z0 + (len * i) / posts);
      geos.push(post);
    }
    b.group.add(new THREE.Mesh(mergeGeometries(geos)!, m.iron));
    b.invisibleCollider(x - 0.1, x + 0.1, z0 - 0.4, z1 + 0.4, y, y + 1.06, 'rail'); // 栏杆实际高度：可翻跳；端部延长入墙堵角缝
  };
  for (let f = 1; f < NF; f++) {
    openingRail(-17.6, -7, 3, F * f);
    openingRail(17.6, -3, 7, F * f);
    // 楼梯井壁灯：照亮上层平台与栏杆（下方抬头看得清）
    b.candle(-21.6, F * f + 2.5, -2);
    b.candle(21.6, F * f + 2.5, 2);
  }

  // ---------- 蓝图古堡（Ma 设计图）：中央庭院+回廊 / 四角圆塔 / 正门大楼梯 ----------
  // 西翼宴会长厅、东翼礼拜堂、东北仆人迷宫在房间布置里按新房名呈现。
  if (!hosp) {
    const stoneMat = m.stone;
    // 庭院地面石径十字 + 中央喷泉（干涸破败）
    b.box(14, 0.06, 2.2, stoneMat, 0, 0.03, 0);
    b.box(2.2, 0.06, 14, stoneMat, 0, 0.03, 0);
    b.cyl(1.7, 1.85, 0.55, stoneMat, 0, 0.28, 0, { collide: true, seg: 18 });
    b.cyl(1.45, 1.45, 0.1, m.iron, 0, 0.5, 0, { seg: 18 }); // 干涸池底
    b.cyl(0.16, 0.3, 1.5, stoneMat, 0, 1.1, 0, { collide: true, seg: 10 });
    b.cyl(0.75, 0.4, 0.28, stoneMat, 0, 1.75, 0, { seg: 14 });
    b.cyl(0.1, 0.16, 0.7, stoneMat, 0, 2.15, 0, { seg: 8 });
    b.registerStandable(0, 0, 1.55, 1.55, 0, 0.56); // 喷泉池沿可站
    // 枯树 + 雕像（庭院四角）
    for (const [tx, tz] of [[-5.2, -5.2], [5.2, 5.2]] as const) {
      b.cyl(0.14, 0.3, 2.6, m.darkWood, tx, 1.3, tz, { collide: true, seg: 7 });
      for (let i = 0; i < 5; i++) {
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.07, 1.6, 5), m.darkWood);
        const a = (i / 5) * Math.PI * 2 + tx;
        br.position.set(tx + Math.cos(a) * 0.55, 2.9, tz + Math.sin(a) * 0.55);
        br.rotation.set(Math.sin(a) * 0.9, 0, Math.cos(a) * 0.9);
        b.group.add(br);
      }
    }
    for (const [sx2, sz2] of [[5.2, -5.2], [-5.2, 5.2]] as const) {
      b.box(0.8, 1.0, 0.8, stoneMat, sx2, 0.5, sz2, { collide: true });
      b.cyl(0.22, 0.34, 1.5, stoneMat, sx2, 1.75, sz2, { seg: 9 }); // 无头雕像身
      b.registerStandable(sx2, sz2, 0.4, 0.4, 0, 1.0);
    }
    // 回廊柱列（三层环绕庭院开口）+ 2F/3F 栏杆（可翻跳下庭院）
    for (let f = 0; f < NF; f++) {
      const y = f * F;
      for (let i = -2; i <= 2; i++) {
        b.pillar(i * 3.1, y, -7.45);
        b.pillar(i * 3.1, y, 7.45);
        b.pillar(-7.45, y, i * 3.1);
        b.pillar(7.45, y, i * 3.1);
      }
      if (f > 0) {
        guardRail(-7.1, 7.1, -7.05, y);
        guardRail(-7.1, 7.1, 7.05, y);
        guardRailZ(-7.05, -7.1, 7.1, y);
        guardRailZ(7.05, -7.1, 7.1, y);
      }
    }
    // 月光柱（庭院上方斜射光束，半透明加色）+ 冷月光点光
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 5.2, 11, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x8fb4d8, transparent: true, opacity: 0.028,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    shaft.position.set(1.2, 6.2, -0.8);
    shaft.rotation.z = 0.16;
    b.group.add(shaft);
    const moon = new THREE.PointLight(0xa8c4e4, 260, 42, 1.5);
    moon.position.set(2.5, 11.2, -2);
    b.group.add(moon);
    // 四角圆塔：石塔身（开口朝内）+ 锥顶 + 箭窗微光 + 弧形碰撞
    for (const [tx, tz] of [[-20.9, -14.9], [20.9, -14.9], [-20.9, 14.9], [20.9, 14.9]] as const) {
      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(2.35, 2.55, 12.4, 20, 1, true),
        new THREE.MeshStandardMaterial({
          map: (stoneMat as THREE.MeshStandardMaterial).map ?? undefined,
          color: 0x8a857c, roughness: 0.95, side: THREE.DoubleSide,
        }),
      );
      tower.position.set(tx, 6.2, tz);
      tower.receiveShadow = true;
      b.group.add(tower);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.9, 2.6, 20), m.darkWood);
      roof.position.set(tx, 13.7, tz);
      b.group.add(roof);
      for (let f = 0; f < NF; f++) {
        const slit = new THREE.Mesh(
          new THREE.PlaneGeometry(0.16, 0.85),
          new THREE.MeshBasicMaterial({ color: 0x2c3e50 }),
        );
        const ang = Math.atan2(-tz, -tx);
        slit.position.set(tx + Math.cos(ang) * 2.42, f * F + 2.3, tz + Math.sin(ang) * 2.42);
        slit.lookAt(tx + Math.cos(ang) * 5, f * F + 2.3, tz + Math.sin(ang) * 5);
        b.group.add(slit);
      }
      // 弧形碰撞（12 段小 AABB 近似圆塔内壁，防穿塔墙）
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const px = tx + Math.cos(a) * 2.3, pz = tz + Math.sin(a) * 2.3;
        if (Math.abs(px) > 21.9 || Math.abs(pz) > 15.9) continue; // 外墙外段不用
        b.invisibleCollider(px - 0.28, px + 0.28, pz - 0.28, pz + 0.28, 0, 12);
      }
    }
    // 正门大楼梯：宽 4.6m 实体台阶 z14.5->9.4 升 2F，两侧石栏杆+大柱
    {
      const steps = 20;
      const geos: THREE.BufferGeometry[] = [];
      for (let i = 0; i < steps; i++) {
        const zTop = 14.5 - i * 0.255;
        const h = (i + 1) * 0.2;
        const g = new THREE.BoxGeometry(4.6, h, 0.27);
        g.translate(0, h / 2, zTop - 0.127);
        geos.push(g);
      }
      const stairMesh = new THREE.Mesh(mergeGeometries(geos)!, stoneMat);
      stairMesh.receiveShadow = true;
      b.group.add(stairMesh);
      // 梯身实体碰撞：逐级台阶盒，侧面不能走进楼梯内部（出生点旁穿模根因之一）；
      // 上下梯脚高差一级在跨步容差内不挡，女鬼/视线跳过 stairbody
      for (let i = 0; i < steps; i++) {
        const zTop = 14.5 - i * 0.255;
        b.colliders.push({
          minX: -2.3, maxX: 2.3, minZ: zTop - 0.262, maxZ: zTop + 0.008,
          minY: 0, maxY: (i + 1) * 0.2, blocksSight: true, tag: 'stairbody',
        });
      }
      for (const side of [-1, 1] as const) {
        // 斜扶手 + 立柱：扶手沿坡面（南低北高），高出踏口线 0.9m；
        // 旧版 rotation.x 符号反了，整根扶手反坡斜插穿过台阶（出生点看得见的穿模）
        const rail = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, Math.hypot(5.1, 4), 8), m.darkWood,
        );
        rail.position.set(side * 2.18, 2.9, 11.95);
        rail.rotation.x = -Math.atan2(5.1, 4);
        b.group.add(rail);
        for (let i = 0; i <= 6; i++) {
          const u = i / 6;
          const z = 14.4 - u * 4.9;
          const railY = ((14.5 - z) / 5.1) * 4 + 0.9; // 该 z 处扶手高度
          const botY = u * 4 - 0.18; // 柱脚埋入台阶，不悬空
          b.cyl(0.045, 0.045, railY - botY, m.iron, side * 2.18, (railY + botY) / 2, z, { seg: 6 });
        }
        b.box(0.34, 1.25, 0.34, stoneMat, side * 2.18, 0.62, 14.62, { collide: true });
        b.cyl(0.17, 0.17, 0.3, stoneMat, side * 2.18, 1.4, 14.62, { seg: 10 });
        // 栏杆碰撞分段贴合坡面（可翻跳到大厅地面）
        for (let s = 0; s < 6; s++) {
          const u0 = s / 6, u1 = (s + 1) / 6;
          b.invisibleCollider(
            side * 2.18 - 0.09, side * 2.18 + 0.09,
            14.5 - u1 * 5.1, 14.5 - u0 * 5.1,
            u0 * 4 - 0.2, u1 * 4 + 0.95, 'rail',
          );
        }
      }
      b.candle(-2.18, 1.75, 14.62);
      b.candle(2.18, 1.75, 14.62);
      // 2F 开口东西两侧护栏：侧条带走动防误坠进楼梯井，跳跃可翻（rail 规则）
      guardRailZ(-2.34, 9.3, 14.45, F);
      guardRailZ(2.34, 9.3, 14.45, F);
    }
    // 东北仆人迷宫（1F 东北房）：隔墙迷宫，躲藏周旋
    b.wall('z', 12.6, -16, -11.4, 0, [], m.plaster);
    b.wall('x', -11.4, 12.6, 17.6, 0, [[14.6, 16.0]], m.plaster);
    b.wall('z', 15.2, -13.6, -9, 0, [], m.plaster);
    b.wall('x', -13.6, 8.8, 15.2, 0, [[10.2, 11.6]], m.plaster);
    // 宴会长厅长桌（西翼 1F 纵贯两间）+ 礼拜堂长椅祭坛（东翼 1F）
    b.table(-13.3, 0, -4.5, 1.7, 6.4);
    b.table(-13.3, 0, 4.5, 1.7, 6.4);
    for (let i = 0; i < 6; i++) {
      b.chair(-14.6, 0, -7 + i * 1.05, Math.PI / 2);
      b.chair(-12.0, 0, -7 + i * 1.05, -Math.PI / 2);
      b.chair(-14.6, 0, 2 + i * 1.05, Math.PI / 2);
      b.chair(-12.0, 0, 2 + i * 1.05, -Math.PI / 2);
    }
    b.candle(-13.3, 0.86, -6.5, false);
    b.candle(-13.3, 0.86, -2.5, false);
    b.candle(-13.3, 0.86, 2.5, false);
    b.candle(-13.3, 0.86, 6.5, false);
    for (let r = 0; r < 5; r++) {
      b.bench(12.2, 0, -6.8 + r * 1.5, 0);
      b.bench(12.2, 0, 1.2 + r * 1.5, 0);
    }
    b.box(1.1, 1.05, 3.4, stoneMat, 16.6, 0.52, 0, { collide: true }); // 祭坛
    b.registerStandable(16.6, 0, 0.55, 1.7, 0, 1.05);
    b.candle(16.6, 1.08, -1.2, false);
    b.candle(16.6, 1.08, 1.2, false);
    const rose = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 24),
      new THREE.MeshBasicMaterial({ color: 0x4a5f8a, transparent: true, opacity: 0.85 }),
    );
    rose.position.set(17.38, 2.7, 0);
    rose.rotation.y = -Math.PI / 2;
    b.group.add(rose);
  }

  // ---------- 蓝图医院（Ma 设计图）：中央护士站 / 正门接待 / 北侧停尸冷藏 ----------
  if (hosp) {
    // 中央护士站环形柜台（三层同骨架，1F 最大）：蹲柜台后可躲藏
    for (let f = 0; f < NF; f++) {
      const y = f * F;
      const cw = f === 0 ? 5.6 : 4.4;
      b.box(cw, 1.08, 0.55, m.plaster, 0, y + 0.54, 1.9, { collide: true, shadow: true });
      b.box(cw + 0.25, 0.07, 0.75, m.darkWood, 0, y + 1.12, 1.9);
      b.box(0.55, 1.08, 2.6, m.plaster, -cw / 2, y + 0.54, 0.75, { collide: true });
      b.box(0.55, 1.08, 2.6, m.plaster, cw / 2, y + 0.54, 0.75, { collide: true });
      b.registerStandable(0, 1.9, cw / 2, 0.3, 0, y + 1.16);
      b.chair(-1.1, y, 0.9, Math.PI);
      b.chair(1.1, y, 0.9, Math.PI);
      b.candle(0, y + 2.6, 0, false);
    }
    // 正门大厅接待台 + 候诊椅排（南侧中央）
    b.box(3.6, 1.1, 0.7, m.darkWood, 3.1, 0.55, 11.2, { collide: true, shadow: true });
    b.box(3.85, 0.07, 0.9, m.plaster, 3.1, 1.14, 11.2);
    b.registerStandable(3.1, 11.2, 1.8, 0.35, 0, 1.18);
    for (let i = 0; i < 4; i++) {
      b.chair(-3.4 + i * 0.95, 0, 14.6, Math.PI);
      b.chair(-3.4 + i * 0.95, 0, 10.2, 0);
    }
    // 北侧停尸间冷藏：整墙停尸抽屉柜 + 解剖台
    for (let i = 0; i < 5; i++) {
      b.box(1.5, 2.3, 0.75, m.iron, -3.2 + i * 1.6, 1.15, -15.35, { collide: true, shadow: true });
      for (let r = 0; r < 3; r++) {
        b.box(1.3, 0.06, 0.05, m.darkWood, -3.2 + i * 1.6, 0.55 + r * 0.72, -14.95);
      }
    }
    b.box(0.95, 0.85, 2.3, m.iron, -1.6, 0.43, -12.2, { collide: true });
    b.box(0.95, 0.85, 2.3, m.iron, 1.6, 0.43, -12.2, { collide: true });
    b.registerStandable(-1.6, -12.2, 0.48, 1.15, 0, 0.86);
    b.registerStandable(1.6, -12.2, 0.48, 1.15, 0, 0.86);
    // 日间活动室/食堂圆桌（西北）+ 洗衣房机器（北侧东）
    for (const [tx, tz] of [[-7.6, -13.8], [-5.2, -11.4], [-7.4, -10.6]] as const) {
      b.cyl(0.85, 0.85, 0.07, m.darkWood, tx, 0.76, tz, { seg: 16 });
      b.cyl(0.09, 0.14, 0.74, m.iron, tx, 0.37, tz, { collide: true, seg: 8 });
      b.registerStandable(tx, tz, 0.8, 0.8, 0, 0.8);
      b.chair(tx + 1.05, 0, tz, -Math.PI / 2);
      b.chair(tx - 1.05, 0, tz, Math.PI / 2);
    }
    for (let i = 0; i < 3; i++) {
      b.box(0.95, 1.15, 0.9, m.plaster, 5.4 + i * 1.15, 0.58, -15.2, { collide: true });
      b.box(0.62, 0.62, 0.06, m.iron, 5.4 + i * 1.15, 0.62, -14.72);
    }
    // 分诊办公室 L 形台（东南正门旁）
    b.box(2.6, 1.05, 0.6, m.darkWood, 6.6, 0.53, 11.0, { collide: true });
    b.box(0.6, 1.05, 2.2, m.darkWood, 5.5, 0.53, 12.1, { collide: true });
  }

  // ---------- 正门（逃生出口：古堡 10 把锁 / 医院铁栅栏+刷卡） ----------
  const doorGroup = new THREE.Group();
  doorGroup.position.set(0, 0, 15.85);
  const chains = new THREE.Group();
  if (hosp) {
    // 锁死的玻璃双开门 + 铁栅栏 + 横推杆；集齐 10 张门禁卡刷卡开锁（chains 隐藏=栅栏打开）
    for (const sx of [-1, 1]) {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.12, 3.1, 0.1), m.stainedGlass);
      leaf.position.set(sx * 0.57, 1.55, 0);
      doorGroup.add(leaf);
      const frameGeos: THREE.BufferGeometry[] = [];
      const topBar = new THREE.BoxGeometry(1.16, 0.12, 0.14); topBar.translate(sx * 0.57, 3.08, -0.02);
      const botBar = new THREE.BoxGeometry(1.16, 0.34, 0.14); botBar.translate(sx * 0.57, 0.18, -0.02);
      const midBar = new THREE.BoxGeometry(1.16, 0.09, 0.14); midBar.translate(sx * 0.57, 1.55, -0.02);
      frameGeos.push(topBar, botBar, midBar);
      doorGroup.add(new THREE.Mesh(mergeGeometries(frameGeos)!, m.iron));
      const push = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.92, 8), m.brass);
      push.rotation.z = Math.PI / 2;
      push.position.set(sx * 0.57, 1.05, -0.16);
      doorGroup.add(push);
    }
    // 铁栅栏（竖杆+横杆+挂锁），随 chains 一起在开锁时隐藏
    const grilleGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const bar = new THREE.CylinderGeometry(0.028, 0.028, 3.0, 8);
      bar.translate(-1.02 + i * 0.255, 1.55, -0.24);
      grilleGeos.push(bar);
    }
    for (const gy of [0.35, 1.55, 2.75]) {
      const cross = new THREE.BoxGeometry(2.3, 0.09, 0.07);
      cross.translate(0, gy, -0.24);
      grilleGeos.push(cross);
    }
    chains.add(new THREE.Mesh(mergeGeometries(grilleGeos)!, m.iron));
    for (const sx of [-0.55, 0.55]) {
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.11), m.brass);
      lock.position.set(sx, 1.32, -0.32);
      chains.add(lock);
    }
    doorGroup.add(chains);
    // 刷卡器（红灯常亮，集齐卡后交互刷卡）
    const reader = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.32, 0.09), m.darkWood);
    reader.position.set(1.62, 1.35, -0.28);
    doorGroup.add(reader);
    const readerLight = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.03),
      new THREE.MeshStandardMaterial({
        color: 0x3a0d0d, emissive: 0xff2a22, emissiveIntensity: 1.6, roughness: 0.4,
      }));
    readerLight.position.set(1.62, 1.46, -0.34);
    doorGroup.add(readerLight);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.02, 0.03), m.iron);
    slot.position.set(1.62, 1.28, -0.34);
    doorGroup.add(slot);
    b.exitSign(0, 3.42, 15.55, Math.PI); // 正门上方 EXIT 灯箱
  } else {
    for (const sx of [-1, 1]) {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.12, 3.1, 0.16), m.darkWood);
      leaf.position.set(sx * 0.57, 1.55, 0);
      leaf.castShadow = true;
      doorGroup.add(leaf);
      for (const by of [0.5, 1.55, 2.6]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.14, 0.05), m.iron);
        band.position.set(sx * 0.57, by, -0.11);
        doorGroup.add(band);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.03, 8, 20), m.iron);
      ring.position.set(sx * 0.22, 1.45, -0.16);
      doorGroup.add(ring);
    }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.24, 8, 24, Math.PI), m.stone);
    arch.position.set(0, 3.05, -0.1);
    doorGroup.add(arch);
    for (let i = 0; i < 5; i++) {
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.04, 6, 18), m.iron);
      chain.position.set(i % 2 ? 0.18 : -0.18, 0.7 + i * 0.42, -0.2);
      chain.rotation.x = 0.5;
      chains.add(chain);
      for (const sx of [-0.55, 0.55]) {
        const lock = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.11), m.brass);
        lock.position.set(sx, 0.52 + i * 0.42, -0.26);
        chains.add(lock);
      }
    }
    doorGroup.add(chains);
  }
  b.group.add(doorGroup);
  b.invisibleCollider(-1.3, 1.3, 15.5, 16.3, 0, 3.4);
  if (hosp) {
    b.wheelchair(-2.9, 0, 14.9, Math.PI + 0.4);
    b.gurney(3.1, 0, 14.7, Math.PI / 2);
    b.oxygenTank(-3.9, 0, 15.3);
  } else {
    b.armor(-2.8, 0, 15.1, Math.PI);
    b.armor(2.8, 0, 15.1, Math.PI);
  }

  // ---------- 房间表与布置 ----------
  interface Room {
    name: string; type: string; floor: number;
    x0: number; x1: number; z0: number; z1: number;
  }
  const castleRoomDefs: [string, string][][] = [
    // 1F：北带 5 / 南带 5 / 西 2 / 东 2 / 中心大厅（顺序与 roomRects 对应）
    [
      ['酒窖间', 'cellar'], ['储藏间', 'storage'], ['北回廊厅', 'sitting'], ['厨房', 'kitchen'], ['仆人迷宫', 'storage'],
      ['西南塔楼房', 'servant'], ['杂物间', 'storage'], ['正门大厅', 'entrance'], ['书房', 'study'], ['东南塔楼房', 'dining'],
      ['宴会长厅', 'banquet'], ['宴会长厅', 'banquet'], ['礼拜堂', 'chapel'], ['礼拜堂', 'chapel'],
      ['中央庭院', 'hall'],
    ],
    [
      ['客房一', 'bedroom'], ['浴室', 'bathroom'], ['图书馆', 'library'], ['缝纫间', 'sewing'], ['客房二', 'bedroom'],
      ['客房三', 'bedroom'], ['更衣间', 'dressing'], ['起居厅', 'sitting'], ['琴房', 'piano'], ['客房四', 'bedroom'],
      ['画廊', 'gallery'], ['书房', 'study'], ['主卧', 'master'], ['会客厅', 'sitting'],
      ['庭院回廊', 'hall'],
    ],
    [
      ['储物阁楼', 'storage'], ['天文室', 'astronomy'], ['观星台', 'observatory'], ['旧教室', 'classroom'], ['塔楼', 'tower'],
      ['女主人卧房', 'mistress'], ['更衣阁楼', 'dressing'], ['阁楼厅', 'sitting'], ['玩具房', 'toy'], ['钟楼间', 'clockroom'],
      ['旧仆人房', 'servant'], ['杂物阁楼', 'storage'], ['标本收藏室', 'collection'], ['旧书房', 'study'],
      ['庭院回廊', 'hall'],
    ],
  ];
  // 旧医院房间表（已停用：新医院见 hospital.ts；保留仅为古堡共用骨架的历史对照）
  const hospitalRoomDefs: [string, string][][] = [
    // 1F
    [
      ['病房/隔离间', 'ward'], ['日间活动室/食堂', 'infusion'], ['停尸间冷藏', 'morgue'], ['储物柜/洗衣房', 'linen'], ['手术室', 'surgery'],
      ['病房', 'ward'], ['病房/隔离间', 'ward'], ['正门大厅/接待', 'emergency'], ['分诊办公室', 'office'], ['治疗室', 'treatment'],
      ['病房', 'ward'], ['病房', 'ward'],
      ['X光放射科', 'xrayroom'], ['药房', 'pharmacy'],
      ['护士站', 'hall'],
    ],
    // 2F
    [
      ['普通病房一', 'ward'], ['麻醉室', 'anesthesia'], ['手术室', 'surgery'], ['消毒室', 'sterile'], ['普通病房二', 'ward'],
      ['普通病房三', 'ward'], ['值班室', 'duty'], ['护士站', 'nurse'], ['医生办公室', 'office'], ['普通病房四', 'ward'],
      ['输液大厅', 'infusion'], ['污物间', 'waste'],
      ['换药室', 'treatment'], ['被服库', 'linen'],
      ['住院部大厅', 'hall'],
    ],
    // 3F
    [
      ['隔离病房一', 'isolation'], ['心理评估室', 'psych'], ['停尸间', 'morgue'], ['标本库', 'specimen'], ['隔离病房二', 'isolation'],
      ['隔离病房三', 'isolation'], ['档案室', 'archive'], ['院长室', 'director'], ['杂物库', 'storage'], ['观察走廊', 'obscorridor'],
      ['铁窗阳台', 'balcony'], ['约束治疗室', 'restraint'],
      ['电休克治疗室', 'ect'], ['医护休息室', 'rest'],
      ['精神科大厅', 'hall'],
    ],
  ];
  const roomDefs = hosp ? hospitalRoomDefs : castleRoomDefs;
  const roomRects: [number, number, number, number][] = [
    [-17.6, -8.8, -16, -9], [-8.8, -4.4, -16, -9], [-4.4, 4.4, -16, -9], [4.4, 8.8, -16, -9], [8.8, 17.6, -16, -9],
    [-17.6, -8.8, 9, 16], [-8.8, -4.4, 9, 16], [-4.4, 4.4, 9, 16], [4.4, 8.8, 9, 16], [8.8, 17.6, 9, 16],
    [-17.6, -9, -9, 0], [-17.6, -9, 0, 9], [9, 17.6, -9, 0], [9, 17.6, 0, 9],
    [-9, 9, -9, 9],
  ];
  const rooms: Room[] = [];
  for (let f = 0; f < NF; f++) {
    roomDefs[f].forEach(([name, type], i) => {
      const [x0, x1, z0, z1] = roomRects[i];
      rooms.push({ name, type, floor: f, x0, x1, z0, z1 });
    });
  }

  let portraitIdx = 0;
  const furnish = (room: Room, seed: number) => {
    const y = room.floor * F;
    const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
    const w = room.x1 - room.x0, d = room.z1 - room.z0;
    const outer = cz < -9 ? -1 : cz > 9 ? 1 : 0; // 北/南带房间的外墙方向
    const narrow = w < 6;
    const sx = narrow ? 1.15 : 2.5; // 家具横向偏移
    // 古堡南侧中央房（1F 正门大厅 / 2F 起居厅）：正门大楼梯占 x[-2.3,2.3] z[9.4,14.5]，
    // 2F 该处是楼板开口。通用布置（地毯/沙发/桌子/杂物堆）按整间房摆会压在开口上空，
    // 上楼时镜头穿进沙发/桌底/地毯（Ma 2026-12-23 真机录屏根因），1F 杂物也会侵入梯身。
    // 这两间只在楼梯两侧实楼板条带布置，中央通道全程净空。
    const grandStairRoom = !hosp && room.x0 === -4.4 && room.z0 === 9 && room.floor <= 1;
    // 通用：地毯 + 角落杂物 + 墙面装饰 + 烛台
    // 古堡中央 hall 是庭院/回廊开口，中央无楼板：通用地毯会悬空横跨庭院（2F/3F 巡检实拍），跳过
    if (!grandStairRoom && !(!hosp && room.type === 'hall') && !['kitchen', 'cellar', 'storage', 'bathroom',
      'surgery', 'morgue', 'xray', 'xrayroom', 'sterile', 'electric', 'cleaning',
      'waste', 'pharmacy', 'resus', 'anesthesia', 'specimen', 'equip'].includes(room.type)) {
      b.rug(cx, y, cz, Math.min(w - 2.4, 6.5), Math.min(d - 2.2, 5.5));
    }
    if (!grandStairRoom) b.clutterPile(room.x0 + 1.78, y, room.z0 + 1.78, seed);
    if (!grandStairRoom && w >= 8 && !['hall', 'toy', 'armory', 'bathroom', 'piano', 'mistress', 'master',
      'ward', 'isolation', 'infusion', 'nurse', 'emergency', 'surgery', 'morgue',
      'resus', 'observation', 'balcony', 'obscorridor'].includes(room.type)) {
      b.clutterPile(room.x1 - 1.78, y, room.z1 - 1.78, seed + 7);
    }
    // ---- 破败荒废层（每间房都有，贴墙角不堵门洞/钥匙） ----
    b.cobweb(room.x0 + 0.58, y + 3.28, room.z0 + 0.58, Math.PI / 4, 1.7);
    b.cobweb(room.x1 - 0.58, y + 3.28, room.z1 - 0.58, -Math.PI * 0.75, 1.55);
    if (seed % 2 === 0) b.cobweb(room.x1 - 0.58, y + 3.3, room.z0 + 0.58, -Math.PI / 4, 1.4);
    if (!grandStairRoom && (hosp || room.type !== 'hall')) {
      b.stainDecal(cx + ((seed % 3) - 1) * 1.5, y, cz + ((seed % 4) - 1.5) * 0.9, 3.1, seed * 0.7);
    }
    b.stainDecal(room.x0 + 1.7, y, room.z1 - 1.7, 2.2, seed * 1.3);
    b.rubble(room.x1 - 1.35, y, room.z0 + 1.3, seed + 21, room.type === 'storage' ? 1.35 : 1);
    // 大楼梯房碎屑移到东侧实楼板（原 x=2.3 正压开口边缘，纸页悬空）
    if (grandStairRoom) b.scatterDebris(3.45, y, room.z0 + 2.0, seed + 33);
    else b.scatterDebris(room.x1 - 2.1, y, room.z0 + 2.0, seed + 33);
    // 西南角轮换：防尘布家具 / 敞开抽屉柜 / 靠墙断木板
    if (seed % 3 === 0) b.dustSheet(room.x0 + 1.35, y, room.z1 - 1.38, 0.08, 2.0, 1.05, 0.95);
    else if (seed % 3 === 1) b.openDrawers(room.x0 + 1.02, y, room.z1 - 1.0, Math.PI);
    else b.leaningPlanks(room.x0 + 1.5, y, room.z1 - 0.12, Math.PI, 3);
    if (seed % 3 === 2) b.chair(room.x1 - 1.15, y, cz + 0.8, seed * 1.7, true); // 翻倒的椅子
    if (seed % 4 === 1) b.fallenPortrait(cx + sx * 0.8, y, room.z1 - 0.42, Math.PI, portraitIdx++);
    if (seed % 4 === 3) b.brokenBeam(room.x0 + 0.75, y, room.z0 + 1.5, 0.5);
    if (outer !== 0 && seed % 3 === 0) {
      b.tornCurtain(cx + sx * 1.35, y + 2.0, cz + outer * 3.18, outer < 0 ? 0 : Math.PI, 0.12);
    }
    if (!hosp && outer !== 0 && seed % 2 === 1) {
      b.vinePatch(cx - sx * 1.3, y + 1.95, cz + outer * 3.2, outer < 0 ? 0 : Math.PI, 1.6, 3.1);
    }
    if (outer !== 0) {
      b.candle(cx + sx, y + 2.15, cz + outer * 3.2);
      if (seed % 3 === 0) b.portrait(cx - sx, y + 2.1, cz + outer * 3.16, outer < 0 ? 0 : Math.PI, portraitIdx++, 1.15, 1.55, seed % 2 === 0 ? 0.13 : 0);
      else if (seed % 3 === 1) b.banner(cx - sx, y + 2.05, cz + outer * 3.16, outer < 0 ? 0 : Math.PI, seed % 2 === 0 ? -0.08 : 0.05);
    } else if (room.type !== 'hall') {
      const side = cx < 0 ? -1 : 1;
      // 2F/3F 楼梯间墙有观景口大开口（西 z[-7,3] / 东 z[-3,7]）：
      // 挂画/烛台不能挂在开口处（悬空画板看着像穿墙），移到实墙段
      const gap: [number, number] | null = room.floor > 0
        ? (side < 0 ? [-7, 3] : [-3, 7]) : null;
      const solidZ = (z: number) => {
        if (!gap || z < gap[0] - 0.9 || z > gap[1] + 0.9) return z;
        const lo = room.z0 + 1.0, hi = room.z1 - 1.0;
        return Math.abs(lo - z) < Math.abs(hi - z) ? lo : hi;
      };
      b.candle(cx + side * 4.12, y + 2.15, solidZ(cz));
      if (seed % 2 === 0) b.portrait(cx + side * 4.18, y + 2.1, solidZ(cz - 2.2), side < 0 ? Math.PI / 2 : -Math.PI / 2, portraitIdx++);
    }

    const shelfOuter = (offX: number, sw = 2.6) => {
      if (outer !== 0) b.bookshelf(cx + offX, y, cz + outer * 2.98, outer < 0 ? 0 : Math.PI, sw);
    };
    switch (room.type) {
      case 'bedroom': case 'servant': case 'master': case 'mistress': {
        const big = room.type === 'master' || room.type === 'mistress';
        if (outer === 0) {
          b.bed(cx - 2.2, y, cz - 2.6, Math.PI, big ? 1.3 : 1);
          b.table(cx + 2.6, y, cz - 3.2, 1.15, 0.75);
          b.candle(cx + 2.6, y + 0.86, cz - 3.2, false);
          b.bookshelf(cx + 0.4, y, cz - 4.15, 0, 2.6);
          if (big) {
            b.sofa(cx + 2.4, y, cz + 2.6, Math.PI);
            b.fireplace(cx - 2.8, y, cz + 3.9, Math.PI);
          }
          break;
        }
        b.bed(cx - sx * 0.9, y, cz + outer * (big ? 1.42 : 1.85), outer < 0 ? Math.PI : 0, big ? 1.3 : 1);
        b.table(cx + sx, y, cz + outer * 2.5, 1.15, 0.75);
        b.candle(cx + sx, y + 0.86, cz + outer * 2.5, false);
        shelfOuter(sx * 0.55, narrow ? 2 : 2.6);
        if (big) {
          b.sofa(cx + sx * 0.4, y, cz - outer * 2.2, outer < 0 ? 0 : Math.PI);
          b.fireplace(cx - sx, y, cz - outer * 3.15, outer < 0 ? 0 : Math.PI);
        }
        break;
      }
      case 'library': case 'study': {
        shelfOuter(-2.6, 3.4); shelfOuter(2.6, 3.4);
        b.bookshelf(room.x0 + 0.45, y, cz, Math.PI / 2, 3.2);
        b.bookshelf(room.x1 - 0.45, y, cz, -Math.PI / 2, 3.2);
        b.table(cx, y, cz + 0.4, 2.6, 1.3);
        b.chair(cx - 0.7, y, cz + 1.5, Math.PI);
        b.chair(cx + 0.7, y, cz - 0.7, 0);
        b.candle(cx - 1.05, y + 0.86, cz + 0.15, false);
        b.bookStack(cx + 0.85, y + 0.825, cz + 0.65, 0.3);
        break;
      }
      case 'kitchen': {
        b.stove(cx - 0.92, y, cz - 2.72, 0);
        b.table(cx, y, cz + 0.3, 2.4, 1.25);
        b.chair(cx - 0.7, y, cz + 1.4, Math.PI);
        b.chair(cx + 0.8, y, cz - 0.85, 0.4);
        b.barrel(room.x1 - 0.85, y, room.z0 + 0.85);
        b.bottles(cx + 0.75, y + 0.825, cz + 0.05, 5);
        shelfOuter(1.35, 1.9);
        break;
      }
      case 'cellar': {
        b.wineRack(cx - 1.6, y, cz - 2.95, 0);
        b.wineRack(cx + 1.6, y, cz - 2.95, 0);
        b.wineRack(room.x0 + 0.52, y, cz + 0.6, Math.PI / 2);
        b.barrel(cx + 2.9, y, cz + 2.4);
        b.barrel(cx + 2.15, y, cz + 2.75);
        b.table(cx + 0.6, y, cz + 1.6, 1.6, 0.9);
        b.bottles(cx + 0.6, y + 0.825, cz + 1.6, 6);
        break;
      }
      case 'armory': case 'collection': {
        b.armor(cx - 2.7, y, cz - 2.5, 0);
        b.armor(cx + 2.7, y, cz - 2.5, 0);
        b.shield(cx, y + 2.1, cz - 3.16, 0);
        b.shield(cx - 1.7, y + 2.1, cz - 3.16, 0);
        b.shield(cx + 1.7, y + 2.1, cz - 3.16, 0);
        if (room.type === 'collection') {
          b.statue(cx - 2.7, y, cz + 2.3, 0.4);
          b.statue(cx + 2.7, y, cz + 2.3, -0.4);
        }
        b.table(cx, y, cz + 0.9, 2.2, 1.05);
        break;
      }
      case 'chapel': {
        const altarTop = b.altar(cx, y, cz - 2.55);
        b.candle(cx - 0.85, altarTop, cz - 2.55, false);
        b.candle(cx + 0.85, altarTop, cz - 2.55, false);
        for (const rz of [-0.6, 1.15, 2.9]) {
          b.bench(cx - 1.85, y, cz + rz, 0);
          b.bench(cx + 1.85, y, cz + rz, 0);
        }
        b.banner(cx - 3.4, y + 2.05, cz - 3.16, 0);
        b.banner(cx + 3.4, y + 2.05, cz - 3.16, 0);
        break;
      }
      case 'storage': {
        b.clutterPile(cx + (narrow ? 0.35 : sx * 0.7), y, cz - 1.9, seed + 3);
        b.clutterPile(cx - (narrow ? 0.35 : sx * 0.6), y, cz + 2.0, seed + 11);
        shelfOuter(0, narrow ? 2.2 : 3.2);
        break;
      }
      case 'dining': {
        b.table(cx, y, cz, 3.4, 1.5);
        for (const ox of [-1.2, 0, 1.2]) {
          b.chair(cx + ox, y, cz + 1.25, Math.PI);
          b.chair(cx + ox, y, cz - 1.25, 0);
          b.cyl(0.15, 0.11, 0.03, m.clothWhite, cx + ox, y + 0.845, cz + 0.42, { seg: 12 });
          b.cyl(0.15, 0.11, 0.03, m.clothWhite, cx + ox, y + 0.845, cz - 0.42, { seg: 12 });
        }
        b.candle(cx, y + 0.86, cz, false);
        if (outer !== 0) b.sideboard(cx + (narrow ? 0 : sx), y, cz + outer * 2.88, outer < 0 ? 0 : Math.PI);
        break;
      }
      case 'banquet': {
        b.table(cx, y, cz, 5.6, 1.6, Math.PI / 2);
        for (const oz of [-2.1, -0.7, 0.7, 2.1]) {
          b.chair(cx - 1.35, y, cz + oz, Math.PI / 2);
          b.chair(cx + 1.35, y, cz + oz, -Math.PI / 2);
        }
        b.candle(cx, y + 0.86, cz - 1.6, false);
        b.candle(cx, y + 0.86, cz, false);
        b.candle(cx, y + 0.86, cz + 1.6, false);
        b.sideboard(room.x1 - 0.58, y, cz, -Math.PI / 2);
        b.armor(room.x0 + 0.85, y, cz - 3.6, Math.PI / 2);
        break;
      }
      case 'sitting': case 'dressing': {
        if (grandStairRoom) {
          // 2F 起居厅在大楼梯开口上方：家具只放东西两侧实楼板条带（|x|>2.3），
          // 中央开口全程净空，上楼不穿沙发/桌底；条带地毯贴实楼板不悬空
          b.rug(-3.35, y, cz, 1.9, 5.6);
          b.rug(3.35, y, cz, 1.9, 5.6);
          b.sofa(-3.55, y, cz + 0.6, Math.PI / 2); // 西条带贴西墙，面朝开口
          b.table(3.4, y, cz - 0.6, 1.5, 0.9);
          b.candle(3.4, y + 0.86, cz - 0.6, false);
          b.chair(3.55, y, cz + 1.6, Math.PI + 0.4);
          break;
        }
        b.sofa(cx - (outer === 0 ? 1.6 : sx * 0.5), y, cz + (outer === 0 ? 0 : outer * 2.0),
          outer === 0 ? Math.PI / 2 : outer < 0 ? 0 : Math.PI);
        b.table(cx + (outer === 0 ? 1.4 : sx * 0.6), y, cz, 1.7, 0.95);
        b.candle(cx + (outer === 0 ? 1.4 : sx * 0.6), y + 0.86, cz, false);
        b.chair(cx + sx, y, cz - outer * 1.8, outer < 0 ? 0.5 : Math.PI - 0.5);
        if (room.type === 'dressing' && outer !== 0) {
          b.sideboard(cx - (narrow ? 0 : sx), y, cz + outer * 2.88, outer < 0 ? 0 : Math.PI);
          b.portrait(cx + sx, y + 2.0, cz + outer * 3.16, outer < 0 ? 0 : Math.PI, portraitIdx++, 0.95, 1.7);
        }
        break;
      }
      case 'entrance': {
        // 地毯只铺楼梯口南侧迎宾区 + 两侧条带，不钻到梯身底下
        b.rug(cx, y, 15.25, 3.4, 1.5);
        b.rug(-3.35, y, cz, 1.9, 5.6);
        b.rug(3.35, y, cz, 1.9, 5.6);
        b.grandClock(room.x0 + 0.75, y, cz + 2.6, Math.PI / 2);
        b.bench(room.x1 - 0.75, y, cz + 0.8, -Math.PI / 2);
        // 西桌整体移到梯身西侧之外（原 x=-2.9 桌沿侵入梯身 x[-2.3,2.3]）
        b.table(cx - 3.4, y, cz - 2.2, 1.5, 0.85);
        b.candle(cx - 3.4, y + 0.86, cz - 2.2, false);
        b.candle(-2.2, y + 2.3, 15.6);
        b.candle(2.2, y + 2.3, 15.6);
        break;
      }
      case 'bathroom': {
        b.bathtub(cx, y, cz - 2.1, 0);
        b.table(cx + 1.35, y, cz + 1.6, 1.1, 0.75);
        b.bottles(cx + 1.35, y + 0.825, cz + 1.6, 5);
        b.candle(cx - 1.35, y + 0.86, cz + 1.9, false);
        b.table(cx - 1.35, y, cz + 1.9, 0.9, 0.7);
        b.portrait(cx, y + 2.05, cz - 3.22, 0, portraitIdx++, 0.95, 1.3);
        break;
      }
      case 'piano': {
        b.piano(cx - 0.4, y, cz + 0.6, 0);
        b.bench(cx - 0.4, y, cz + 2.35, 0);
        shelfOuter(-1.2, 2.0);
        b.chair(cx + 1.5, y, cz - 1.6, -0.6);
        b.candle(cx + 0.1, y + 1.1, cz + 1.1, false);
        break;
      }
      case 'sewing': {
        b.table(cx, y, cz, 2.0, 1.05);
        b.chair(cx - 0.6, y, cz + 1.05, Math.PI);
        b.chair(cx + 0.6, y, cz - 1.05, 0);
        b.bookStack(cx - 0.55, y + 0.825, cz, 0.2);
        b.crate(cx + 1.45, y, cz + 2.3, 0.8);
        b.crate(cx + 1.45, y + 0.8, cz + 2.3, 0.65, 0.4);
        shelfOuter(0.9, 1.9);
        break;
      }
      case 'gallery': {
        const side = cx < 0 ? -1 : 1;
        for (const oz of [-2.8, 0, 2.8]) {
          b.portrait(cx + side * 4.18, y + 2.1, (room.floor > 0 && ((side < 0 && cz + oz > -7.9 && cz + oz < 3.9) || (side > 0 && cz + oz > -3.9 && cz + oz < 7.9))) ? (cz < 0 ? room.z0 + 1.1 : room.z1 - 1.1) : cz + oz, side < 0 ? Math.PI / 2 : -Math.PI / 2, portraitIdx++, 1.3, 1.8);
        }
        b.statue(cx - side * 2.6, y, cz - 2.6, side * 0.5);
        b.bench(cx, y, cz + 0.8, Math.PI / 2);
        b.table(cx - side * 2.4, y, cz + 2.8, 1.5, 0.85);
        break;
      }
      case 'astronomy': case 'observatory': case 'tower': {
        b.table(cx, y, cz - 2.12, 2.2, 1.05);
        b.chair(cx, y, cz - 1.25, Math.PI);
        b.candle(cx - 0.85, y + 0.86, cz - 2.5, false);
        b.bookStack(cx + 0.75, y + 0.825, cz - 2.2, -0.3);
        // 望远镜指向北窗
        b.cyl(0.035, 0.08, 0.85, m.darkWood, cx + 1.55, y + 0.43, cz - 2.3, { seg: 8 });
        const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 1.25, 12), m.brass);
        scope.position.set(cx + 1.55, y + 1.25, cz - 2.5);
        scope.rotation.x = -0.62;
        scope.castShadow = true;
        b.group.add(scope);
        shelfOuter(-sx * 0.8, narrow ? 2 : 2.6);
        if (room.type === 'tower') {
          b.bed(cx + 2.6, y, cz + 1.95, Math.PI, 0.92);
          b.crate(cx - 3.1, y, cz + 2.5, 0.9);
        }
        break;
      }
      case 'classroom': {
        for (const oz of [-1.5, 0.6]) {
          for (const ox of (narrow ? [-0.95, 0.95] : [-1.9, -0.2, 1.5])) {
            b.table(cx + ox, y, cz + oz, 1.35, 0.8);
            b.chair(cx + ox, y, cz + oz + 0.85, Math.PI);
          }
        }
        b.bookshelf(cx, y, cz - 2.98, 0, 3.2);
        b.grandClock(room.x1 - 0.65, y, cz - 2.6, -Math.PI / 2);
        break;
      }
      case 'toy': {
        b.bed(cx - 1.35, y, cz + 2.0, 0, 0.85);
        b.table(cx + 0.9, y, cz - 0.6, 1.5, 0.9);
        // 散落积木
        for (let i = 0; i < 7; i++) {
          const bx = cx - 1.2 + (i % 4) * 0.55, bz = cz + 0.4 + Math.floor(i / 4) * 0.6;
          b.box(0.34, 0.34, 0.34, b.bookMats[i % 4], bx, y + 0.17, bz, { ry: i * 0.5 });
        }
        b.crate(cx + 1.55, y, cz + 2.45, 0.95);
        b.chair(cx + 0.2, y, cz + 0.6, 2.2, true);
        shelfOuter(-0.9, 2.0);
        break;
      }
      case 'clockroom': {
        b.grandClock(cx - 2.7, y, cz + 2.9, Math.PI);
        b.grandClock(cx + 0.2, y, cz + 2.9, Math.PI);
        b.grandClock(cx + 2.9, y, cz + 2.9, Math.PI);
        b.table(cx, y, cz - 1.4, 2.2, 1.05);
        b.candle(cx - 0.8, y + 0.86, cz - 1.4, false);
        b.bookStack(cx + 0.7, y + 0.825, cz - 1.4, 0.4);
        break;
      }
      case 'hall': {
        if (hosp) {
          // 候诊/住院大厅：长椅排 + 轮椅 + 推车 + 中央病历长桌 + 墙上药柜
          b.rug(cx, y, cz, 11, 13);
          b.table(cx, y, cz, 4.6, 1.6);
          for (const ox of [-1.7, 0, 1.7]) {
            b.chair(cx + ox, y, cz + 1.35, Math.PI);
            b.chair(cx + ox, y, cz - 1.35, 0);
          }
          b.bench(cx - 6.4, y, cz - 2.2, Math.PI / 2);
          b.bench(cx - 6.4, y, cz + 1.2, Math.PI / 2);
          b.bench(cx + 6.4, y, cz - 1.2, -Math.PI / 2);
          b.bench(cx + 6.4, y, cz + 2.2, -Math.PI / 2);
          b.wheelchair(cx - 5.2, y, cz + 4.6, 0.7);
          b.wheelchair(cx + 5.4, y, cz - 4.8, -2.1, room.floor === 2);
          b.gurney(cx + 6.9, y, cz + 6.6, 0.4, room.floor === 1);
          b.ivStand(cx - 4.4, y, cz - 5.6);
          b.oxygenTank(cx - 7.6, y, cz - 7.4);
          b.oxygenTank(cx + 7.6, y, cz + 7.4, room.floor === 0);
          b.curtainScreen(cx - 6.8, y, cz - 6.2, 0.5);
          // 北墙高药柜：柜顶约 2.4
          b.box(1.7, 1.15, 0.42, m.darkWood, 3.3, y + 1.75, -8.62, { collide: true, shadow: true });
          b.box(1.8, 0.07, 0.5, m.iron, 3.3, y + 2.36, -8.62);
          b.portrait(cx - 3.3, y + 2.1, cz + 8.78, Math.PI, portraitIdx++, 1.5, 1.9);
          b.portrait(cx + 6.6, y + 2.1, cz - 8.78, 0, portraitIdx++, 1.3, 1.7);
          b.dustSheet(cx - 6.4, y, cz + 4.9, Math.PI / 2, 2.25, 1.1, 1.0);
          b.cobweb(0.85, y + 3.42, 0.85, Math.PI * 0.75, 1.9);
          b.brokenBeam(cx - 8.25, y, cz - 6.4, 0.35);
          b.fallenPortrait(cx + 6.9, y, cz + 8.45, Math.PI, portraitIdx++);
          b.rubble(cx + 7.6, y, cz - 3.2, seed + 41, 1.3);
          b.scatterDebris(cx - 3.4, y, cz + 3.6, seed + 43);
          b.stainDecal(cx + 2.8, y, cz - 3.4, 4.2, seed);
          break;
        }
        // 蓝图中央庭院/回廊：中央是喷泉与开口，不放地毯长桌沙发
        b.sofa(cx - 8.1, y, cz, Math.PI / 2);
        b.sofa(cx + 8.1, y, cz, -Math.PI / 2);
        b.fireplace(cx + 3.3, y, cz - 8.32, 0);
        b.statue(cx - 8.0, y, cz - 8.0, 0.6); // 贴墙角，不堵门洞斜线
        b.statue(cx + 8.0, y, cz + 8.0, -2.4);
        b.portrait(cx - 3.3, y + 2.1, cz + 8.78, Math.PI, portraitIdx++, 1.5, 2.0);
        b.portrait(cx + 6.6, y + 2.1, cz - 8.78, 0, portraitIdx++, 1.3, 1.8);
        b.clutterPile(cx - 8.1, y, cz + 6.3, seed + 5); // 贴西墙，离开南门洞路径
        b.clutterPile(cx + 8.1, y, cz - 6.3, seed + 9); // 贴东墙，离开北门洞路径
        // 大厅破败：防尘布罩沙发、吊灯蛛网、断梁、掉地画框、瓦砾
        // 全部落在回廊环带楼板上（|x| 或 |z| > 7.1），中央庭院开口上方不放任何物件
        b.dustSheet(cx - 8.05, y, cz + 3.4, Math.PI / 2, 2.25, 1.1, 1.02);
        b.cobweb(cx - 8.45, y + 3.42, cz - 8.45, Math.PI / 4, 1.9);
        b.cobweb(cx + 8.45, y + 3.35, cz + 8.45, -Math.PI * 0.75, 1.6);
        b.brokenBeam(cx - 8.25, y, cz - 6.4, 0.35);
        b.fallenPortrait(cx + 6.9, y, cz + 8.45, Math.PI, portraitIdx++);
        b.rubble(cx + 7.6, y, cz - 3.2, seed + 41, 1.3);
        b.scatterDebris(cx - 8.0, y, cz - 3.6, seed + 43);
        b.stainDecal(cx + 3.4, y, cz - 8.0, 4.2, seed);
        break;
      }
      // ---------- 医院科室布置 ----------
      case 'ward': case 'isolation': {
        const iso = room.type === 'isolation';
        const bedRy = outer < 0 ? Math.PI : 0;
        if (iso) {
          b.bed(cx + (cx < 0 ? -2.0 : 2.0), y, cz + outer * 1.9, bedRy, 1);
          b.curtainScreen(cx, y, cz - outer * 0.6, 0.12);
          b.wheelchair(cx - (cx < 0 ? -2.6 : 2.6), y, cz - outer * 2.2, seed);
          b.ivStand(cx + (cx < 0 ? -0.9 : 0.9), y, cz + outer * 2.6);
          shelfOuter(cx < 0 ? 2.2 : -2.2, 2.0);
        } else {
          b.bed(cx - 2.2, y, cz + outer * 1.9, bedRy, 1);
          b.bed(cx + 0.9, y, cz + outer * 1.9, bedRy, 1);
          b.bed(cx - 0.65, y, cz - outer * 2.1, outer < 0 ? 0 : Math.PI, 1);
          b.ivStand(cx - 1.45, y, cz + outer * 2.7);
          b.ivStand(cx + 1.7, y, cz + outer * 2.7);
          b.curtainScreen(cx - 0.65, y, cz + outer * 0.4, 0);
          b.wheelchair(cx + 2.9, y, cz - outer * 2.3, seed * 1.3, seed % 3 === 0);
          b.table(cx + 2.9, y, cz + outer * 2.55, 1.0, 0.7); // 床旁柜/桌
        }
        break;
      }
      case 'surgery': {
        b.gurney(cx, y, cz, 0); // 手术台（门禁卡在其上）
        b.operatingLight(cx, y + F - 0.12, cz);
        b.table(cx + 1.7, y, cz + 0.7, 1.5, 0.85); // 器械桌
        b.bottles(cx + 1.7, y + 0.825, cz + 0.7, 5);
        b.oxygenTank(cx - 1.6, y, cz - 1.2);
        b.oxygenTank(cx - 2.05, y, cz - 0.7);
        b.ivStand(cx + 0.85, y, cz - 1.1);
        b.curtainScreen(cx - 2.9, y, cz + 1.9, Math.PI / 2);
        shelfOuter(-2.9, 2.4); shelfOuter(2.9, 2.4);
        b.wheelchair(cx + 3.1, y, cz + 2.4, 2.4);
        break;
      }
      case 'anesthesia': {
        b.gurney(cx, y, cz - 1.7, 0);
        b.oxygenTank(cx - 1.25, y, cz - 2.6);
        b.ivStand(cx + 0.8, y, cz - 2.4);
        b.table(cx, y, cz + 1.9, 1.7, 0.9);
        b.chair(cx, y, cz + 2.85, Math.PI);
        shelfOuter(0, 2.0);
        break;
      }
      case 'resus': {
        b.gurney(cx - 1.9, y, cz - 0.9, 0.08);
        b.gurney(cx + 1.9, y, cz - 0.9, -0.06);
        b.operatingLight(cx - 1.9, y + F - 0.12, cz - 0.9);
        b.curtainScreen(cx, y, cz - 0.9, Math.PI / 2);
        b.oxygenTank(cx - 3.2, y, cz - 2.4);
        b.oxygenTank(cx + 3.2, y, cz - 2.4);
        b.ivStand(cx - 1.0, y, cz - 2.2);
        b.ivStand(cx + 2.8, y, cz + 0.6);
        b.counterDesk(cx, y, cz + 2.75, Math.PI, 3.4);
        b.wheelchair(cx - 3.3, y, cz + 2.2, 1.1);
        break;
      }
      case 'emergency': {
        b.counterDesk(cx - 2.5, y, cz + 2.3, Math.PI, 3.2); // 分诊台（靠正门西侧）
        b.bench(cx + 2.5, y, cz - 2.2, 0);
        b.bench(cx + 2.5, y, cz - 0.9, 0);
        b.wheelchair(cx + 3.4, y, cz + 1.6, -0.7);
        b.wheelchair(cx - 3.6, y, cz + 0.4, 2.8, true); // 翻倒轮椅
        b.gurney(cx - 2.95, y, cz - 0.7, Math.PI / 2, true); // 翻倒推车
        b.table(cx - 2.9, y, cz - 2.2, 1.5, 0.85); // 病历桌（纸条在其上，z=10.3）
        b.grandClock(room.x1 - 0.75, y, cz - 2.6, -Math.PI / 2);
        b.oxygenTank(cx + 3.9, y, cz + 2.9);
        break;
      }
      case 'registration': case 'billing': {
        b.counterDesk(cx, y, cz + outer * 2.55, outer < 0 ? 0 : Math.PI, 3.4);
        b.chair(cx - 0.9, y, cz - outer * 0.6, outer < 0 ? Math.PI : 0);
        b.chair(cx + 0.9, y, cz - outer * 0.6, outer < 0 ? Math.PI : 0, seed % 2 === 0);
        b.bench(cx, y, cz - outer * 2.3, 0);
        shelfOuter(0, 2.2);
        break;
      }
      case 'nurse': {
        b.counterDesk(cx, y, cz + 0.9, Math.PI, 5.2); // 护士站长柜台
        b.table(cx - 2.6, y, cz - 2.2, 2.0, 0.95);
        b.table(cx + 2.6, y, cz - 2.2, 2.0, 0.95);
        b.chair(cx - 1.2, y, cz - 0.4, 0.3);
        b.chair(cx + 1.4, y, cz - 0.5, -0.4, true);
        shelfOuter(-2.9, 2.4); shelfOuter(2.9, 2.4);
        b.grandClock(cx, y, cz - 2.92, 0);
        b.ivStand(cx + 3.6, y, cz + 2.2);
        break;
      }
      case 'office': case 'director': case 'psych': {
        const big = room.type === 'director';
        b.table(cx, y, cz + outer * 1.7, big ? 3.0 : 2.2, 1.15); // 办公桌
        b.chair(cx, y, cz + outer * 2.75, outer < 0 ? 0 : Math.PI);
        b.chair(cx - 1.1, y, cz + outer * 0.55, outer < 0 ? Math.PI : 0);
        b.bookStack(cx + 0.7, y + 0.825, cz + outer * 1.7, 0.25);
        shelfOuter(-2.4, 2.6);
        if (big) {
          b.sofa(cx + 1.2, y, cz - outer * 2.2, outer < 0 ? 0 : Math.PI);
          b.grandClock(cx - 3.4, y, cz - outer * 2.6, outer < 0 ? 0 : Math.PI);
          b.portrait(cx + 2.6, y + 2.1, cz + outer * 3.16, outer < 0 ? 0 : Math.PI, portraitIdx++, 1.3, 1.7);
        }
        if (room.type === 'psych') {
          b.sofa(cx, y, cz - outer * 2.3, outer < 0 ? 0 : Math.PI);
          b.table(cx, y, cz - outer * 1.05, 1.3, 0.75);
        }
        break;
      }
      case 'pharmacy': {
        shelfOuter(-2.7, 3.0); shelfOuter(0.1, 3.0); shelfOuter(2.9, 2.6);
        b.bookshelf(room.x0 + 0.45, y, cz, Math.PI / 2, 3.4);
        b.counterDesk(cx + 0.6, y, cz + 1.9, Math.PI, 4.2);
        b.bottles(cx - 0.6, y + 1.1, cz + 1.9, 6);
        b.crate(cx - 3.3, y, cz + 2.5, 0.85);
        b.crate(cx - 3.3, y + 0.85, cz + 2.5, 0.7, 0.4);
        break;
      }
      case 'xray': case 'xrayroom': {
        if (room.type === 'xray') {
          b.wineRack(cx - 1.6, y, cz - 2.95, 0); // 胶片柜（门禁卡在其顶）
          b.wineRack(cx + 1.6, y, cz - 2.95, 0);
          b.wineRack(room.x0 + 0.52, y, cz + 0.6, Math.PI / 2);
          b.table(cx + 0.6, y, cz + 1.6, 1.6, 0.9); // 阅片桌（纸条在其上）
          b.gurney(cx + 2.9, y, cz + 1.9, 0.15);
        } else {
          b.gurney(cx, y, cz - 0.6, 0); // 检查床
          b.operatingLight(cx, y + F - 0.12, cz - 0.6);
          b.table(cx, y, cz + 2.3, 1.7, 0.9);
          shelfOuter(0, 2.2);
          b.curtainScreen(cx - 1.5, y, cz + 0.9, Math.PI / 2);
        }
        // 阅片灯箱墙（X 光片）
        for (const ox of [-1.5, 0, 1.5]) {
          b.portrait(cx + ox, y + 2.15, cz + outer * 3.18, outer < 0 ? 0 : Math.PI, portraitIdx++, 1.05, 1.35);
        }
        break;
      }
      case 'electric': {
        b.table(cx, y, cz, 2.4, 1.25); // 工作台（门禁卡在其上）
        b.chair(cx - 0.7, y, cz + 1.1, Math.PI);
        b.barrel(room.x1 - 0.85, y, room.z0 + 0.85);
        b.crate(cx + 1.45, y, cz + 2.3, 0.8);
        b.crate(cx + 1.45, y + 0.8, cz + 2.3, 0.65, 0.4);
        // 配电柜排（靠外墙）
        for (const ox of [-1.35, 0, 1.35]) {
          b.box(1.15, 2.3, 0.42, m.darkWood, cx + ox, y + 1.15, cz + outer * 2.98,
            { collide: true, shadow: true });
          b.box(0.7, 0.5, 0.05, m.iron, cx + ox, y + 1.75, cz + outer * 2.74);
        }
        break;
      }
      case 'morgue': {
        b.morgueDrawers(cx - 1.1, y, cz - 2.82, 0, 4.6); // 停尸柜墙
        b.gurney(cx, y, cz + 0.3, 0.05); // 担架车（门禁卡在其上）
        b.gurney(cx + 2.9, y, cz + 1.6, Math.PI / 2);
        b.table(cx - 3.1, y, cz + 1.9, 1.7, 0.9);
        b.oxygenTank(cx + 3.25, y, cz - 2.6, true);
        b.curtainScreen(cx - 3.4, y, cz - 0.6, Math.PI / 2);
        break;
      }
      case 'specimen': {
        shelfOuter(0, 2.4);
        b.bookshelf(room.x0 + 0.45, y, cz, Math.PI / 2, 3.0);
        b.table(cx, y, cz + 0.6, 1.8, 0.95); // 标本台（纸条在其上）
        b.bottles(cx - 0.5, y + 0.825, cz + 0.6, 6);
        b.bottles(cx + 0.55, y + 0.825, cz + 0.75, 4);
        break;
      }
      case 'archive': {
        shelfOuter(0, 2.6);
        b.bookshelf(room.x0 + 0.45, y, cz - 1.4, Math.PI / 2, 3.0);
        b.bookshelf(room.x1 - 0.45, y, cz + 1.2, -Math.PI / 2, 3.0);
        b.table(cx, y, cz + 0.4, 1.9, 1.0);
        b.bookStack(cx - 0.5, y + 0.825, cz + 0.4, 0.2);
        b.crate(cx + 1.3, y, cz + 2.4, 0.8);
        break;
      }
      case 'infusion': case 'waiting': case 'obscorridor': {
        for (const oz of [-2.6, -0.6, 1.4]) {
          b.bench(cx - 1.9, y, cz + oz, 0);
          b.bench(cx + 1.9, y, cz + oz, 0);
        }
        b.ivStand(cx - 3.3, y, cz - 1.6);
        b.ivStand(cx + 3.3, y, cz + 0.4);
        b.ivStand(cx - 0.2, y, cz + 2.5);
        b.wheelchair(cx + 2.85, y, cz + 2.55, 2.2);
        b.table(cx + (cx < 0 ? 2.4 : -2.4), y, cz + 2.72, 1.4, 0.85);
        break;
      }
      case 'observation': case 'treatment': case 'restraint': case 'ect': {
        b.bed(cx - 1.9, y, cz - 2.2, Math.PI, 1);
        b.bed(cx + 1.9, y, cz - 2.2, Math.PI, 1);
        b.curtainScreen(cx, y, cz - 2.2, Math.PI / 2);
        b.gurney(cx, y, cz + 1.7, Math.PI / 2);
        b.ivStand(cx - 0.9, y, cz - 3.2);
        b.oxygenTank(cx + 3.3, y, cz + 2.9);
        b.table(cx - 3.0, y, cz + 2.6, 1.5, 0.85);
        if (room.type === 'ect' || room.type === 'restraint') {
          b.crate(cx + 3.1, y, cz - 3.4, 0.85);
          b.wheelchair(cx - 3.3, y, cz + 0.4, 0.8, true);
        }
        break;
      }
      case 'balcony': {
        b.bench(cx - 1.8, y, cz - 2.9, 0);
        b.bench(cx + 1.8, y, cz - 2.9, 0);
        b.wheelchair(cx + 2.7, y, cz + 0.6, -1.2);
        b.gurney(cx - 2.6, y, cz + 1.8, 0.3, true);
        b.oxygenTank(cx - 3.6, y, cz - 3.3);
        b.crate(cx + 3.4, y, cz + 3.3, 0.9);
        break;
      }
      case 'security': case 'duty': case 'rest': {
        b.table(cx, y, cz + outer * 1.9, 2.1, 1.0);
        b.chair(cx - 0.6, y, cz + outer * 0.8, outer < 0 ? Math.PI : 0);
        b.chair(cx + 0.7, y, cz + outer * 2.95, outer < 0 ? 0 : Math.PI);
        if (room.type !== 'security') b.bed(cx - (narrow ? 1.3 : 2.6), y, cz - outer * 1.9, outer < 0 ? 0 : Math.PI, 0.95);
        else b.bench(cx - (narrow ? 1.1 : 2.4), y, cz - outer * 2.4, 0);
        shelfOuter(2.3, 2.2);
        b.grandClock(cx + 3.2, y, cz + outer * 2.78, outer < 0 ? 0 : Math.PI);
        break;
      }
      case 'cleaning': case 'waste': case 'linen': case 'equip': {
        shelfOuter(0, narrow ? 2.2 : 3.2);
        b.clutterPile(cx + (narrow ? 0.35 : sx * 0.7), y, cz - 1.9, seed + 3);
        b.clutterPile(cx - (narrow ? 0.35 : sx * 0.6), y, cz + 2.0, seed + 11);
        b.barrel(cx + (narrow ? 1.35 : 1.6), y, cz + 2.7);
        b.barrel(cx + (narrow ? 0.6 : 2.35), y, cz + 2.45);
        if (room.type === 'equip') {
          b.gurney(cx - 2.2, y, cz + 0.4, Math.PI / 2);
          b.wheelchair(cx + 2.6, y, cz - 0.8, 1.9);
          b.oxygenTank(cx - 3.4, y, cz - 3.2);
        }
        if (room.type === 'cleaning') b.table(cx, y, cz, 1.6, 0.9);
        break;
      }
      case 'sterile': {
        b.stove(cx - 0.9, y, cz - 2.72, 0); // 高压灭菌锅
        b.table(cx + 0.4, y, cz + 0.6, 1.9, 1.0);
        shelfOuter(1.3, 1.9);
        b.crate(cx - 1.5, y, cz + 2.5, 0.8);
        b.crate(cx - 1.5, y + 0.8, cz + 2.5, 0.65, 0.35);
        break;
      }
      default:
        break;
    }
  };
  rooms.forEach((room, i) => furnish(room, i * 3 + 1));

  // 楼梯间平台杂物
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    // 平台杂物靠外墙角落，不堵门洞与折返通道
    b.clutterPile(-20.25, y, -14.55, f * 5 + 2);
    b.clutterPile(-20.25, y, 14.55, f * 5 + 4);
    b.clutterPile(20.25, y, -14.55, f * 5 + 6);
    b.clutterPile(20.25, y, 14.55, f * 5 + 8);
    // 楼梯间破败：蛛网/污渍/瓦砾/靠墙木板（贴外墙不挡折返通道）
    b.cobweb(-21.35, y + 3.3, -15.35, Math.PI / 4, 1.8);
    b.cobweb(21.35, y + 3.3, 15.35, -Math.PI * 0.75, 1.8);
    b.stainDecal(-19.8, y, -13, 3.0, f * 1.1);
    b.stainDecal(19.8, y, 13, 3.0, f * 1.7);
    b.rubble(-21.25, y, 12.6, f * 7 + 51, 1.1);
    b.rubble(21.25, y, -12.6, f * 7 + 53, 1.1);
    b.leaningPlanks(-21.55, y, -12.2, Math.PI / 2, 3);
    b.scatterDebris(20.6, y, 14.6, f * 7 + 57);
  }

  // ---------- 10 件收集物（古堡黄铜钥匙 / 医院门禁卡，1F 3 / 2F 3 / 3F 4） ----------
  if (hosp) {
    keys.push(b.key(0, 6.15, 0.825, -12.05, 0, 0.6, '1F 储物柜/洗衣房工作台'));
    keys.push(b.key(1, -14.8, 1.97, -15.55, 0, 0.35, '1F 病房/隔离间柜顶'));
    keys.push(b.key(2, 16.1, 1.0, -10.9, 0, -0.5, '1F 手术室药品箱盖'));
    b.crate(16.1, 0, -10.9, 1.0); // 门禁卡 3 的药品箱
    keys.push(b.key(3, -0.18, F + 1.01, -12.1, 1, -0.55, '2F 手术室手术台'));
    keys.push(b.key(4, 6.35, F + 0.99, 12.35, 1, 0.8, '2F 医生办公室档案柜顶'));
    b.sideboard(6.35, F, 12.35, 0); // 门禁卡 5 的档案柜
    keys.push(b.key(5, -6.6, F + 1.01, -13.55, 1, 0.25, '2F 麻醉室推车'));
    keys.push(b.key(6, 12.75, F * 2 + 0.825, -14.95, 2, 0.85, '3F 隔离病房二床旁桌'));
    b.table(12.75, F * 2, -14.95, 1.1, 0.75);
    keys.push(b.key(7, 0.1, F * 2 + 1.01, -11.85, 2, -0.4, '3F 停尸间担架车'));
    keys.push(b.key(8, 8.15, F * 2 + 0.95, 14.95, 2, 0.5, '3F 杂物库物资箱盖'));
    b.crate(8.15, F * 2, 14.95, 0.95);
    keys.push(b.key(9, -13.2, F * 2 + 0.99, 15.1, 2, 1.1, '3F 隔离病房三边柜'));
    b.sideboard(-13.2, F * 2, 15.25, 0); // 门禁卡 10 的边柜（贴北墙，不堵门）
  } else {
    keys.push(b.key(0, 6.15, 0.825, -12.05, 0, 0.6, '1F 厨房桌上'));
    // 酒架中层（y 缩放后约 1.05，地面可拾；原架顶 1.97 缩放后 2.67 超出拾取 dy 容差拿不到）
    keys.push(b.key(1, -14.8, 0.78, -15.55, 0, 0.35, '1F 酒窖间酒架中层'));
    keys.push(b.key(2, 16.1, 1.0, -10.9, 0, -0.5, '1F 仆人迷宫木箱盖'));
    b.crate(16.1, 0, -10.9, 1.0); // 钥匙 3 的木箱（角落杂物旁）
    keys.push(b.key(3, -0.55, F + 0.825, -12.35, 1, -0.55, '2F 图书馆书桌'));
    keys.push(b.key(4, 6.35, F + 1.06, 12.35, 1, 0.8, '2F 琴房钢琴盖'));
    keys.push(b.key(5, -6.05, F + 0.83, -14.18, 1, 0.25, '2F 浴室浴缸沿'));
    keys.push(b.key(6, 12.75, F * 2 + 0.825, -14.95, 2, 0.85, '3F 塔楼窗边书桌'));
    keys.push(b.key(7, 0.45, F * 2 + 0.825, -14.75, 2, -0.4, '3F 观星台桌上'));
    keys.push(b.key(8, 8.15, F * 2 + 0.95, 14.95, 2, 0.5, '3F 玩具房木箱盖'));
    keys.push(b.key(9, -13.2, F * 2 + 0.99, 15.1, 2, 1.1, '3F 女主人卧房边柜'));
    b.sideboard(-13.2, F * 2, 15.25, 0); // 钥匙 10 的边柜（贴北墙，不堵门）
  }

  // ---------- 纸条 / 病历记录（8 份，环境叙事） ----------
  if (hosp) {
    notes.push(b.note(0, -2.9, 0.825, 10.3, 0, 0.4, '值班护士的留言',
      '急诊大门的门禁卡一共十张，院长下令分开保管——配电间、放射科、药房、手术室……谁读到这张纸，先想清楚还要不要继续往上走。三楼的东西，不该被放出来。'));
    notes.push(b.note(1, -12.6, 0.825, -10.9, 0, -0.3, '放射科记录',
      '昨晚给隔离病房二号床拍的片子，肋骨后面多了一排不该有的影子。主任让我把底片锁进胶片柜，说是机器故障。可机器故障不会在片子上留手印。'));
    notes.push(b.note(2, -10.3, F + 0.825, -10.0, 1, 0.3, '病房巡夜记录',
      '第三夜，瓷砖走廊里又有拖行的脚步声，从西楼梯一层层往上。护士长说那是老楼在“沉降”。可沉降不会在病房门口停下，站很久，呼吸声透过门缝。'));
    notes.push(b.note(3, 1.7, F + 0.825, -11.8, 1, 0.25, '手术记录（残页）',
      '患者麻醉后心率骤降，监护仪却显示一切正常。主刀说听见他在数数，一级一级，数到手术室门口。手术取消，患者转三楼隔离。他的病历最后一页被撕掉了。'));
    notes.push(b.note(4, 15.9, F + 0.825, -10.0, 1, -0.35, '普通病房四的便签',
      '我把三楼的照片都收进了档案室，唯独不敢看那间隔离病房的观察窗。医生说他只是病了，可病了的人不会在深夜数楼梯，数到我们的病房门口。'));
    notes.push(b.note(5, 6.4, F * 2 + 0.825, -11.9, 2, 0.2, '标本库登记本',
      '标本少得比登记快。不是实习生拿的——罐子摆得整整齐齐，只是每晚都少一个，地上留着湿脚印，从标本架一路到西楼梯。'));
    notes.push(b.note(6, -10.7, F * 2 + 0.825, 15.0, 2, 0.45, '护士长的信',
      '门禁卡一共十张，最后一张我放在隔离病房三的边柜里。若有一天有人集齐它们，请替我把急诊大门打开——然后跑，不要回头看三楼的铁窗。'));
    notes.push(b.note(7, -15.6, F * 2 + 0.825, -10.2, 2, -0.4, '隔离病房一的告别',
      '我们撤离那天没带走任何东西。隔离病房的门我亲手锁上，卡就放在床边——如果他还在等，就让他等着日光灯熄灭吧。别替我们开门。'));
    // 病历支撑桌面（与上方坐标对齐的小桌）
    b.table(-10.3, F, -10.0, 1.1, 0.75);
    b.table(15.9, F, -10.0, 1.1, 0.75);
    b.table(-10.7, F * 2, 15.0, 1.1, 0.75);
    b.table(-15.6, F * 2, -10.2, 1.1, 0.75);
  } else {
    notes.push(b.note(0, -3.4, 0.825, 10.3, 0, 0.4, '管家的留言',
      '正门的十把锁不是防外人的，是防里面那位先生出去的。钥匙我分开藏在三层楼的房间里——厨房、酒窖、图书馆、塔楼……谁读到这张纸，先想清楚还要不要继续往上走。'));
    notes.push(b.note(1, -12.6, 0.825, -10.9, 0, -0.3, '酒窖的账本',
      '酒少得比账上快。不是仆人偷喝——瓶子摆得整整齐齐，只是每晚都少一瓶，地上留着湿脚印，从酒架一路到西楼梯。'));
    notes.push(b.note(2, -10.7, F + 0.825, -15.0, 1, 0.3, '客房日记',
      '第三夜，墙里又有铁链拖过地板的声音，从西边楼梯一层层往上。女主人说那是老房子在“沉降”。可沉降不会在门口停下，站很久。'));
    notes.push(b.note(3, 0.55, F + 0.825, -11.75, 1, 0.25, '图书管理员的批注',
      '族谱最后一页被撕掉了，只剩一句话：长子生于冬至，自幼不见日光，居于塔楼。原来这座城堡从一开始，就有一间房是用来关人的。'));
    notes.push(b.note(4, 15.9, F + 0.825, -7.7, 1, -0.35, '主卧的便签',
      '我把他的画像都收进了画廊，唯独不敢看眼睛。医生说他只是病了，可病了的人不会在深夜数楼梯，一级一级，数到我们的房门口。'));
    notes.push(b.note(5, 6.4, F * 2 + 0.825, -11.9, 2, 0.2, '旧教室的作业本',
      '老师让我们写“我家有几间房”。我数了三遍，每次都不一样——总有一间房，昨天不在那个位置。老师说我数错了，可她也不敢去数。'));
    notes.push(b.note(6, -10.7, F * 2 + 0.825, 15.0, 2, 0.45, '女主人的信',
      '钥匙一共十把，我把最后一把放在自己房里。若有一天有人集齐它们，请替我把正门打开——然后跑，不要回头看塔楼的窗。'));
    notes.push(b.note(7, -16.05, F * 2 + 0.825, -14.45, 2, -0.4, '阁楼的告别',
      '我们走的那天没带走任何东西。塔楼的门我亲手锁上，钥匙就放在窗边的桌上——如果他还在等，就让他等着月亮吧。别替我们开门。'));
  }

  // ---------- 躲藏点（古堡衣柜 / 医院铁皮更衣柜，每层 4 个，共 12 个） ----------
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    const dz = (f - 1) * 1.6;
    wardrobes.push(b.wardrobe(-8.55, y, -4.5 + dz, new THREE.Vector3(1, 0, 0), f * 4));
    wardrobes.push(b.wardrobe(8.55, y, 4.5 - dz, new THREE.Vector3(-1, 0, 0), f * 4 + 1));
    wardrobes.push(b.wardrobe(-16.95, y, 7.6 - dz, new THREE.Vector3(1, 0, 0), f * 4 + 2));
    wardrobes.push(b.wardrobe(16.95, y, -7.6 + dz, new THREE.Vector3(-1, 0, 0), f * 4 + 3));
  }

  // ---------- 灰尘粒子（只在玩家附近 18m 内漂浮，engine 跟随玩家定位） ----------
  const dustCount = 0; // Ma 12-27晚:浮尘彻底关掉(旧builder同步)
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 18;
    dustPos[i * 3 + 1] = 0.15 + Math.random() * 3.5;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * 18;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  // 圆形柔边点贴图，避免方形颗粒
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
    color: hosp ? 0xcfe0d2 : 0xd8d2c0, size: 0.018, map: new THREE.CanvasTexture(dc),
    transparent: true, opacity: 0.14,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  b.group.add(dust);

  // ---------- 怪物航点图（房间中心 + 门口 + 大厅网格 + 平台 + 楼梯） ----------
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
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    const pts: [number, number][] = [];
    // 房间中心（大厅用网格代替单点）
    for (const room of rooms.filter((r) => r.floor === f && r.type !== 'hall')) {
      pts.push([(room.x0 + room.x1) / 2, (room.z0 + room.z1) / 2]);
    }
    for (const [x, z] of [[0, 0], [-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5], [4.5, 4.5],
      [0, -6.5], [0, 6.5], [-6.5, 0], [6.5, 0]] as const) pts.push([x, z]);
    // 门口点
    for (const dx of doorXs) { pts.push([dx, -9]); pts.push([dx, 9]); }
    for (const dz of [-4.5, 4.5]) { pts.push([-9, dz]); pts.push([9, dz]); }
    pts.push([-13.3, 0], [13.3, 0]);
    for (const wx of [-8.8, -4.4, 4.4, 8.8]) { pts.push([wx, -12.5]); pts.push([wx, 12.5]); }
    // 楼梯间平台（井道中心 + 门口内侧，不贴墙）
    pts.push([-19.765, -13], [-19.765, 12], [19.765, -12], [19.765, 13]);
    pts.push([-18.4, -13], [-18.4, 12], [18.4, -12], [18.4, 13]);
    for (const [x, z] of pts) addNode(x, y, z, f);
  }
  // 楼梯航点链（狭窄梯段中心 + 折返平台，绕井道端部不穿栏杆）
  const westStair = [
    addNode(-21.225, 0, 2.4, 0), addNode(-21.225, 2, -1.64, 0),
    addNode(-21.225, F, -5.6, 1), addNode(-19.765, F, -5.6, 1),
    addNode(-18.305, F, -5.6, 1), addNode(-18.305, F + 2, -1.64, 1),
    addNode(-18.305, F * 2, 2.4, 2),
  ];
  const eastStair = [
    addNode(21.225, 0, -2.4, 0), addNode(21.225, 2, 1.64, 0),
    addNode(21.225, F, 5.6, 1), addNode(19.765, F, 5.6, 1),
    addNode(18.305, F, 5.6, 1), addNode(18.305, F + 2, 1.64, 1),
    addNode(18.305, F * 2, -2.4, 2),
  ];
  const edges = new Map<number, number[]>();
  const link = (a: number, c: number) => {
    if (!edges.has(a)) edges.set(a, []);
    if (!edges.has(c)) edges.set(c, []);
    if (!edges.get(a)!.includes(c)) edges.get(a)!.push(c);
    if (!edges.get(c)!.includes(a)) edges.get(c)!.push(a);
  };
  for (let i = 0; i < westStair.length - 1; i++) {
    link(westStair[i], westStair[i + 1]);
    link(eastStair[i], eastStair[i + 1]);
  }
  // 梯口连接点：梯段端部与同层走廊平台点距离 >9.5m 自动连边够不着，
  // 显式加梯口节点并直连梯链首尾，否则女鬼跨层寻路断链
  const entryW0 = addNode(-19.765, 0, 3.2, 0);
  const entryW2 = addNode(-19.765, F * 2, 3.2, 2);
  const entryE0 = addNode(19.765, 0, -3.2, 0);
  const entryE2 = addNode(19.765, F * 2, -3.2, 2);
  link(entryW0, westStair[0]);
  link(entryW2, westStair[westStair.length - 1]);
  link(entryE0, eastStair[0]);
  link(entryE2, eastStair[eastStair.length - 1]);
  // 梯口节点直连同层走廊平台点（沿梯井走廊直行，自动连边被栏杆碰撞体误挡）
  link(entryW0, addNode(-19.765, 0, 12, 0));
  link(entryW2, addNode(-19.765, F * 2, 12, 2));
  link(entryE0, addNode(19.765, 0, -12, 0));
  link(entryE2, addNode(19.765, F * 2, -12, 2));
  // 楼梯间门洞节点（西墙门 z=-13/12，东墙门 z=-12/13）：平台-门洞-房间直连
  for (let f = 0; f < NF; f++) {
    const y = f * F;
    link(addNode(-18.4, y, 12, f), addNode(-17.6, y, 12, f));
    link(addNode(-17.6, y, 12, f), addNode(-16.4, y, 12, f));
    link(addNode(-18.4, y, -13, f), addNode(-17.6, y, -13, f));
    link(addNode(-17.6, y, -13, f), addNode(-16.4, y, -13, f));
    link(addNode(18.4, y, -12, f), addNode(17.6, y, -12, f));
    link(addNode(17.6, y, -12, f), addNode(16.4, y, -12, f));
    link(addNode(18.4, y, 13, f), addNode(17.6, y, 13, f));
    link(addNode(17.6, y, 13, f), addNode(16.4, y, 13, f));
  }
  // 古堡大楼梯航点链（南入口宽梯 1F→2F）：无链时女鬼下梯后被栏杆封在坡面
  if (!hosp) {
    const grand = [
      addNode(0, 0, 14.5, 0), addNode(0, F / 3, 12.8, 0),
      addNode(0, (F * 2) / 3, 11.1, 1), addNode(0, F, 9.4, 1),
    ];
    for (let i = 0; i < grand.length - 1; i++) link(grand[i], grand[i + 1]);
    link(grand[0], addNode(-4.4, 0, 12.5, 0));
    link(grand[0], addNode(4.4, 0, 12.5, 0));
    link(grand[3], addNode(0, F, 9, 1));
    // 不直连东西侧门点：2F 开口两侧有护栏，女鬼应经北门洞/南条带绕行，不穿栏杆
  }
  // 同层节点：距离够近且视线无墙遮挡则连边
  for (let i = 0; i < waypoints.length; i++) {
    for (let j = i + 1; j < waypoints.length; j++) {
      const a = waypoints[i], c = waypoints[j];
      if (Math.abs(a.y - c.y) > 0.1) continue;
      const d = Math.hypot(a.x - c.x, a.z - c.z);
      if (d > 9.5 || d < 0.01) continue;
      if (hasLineOfSight(b.colliders, a.x, a.y, a.z, c.x, c.y, c.z, { bodyBlock: true })) link(i, j);
    }
  }


  // 航点图连通修复：自动连边后仍可能有孤立分量（古堡放大后房间节点间距变大、
  // 楼梯链/门洞节点被栏杆挡视线），女鬼选到不可达目标会卡在中间。
  // 反复把不同分量的最近同层节点对连起来（优先通视对），直到全图连通。
  {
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
          if (Math.abs(a.y - c.y) > 2.1) continue; // 允许连到楼梯半层节点
          if (Math.abs(a.y - c.y) > 0.1 && Math.hypot(a.x - c.x, a.z - c.z) < 1.5) continue; // 禁上下层同坐标垂直边
          const d = Math.hypot(a.x - c.x, a.z - c.z) + Math.abs(a.y - c.y) * 2;
          const los = hasLineOfSight(b.colliders, a.x, a.y, a.z, c.x, c.y, c.z, { bodyBlock: true });
          const score = los ? d : 1000 + d; // 通视对优先，穿墙边只作最后手段
          if (score < bestScore) { bestScore = score; bestA = i; bestC = j; }
        }
      }
      if (bestA < 0) break;
      link(bestA, bestC);
      parent[find(bestA)] = find(bestC);
    }
  }

  b.detailProps(); // 写实细节道具（合并前批量加入）

  // ---------- 女鬼随机出生候选池（每层多房间多位置，两图各自房间名） ----------
  // 公平红线：1F 候选离全部玩家出生位（单人+联机错开位）≥15m 且玩家开局看不见；
  // 不进墙/家具/躲藏柜（0.55m 身体净空 + 离柜 1.8m），不在楼梯半截（只取房间/大厅内点）；
  // 必须与同层最近航点通视，出生后能沿航点图正常巡逻不穿家具。
  const ghostSpawns: GhostSpawnCandidate[] = [];
  {
    const playerSpawns = [0, -1.4, 1.4, -2.8].map((x) => ({ x, z: 13.6 }));
    const fractions = [-0.3, -0.15, 0, 0.15, 0.3];
    for (const room of rooms) {
      const y = room.floor * F;
      const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
      const w = room.x1 - room.x0, d = room.z1 - room.z0;
      const points: [number, number][] = [];
      if (room.type === 'hall') {
        for (const gx of [-6, -3, 0, 3, 6]) {
          for (const gz of [-6, -3, 0, 3, 6]) points.push([gx, gz]);
        }
      } else {
        for (const fx of fractions) {
          for (const fz of fractions) points.push([cx + fx * w, cz + fz * d]);
        }
      }
      for (const [x, z] of points) {
        if (x < room.x0 + 1.05 || x > room.x1 - 1.05
          || z < room.z0 + 1.05 || z > room.z1 - 1.05) continue;
        // 身体净空：0.55m 半径内不能有墙/家具碰撞体（女鬼高约 2m）
        let clear = true;
        for (const c of b.colliders) {
          if (c.maxY <= y + 0.15 || c.minY >= y + 2.05) continue;
          if (x > c.minX - 0.55 && x < c.maxX + 0.55
            && z > c.minZ - 0.55 && z < c.maxZ + 0.55) { clear = false; break; }
        }
        if (!clear) continue;
        // 不出生在躲藏柜里/柜门口
        for (const wd of wardrobes) {
          if (wd.floor !== room.floor) continue;
          if (Math.hypot(x - wd.pos.x, z - wd.pos.z) < 1.8
            || Math.hypot(x - wd.front.x, z - wd.front.z) < 1.8) { clear = false; break; }
        }
        if (!clear) continue;
        // 1F 公平距离 + 开局不可见（2F/3F 与玩家不同层，天然不可见）
        if (room.floor === 0) {
          for (const ps of playerSpawns) {
            if (Math.hypot(x - ps.x, z - ps.z) < 15) { clear = false; break; }
            if (hasLineOfSight(b.colliders, ps.x, 0, ps.z, x, y, z)) { clear = false; break; }
          }
          if (!clear) continue;
        }
        // 与同层最近航点通视且不太远，保证出生后巡逻路径成立
        let nearest: Waypoint | null = null;
        let nearestD = Infinity;
        for (const wp of waypoints) {
          if (wp.floor !== room.floor || Math.abs(wp.y - y) > 0.1) continue;
          const dd = Math.hypot(x - wp.x, z - wp.z);
          if (dd < nearestD) { nearestD = dd; nearest = wp; }
        }
        if (!nearest || nearestD > 8) continue;
        if (!hasLineOfSight(b.colliders, x, y, z, nearest.x, nearest.y, nearest.z)) continue;
        ghostSpawns.push({ x, y, z, floor: room.floor, room: room.name });
      }
    }
  }

  // ---------- 穿模审计登记：合并前逐物件包围盒（scripts/clip-audit.mjs 用） ----------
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

  // ---------- 静态几何合并（按材质+楼层分桶，控 draw calls） ----------
  // 排除：拾取物、锁链、画像（随机歪斜）、衣柜（柜门隐藏）、烛火/光晕（动画）、多材质件
  {
    const excludedRoots = new Set<THREE.Object3D>([chains, dust]);
    for (const k of keys) excludedRoots.add(k.group);
    for (const n of notes) excludedRoots.add(n.group);
    for (const w of wardrobes) if (w.doorL.parent) excludedRoots.add(w.doorL.parent);
    const flameMeshes = new Set<THREE.Object3D>(b.candles.map((c) => c.flame));
    const isExcluded = (o: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = o;
      while (cur) {
        if (excludedRoots.has(cur) || cur.name === 'portrait') return true;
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
      if (Array.isArray(mesh.material)) return; // 书架等多材质件保留
      tmpBox.setFromObject(mesh);
      if (tmpBox.isEmpty()) return;
      const centerY = (tmpBox.min.y + tmpBox.max.y) / 2;
      const band = Math.max(0, Math.min(NF - 1, Math.floor(centerY / F)));
      const mat = mesh.material as THREE.Material;
      // 空间分桶（11m 格）：整图一桶时包围盒中心在地图中央，玩家站边缘
      // 距离剔除会把整层墙隐藏、墙后物件悬空露出（Ma 真机截图根因）
      const cellX = Math.floor(((tmpBox.min.x + tmpBox.max.x) / 2) / 11);
      const cellZ = Math.floor(((tmpBox.min.z + tmpBox.max.z) / 2) / 11);
      const key = `${mat.uuid}|${band}|${cellX}|${cellZ}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { mat, geos: [], cast: mesh.castShadow, receive: mesh.receiveShadow };
        buckets.set(key, bucket);
      }
      let geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      // 索引归一化：多面体碎块无索引，与盒/圆柱混桶合并会整体失败丢桶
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

  STANDABLES = b.standables; // 地面采样登记表生效
  keys.sort((a, b2) => a.id - b2.id);
  notes.sort((a, b2) => a.id - b2.id);
  if (!hosp) {
    // 蓝图古堡整体放大（视觉组缩放 + 全部逻辑坐标同步缩放）
    const S = CASTLE_SCALE.xz, SY = CASTLE_SCALE.y;
    b.group.scale.set(S, SY, S);
    dust.scale.set(1 / S, 1 / SY, 1 / S);
    for (const c of b.colliders) {
      c.minX *= S; c.maxX *= S; c.minZ *= S; c.maxZ *= S; c.minY *= SY; c.maxY *= SY;
    }
    for (const st of b.standables) { st.cx *= S; st.cz *= S; st.hw *= S; st.hd *= S; st.topY *= SY; }
    for (const k of keys) k.pos.set(k.pos.x * S, k.pos.y * SY, k.pos.z * S);
    for (const n of notes) n.pos.set(n.pos.x * S, n.pos.y * SY, n.pos.z * S);
    for (const w of wardrobes) {
      w.pos.set(w.pos.x * S, w.pos.y * SY, w.pos.z * S);
      // front 是柜门前站立点（躲藏提示/出柜落点），必须同步缩放：
      // 漏缩放时 front 留在未放大坐标系，古堡全部衣柜提示距离 5~10m、出柜落点错位
      w.front.set(w.front.x * S, w.front.y * SY, w.front.z * S);
    }
    for (const c of b.candles) c.pos.set(c.pos.x * S, c.pos.y * SY, c.pos.z * S);
    for (const wp of waypoints) { wp.x *= S; wp.z *= S; wp.y *= SY; }
    for (const gs of ghostSpawns) { gs.x *= S; gs.z *= S; gs.y *= SY; }
    for (const r of rooms) { r.x0 *= S; r.x1 *= S; r.z0 *= S; r.z1 *= S; }
    for (const a of auditMeshes) {
      a.min = [a.min[0] * S, a.min[1] * SY, a.min[2] * S];
      a.max = [a.max[0] * S, a.max[1] * SY, a.max[2] * S];
    }
  }
  return {
    mapId,
    group: b.group,
    colliders: b.colliders,
    candles: b.candles,
    keys,
    keySpots: [], // 旧蓝图已停用
    roomDoors: [],
    notes,
    wardrobes,
    doorPos: new THREE.Vector3(0, 0, hosp ? 14.9 : 14.9 * CASTLE_SCALE.xz),
    doorChains: chains,
    waypoints,
    ghostSpawns,
    rooms: rooms.map((r) => ({ name: r.name, floor: r.floor, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 })),
    auditMeshes,
    standables: b.standables,
    edges,
    dust,
    doorways: [], // 旧布局已停用，新图走 castleNew/hospital 的门洞登记
  };
}

/** 兼容旧入口：默认构建古堡 */
export function buildCastle(): CastleData {
  return buildMap('castle');
}

/** 按开合程度改写门碰撞：关/微开挡满门洞；半开以上缩到铰链侧贴墙条 */
export function syncRoomDoorCollider(door: RoomDoor, anim: number) {
  const c = door.collider;
  const tx = -door.nz, tz = door.nx;
  const lw = door.leafW ?? door.width;
  const hx = door.x - tx * (lw / 2) + door.nx * door.swing * 0.24;
  const hz = door.z - tz * (lw / 2) + door.nz * door.swing * 0.24;
  const e = anim * anim * (3 - 2 * anim);
  const baseRy = (door.pivot.userData.baseRy as number) ?? Math.atan2(-door.nx, -door.nz);
  const th = baseRy + door.swing * e * DOOR_OPEN_ANGLE;
  const dx = Math.cos(th), dz = -Math.sin(th);
  const ex = hx + dx * lw, ez = hz + dz * lw;
  c.seg = [hx, hz, ex, ez]; // 线段碰撞:斜开门扇只挡自身,不用包围盒封过道
  const pad = 0.07;
  c.minX = Math.min(hx, ex) - pad; c.maxX = Math.max(hx, ex) + pad;
  c.minZ = Math.min(hz, ez) - pad; c.maxZ = Math.max(hz, ez) + pad;
  c.blocksSight = anim < 0.3;
}
