import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { repeatMat } from './textures';
import {
  hasLineOfSight, buildSwitchPoint, buildAlarmLamp,
  type AuditMesh, type Builder, type CastleData, type GhostSpawnCandidate,
  type KeyItem, type KeySpot, type MapRoom, type NoteItem, type RoomDoor,
  type PuzzleData, type Standable, type Wardrobe, type Waypoint,
} from './castle';

/**
 * 午夜废弃学校——U字形 5 层教学楼 60×38m（x -30..30，z -19..19，北 z=-19）。
 * 北主楼 z[-19,-8]（教室 z[-19,-11.5] + 走廊 z[-11.5,-8]，中央楼梯 x[-4,4]），
 * 西翼 x[-30,-20] / 东翼 x[20,30]（教室+走廊），中庭 x[-20,20] z[-8,15]，
 * 南校门 z=15 铁闸，出生中庭升旗台。层净高 3.6+板 0.4=4.0，主体 20m+护栏。
 * 每层 8 间共 40 间（北4+西2+东2），门洞 2.5×1.5m 发光门牌 101-508。
 * 钥匙每层 2 把指定房间、房内位置每局随机（候选点池）。
 */
export const SCHOOL_F = 4;
const F = SCHOOL_F;
const FLOORS = 5;

interface RoomDef {
  code: string; name: string; type: string; floor: number;
  x0: number; x1: number; z0: number; z1: number;
  door: { x: number; z: number; nx: number; nz: number };
}
const NORTH_X: [number, number][] = [[-30, -16], [-16, -4], [4, 16], [16, 30]];
const FLOOR_ROOMS: [string, string, string][][] = [
  [['101', '储物间', 'storage'], ['102', '档案室', 'archive'], ['103', '德育处', 'office'], ['104', '配电房', 'monitor'],
   ['105', '食堂', 'canteen'], ['106', '后厨储藏室', 'storage'], ['107', '医务室', 'medical'], ['108', '门卫室', 'office']],
  [['201', '高一（1）班', 'classroom'], ['202', '高一（2）班', 'classroom'], ['203', '高一（3）班', 'classroom'], ['204', '教务处', 'office'],
   ['205', '高一（4）班', 'classroom'], ['206', '图书阅览室', 'library'], ['207', '校医室', 'medical'], ['208', '广播站', 'broadcast']],
  [['301', '高二（1）班', 'classroom'], ['302', '高二（2）班', 'classroom'], ['303', '高二（3）班', 'classroom'], ['304', '艺术教研室', 'office'],
   ['305', '实验室', 'lab'], ['306', '画材储藏室', 'storage'], ['307', '音乐钢琴室', 'music'], ['308', '多媒体教室', 'computer']],
  [['401', '高三（1）班', 'classroom'], ['402', '广播室', 'broadcast'], ['403', '化学实验室', 'lab'], ['404', '物理实验室', 'lab'],
   ['405', '生物实验室', 'lab'], ['406', '标本陈列室', 'specimen'], ['407', '微机室', 'computer'], ['408', '试剂储藏室', 'storage']],
  [['501', '校长室', 'principal'], ['502', '校史馆', 'history'], ['503', '心理辅导室', 'counsel'], ['504', '会议室', 'meeting'],
   ['505', '废弃旧教室', 'oldclass'], ['506', '杂物器材室', 'storage'], ['507', '天台通道', 'roofdoor'], ['508', '顶层电控室', 'electric']],
];
/** 钥匙指定房间（每层 2 把，房内位置随机） */
const KEY_ROOMS = ['107', '104', '204', '208', '305', '307', '403', '406', '501', '508'];

function buildRooms(): RoomDef[] {
  const rooms: RoomDef[] = [];
  for (let f = 0; f < FLOORS; f++) {
    const defs = FLOOR_ROOMS[f];
    for (let i = 0; i < 4; i++) {
      const [code, name, type] = defs[i];
      const [x0, x1] = NORTH_X[i];
      rooms.push({
        code, name, type, floor: f, x0, x1, z0: -19, z1: -11.5,
        door: { x: (x0 + x1) / 2 + (i % 2 ? -2.5 : 2.5), z: -11.5, nx: 0, nz: 1 },
      });
    }
    // 西翼两间：105/205... x[-30,-23]，门朝东走廊
    const [c5, n5, t5] = defs[4];
    rooms.push({
      code: c5, name: n5, type: t5, floor: f, x0: -30, x1: -23, z0: -8, z1: 2,
      door: { x: -23, z: -3, nx: 1, nz: 0 },
    });
    const [c6, n6, t6] = defs[5];
    rooms.push({
      code: c6, name: n6, type: t6, floor: f, x0: -30, x1: -23, z0: 2, z1: 9,
      door: { x: -23, z: 5.5, nx: 1, nz: 0 },
    });
    // 东翼两间
    const [c7, n7, t7] = defs[6];
    rooms.push({
      code: c7, name: n7, type: t7, floor: f, x0: 23, x1: 30, z0: -8, z1: 2,
      door: { x: 23, z: -3, nx: -1, nz: 0 },
    });
    const [c8, n8, t8] = defs[7];
    rooms.push({
      code: c8, name: n8, type: t8, floor: f, x0: 23, x1: 30, z0: 2, z1: 9,
      door: { x: 23, z: 5.5, nx: -1, nz: 0 },
    });
  }
  return rooms;
}
const ROOMS = buildRooms();

/** 三组楼梯：西端/东端/北中央，双跑折返贯通 1-5F */
interface StairDef {
  name: string; x0: number; x1: number; z0: number; z1: number;
  entryZ: number; // 入口平台南端 z（A跑自此向北升，B跑回南端到上层）
  land: number; run: number;
}
const STAIRS: StairDef[] = [
  { name: '西端楼梯', x0: -30, x1: -23, z0: 9, z1: 15, entryZ: 15, land: 1.2, run: 3.6 },
  { name: '东端楼梯', x0: 23, x1: 30, z0: 9, z1: 15, entryZ: 15, land: 1.2, run: 3.6 },
  { name: '北中央楼梯', x0: -4, x1: 4, z0: -19, z1: -11.5, entryZ: -11.5, land: 1.5, run: 4.5 },
];
const ST = { steps: 12 }; // 每跑升 2m，12 级，踏步高 0.167
function stairLocal(s: StairDef, x: number, z: number): { u: number; v: number } | null {
  if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) return null;
  return { u: s.entryZ - z, v: x - s.x0 }; // u 自入口向北 0..len
}
function flightH(s: StairDef, u: number, base: number, dir: 1 | -1): number[] {
  const w = dir === 1 ? u - s.land : s.land + s.run - u;
  const idx = Math.max(0, Math.min(ST.steps - 1, Math.floor((w / s.run) * ST.steps)));
  return [base + ((idx + 1) / ST.steps) * 2, base + (w / s.run) * 2];
}
export function schoolGroundCandidates(
  x: number, z: number, standables: Standable[], includeFurniture = true,
): number[] {
  const out: number[] = [];
  let handled = false;
  for (const s of STAIRS) {
    const loc = stairLocal(s, x, z);
    if (!loc) continue;
    handled = true;
    const { u, v } = loc;
    const w = s.x1 - s.x0;
    const mid = w / 2;
    if (u <= s.land) {
      for (let f = 0; f < FLOORS; f++) out.push(f * F); // 入口/到达平台叠合
    } else if (u >= s.land + s.run) {
      for (let f = 0; f < FLOORS - 1; f++) out.push(f * F + 2); // 折返平台
    } else if (v < mid - 0.35) {
      for (let f = 0; f < FLOORS - 1; f++) out.push(...flightH(s, u, f * F, 1));
    } else if (v > mid + 0.35) {
      for (let f = 0; f < FLOORS - 1; f++) out.push(...flightH(s, u, f * F + 2, -1));
    } else {
      out.push(0); // 井道坠落
    }
    break;
  }
  if (!handled) {
    const inCourtyard = x > -20 && x < 20 && z > -8 && z < 15;
    if (inCourtyard) out.push(0);
    else for (let f = 0; f < FLOORS; f++) out.push(f * F);
  }
  if (includeFurniture) {
    for (const s of standables) {
      const dx = x - s.cx, dz = z - s.cz;
      if (dx * dx + dz * dz > 16) continue;
      const lx = dx * s.cos - dz * s.sin;
      const lz = dx * s.sin + dz * s.cos;
      if (Math.abs(lx) <= s.hw + 0.12 && Math.abs(lz) <= s.hd + 0.12) out.push(s.topY);
    }
  }
  return out;
}

export function buildSchool(b: Builder): CastleData {
  const m = b.mats;
  const doors: { floor: number; x: number; z: number; nx: number; nz: number }[] = [];
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x36444e, roughness: 0.25, metalness: 0.15, transparent: true, opacity: 0.55,
    emissive: 0x2c3c50, emissiveIntensity: 0.35, side: THREE.DoubleSide,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3a332c, roughness: 0.86, metalness: 0.5, envMapIntensity: 0.55 }); // 生锈暗铁掉漆：窗框/扶手/踢脚线/防滑条
  // 红砖 PBR（程序化：砖缝/剥落/水渍/霉斑，参考图旧教学楼）
  const brickMat = (() => {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 512;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#4e4c4a'; ctx.fillRect(0, 0, 512, 512);
    const bh = 21, bw = 64;
    for (let row = 0; row * bh < 512; row++) {
      const off = row % 2 ? -bw / 2 : 0;
      for (let col = -1; col * bw < 512 + bw; col++) {
        const v = ((row * 37 + col * 17) % 23) / 23;
        const r = 86 + v * 24, g = 62 + v * 15, bl = 58 + v * 13; // 低饱和暗红砖压冷色调
        ctx.fillStyle = `rgb(${r | 0},${g | 0},${bl | 0})`;
        ctx.fillRect(off + col * bw + 2, row * bh + 2, bw - 4, bh - 4);
        if ((row * 13 + col * 7) % 11 === 0) { // 剥落露灰
          ctx.fillStyle = 'rgba(128,132,134,0.5)';
          ctx.fillRect(off + col * bw + 8, row * bh + 4, bw * 0.45, bh - 8);
        }
      }
    }
    for (let i = 0; i < 46; i++) { // 水渍霉斑
      const x = (i * 97) % 512, y = (i * 61) % 512;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, 26 + (i % 5) * 14);
      grad.addColorStop(0, i % 3 ? 'rgba(30,34,38,0.34)' : 'rgba(44,52,58,0.30)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x - 90, y - 90, 180, 180);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: tex, color: 0xb4bec6, roughness: 0.94, metalness: 0 });
  })();
  const brickRepeat = (rx: number, ry: number) => {
    const mat = brickMat.clone();
    mat.map = brickMat.map!.clone();
    mat.map.needsUpdate = true;
    mat.map.repeat.set(rx, ry);
    return mat;
  };
  const rustMat = new THREE.MeshStandardMaterial({ color: 0x5e3d2c, roughness: 0.85, metalness: 0.45 });
  const greenGlass = new THREE.MeshStandardMaterial({
    color: 0x0d2016, emissive: 0x14532e, emissiveIntensity: 0.16, roughness: 0.4, side: THREE.DoubleSide,
  });

  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number) => {
    const w = x1 - x0, d = z1 - z0;
    if (w < 0.05 || d < 0.05) return;
    const mats = [m.stone, m.stone,
      repeatMat(m.floor, Math.max(0.6, w / 2.6), Math.max(0.6, d / 2.6)),
      repeatMat(m.ceiling, Math.max(0.6, w / 2.8), Math.max(0.6, d / 2.8)),
      m.stone, m.stone];
    b.box(w, 0.4, d, mats, (x0 + x1) / 2, topY - 0.2, (z0 + z1) / 2);
  };
  const wallX = (z: number, x0: number, x1: number, f: number,
    gaps: [number, number][] = [], mat = m.plaster) => {
    b.wall('x', z, x0, x1, f * F, gaps.map(([c, w]) => [c - w / 2, c + w / 2] as [number, number]),
      mat, 0.36, { height: F, doorH: 2.5 });
    for (const [c] of gaps) doors.push({ floor: f, x: c, z, nx: 0, nz: 1 });
  };
  const wallZ = (x: number, z0: number, z1: number, f: number,
    gaps: [number, number][] = [], mat = m.plaster) => {
    b.wall('z', x, z0, z1, f * F, gaps.map(([c, w]) => [c - w / 2, c + w / 2] as [number, number]),
      mat, 0.36, { height: F, doorH: 2.5 });
    for (const [c] of gaps) doors.push({ floor: f, x, z: c, nx: 1, nz: 0 });
  };
  /** 窗户：窗框+积灰玻璃（部分破裂露黑洞），贴墙面 */
  const windowUnit = (x: number, y: number, z: number, ry: number, broken: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 0.09), darkMat);
    g.add(frame);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 1.52),
      broken ? new THREE.MeshBasicMaterial({ color: 0x05070c, side: THREE.DoubleSide }) : glassMat);
    glass.position.z = 0.055; g.add(glass);
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.52, 0.03), darkMat);
    barV.position.z = 0.07; g.add(barV);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.05, 0.03), darkMat);
    barH.position.z = 0.07; g.add(barH);
    b.group.add(g);
  };
  /** 走廊朝中庭低护栏 + 残损窗框柱 */
  const railing = (x0: number, z0: number, x1: number, z1: number, f: number) => {
    const y = f * F;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ry = Math.atan2(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.02, len), repeatMat(m.plaster, len / 3.2, 0.34)); // 走廊护栏水泥抹灰
    wall.position.set(cx, y + 0.51, cz); wall.rotation.y = ry;
    wall.castShadow = true; wall.receiveShadow = true;
    b.group.add(wall);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, len), darkMat);
    rail.position.set(cx, y + 1.06, cz); rail.rotation.y = ry;
    b.group.add(rail);
    // 残损窗框柱（仰视透视的竖线）
    const n = Math.floor(len / 3);
    for (let i = 0; i <= n; i++) {
      const t = n === 0 ? 0 : i / n;
      const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
      if ((i + f) % 4 === 3) continue; // 个别缺失
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.5, 0.14), darkMat);
      post.position.set(px, y + 2.3, pz);
      b.group.add(post);
    }
    const hw = Math.abs(x1 - x0) / 2 + 0.12, hd = Math.abs(z1 - z0) / 2 + 0.12;
    b.colliders.push({
      minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd,
      minY: y, maxY: y + 1.06, blocksSight: false, tag: 'rail',
    });
  };

  // ---------- 地面/中庭/升旗台/校门 ----------
  slab(-30, 30, -19, 19, 0);
  {
    // 升旗台 + 旗杆（出生点旁）
    const flagStone = repeatMat(m.stone, 1.4, 0.5); flagStone.color.setHex(0x363d3b); // 写实轮:出生第一眼不再是白方块
    b.box(4.4, 0.35, 3.2, flagStone, 0, 0.17, 3, { collide: true, shadow: true });
    b.box(3.4, 0.35, 2.4, flagStone, 0, 0.5, 3, { collide: true });
    b.registerStandable(0, 3, 1.7, 1.2, 0, 0.68);
    b.box(0.82, 0.92, 0.82, flagStone, 0, 1.08, 3, { collide: true, shadow: true }); // 石基座
    b.cyl(0.04, 0.065, 13.5, rustMat, 0, 8.4, 3, { seg: 8 }); // 生锈旗杆（无旗）
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), rustMat);
    finial.position.set(0, 15.2, 3);
    b.group.add(finial);
    // 中庭开裂混凝土地面 + 水洼反光 + 杂草
    {
      const cv = document.createElement('canvas');
      cv.width = 512; cv.height = 512;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#4c4c4a'; ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = `rgba(${30 + (i % 40)},${30 + (i % 36)},${28 + (i % 30)},0.25)`;
        ctx.fillRect((i * 73) % 512, (i * 131) % 512, 3, 3);
      }
      ctx.strokeStyle = 'rgba(18,18,18,0.75)'; ctx.lineWidth = 2;
      for (let i = 0; i < 22; i++) { // 裂缝
        ctx.beginPath();
        let x = (i * 89) % 512, y2 = (i * 57) % 512;
        ctx.moveTo(x, y2);
        for (let j = 0; j < 6; j++) { x += ((i + j * 13) % 41) - 20; y2 += ((i * 3 + j * 17) % 41) - 8; ctx.lineTo(x, y2); }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(20,20,20,0.55)'; ctx.lineWidth = 5;
      ctx.strokeRect(0, 0, 512, 512);
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(7, 4);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 23),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(0, 0.015, 3.5);
      ground.receiveShadow = true;
      b.group.add(ground);
      const puddleMat = new THREE.MeshStandardMaterial({
        color: 0x2c3844, roughness: 0.08, metalness: 0.55, transparent: true, opacity: 0.82,
      });
      // 出生点 (-2.6,7.6) 朝北第一眼：前景中轴与拱廊前各一洼，承接立面/窗光反光
      for (const [px, pz, pr] of [[-9, 8, 2.6], [8.5, 10, 2.1], [-5, -3, 1.7], [12, 1, 1.5], [3, 12.5, 1.8], [-2.1, 0.4, 2.5], [4.6, -4.6, 1.9]] as const) {
        const puddle = new THREE.Mesh(new THREE.CircleGeometry(pr, 20), puddleMat);
        puddle.rotation.x = -Math.PI / 2;
        puddle.position.set(px, 0.03, pz);
        puddle.scale.y = 0.55;
        b.group.add(puddle);
      }
      // 杂草:带透明通道的草叶贴图(旧版实心绿面片像一排绿色小方块,Ma真机截图)
      const weedCv = document.createElement('canvas');
      weedCv.width = 128; weedCv.height = 128;
      const wctx = weedCv.getContext('2d')!;
      wctx.clearRect(0, 0, 128, 128);
      for (let i = 0; i < 46; i++) {
        const bx = 8 + ((i * 37) % 112);
        const lean = ((i * 53) % 41) - 20;
        const bh = 62 + ((i * 29) % 58);
        const shade = 22 + ((i * 17) % 18);
        wctx.strokeStyle = `rgb(${shade},${shade + 10},${shade - 4})`;
        wctx.lineWidth = 2.4;
        wctx.beginPath();
        wctx.moveTo(bx, 128);
        wctx.quadraticCurveTo(bx + lean * 0.4, 128 - bh * 0.6, bx + lean, 128 - bh);
        wctx.stroke();
      }
      const weedTex = new THREE.CanvasTexture(weedCv);
      weedTex.colorSpace = THREE.SRGBColorSpace;
      const weedMat = new THREE.MeshStandardMaterial({
        map: weedTex, alphaTest: 0.35, roughness: 1, side: THREE.DoubleSide,
      });
      for (let i = 0; i < 70; i++) {
        // 只长在院子边角/墙根/裂缝带,中央空地不散布
        const edge = i % 3;
        const wx = edge === 0 ? -19 + ((i * 47) % 380) / 10
          : (i % 2 ? -1 : 1) * (15.5 + ((i * 31) % 35) / 10);
        const wz = edge === 0 ? (i % 2 ? -6.6 : 13.8) + ((i * 13) % 10) / 10
          : -7 + ((i * 83) % 210) / 10;
        if (Math.abs(wx) < 3 && Math.abs(wz - 3) < 2.4) continue;
        const h = 0.24 + (i % 5) * 0.06;
        for (const ry of [i * 0.7, i * 0.7 + Math.PI / 2]) {
          const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.55, h), weedMat);
          blade.position.set(wx, h / 2, wz);
          blade.rotation.y = ry;
          b.group.add(blade);
        }
      }
    }
    // 南校门铁闸 + 门柱 + 校名牌
    for (const sx of [-1, 1]) {
      b.box(0.8, 3.6, 0.8, m.stone, sx * 3.1, 1.8, 15, { collide: true, shadow: true });
      b.box(1.05, 0.3, 1.05, m.stone, sx * 3.1, 3.72, 15);
    }
    b.box(7, 0.5, 0.4, m.stone, 0, 3.55, 15);
  }
  const gateChains = new THREE.Group();
  {
    for (let i = 0; i < 11; i++) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.1, 6), darkMat);
      bar.position.set(-2.5 + i * 0.5, 1.55, 15);
      gateChains.add(bar);
    }
    for (const y of [0.5, 1.6, 2.7]) {
      const railBar = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.09, 0.09), darkMat);
      railBar.position.set(0, y, 15);
      gateChains.add(railBar);
    }
    const lock = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.16),
      new THREE.MeshStandardMaterial({ color: 0x8a743c, metalness: 0.8, roughness: 0.45 }));
    lock.position.set(0, 1.45, 14.88);
    gateChains.add(lock);
    b.group.add(gateChains);
    b.invisibleCollider(-2.7, 2.7, 14.8, 15.2, 0, 3.2, 'gate');
  }

  // ---------- 楼体结构（逐层） ----------
  for (let f = 0; f < FLOORS; f++) {
    const y = f * F;
    // 楼板（2F 起）：北主楼+东西翼，中庭通天；楼梯井开口
    if (f > 0) {
      slab(-30, -4, -19, -8, y); slab(4, 30, -19, -8, y);
      slab(-4, 4, -12.6, -8, y); // 中央梯入口平台上方走廊衔接
      slab(-30, -20, -8, 9, y); slab(20, 30, -8, 9, y);
      slab(-23, -20, 9, 15, y); slab(20, 23, 9, 15, y); // 翼走廊南段
      slab(-30, -23, 13.6, 15, y); slab(23, 30, 13.6, 15, y); // 翼梯入口平台
    }
    // 外墙
    wallX(-19, -30, 30, f, [], brickRepeat(15, 1));
    wallZ(-30, -19, 15, f, [], brickRepeat(8.5, 1));
    wallZ(30, -19, 15, f, [], brickRepeat(8.5, 1));
    if (f === 0) wallX(15, -30, 30, f, [[0, 5.4], [-21.5, 1.7], [21.5, 1.7]], brickRepeat(15, 1)); // 南墙校门洞+通往操场侧门洞
    else wallX(15, -30, -20, f, [], brickRepeat(2.5, 1)), wallX(15, 20, 30, f, [], brickRepeat(2.5, 1));
    // 外墙内侧水泥衬面：外立面红砖保留，室内面全旧化水泥（避开窗洞分段贴）
    {
      const lin = (w: number, h: number, d: number, x: number, yy: number, z: number) =>
        b.box(w, h, d, repeatMat(m.plaster, Math.max(0.6, Math.max(w, d) / 3.2), h / 3), x, yy, z);
      // 北墙内侧（窗 x=-27..27 步6，窗洞 y+1.35..3.05）
      lin(60, 1.35, 0.05, 0, y + 0.675, -18.79);
      lin(60, F - 3.05, 0.05, 0, y + (3.05 + F) / 2, -18.79);
      for (let x = -30; x < 30; x += 6) lin(4.3, 1.7, 0.05, x + 2.15 + (x === -30 ? 0.85 : 0), y + 2.2, -18.79);
      // 翼外墙内侧（窗 z=-5..11.5 步5.5）
      for (const sx of [-1, 1]) {
        lin(0.05, 1.35, 34, sx * 29.79, y + 0.675, -2);
        lin(0.05, F - 3.05, 34, sx * 29.79, y + (3.05 + F) / 2, -2);
        for (let z = -19; z < 15; z += 5.5) lin(0.05, 1.7, 3.8, sx * 29.79, y + 2.2, z + 1.9);
      }
      // 翼南端墙内侧
      lin(10, F, 0.05, -25, y + F / 2, 14.79);
      lin(10, F, 0.05, 25, y + F / 2, 14.79);
    }
    // 北教室南墙（门洞）+ 教室隔墙
    const northDoors = ROOMS.filter((r) => r.floor === f && r.z1 === -11.5)
      .map((r) => [r.door.x, 1.5] as [number, number]);
    wallX(-11.5, -30, -4, f, northDoors.filter(([c]) => c < -4));
    wallX(-11.5, 4, 30, f, northDoors.filter(([c]) => c > 4));
    wallX(-11.5, -4, 4, f, [[0, 1.8]]); // 中央楼梯门
    for (const wx of [-16, 16]) wallZ(wx, -19, -11.5, f);
    wallZ(-4, -19, -11.5, f); wallZ(4, -19, -11.5, f);
    // 翼教室东/西墙（门洞）+ 隔墙
    wallZ(-23, -8, 9, f, [[-3, 1.5], [5.5, 1.5]]);
    wallZ(23, -8, 9, f, [[-3, 1.5], [5.5, 1.5]]);
    wallX(2, -30, -23, f); wallX(2, 23, 30, f);
    wallX(9, -30, -23, f); wallX(9, 23, 30, f); // 翼梯北墙
    wallZ(-23, 9, 15, f, [[14.3, 1.4]]); // 西梯入口（平台侧）
    wallZ(23, 9, 15, f, [[14.3, 1.4]]); // 东梯入口
    // 中庭西/东翼立面：不砌整面实墙（曾用 plaster 实墙把窗格/墙垛全埋住，
    // 中庭看过去是整片黄绿污渍墙）。与北楼一致：1F 拱廊开敞，
    // 2F 起红砖窗间墙垛+大窗格+低护栏（见下方 facade 段）。
    wallX(-8, -30, -23, f); wallX(-8, 23, 30, f); // 翼教室北墙
    // 厕所（北走廊两端）：隔墙+门洞
    wallZ(-26, -11.5, -8, f, [[-9.75, 1.5]]);
    wallZ(26, -11.5, -8, f, [[-9.75, 1.5]]);
    // 走廊护栏（2F 起朝中庭）
    if (f > 0) {
      railing(-20, -8, 20, -8, f);
      railing(-20, -8, -20, 15, f);
      railing(20, -8, 20, 15, f);
      // 红砖立面：窗间墙垛+横梁，大窗洞多破损黑洞、少数诡异绿光（参考图）
      b.box(40, 0.45, 0.34, brickRepeat(10, 0.3), 0, y + 3.55, -8);
      b.box(0.34, 0.45, 23, brickRepeat(6, 0.3), -20, y + 3.55, 3.5);
      b.box(0.34, 0.45, 23, brickRepeat(6, 0.3), 20, y + 3.55, 3.5);
      const facadeWin = (x: number, z: number, ry: number, seedv: number) => {
        const g = new THREE.Group();
        g.position.set(x, y + 2.25, z); g.rotation.y = ry;
        const isGreen = seedv % 17 === 5;
        const broken = seedv % 3 !== 1;
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.1),
          isGreen ? greenGlass
            : broken ? new THREE.MeshBasicMaterial({ color: 0x04060a, side: THREE.DoubleSide }) : glassMat);
        g.add(glass);
        for (const bx of [-0.58, 0, 0.58]) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 0.05), darkMat);
          bar.position.set(bx, 0, 0.04); g.add(bar);
        }
        const barH = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.06, 0.05), darkMat);
        barH.position.z = 0.04; g.add(barH);
        b.group.add(g);
        // 窗户封死（Ma：窗户不可以跳出去）：整窗碰撞，跳+前推也出不去。
        // 护栏翻越只对 rail 标签生效，window 标签不释放。
        if (ry === 0) b.invisibleCollider(x - 1.2, x + 1.2, z - 0.18, z + 0.18, y + 0.85, y + 3.6, 'window');
        else b.invisibleCollider(x - 0.18, x + 0.18, z - 1.2, z + 1.2, y + 0.85, y + 3.6, 'window');
      };
      for (let i = 0; i < 8; i++) {
        const wx = -17.5 + i * 5;
        facadeWin(wx, -8, 0, i * 3 + f * 7);
        if (i < 7) {
          b.box(2.7, 2.55, 0.34, brickRepeat(0.8, 0.8), wx + 2.5, y + 2.28, -8, { collide: true, tag: 'wall' });
          // 走廊内侧水泥抹灰衬面（破损露砖只在中庭面，室内全水泥）
          b.box(2.7, 2.55, 0.05, repeatMat(m.plaster, 0.9, 0.85), wx + 2.5, y + 2.28, -8.2);
        }
      }
      b.box(40, 0.45, 0.05, repeatMat(m.plaster, 12, 0.2), 0, y + 3.55, -8.2); // 横梁内侧衬面
      b.box(1.4, 2.55, 0.34, brickRepeat(0.5, 0.8), -19.3, y + 2.28, -8, { collide: true, tag: 'wall' });
      b.box(1.4, 2.55, 0.05, repeatMat(m.plaster, 0.5, 0.85), -19.3, y + 2.28, -8.2);
      b.box(1.4, 2.55, 0.34, brickRepeat(0.5, 0.8), 19.3, y + 2.28, -8, { collide: true, tag: 'wall' });
      b.box(1.4, 2.55, 0.05, repeatMat(m.plaster, 0.5, 0.85), 19.3, y + 2.28, -8.2);
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const wz = -4.5 + i * 5.5;
          facadeWin(sx * 20, wz, sx < 0 ? Math.PI / 2 : -Math.PI / 2, i * 5 + f * 11 + (sx > 0 ? 2 : 0));
          if (i < 3) {
            b.box(0.34, 2.55, 3.2, brickRepeat(0.9, 0.8), sx * 20, y + 2.28, wz + 2.75, { collide: true, tag: 'wall' });
            b.box(0.05, 2.55, 3.2, repeatMat(m.plaster, 1.0, 0.85), sx * 20.2, y + 2.28, wz + 2.75);
          }
        }
        // 翼立面两端收口墙垛（北转角/南端头，避免窗格阵列外露大豁口）
        b.box(0.34, 2.55, 2.4, brickRepeat(0.7, 0.8), sx * 20, y + 2.28, -6.8, { collide: true, tag: 'wall' });
        b.box(0.34, 2.55, 1.9, brickRepeat(0.55, 0.8), sx * 20, y + 2.28, 14.05, { collide: true, tag: 'wall' });
      }
    } else {
      // 1F 走廊朝中庭柱廊（开敞）
      for (let x = -18; x <= 18; x += 6) {
        b.box(0.4, F, 0.4, m.stone, x, y + F / 2, -8, { collide: true });
      }
      for (let z = -2; z <= 13; z += 5) {
        b.box(0.4, F, 0.4, m.stone, -20, y + F / 2, z, { collide: true });
        b.box(0.4, F, 0.4, m.stone, 20, y + F / 2, z, { collide: true });
      }
    }
    // 外窗（北墙+翼外墙，部分破裂）
    for (let i = 0; i < 10; i++) {
      const x = -27 + i * 6;
      windowUnit(x, y + 2.2, -18.78, 0, (i + f) % 4 === 2);
    }
    for (let i = 0; i < 4; i++) {
      const z = -5 + i * 5.5;
      windowUnit(-29.78, y + 2.2, z, Math.PI / 2, (i + f) % 3 === 1);
      windowUnit(29.78, y + 2.2, z, -Math.PI / 2, (i + f) % 4 === 0);
    }
    // 走廊残灯
    for (const x of [-24, -12, 0, 12, 24]) b.tubeCeiling(x, y + 3.55, -9.75, 0);
    for (const z of [-4, 4, 12]) {
      b.tubeCeiling(-21.5, y + 3.55, z, Math.PI / 2);
      b.tubeCeiling(21.5, y + 3.55, z, Math.PI / 2);
    }
    // 公告栏/奖状墙（北走廊墙面，褪色）
    for (const x of [-6.5, 6.5]) { // 门洞在 ±12.5/±20.5，公告板放门间墙面不挡门（Ma 12-24）
      const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x3e454b, roughness: 1 }));
      board.position.set(x, y + 1.9, -11.28);
      b.group.add(board);
      for (let i = 0; i < 4; i++) {
        const cert = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.4),
          new THREE.MeshStandardMaterial({ color: i % 2 ? 0x8b9296 : 0x767e83, roughness: 1 }));
        cert.position.set(x - 1.1 + i * 0.72, y + 1.9 + (i % 2) * 0.3 - 0.15, -11.22);
        cert.rotation.z = (i - 1.5) * 0.06;
        b.group.add(cert);
      }
    }
  }
  // ---------- 1F 拱形门廊 + 台阶 + 两侧锈铁消防梯 + 藤蔓（参考图） ----------
  {
    const archMat = new THREE.MeshStandardMaterial({ color: 0x767e84, roughness: 0.95 });
    const arch = (x: number, z: number, ry: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z); g.rotation.y = ry;
      const torus = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.17, 8, 18, Math.PI), archMat);
      torus.position.y = 2.45;
      g.add(torus);
      for (const sx of [-1, 1]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.45, 0.42), brickRepeat(0.4, 0.7));
        pier.position.set(sx * 1.45, 1.22, 0);
        pier.castShadow = true;
        g.add(pier);
      }
      b.group.add(g);
    };
    for (const x of [-15, -9, -3, 3, 9, 15]) arch(x, -8, 0);
    for (const z of [-2, 3, 8, 13]) { arch(-20, z, Math.PI / 2); arch(20, z, Math.PI / 2); }
    // 中央入口台阶
    for (let i = 0; i < 3; i++) {
      b.box(7 - i * 0.8, 0.16, 0.55, m.stone, 0, 0.08 + i * 0.16, -6.9 + i * 0.5, { collide: false });
    }
    // 消防梯：翼楼中庭立面锈铁平台+斜梯（装饰，2-5F）
    for (const sx of [-1, 1]) {
      for (let f = 1; f < FLOORS; f++) {
        const y = f * F;
        const px = sx * 19.15;
        const plat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 7), rustMat);
        plat.position.set(px, y + 0.1, 6);
        b.group.add(plat);
        for (let i = 0; i < 8; i++) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 5), rustMat);
          bar.position.set(px - sx * 0.72, y + 0.6, 2.8 + i * 0.92);
          b.group.add(bar);
        }
        const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 7), rustMat);
        railTop.position.set(px - sx * 0.72, y + 1.1, 6);
        b.group.add(railTop);
        if (f < FLOORS - 1) {
          const stair = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.07, 5.6), rustMat);
          stair.position.set(px, y + F / 2 + 0.1, 6);
          stair.rotation.x = Math.atan2(F, 4.6) * (f % 2 ? 1 : -1);
          b.group.add(stair);
        }
      }
    }
    // 藤蔓（立面转角垂落）
    const vineMat = new THREE.MeshStandardMaterial({ color: 0x232d1e, roughness: 1 });
    for (const [vx, vz] of [[-19.6, -7.7], [19.6, -7.7], [-19.7, 12], [19.7, 12], [-6, -7.75], [11, -7.75]] as const) {
      for (let i = 0; i < 5; i++) {
        const len = 3 + ((i * 7) % 9);
        const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, len, 5), vineMat);
        vine.position.set(vx + (i - 2) * 0.22, 14 - len / 2, vz);
        b.group.add(vine);
        // 叶簇：小而扁的暗色团块（旧版 0.42 球拉长成实心绿蛋，Ma 截图）
        for (let k = 0; k < 3; k++) {
          const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.15 + ((i + k) % 3) * 0.045, 6, 5), vineMat);
          leaf.position.set(vx + (i - 2) * 0.3 + (k - 1) * 0.17, 13.4 - i * 1.7 + (k % 2) * 0.22, vz + (k - 1) * 0.08);
          leaf.scale.set(1.25, 0.62, 0.8);
          b.group.add(leaf);
        }
      }
    }
  }
  // 屋顶 + 护栏
  slab(-30, 30, -19, -8, FLOORS * F);
  slab(-30, -20, -8, 15, FLOORS * F);
  slab(20, 30, -8, 15, FLOORS * F);
  {
    const ry = FLOORS * F;
    const parapet = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.2, len), m.stone);
      mesh.position.set((x0 + x1) / 2, ry + 0.6, (z0 + z1) / 2);
      mesh.rotation.y = Math.atan2(x1 - x0, z1 - z0);
      b.group.add(mesh);
    };
    parapet(-30, -19, 30, -19); parapet(-30, -19, -30, 15); parapet(30, -19, 30, 15);
    parapet(-20, -8, 20, -8); parapet(-20, -8, -20, 15); parapet(20, -8, 20, 15);
    parapet(-30, 15, -20, 15); parapet(20, 15, 30, 15);
  }

  // ---------- 楼梯（双跑折返，实体台阶+栏杆） ----------
  // 踏步/平台/斜底板全水泥（与室内主体同一套 concrete PBR，冷灰放大重复防木纹感），扶手生锈铁
  const stairConc = repeatMat(m.plaster, 1.3, 0.65);
  stairConc.color.setHex(0x495353); // 斜底板/梯身做旧压暗，手电下不整片亮白（同医院斜板）
  stairConc.roughness = 0.96;
  const stairConcTop = repeatMat(m.floor, 1.1, 0.55);
  stairConcTop.color.setHex(0x5d6868);
  stairConcTop.roughness = 0.92;
  const stairIron = m.iron;
  for (const s of STAIRS) {
    const w = s.x1 - s.x0;
    const mid = s.x0 + w / 2;
    for (let f = 0; f < FLOORS - 1; f++) {
      const y = f * F;
      // 台阶材质按实际尺寸重复，避免整张纹理拉伸成糊墙（Ma 录屏问题）
      const stepMats = (_h: number) => [
        stairConc, stairConc, stairConcTop, stairConc, stairConc, stairConc,
      ];
      for (let i = 0; i < ST.steps; i++) {
        const u = s.land + ((i + 0.5) / ST.steps) * s.run;
        const z = s.entryZ - u;
        const hA = ((i + 1) / ST.steps) * 2;
        b.box(w / 2 - 0.7, 0.22, s.run / ST.steps + 0.04, stepMats(0.22),
          s.x0 + w / 4, y + hA - 0.11, z, { tag: 'stairbody' }); // 薄踏步板，不再实心巨块挡镜头
        const hB = 2 + ((i + 1) / ST.steps) * 2;
        const zB = s.entryZ - (s.land + s.run - ((i + 0.5) / ST.steps) * s.run);
        b.box(w / 2 - 0.7, 0.22, s.run / ST.steps + 0.04, stepMats(0.22),
          s.x1 - w / 4, y + hB - 0.11, zB, { tag: 'stairbody' });
        // 踏步防滑条（每级前缘深色细条，台阶轮廓清晰）
        b.box(w / 2 - 0.74, 0.025, 0.07, stairIron,
          s.x0 + w / 4, y + hA + 0.012, z + s.run / ST.steps / 2 - 0.05, { tag: 'stairbody' });
        b.box(w / 2 - 0.74, 0.025, 0.07, stairIron,
          s.x1 - w / 4, y + hB + 0.012, zB - s.run / ST.steps / 2 + 0.05, { tag: 'stairbody' });
      }
      // 斜底板（踏步下方薄板，净高充足不挡镜头）
      for (const [sx, sy, rot] of [[s.x0 + w / 4, y + 1 - 0.16, Math.atan2(2, s.run)], [s.x1 - w / 4, y + 3 - 0.16, -Math.atan2(2, s.run)]] as const) {
        const sof = new THREE.Mesh(new THREE.BoxGeometry(w / 2 - 1.1, 0.08, Math.hypot(s.run, 2)), stairConc);
        sof.position.set(sx, sy, s.entryZ - s.land - s.run / 2);
        sof.rotation.x = rot;
        b.group.add(sof);
      }
      // 折返平台（+下方支撑梁，不悬空）
      const pz = s.entryZ - s.land - s.run - s.land / 2;
      b.box(w - 0.6, 0.3, s.land + 0.1, [stairConc, stairConc, stairConcTop, stairConc, stairConc, stairConc], mid, y + 1.85, pz, { tag: 'stairbody' });
      // 井道扶手：两跑各一根细斜杆贴合踏步坡度 + 竖杆
      // （旧版是一块 0.95m 高的实心斜板横在井道中央，镜头直接钻进去——Ma 录屏）
      const slope = Math.atan2(2, s.run);
      const railLen = Math.hypot(s.run, 2) + 0.3;
      const zMid = s.entryZ - s.land - s.run / 2;
      for (const [rx, ry2, rot] of [
        [mid - 0.38, y + 1 + 0.92, slope], // A跑：向北升
        [mid + 0.38, y + 3 + 0.92, -slope], // B跑：向南升
      ] as const) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, railLen), stairIron);
        bar.position.set(rx, ry2, zMid);
        bar.rotation.x = rot;
        bar.castShadow = true;
        b.group.add(bar);
        for (let i = 0; i <= 4; i++) {
          const t = i / 4;
          const pz2 = s.entryZ - s.land - t * s.run;
          const stepY = rot > 0 ? y + t * 2 : y + 2 + (1 - t) * 2;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.92, 0.05), stairIron);
          post.position.set(rx, stepY + 0.46, pz2);
          b.group.add(post);
        }
      }
      // 折返平台井道侧横杆
      const landBar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.07, 0.07), stairIron);
      landBar.position.set(mid, y + 2 + 0.92, pz + s.land / 2 - 0.06);
      b.group.add(landBar);
    }
    // 梯井侧墙碰撞（防穿墙坠落到房间；翼梯入口侧 x=∓23 有门不封）
    if (s.x0 < -10) b.invisibleCollider(s.x0, s.x0 + 0.25, s.z0, s.z1, 0, FLOORS * F, 'stairwall');
    if (s.x1 > 10) b.invisibleCollider(s.x1 - 0.25, s.x1, s.z0, s.z1, 0, FLOORS * F, 'stairwall');
    if (s.x0 >= -10 && s.x1 <= 10) {
      b.invisibleCollider(s.x0, s.x0 + 0.25, s.z0, s.z1, 0, FLOORS * F, 'stairwall');
      b.invisibleCollider(s.x1 - 0.25, s.x1, s.z0, s.z1, 0, FLOORS * F, 'stairwall');
    }
  }

  // ---------- 陈设 ----------
  const wardrobes: Wardrobe[] = [];
  const keySpots: KeySpot[] = [];
  // 教室座位登记（Ma 12-28:每一个教室都要坐满学生）：classroom/oldclass
  // 每张课桌登记一个座位，furnish 全部房间后统一实例化生成学生。
  const studentSeats: {
    code: string; name: string; x: number; y: number; z: number;
    ry: number; pull: number;
  }[] = [];
  const notes: NoteItem[] = [];
  let wid = 0;
  // 写实轮（扫描件，Poly Haven CC0）：原生尺寸实测——课桌 0.71×0.88×0.55、
  // 椅 0.57×1.01×0.68、办公桌 2.0×0.79×0.95、货架 10.97×21.4×5.02（等比缩到
  // 2.05m 高时宽 1.05）、墙钟 Ø0.32、灭火器 0.28×0.66×0.37、纸箱
  // 0.39×0.34×0.52、垃圾桶 Ø0.61×0.98。targetH 按真实家具高归一，
  // 全部落在原程序道具碰撞范围内；倒伏件扫描层无法倾斜，保留程序模型。
  const desk = (x: number, y: number, z: number, ry: number, toppled = false) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    if (toppled) { g.rotation.z = Math.PI / 2.15; g.position.y = y + 0.34; }
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.05, 0.48), m.darkWood);
    top.position.y = 0.74; top.castShadow = true; g.add(top);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.62, 0.4), m.darkWood);
    body.position.y = 0.4; g.add(body);
    if (!toppled) {
      b.replaceable(g);
      b.scanned('SchoolDesk_01', x, y, z, { ry, targetH: 0.75, darken: 0.8 });
    }
    b.group.add(g);
    if (!toppled) {
      const hw = Math.abs(Math.cos(ry)) * 0.34 + Math.abs(Math.sin(ry)) * 0.24;
      const hd = Math.abs(Math.sin(ry)) * 0.34 + Math.abs(Math.cos(ry)) * 0.24;
      b.colliders.push({
        minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
        minY: y, maxY: y + 0.77, blocksSight: false,
      });
      b.registerStandable(x, z, 0.34, 0.24, ry, y + 0.77);
    }
  };
  const chair = (x: number, y: number, z: number, ry: number, toppled = false) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    if (toppled) { g.rotation.x = -Math.PI / 2.2; g.position.y = y + 0.24; }
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.42), m.darkWood);
    seat.position.y = 0.45; g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.05), m.darkWood);
    back.position.set(0, 0.72, -0.2); g.add(back);
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.44, 0.38), darkMat);
    legs.position.y = 0.22; legs.scale.set(0.9, 1, 0.9); g.add(legs);
    if (!toppled) {
      b.replaceable(g);
      // 椅高 0.82（靠背顶），缩放后宽 0.46、深 0.55，塞在课桌南侧不越碰撞
      b.scanned('SchoolChair_01', x, y, z, { ry, targetH: 0.82, darken: 0.78 });
    }
    b.group.add(g);
  };
  /** 扫描小件快捷登记（无程序对应物，纯增密度；只贴墙/墙角，不挡动线） */
  const scanProp = (model: string, x: number, y: number, z: number,
    ry: number, targetH: number, darken = 0.8) =>
    b.scanned(model, x, y, z, { ry, targetH, darken });
  const wallClock = (x: number, y: number, z: number, ry: number) =>
    b.scanned('wall_clock', x, y, z, { ry, targetH: 0.36, darken: 0.85, centerY: true });
  /** 纸箱堆：1-2 只叠放微转（17k 面/只，只在储藏/墙角稀疏放） */
  const boxStack = (x: number, y: number, z: number, ry: number, two = true) => {
    scanProp('cardboard_box_01', x, y, z, ry, 0.42, 0.82);
    if (two) scanProp('cardboard_box_01', x + 0.05, y + 0.42, z - 0.03, ry + 0.5, 0.38, 0.78);
  };
  /** 金属办公桌（教师/办公室）：自带碰撞+可站顶面，程序底座 replaceable */
  const officeDesk = (x: number, y: number, z: number, ry: number) => {
    const base = b.box(1.95, 0.74, 0.92, darkMat, x, y + 0.37, z,
      { collide: true, shadow: true, ry });
    b.replaceable(base);
    b.registerStandable(x, z, 0.97, 0.46, ry, y + 0.76);
    b.scanned('metal_office_desk', x, y, z, { ry, targetH: 0.76, darken: 0.8 });
  };
  const blackboard = (x: number, y: number, z: number, ry: number, w = 4.2) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    const board = new THREE.Mesh(new THREE.BoxGeometry(w, 1.35, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x1a2a20, roughness: 0.97, metalness: 0 }));
    board.position.y = 1.75; g.add(board);
    // 粉笔残字（横线+公式痕）
    const chalk = new THREE.MeshBasicMaterial({ color: 0xb9c2b4, transparent: true, opacity: 0.5 });
    for (let i = 0; i < 7; i++) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.7 + ((i * 37) % 10) / 6, 0.035), chalk);
      line.position.set(-w / 2 + 0.8 + ((i * 53) % 20) / 8, 2.2 - i * 0.16, 0.045);
      g.add(line);
    }
    b.group.add(g);
  };
  const ceilingFan = (x: number, y: number, z: number, tilt: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.z = tilt;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6), darkMat);
    rod.position.y = -0.27; g.add(rod);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.02, 0.24), darkMat);
      blade.position.set(Math.cos(i * 2.09) * 0.68, -0.56, Math.sin(i * 2.09) * 0.68);
      blade.rotation.y = -i * 2.09;
      g.add(blade);
    }
    b.group.add(g);
  };
  const shelf = (x: number, y: number, z: number, ry: number, jars = false) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.1, 0.42), m.darkWood);
    frame.position.y = 1.05; frame.castShadow = true; g.add(frame);
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < 6; i++) {
        const item = jars
          ? new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.24, 8),
            new THREE.MeshStandardMaterial({ color: [0x6a7a5a, 0x7a6a4a, 0x5a6a7a][(r + i) % 3], roughness: 0.4 }))
          : new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.26),
            new THREE.MeshStandardMaterial({ color: [0x5a3a3a, 0x3a4a5a, 0x4a5a3a, 0x6a5a3a][(r + i) % 4], roughness: 1 }));
        item.position.set(-0.78 + i * 0.31, 0.42 + r * 0.5, 0.24);
        g.add(item);
      }
    }
    b.replaceable(g);
    // 钢架货架等比缩到 2.05m 高时宽仅 1.05m，两只并排正好填满原 1.9m 碰撞宽
    for (const off of [-0.5, 0.5]) {
      b.scanned('steel_frame_shelves_01',
        x + Math.cos(ry) * off, y, z - Math.sin(ry) * off,
        { ry, targetH: 2.05, darken: 0.76 });
    }
    b.group.add(g);
    const hw = Math.abs(Math.cos(ry)) * 0.95 + Math.abs(Math.sin(ry)) * 0.21;
    const hd = Math.abs(Math.sin(ry)) * 0.95 + Math.abs(Math.cos(ry)) * 0.21;
    b.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 2.1, blocksSight: true,
    });
  };
  /** 躲藏点：讲台下/拉帘（双扇帘门，沿用柜子躲藏机制） */
  const hideCurtain = (x: number, y: number, z: number, facing: THREE.Vector3, label: string) => {
    const ry = Math.atan2(facing.x, facing.z);
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.15, 0.75), m.darkWood);
    shell.position.set(0, 0.57, -0.1); shell.castShadow = true; g.add(shell);
    const topSlab = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.07, 0.9), m.darkWood);
    topSlab.position.set(0, 1.18, -0.05); g.add(topSlab);
    const mkDoor = (side: 1 | -1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.68, 0, 0.3);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.05, 0.05),
        new THREE.MeshStandardMaterial({ color: 0x5a6a62, roughness: 1 }));
      leaf.position.set(-side * 0.33, 0.55, 0);
      pivot.add(leaf);
      g.add(pivot);
      return pivot;
    };
    const doorL = mkDoor(-1), doorR = mkDoor(1);
    b.group.add(g);
    const front = new THREE.Vector3(x + facing.x * 1.05, y, z + facing.z * 1.05);
    const hw = Math.abs(Math.cos(ry)) * 0.78 + Math.abs(Math.sin(ry)) * 0.45;
    const hd = Math.abs(Math.sin(ry)) * 0.78 + Math.abs(Math.cos(ry)) * 0.45;
    const collider = {
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      minY: y, maxY: y + 1.22, blocksSight: false,
    };
    b.colliders.push(collider);
    b.registerStandable(x, z, 0.78, 0.45, ry, y + 1.22);
    void label; void collider;
    const wd: Wardrobe = {
      id: wid++, pos: new THREE.Vector3(x, y, z), front, facing: facing.clone(),
      floor: Math.round(y / F), doorL, doorR,
      keySpot: new THREE.Vector3(x, y + 0.6, z),
    };
    wardrobes.push(wd);
    return wd;
  };

  const furnish = (r: RoomDef) => {
    const y = r.floor * F;
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const north = r.z1 === -11.5;
    const seed = (r.floor * 31 + r.code.charCodeAt(2)) % 7;
    b.stainDecal(cx, y + 0.02, cz, Math.min(w, d) * 0.7);
    b.cobweb(r.x0 + 0.7, y + 3.3, r.z0 + 0.7, 0.9);
    ceilingFan(cx, y + 3.6, cz, seed === 3 ? 0.14 : 0.02);
    // 课桌椅成排：确定性微错位/椅子拉出量不一/个别歪斜（参考现实教室照片：
    // 密排+轻微不齐），门前 1.9m 净空与原碰撞不变。frontGap=讲台前留白。
    const desksGrid = (cols: number, rows: number, ry: number, toppleEvery = 0,
      frontGap = 0, jitter = true) => {
      const hsh = (i: number, j: number, k: number) => {
        const v = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7 + k * 19.3) * 43758.5453;
        return v - Math.floor(v);
      };
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const px = frontGap > 0
          ? r.x0 + 0.95 + ((w - 1.9) * (i + 0.5)) / cols
          : r.x0 + (w * (i + 0.5)) / cols;
        const pz = frontGap > 0
          ? r.z0 + frontGap + ((d - frontGap - 0.85) * (j + 0.5)) / rows
          : r.z0 + (d * (j + 0.5)) / rows;
        if (Math.hypot(px - r.door.x, pz - r.door.z) < 1.9) continue;
        // 教室坐满学生:课桌椅不倒伏、椅子只轻微错位,每桌登记一座位
        const isClass = r.type === 'classroom' || r.type === 'oldclass';
        const top = !isClass && toppleEvery > 0 && (i * rows + j + seed) % toppleEvery === 4;
        const jx = jitter ? (hsh(i, j, 1) - 0.5) * 0.1 : 0;
        const jz = jitter ? (hsh(i, j, 2) - 0.5) * 0.08 : 0;
        const dry = jitter ? (hsh(i, j, 3) - 0.5) * 0.07
          + (!isClass && hsh(i, j, 4) > 0.93 ? 0.3 : 0) : 0;
        desk(px + jx, y, pz + jz, ry + dry, top);
        if (!top) {
          const pull = isClass ? 0.52 + hsh(i, j, 5) * 0.1
            : jitter ? 0.5 + hsh(i, j, 5) * 0.18 : 0.55;
          const cry = isClass ? (hsh(i, j, 6) - 0.5) * 0.1
            : jitter
              ? (hsh(i, j, 6) - 0.5) * 0.32 + (hsh(i, j, 7) > 0.94 ? 0.8 : 0) : 0;
          const chx = px + jx + (jitter ? (hsh(i, j, 8) - 0.5) * (isClass ? 0.05 : 0.14) : 0);
          const chz = pz + jz + (ry === 0 ? pull : 0);
          chair(chx, y, chz, ry + cry, !isClass && (i + j + seed) % 9 === 5);
          if (isClass) {
            studentSeats.push({
              code: r.code, name: r.name, x: chx, y, z: chz,
              ry: ry + cry, pull,
            });
          }
        }
      }
    };
    switch (r.type) {
      case 'classroom': case 'oldclass': {
        blackboard(cx, y, r.z0 + 0.25, 0, Math.min(5, w - 3));
        wallClock(cx, y + 2.92, r.z0 + 0.24, 0); // 黑板上方墙钟
        // 北教室 12×7.5m：7 列×4 排（列距 1.46/排距 1.5）；翼教室 7×10m：4×5
        desksGrid(north ? 7 : 4, north ? 4 : 5, 0,
          r.type === 'oldclass' ? 3 : 7, 2.15);
        hideCurtain(cx, y, r.z0 + 1.5, new THREE.Vector3(0, 0, 1), '讲台');
        break;
      }
      case 'office': case 'principal': case 'counsel': {
        // 教师办公桌（金属扫描件）+ 椅 + 货架 + 纸箱 + 墙钟，替代课桌阵列
        shelf(r.x0 + 1.2, y, r.z0 + 0.45, 0);
        if (north) wallClock(cx, y + 2.85, r.z0 + 0.24, 0);
        else wallClock(r.x1 - 0.24, y + 2.85, cz, -Math.PI / 2);
        if (r.type === 'principal') {
          officeDesk(cx, y, cz - 1.4, 0);
          chair(cx - 0.4, y, cz - 2.25, Math.PI); // 校长椅在桌北侧面朝南
          chair(cx - 0.7, y, cz - 0.35, 0.15); // 访客椅
          chair(cx + 0.7, y, cz - 0.3, -0.2);
          boxStack(r.x1 - 0.85, y, cz + 1.9, 0.3);
          boxStack(r.x0 + 2.9, y, r.z1 - 0.75, -0.2, false);
        } else {
          // 北办公室两张并排；翼办公室（108，门在西墙）单张靠东避开门扇
          const spots: [number, number][] = r.type === 'counsel' || !north
            ? [[cx + (north ? 0 : 0.7), cz - 1.4]]
            : [[cx - 2.3, cz - 1.1], [cx + 2.3, cz - 1.1]];
          spots.forEach(([px, pz], i) => {
            officeDesk(px, y, pz, (i ? -1 : 1) * 0.04);
            chair(px + 0.2, y, pz - 0.85, Math.PI + (i ? 0.18 : -0.12));
            chair(px - 0.55, y, pz + 0.95, 0.1); // 对面学生椅
          });
          boxStack(r.x1 - 0.85, y, r.z1 - 0.8, 0.4);
        }
        break;
      }
      case 'archive': case 'library': case 'history': case 'storage': case 'gym': case 'specimen': {
        const jars = r.type === 'specimen';
        for (let i = 0; i < 3; i++) {
          shelf(r.x0 + 1.6 + i * (w - 3.2) / 2, y, r.z0 + 0.5, 0, jars);
          shelf(r.x0 + 1.6 + i * (w - 3.2) / 2, y, r.z1 - 0.5, Math.PI, jars);
        }
        b.crate(cx - 1, y, cz, 0.85, 0.4); b.crate(cx + 0.2, y, cz + 0.6, 0.85, 1.1);
        boxStack(cx + 1.45, y, cz + 0.15, 0.35);
        boxStack(cx - 2.05, y, cz - 0.7, -0.25, false);
        if (north) wallClock(cx, y + 2.85, r.z0 + 0.24, 0);
        if (r.type === 'gym') for (let i = 0; i < 4; i++) {
          const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8),
            new THREE.MeshStandardMaterial({ color: 0x7a4a2e, roughness: 0.9 }));
          ball.position.set(cx - 1.5 + i * 0.9, y + 0.24, cz - 1.4);
          b.group.add(ball);
        }
        break;
      }
      case 'lab': {
        for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
          const px = Math.max(r.x0 + 1.38, Math.min(r.x1 - 1.38, r.x0 + (w * (i + 0.5)) / 3));
          const pz = r.z0 + (d * (j + 0.5)) / 2;
          if (Math.hypot(px - r.door.x, pz - r.door.z) < 2) continue;
          b.box(2.2, 0.9, 1.0, darkMat, px, y + 0.45, pz, { collide: true, shadow: true });
          b.registerStandable(px, pz, 1.1, 0.5, 0, y + 0.9);
          for (let k = 0; k < 3; k++) {
            const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.22, 8),
              new THREE.MeshStandardMaterial({ color: [0x4a6a5a, 0x6a5a3a, 0x3a5a6a][k], roughness: 0.3 }));
            bottle.position.set(px - 0.7 + k * 0.6, y + 1.01, pz);
            b.group.add(bottle);
          }
        }
        blackboard(cx, y, r.z0 + 0.25, 0, Math.min(5, w - 3));
        wallClock(cx, y + 2.92, r.z0 + 0.24, 0);
        break;
      }
      case 'computer': {
        desksGrid(4, 3, 0, 0, 0, false); // 显示器按原网格对齐，不抖动
        for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
          const px = r.x0 + (w * (i + 0.5)) / 4, pz = r.z0 + (d * (j + 0.5)) / 3;
          if (Math.hypot(px - r.door.x, pz - r.door.z) < 1.9) continue;
          const mon = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.36, 0.05), darkMat);
          mon.position.set(px, y + 1.02, pz - 0.12);
          b.group.add(mon);
        }
        break;
      }
      case 'art': {
        for (let i = 0; i < 6; i++) {
          const px = r.x0 + 1.6 + (i % 3) * (w - 3.2) / 2;
          const pz = r.z0 + 2 + Math.floor(i / 3) * (d - 4);
          const easel = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.25, 0.06),
            new THREE.MeshStandardMaterial({ color: 0x9a8f7a, roughness: 1 }));
          easel.position.set(px, y + 1.05, pz); easel.rotation.x = -0.16; easel.rotation.y = (i % 3 - 1) * 0.3;
          b.group.add(easel);
          b.box(0.09, 1.5, 0.09, m.darkWood, px - 0.35, y + 0.75, pz + 0.12);
          b.box(0.09, 1.5, 0.09, m.darkWood, px + 0.35, y + 0.75, pz + 0.12);
        }
        break;
      }
      case 'music': {
        // 钢琴
        const px = cx, pz = r.z0 + 2.2;
        b.box(1.55, 1.28, 0.62, new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.35 }),
          px, y + 0.64, pz, { collide: true, shadow: true });
        const keys = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.05, 0.34),
          new THREE.MeshStandardMaterial({ color: 0xd8d2c2, roughness: 0.6 }));
        keys.position.set(px, y + 0.72, pz + 0.48);
        b.group.add(keys);
        desksGrid(3, 2, 0);
        break;
      }
      case 'broadcast': case 'monitor': case 'electric': {
        for (let i = 0; i < 3; i++) {
          const px = r.x0 + 1.8 + i * (w - 3.6) / 2;
          b.box(1.7, 1.9, 0.6, darkMat, px, y + 0.95, r.z0 + 0.55, { collide: true });
          const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.9),
            new THREE.MeshStandardMaterial({
              color: 0x10161c, emissive: r.type === 'broadcast' ? 0x2a3444 : 0x1c2c22,
              emissiveIntensity: 0.7, roughness: 0.4,
            }));
          screen.position.set(px, y + 1.35, r.z0 + 0.87);
          b.group.add(screen);
        }
        officeDesk(cx, y, cz + 1.2, 0); // 操作台面朝机柜
        chair(cx + 0.3, y, cz + 2.1, -0.15);
        boxStack(r.x0 + 0.85, y, r.z1 - 0.8, 0.3, false);
        wallClock(cx, y + 2.9, r.z0 + 0.24, 0);
        break;
      }
      case 'canteen': {
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const px = r.x0 + (w * (i + 0.5)) / 3, pz = r.z0 + (d * (j + 0.5)) / 3;
          if (Math.hypot(px - r.door.x, pz - r.door.z) < 2) continue;
          b.box(1.7, 0.08, 0.95, m.darkWood, px, y + 0.74, pz, { shadow: true });
          b.box(1.5, 0.7, 0.75, darkMat, px, y + 0.35, pz, { collide: true });
          b.registerStandable(px, pz, 0.85, 0.47, 0, y + 0.78);
          chair(px - 0.5, y, pz + 0.75, Math.PI, (i + j) % 5 === 3);
          chair(px + 0.5, y, pz - 0.75, 0);
        }
        break;
      }
      case 'medical': {
        for (let i = 0; i < 2; i++) {
          const px = r.x0 + 1.8 + i * 3.2;
          b.box(2.1, 0.55, 0.95, m.clothWhite, px, y + 0.42, r.z0 + 1.6, { collide: true, shadow: true });
          b.registerStandable(px, r.z0 + 1.6, 1.05, 0.47, 0, y + 0.7);
          b.box(0.5, 0.16, 0.7, m.clothWhite, px - 0.72, y + 0.78, r.z0 + 1.6);
        }
        hideCurtain(r.x1 - 1.6, y, r.z1 - 1.6, new THREE.Vector3(0, 0, -1), '医务拉帘');
        shelf(r.x0 + 1.2, y, r.z1 - 0.45, Math.PI, true);
        break;
      }
      case 'meeting': {
        b.box(5.2, 0.78, 1.7, m.darkWood, cx, y + 0.39, cz, { collide: true, shadow: true });
        b.registerStandable(cx, cz, 2.6, 0.85, 0, y + 0.78);
        for (let i = 0; i < 5; i++) {
          chair(cx - 2 + i, y, cz + 1.25, Math.PI);
          chair(cx - 2 + i, y, cz - 1.25, 0);
        }
        break;
      }
      case 'roofdoor': {
        b.crate(cx - 1.5, y, cz, 0.85, 0.3); b.crate(cx + 1, y, cz + 1, 0.85, 0.9);
        const hatch = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.3, 0.12), darkMat);
        hatch.position.set(cx, y + 1.15, r.z0 + 0.3);
        b.group.add(hatch);
        break;
      }
      default: desksGrid(3, 3, 0);
    }
    // 房内真实密度：垃圾桶贴前角（办公室贴后角避货架）、关键房/实验室/
    // 配电广播房灭火器贴前东角——都在家具净空内，不挡门与通关动线。
    const inhabited = ['classroom', 'oldclass', 'lab', 'computer', 'medical',
      'canteen', 'meeting', 'music', 'broadcast', 'office', 'principal', 'counsel'];
    if (inhabited.includes(r.type)) {
      const officeLike = r.type === 'office' || r.type === 'principal' || r.type === 'counsel';
      scanProp('metal_trash_can', r.x0 + 0.55, y,
        officeLike ? r.z1 - 0.6 : r.z0 + 0.65, seed * 0.7, 0.62, 0.8);
    }
    if (KEY_ROOMS.includes(r.code)
      || ['lab', 'monitor', 'electric', 'broadcast', 'specimen'].includes(r.type)) {
      scanProp('korean_fire_extinguisher_01', r.x1 - 0.55, y, r.z0 + 0.6,
        Math.PI + seed * 0.15, 0.55, 0.85);
    }
    // 钥匙房：3 张候选小桌（房内位置每局随机抽一处）
    if (KEY_ROOMS.includes(r.code)) {
      const spots: [number, number][] = [
        [r.x0 + 1.3, r.z0 + 1.3], [r.x1 - 1.3, r.z0 + 1.3], [cx, r.z1 - 1.5],
      ];
      for (const [px, pz] of spots) {
        if (Math.hypot(px - r.door.x, pz - r.door.z) < 1.8) continue;
        desk(px, y, pz, 0.3);
        keySpots.push({
          floor: r.floor, room: `${r.code} ${r.name}`, roomKey: r.code,
          x: px, y: y + 0.77, z: pz, ry: 0.3 + seed * 0.4,
        });
      }
    }
  };
  for (const r of ROOMS) furnish(r);

  // ---------- 教室坐满学生（Ma 12-28）----------
  // 每部件一个 InstancedMesh（约 225 人共十余 draw call，全画质档都坐满，
  // 低档不减人）；无新增碰撞（身体在课桌椅碰撞范围内），不挡门/过道。
  // 姿势：多数趴桌/低头、少数僵直坐正朝讲台；校服蓝灰、无真人脸
  // （头发盖住大半、面部无五官）、无血腥。静态无动画保帧率。
  const studentStats = (() => {
    const seats = studentSeats;
    // 按教室分格:每间一个 Group 进引擎距离/楼层剔除,远处整间不画
    const roomGroups = new Map<string, THREE.Group>();
    type Part = {
      code: string; geo: THREE.BufferGeometry; rough: number;
      mats: THREE.Matrix4[]; colors: THREE.Color[];
    };
    type PartDef = { name: string; geo: THREE.BufferGeometry; rough: number };
    const parts = new Map<string, Part>();
    const part = (name: string, geo: THREE.BufferGeometry, rough = 0.94): PartDef =>
      ({ name, geo, rough });
    const partFor = (code: string, def: PartDef) => {
      const k = `${code}:${def.name}`;
      let p = parts.get(k);
      if (!p) {
        p = { code, geo: def.geo, rough: def.rough, mats: [], colors: [] };
        parts.set(k, p);
      }
      return p;
    };
    const capsule = (r: number) => new THREE.CapsuleGeometry(r, 1, 2, 6);
    const P = {
      torso: part('torso', capsule(0.17)),
      hips: part('hips', capsule(0.15)),
      head: part('head', new THREE.SphereGeometry(1, 9, 7), 0.85),
      hair: part('hair', new THREE.SphereGeometry(1, 9, 7), 0.96),
      longHair: part('longHair', capsule(0.075), 0.96),
      neck: part('neck', capsule(0.045), 0.85),
      upperArm: part('upperArm', capsule(0.058)),
      forearm: part('forearm', capsule(0.05)),
      hand: part('hand', new THREE.SphereGeometry(1, 7, 5), 0.85),
      thigh: part('thigh', capsule(0.068)),
      shin: part('shin', capsule(0.05)),
      shoe: part('shoe', new THREE.BoxGeometry(0.095, 0.06, 0.25), 0.8),
      scarf: part('scarf', new THREE.BoxGeometry(0.13, 0.2, 0.03)),
      book: part('book', new THREE.BoxGeometry(0.24, 0.025, 0.32), 0.98),
      backpack: part('backpack', capsule(0.13), 0.96),
      bottle: part('bottle', new THREE.CylinderGeometry(0.032, 0.034, 0.19, 8), 0.35),
      bun: part('bun', new THREE.SphereGeometry(1, 8, 6), 0.96),
      stripe: part('stripe', new THREE.BoxGeometry(0.3, 0.045, 0.02), 0.9),
    };
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const hsh = (i: number, k: number) => {
      const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const pick = (arr: number[], v: number) =>
      new THREE.Color(arr[Math.min(arr.length - 1, Math.floor(v * arr.length))]);
    seats.forEach((seat, idx) => {
      const base = new THREE.Matrix4().makeRotationY(seat.ry)
        .setPosition(seat.x, seat.y, seat.z);
      const put = (def: PartDef, local: THREE.Matrix4, color: THREE.Color) => {
        const p = partFor(seat.code, def);
        p.mats.push(base.clone().multiply(local));
        p.colors.push(color);
      };
      const at = (pos: THREE.Vector3, eul: THREE.Euler, scl: THREE.Vector3) =>
        new THREE.Matrix4().compose(pos,
          new THREE.Quaternion().setFromEuler(eul), scl);
      // 两点间胶囊（局部坐标，forward=-z 朝讲台）
      const limb = (p: PartDef, a: THREE.Vector3, b: THREE.Vector3,
        color: THREE.Color, flatX = 1) => {
        const dir = b.clone().sub(a);
        const len = Math.max(0.05, dir.length());
        const geoR = (p.geo as THREE.CapsuleGeometry).parameters.radius;
        const q = new THREE.Quaternion().setFromUnitVectors(
          V(0, 1, 0), dir.clone().normalize());
        put(p, new THREE.Matrix4().compose(
          a.clone().add(b).multiplyScalar(0.5), q,
          V(flatX, len / (1 + geoR * 2), 1)), color);
      };
      const s = 0.92 + hsh(idx, 1) * 0.13; // 身高微差
      const poseV = hsh(idx, 2);
      const pose = poseV < 0.45 ? 0 : poseV < 0.82 ? 1 : 2; // 趴桌/低头/僵直
      const lean = (pose === 0 ? 0.9 : pose === 1 ? 0.34 : 0.05)
        + (hsh(idx, 3) - 0.5) * 0.1;
      const side = (hsh(idx, 4) - 0.5) * (pose === 0 ? 0.34 : 0.14);
      const jacket = pick([0x2c3547, 0x4e565e, 0x232e42, 0x3a4452, 0x323e52], hsh(idx, 5));
      const trousers = pick([0x1e2531, 0x181e28, 0x272f3d], hsh(idx, 6));
      const skin = pick([0x8d7663, 0x7f6a58, 0x96826e], hsh(idx, 7));
      const hairC = pick([0x100d0b, 0x17120e, 0x0c0b0d], hsh(idx, 8));
      const hip = V(0, 0.52, 0.04);
      const dirV = V(0, Math.cos(lean), -Math.sin(lean));
      const shoulder = hip.clone().addScaledVector(dirV, 0.46 * s);
      const headC = hip.clone().addScaledVector(dirV, 0.63 * s)
        .add(V(side * 0.12, pose === 0 ? -0.09 : pose === 1 ? -0.045 : 0,
          pose === 0 ? -0.03 : pose === 1 ? -0.05 : 0));
      limb(P.torso, hip, shoulder, jacket, 1.38);
      limb(P.hips, V(-0.1, 0.5, 0.05), V(0.1, 0.5, 0.05), trousers);
      limb(P.neck, shoulder.clone().add(V(0, 0.02, -0.01)),
        headC.clone().add(V(0, -0.07, 0.02)), skin);
      const headEul = new THREE.Euler(
        -(lean * 0.75 + (pose === 1 ? 0.35 : pose === 2 ? 0.04 : 0.12)), 0, side);
      put(P.head, at(headC, headEul, V(0.098, 0.116, 0.104).multiplyScalar(s)), skin);
      put(P.hair, at(headC.clone().add(V(0, 0.028, 0.03)), headEul,
        V(0.108, 0.124, 0.114).multiplyScalar(s)), hairC);
      if (hsh(idx, 9) < 0.48) { // 长发垂背
        limb(P.longHair, headC.clone().add(V(0, 0.03, 0.09)),
          hip.clone().add(V(side * 0.1, 0.16, 0.17)), hairC, 1.45);
      }
      if (hsh(idx, 10) < 0.4) { // 红领巾（暗红，不鲜艳）
        const sc = shoulder.clone().add(V(0, -0.1, -0.15));
        put(P.scarf, at(sc, new THREE.Euler(-lean - 0.25, 0, 0), V(1, 1, 1)),
          new THREE.Color(0x5e2626));
      }
      for (const sd of [-1, 1]) {
        const sh = shoulder.clone().add(V(sd * 0.2, -0.02, 0));
        const elbow = pose === 0
          ? V(sd * 0.27, 0.8, -seat.pull + 0.16)
          : V(sd * 0.24, 0.63, -0.16);
        const hand = pose === 0
          ? V(sd * 0.17, 0.81, -seat.pull + 0.02)
          : V(sd * (0.13 + hsh(idx, 11 + sd) * 0.06), 0.8, -seat.pull + 0.1);
        limb(P.upperArm, sh, elbow, jacket);
        limb(P.forearm, elbow, hand, jacket);
        put(P.hand, at(hand, new THREE.Euler(0, 0, 0),
          V(0.04, 0.03, 0.055)), skin);
        const knee = V(sd * (0.12 + hsh(idx, 13 + sd) * 0.03), 0.45, -0.33);
        const ankle = V(sd * 0.13, 0.08, -0.28 - hsh(idx, 15 + sd) * 0.08);
        limb(P.thigh, V(sd * 0.1, 0.49, 0.02), knee, trousers);
        limb(P.shin, knee, ankle, trousers);
        put(P.shoe, at(V(ankle.x, 0.035, ankle.z - 0.07),
          new THREE.Euler(0, (hsh(idx, 17 + sd) - 0.5) * 0.3, 0), V(1, 1, 1)),
          pick([0x1b1b1e, 0x6f6f6a, 0x2a2d33], hsh(idx, 19 + sd)));
      }
      if (hsh(idx, 25) < 0.62) { // 书包挂椅背/放脚边
        const onChair = hsh(idx, 26) < 0.55;
        put(P.backpack, at(
          V((hsh(idx, 27) - 0.5) * 0.14, onChair ? 0.52 : 0.17, onChair ? 0.3 : 0.34),
          new THREE.Euler(onChair ? 0.12 : 0.5, (hsh(idx, 28) - 0.5) * 0.7, 0),
          V(1.05, 1.25, 0.62)),
          pick([0x2e3444, 0x3d3238, 0x27383a, 0x40392c, 0x33262e], hsh(idx, 29)));
      }
      if (hsh(idx, 30) < 0.4) { // 桌面水杯
        put(P.bottle, at(V(0.24 + hsh(idx, 31) * 0.08, 0.87, -seat.pull + 0.12),
          new THREE.Euler(0, 0, 0), V(1, 1, 1)),
          pick([0x5d6d74, 0x74655a, 0x4c5a68], hsh(idx, 32)));
      }
      if (hsh(idx, 33) < 0.3) { // 发髻
        put(P.bun, at(headC.clone().add(V(0, 0.1, 0.085)), headEul,
          V(0.052, 0.052, 0.052).multiplyScalar(s)), hairC);
      }
      { // 校服胸前反光条纹
        const st = shoulder.clone().add(V(0, -0.16, -0.165));
        put(P.stripe, at(st, new THREE.Euler(-lean, 0, 0), V(1, 1, 1)),
          new THREE.Color(0x8b939c));
      }
      if (hsh(idx, 21) < 0.72) { // 桌面课本/练习册
        put(P.book, at(V((hsh(idx, 22) - 0.5) * 0.3, 0.785, -seat.pull + 0.04),
          new THREE.Euler(0, (hsh(idx, 23) - 0.5) * 0.5, 0), V(1, 1, 1)),
          pick([0x8b8d84, 0x6d7683, 0x7d6f63, 0x5f6d66], hsh(idx, 24)));
      }
      if (hsh(idx, 34) < 0.45) { // 第二本叠放/摊开
        put(P.book, at(V((hsh(idx, 35) - 0.5) * 0.26, 0.8, -seat.pull + 0.02),
          new THREE.Euler(0, (hsh(idx, 36) - 0.5) * 0.9, 0), V(0.92, 0.8, 0.92)),
          pick([0x74655a, 0x5d6d74, 0x8b8d84], hsh(idx, 37)));
      }
    });
    for (const p of parts.values()) {
      if (!p.mats.length) continue;
      const inst = new THREE.InstancedMesh(p.geo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: p.rough }),
        p.mats.length);
      p.mats.forEach((mtx, i) => {
        inst.setMatrixAt(i, mtx);
        inst.setColorAt(i, p.colors[i]);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      let rg = roomGroups.get(p.code);
      if (!rg) {
        rg = new THREE.Group();
        rg.name = `school-students-${p.code}`;
        roomGroups.set(p.code, rg);
        b.group.add(rg);
      }
      rg.add(inst);
    }
    const byRoom = new Map<string, { code: string; name: string; seats: number; students: number }>();
    for (const seat of seats) {
      const e = byRoom.get(seat.code)
        ?? { code: seat.code, name: seat.name, seats: 0, students: 0 };
      e.seats++; e.students++;
      byRoom.set(seat.code, e);
    }
    return {
      rooms: [...byRoom.values()].sort((a, b2) => a.code.localeCompare(b2.code)),
      totalSeats: seats.length, totalStudents: seats.length,
    };
  })();

  // ---------- 走廊扫描小件（五层同规，贴墙不挡路） ----------
  // 北走廊：灭火器在两间教室门之间的墙面（门 x=±12.5/±20.5，取 ±16.5），
  // 垃圾桶贴北墙偏中央楼梯门侧、公告栏下；墙钟挂中央楼梯门上方。
  // 翼走廊：灭火器贴教室墙（门 z=-3/5.5 之间 z=1.2），垃圾桶贴护栏南端。
  for (let f = 0; f < FLOORS; f++) {
    const y = f * F;
    for (const sx of [-1, 1]) {
      scanProp('korean_fire_extinguisher_01', sx * 16.5, y, -11.08, 0, 0.55, 0.85);
      scanProp('metal_trash_can', sx * 9.2, y, -11.02, sx * 0.6, 0.62, 0.8);
      scanProp('korean_fire_extinguisher_01', sx * 22.62, y, 1.2,
        sx < 0 ? Math.PI / 2 : -Math.PI / 2, 0.55, 0.85);
      scanProp('metal_trash_can', sx * 20.55, y, 12.7, sx * 1.1, 0.62, 0.8);
    }
    wallClock(0, y + 2.95, -11.26, 0);
    if (f % 2 === 0) boxStack(-25.25, y, -10.95, 0.25, false); // 北走廊端头墙角纸箱
    else boxStack(25.25, y, -10.95, -0.3, false);
  }
  // 出生第一眼前景尺度参照（中庭北拱廊前，不挡中央台阶/楼梯门动线）：
  // 灭火器靠中央拱墩、垃圾桶与纸箱堆分列两侧，湿地面反光已有水洼承接。
  scanProp('korean_fire_extinguisher_01', 2.25, 0, -7.5, 0.2, 0.55, 0.85);
  scanProp('metal_trash_can', -5.7, 0, -7.15, 0.7, 0.62, 0.8);
  boxStack(6.1, 0, -7.05, 0.35);
  boxStack(-11.8, 0, -7.1, -0.2, false);

  // ---------- 发光门牌 101-508 ----------
  const signTexture = (code: string, name: string) => {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 96;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#10151c'; ctx.fillRect(0, 0, 256, 96);
    ctx.strokeStyle = 'rgba(150,180,230,0.85)'; ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 88);
    ctx.fillStyle = '#cfe0ff';
    ctx.font = 'bold 44px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(code, 128, 48);
    ctx.font = '26px sans-serif'; ctx.fillStyle = '#9fb6d8';
    ctx.fillText(name, 128, 82);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };
  for (const r of ROOMS) {
    const y = r.floor * F;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.36),
      new THREE.MeshStandardMaterial({
        map: signTexture(r.code, r.name), emissive: 0x8fb0e8,
        emissiveMap: signTexture(r.code, r.name), emissiveIntensity: 0.55, roughness: 0.6,
      }));
    plate.position.set(
      r.door.x + r.door.nx * 0.24, y + 2.72, r.door.z + r.door.nz * 0.24);
    plate.rotation.y = Math.atan2(r.door.nx, r.door.nz);
    b.group.add(plate);
  }

  // ---------- 躲藏：走廊储物柜 + 厕所隔间 ----------
  for (let f = 0; f < FLOORS; f++) {
    const y = f * F;
    for (const x of [-14, -3.5, 3.5, 14]) { // 避开教室门洞
      wardrobes.push(b.locker(x, y, -10.92, new THREE.Vector3(0, 0, 1), wid++));
    }
    wardrobes.push(b.locker(-20.72, y, 7, new THREE.Vector3(-1, 0, 0), wid++));
    wardrobes.push(b.locker(20.72, y, 7, new THREE.Vector3(1, 0, 0), wid++));
    // 厕所隔间（北走廊两端，隔间贴北墙不堵厕所门）
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const px = sx * (28.92 - i * 1.6);
        const toilet = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.16, 0.42, 10),
          new THREE.MeshStandardMaterial({ color: 0x9aa0a2, roughness: 0.5 }));
        toilet.position.set(px, y + 0.21, -11.05);
        b.group.add(toilet);
        wardrobes.push(b.locker(px, y, -10.42, new THREE.Vector3(0, 0, 1), wid++));
      }
      const sink = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.85, 0.55),
        new THREE.MeshStandardMaterial({ color: 0x8b9296, roughness: 0.6 }));
      sink.position.set(sx * 28.6, y + 0.42, -8.45);
      b.group.add(sink);
    }
  }

  // ---------- 钥匙本体（位置由引擎按种子放）+ 纸条 ----------
  const keys: KeyItem[] = [];
  for (let i = 0; i < 10; i++) {
    keys.push(b.key(i, 0, 0.8, 6, Math.floor(i / 2), 0.5, ''));
  }
  const noteTexts = [
    '值日表：最后一排的窗户别关，她喜欢从那里看进来。',
    '广播站的磁带不要倒带，倒到头会听见铃声。',
    '校长说封楼那天，谁都不许回头数台阶。',
    '储物柜里躲着的时候，不要回应敲门声。',
    '实验楼的标本少了一瓶，标签上写着我的名字。',
    '升旗台下埋着十把钥匙的影子，只有夜里能摸到。',
    '厕所隔间的门锁是坏的，但她推不开——她只敲。',
    '五楼天台通道锁死了，风却一直从门缝里吹出来。',
  ];
  const noteRooms = ['102', '208', '501', '206', '406', '105', '303', '507'];
  noteRooms.forEach((code, i) => {
    const r = ROOMS.find((rr) => rr.code === code)!;
    notes.push(b.note(i, (r.x0 + r.x1) / 2 + 0.8, r.floor * F + 0.8,
      (r.z0 + r.z1) / 2, r.floor, 0.4, `${code} ${r.name}`, noteTexts[i]));
  });

  // ---------- 房间门（40 间全有门 + 楼梯/厕所门） ----------
  const roomDoors: RoomDoor[] = [];
  {
    let did = 0;
    const addDoor = (f: number, x: number, z: number, nx: number, nz: number, width = 1.5, label?: string) => {
      const seedv = Math.abs(Math.sin(did * 12.9898) * 43758.5453) % 1;
      const door = b.roomDoor(did++, f, x, f * F, z, nx, nz, width,
        did % 2 ? 1 : -1, seedv < 0.55 ? 0 : 0.45, label);
      roomDoors.push(door);
    };
    for (const r of ROOMS) addDoor(r.floor, r.door.x, r.door.z, r.door.nx, r.door.nz, 1.5, `${r.code} ${r.name}`);
    for (let f = 0; f < FLOORS; f++) {
      addDoor(f, 0, -11.5, 0, 1, 1.8, '楼梯间'); // 中央楼梯
      addDoor(f, -23, 14.3, 1, 0, 1.4, '楼梯间');
      addDoor(f, 23, 14.3, -1, 0, 1.4, '楼梯间');
      addDoor(f, -26, -9.75, 1, 0, 1.5, '厕所'); // 厕所
      addDoor(f, 26, -9.75, -1, 0, 1.5, '厕所');
    }
    for (const d of roomDoors) d.pivot.userData.noMerge = true;
  }

  // ---------- 灰尘 ----------
  const dust = (() => {
    const N = 0; // Ma 12-27晚:107开门房间内仍满是白点,浮尘彻底关掉
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = -29 + Math.random() * 58;
      pos[i * 3 + 1] = Math.random() * 19;
      pos[i * 3 + 2] = -18 + Math.random() * 32;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dc = document.createElement('canvas'); dc.width = dc.height = 64;
    const dctx = dc.getContext('2d')!;
    const dg = dctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    dg.addColorStop(0, 'rgba(255,255,255,0.9)');
    dg.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    dg.addColorStop(1, 'rgba(255,255,255,0)');
    dctx.fillStyle = dg; dctx.fillRect(0, 0, 64, 64);
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0x8a97a8, size: 0.012, map: new THREE.CanvasTexture(dc),
      transparent: true, opacity: 0.09, depthWrite: false,
    }));
    b.group.add(pts);
    return pts;
  })();

  // ---------- 地图房间/门洞 ----------
  const mapRooms: MapRoom[] = [];
  for (const r of ROOMS) {
    mapRooms.push({
      name: `${r.code} ${r.name}`, floor: r.floor,
      x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1,
    });
  }
  for (let f = 0; f < FLOORS; f++) {
    mapRooms.push({ name: '北走廊', floor: f, x0: -30, x1: 30, z0: -11.5, z1: -8 });
    mapRooms.push({ name: '西走廊', floor: f, x0: -23, x1: -20, z0: -8, z1: 15 });
    mapRooms.push({ name: '东走廊', floor: f, x0: 20, x1: 23, z0: -8, z1: 15 });
    mapRooms.push({ name: '厕所', floor: f, x0: -30, x1: -26, z0: -11.5, z1: -8 });
    mapRooms.push({ name: '厕所', floor: f, x0: 26, x1: 30, z0: -11.5, z1: -8 });
    mapRooms.push({ name: '中央楼梯', floor: f, x0: -4, x1: 4, z0: -19, z1: -11.5 });
    mapRooms.push({ name: '西端楼梯', floor: f, x0: -30, x1: -23, z0: 9, z1: 15 });
    mapRooms.push({ name: '东端楼梯', floor: f, x0: 23, x1: 30, z0: 9, z1: 15 });
  }
  mapRooms.push({ name: '中庭升旗台', floor: 0, x0: -20, x1: 20, z0: -8, z1: 15 });
  mapRooms.push({ name: '操场', floor: 0, x0: -30, x1: 30, z0: 15, z1: 56 });
  const mapDoorways = roomDoors.map((d) => ({ floor: d.floor, x: d.x, z: d.z, nx: d.nx, nz: d.nz }));

  // ---------- 航点图 ----------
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
  const clearAt = (x: number, y: number, z: number, rad = 0.5): boolean => {
    for (const c of b.colliders) {
      if (c.tag === 'stairbody' || c.tag === 'rail' || c.tag === 'roomdoor') continue;
      if (c.maxY <= y + 0.15 || c.minY >= y + 2.05) continue;
      if (x > c.minX - rad && x < c.maxX + rad && z > c.minZ - rad && z < c.maxZ + rad) return false;
    }
    return true;
  };
  for (let f = 0; f < FLOORS; f++) {
    const y = f * F;
    for (const r of ROOMS.filter((rr) => rr.floor === f)) {
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let gx = r.x0 + 1.1; gx <= r.x1 - 1.0; gx += 0.9) {
        for (let gz = r.z0 + 1.1; gz <= r.z1 - 1.0; gz += 0.9) {
          if (!clearAt(gx, y, gz)) continue;
          const dd = Math.hypot(gx - cx, gz - cz);
          if (dd < bestD) { bestD = dd; best = [gx, gz]; }
        }
      }
      if (best) addNode(best[0], y, best[1], f);
      // 门口节点（门内外）
      addNode(r.door.x + r.door.nx * 1.3, y, r.door.z + r.door.nz * 1.3, f);
      addNode(r.door.x - r.door.nx * 1.3, y, r.door.z - r.door.nz * 1.3, f);
    }
    for (const x of [-24, -16, -8, 0, 8, 16, 24]) addNode(x, y, -9.75, f);
    for (const z of [-5, 0, 5, 10, 14]) {
      addNode(-21.5, y, z, f);
      addNode(21.5, y, z, f);
    }
    addNode(-28, y, -9.75, f); addNode(28, y, -9.75, f); // 厕所
    // 楼梯链节点
    for (const s of STAIRS) {
      const w = s.x1 - s.x0;
      if (f < FLOORS - 1) {
        const a1 = addNode(s.x0 + w / 4, y, s.entryZ - s.land - 0.6, f);
        const a2 = addNode(s.x0 + w / 4, y + 1, s.entryZ - s.land - s.run / 2, f);
        const a3 = addNode((s.x0 + s.x1) / 2, y + 2, s.entryZ - s.land - s.run - s.land / 2, f);
        const a4 = addNode(s.x1 - w / 4, y + 3, s.entryZ - s.land - s.run / 2, f);
        const a5 = addNode(s.x1 - w / 4, y + F, s.entryZ - s.land - 0.6, f + 1);
        link(a1, a2); link(a2, a3); link(a3, a4); link(a4, a5);
      }
      addNode((s.x0 + s.x1) / 2, y, s.entryZ - 0.75, f);
    }
  }
  for (const gx of [-14, -7, 0, 7, 14]) for (const gz of [-4, 3, 10]) addNode(gx, 0, gz, 0);
  // 操场航点（女鬼终局追逐绕桩；侧门内外节点靠通视连通）
  for (const gx of [-24, -16, -8, 0, 8, 16, 24]) for (const gz of [20, 28, 36, 44, 51]) addNode(gx, 0, gz, 0);
  addNode(-21.5, 0, 13.2, 0); addNode(21.5, 0, 13.2, 0);
  addNode(-21.5, 0, 17.2, 0); addNode(21.5, 0, 17.2, 0);
  addNode(0, 0, 53.5, 0);
  {
    const byFloor = Array.from({ length: FLOORS }, (_, f) =>
      b.colliders.filter((c) => c.tag !== 'roomdoor' && c.maxY > f * F + 0.15 && c.minY < f * F + 2.05));
    // 禁止航点边横穿梯井（Ma 2026-12-27 女鬼上不了楼根因之三）：到达平台节点
    // (2,4,-13.6) 与下一跑起点 (-2,4,-13.6) 同高通视被直连，她横穿井道中央时
    // 地面采样=坠落，高度被拽回下层无限打转。跨跑必须经入口平台节点绕行。
    const crossesStairWell = (a: Waypoint, c: Waypoint): boolean => {
      for (const st of STAIRS) {
        const mid = (st.x0 + st.x1) / 2;
        const inStair = (w: Waypoint) => w.x > st.x0 && w.x < st.x1
          && st.entryZ - w.z > st.land + 0.15 && st.entryZ - w.z < st.land + st.run + st.land;
        if (inStair(a) && inStair(c) && (a.x - mid) * (c.x - mid) < 0) return true;
      }
      return false;
    };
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
          if (!crossesStairWell(a, c) && hasLineOfSight(byFloor[a.floor], a.x, a.y, a.z, c.x, c.y, c.z,
            { bodyBlock: true, ignoreRoomDoors: true })) link(i, j);
        }
      }
    }
    const parent = waypoints.map((_, i) => i);
    const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
    for (const [a, list] of edges) for (const c of list) parent[find(a)] = find(c);
    for (let iter = 0; iter < 120; iter++) {
      const roots = new Set(waypoints.map((_, i) => find(i)));
      if (roots.size <= 1) break;
      let bestA = -1, bestC = -1, bestScore = Infinity;
      for (let i = 0; i < waypoints.length; i++) {
        for (let j = i + 1; j < waypoints.length; j++) {
          if (find(i) === find(j)) continue;
          const a = waypoints[i], c = waypoints[j];
          if (Math.abs(a.y - c.y) > 4.1) continue;
          if (Math.abs(a.y - c.y) > 0.1 && Math.hypot(a.x - c.x, a.z - c.z) < 1.5) continue;
          const d = Math.hypot(a.x - c.x, a.z - c.z) + Math.abs(a.y - c.y) * 2;
          const los = !crossesStairWell(a, c) && hasLineOfSight(b.colliders, a.x, a.y, a.z, c.x, c.y, c.z,
            { bodyBlock: true, ignoreRoomDoors: true });
          const score = los ? d : 1000 + d;
          if (score < bestScore) { bestScore = score; bestA = i; bestC = j; }
        }
      }
      if (bestA < 0) break;
      link(bestA, bestC);
      parent[find(bestA)] = find(bestC);
    }
  }

  // ---------- 女鬼出生候选 ----------
  const ghostSpawns: GhostSpawnCandidate[] = [];
  {
    const fractions = [-0.3, -0.15, 0, 0.15, 0.3];
    for (const r of ROOMS) {
      const y = r.floor * F;
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      const w = r.x1 - r.x0, d = r.z1 - r.z0;
      for (const fx of fractions) for (const fz of fractions) {
        const x = cx + fx * w, z = cz + fz * d;
        if (x < r.x0 + 1 || x > r.x1 - 1 || z < r.z0 + 1 || z > r.z1 - 1) continue;
        if (!clearAt(x, y, z)) continue;
        if (r.floor === 0 && Math.hypot(x - 0, z - 6) < 15) continue;
        let nearest: Waypoint | null = null;
        let nearestD = Infinity;
        for (const wp of waypoints) {
          if (wp.floor !== r.floor || Math.abs(wp.y - y) > 0.1) continue;
          const dd = Math.hypot(wp.x - x, wp.z - z);
          if (dd < nearestD) { nearestD = dd; nearest = wp; }
        }
        if (!nearest || nearestD > 9) continue;
        if (!hasLineOfSight(b.colliders, x, y, z, nearest.x, nearest.y, nearest.z,
          { ignoreRoomDoors: true })) continue;
        ghostSpawns.push({ x, y, z, floor: r.floor, room: `${r.code} ${r.name}` });
      }
    }
  }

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
  void mergeGeometries;

  // ---------- 操场（终局撤离区）+ 5 节点解谜道具 ----------
  // 冷灰潮湿水泥操场 z[15,56]：破跑道/篮球架/破看台/水泥围墙锈铁丝网，
  // 中央铁门在南端 z=56，门顶警示灯。无柜子，只能绕桩。
  const gateLampMats: THREE.MeshStandardMaterial[] = [];
  let gateLeaf!: THREE.Group;
  let gateCollider!: PuzzleData['gateCollider'];
  {
    slab(-30, 30, 15, 56, 0);
    // ===== 操场写实化（Ma 12-27）：塑胶跑道/篮球场/足球门/升旗台/看台/
    // 围墙铁丝网/树木花坛/路灯/褪色标线/落叶杂物/积水湿反光。
    // 中央铁门动线（x -2..2 → z56）与侧门（x±21.5,z15）保持畅通，无柜子绕桩。
    const pgMax = (() => { try { return localStorage.getItem('nightmare-quality3') === 'max'; } catch { return false; } })();
    let pgSeed = 20261227;
    const prnd = () => { pgSeed = (pgSeed * 1103515245 + 12345) & 0x7fffffff; return pgSeed / 0x7fffffff; };
    const pgCanvas = (size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) => {
      const cv = document.createElement('canvas'); cv.width = size; cv.height = size;
      draw(cv.getContext('2d')!, size);
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
      return tex;
    };
    // 地面整幅顶视图贴图（最高档2048）：水泥板缝/裂缝/污渍/褪色标线/落叶
    const groundTex = (() => {
      const S = pgMax ? 2048 : 1024;
      const cv = document.createElement('canvas'); cv.width = S; cv.height = Math.round(S * 41 / 60);
      const c = cv.getContext('2d')!; const W = cv.width, H = cv.height;
      const X = (x: number) => (x + 30) / 60 * W, Z = (z: number) => (z - 15) / 41 * H;
      c.fillStyle = '#6d6b64'; c.fillRect(0, 0, W, H);
      for (let i = 0; i < S * 6; i++) { // 水泥骨料噪点
        const v = 58 + prnd() * 46;
        c.fillStyle = `rgba(${v | 0},${v * 0.98 | 0},${v * 0.9 | 0},0.35)`;
        c.fillRect(prnd() * W, prnd() * H, 2.2, 2.2);
      }
      for (let i = 0; i < 90; i++) { // 潮湿污渍/青苔
        const x = prnd() * W, y = prnd() * H, r = 20 + prnd() * 130;
        const g = c.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, i % 4 ? 'rgba(34,38,40,0.30)' : 'rgba(52,62,44,0.28)');
        g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      }
      c.strokeStyle = 'rgba(22,22,20,0.65)'; c.lineWidth = Math.max(2, S / 512);
      for (let x = -30; x <= 30; x += 5) { c.beginPath(); c.moveTo(X(x), 0); c.lineTo(X(x), H); c.stroke(); }
      for (let z = 15; z <= 56; z += 5.125) { c.beginPath(); c.moveTo(0, Z(z)); c.lineTo(W, Z(z)); c.stroke(); }
      c.strokeStyle = 'rgba(16,16,15,0.8)';
      for (let i = 0; i < 46; i++) { // 裂缝
        c.lineWidth = 1 + prnd() * 2; c.beginPath();
        let x = prnd() * W, y = prnd() * H; c.moveTo(x, y);
        for (let j = 0; j < 7; j++) { x += (prnd() - 0.5) * S * 0.09; y += (prnd() - 0.35) * S * 0.06; c.lineTo(x, y); }
        c.stroke();
      }
      // 篮球场褪色标线（中央 28×15，绕桩区）
      c.strokeStyle = 'rgba(214,218,210,0.5)'; c.lineWidth = Math.max(2, S / 340);
      c.strokeRect(X(-14), Z(28), X(14) - X(-14), Z(43) - Z(28));
      c.beginPath(); c.moveTo(X(0), Z(28)); c.lineTo(X(0), Z(43)); c.stroke();
      c.beginPath(); c.arc(X(0), Z(35.5), (X(1.8) - X(0)), 0, Math.PI * 2); c.stroke();
      for (const sx of [-1, 1]) {
        c.strokeRect(X(sx * 14), Z(32.6), X(sx * 8.2) - X(sx * 14), Z(38.4) - Z(32.6));
        c.beginPath(); c.arc(X(sx * 10), Z(35.5), X(6.75) - X(0), sx > 0 ? Math.PI / 2 : -Math.PI / 2, sx > 0 ? Math.PI * 1.5 : Math.PI / 2); c.stroke();
      }
      // 100米直道褪色道线（南侧）
      c.strokeStyle = 'rgba(220,220,205,0.34)';
      for (let i = 0; i <= 6; i++) {
        c.beginPath(); c.moveTo(X(-24), Z(46.5 + i * 1.22)); c.lineTo(X(24), Z(46.5 + i * 1.22)); c.stroke();
      }
      for (let i = 0; i < 700; i++) { // 落叶/杂物斑点
        c.fillStyle = ['rgba(96,74,40,0.5)', 'rgba(70,58,34,0.5)', 'rgba(110,88,48,0.42)'][i % 3];
        c.save(); c.translate(prnd() * W, prnd() * H); c.rotate(prnd() * 3);
        c.fillRect(0, 0, 3 + prnd() * 5, 2 + prnd() * 3); c.restore();
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
      return tex;
    })();
    const groundMat = repeatMat(m.plaster, 16, 11); // 保留PBR法线/粗糙（最高档2K）
    groundMat.map = groundTex; groundMat.color.setHex(0xd2d6cc);
    groundMat.roughness = 0.52; groundMat.metalness = 0.04; groundMat.envMapIntensity = 1.15; // 下雨湿反光
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 41), groundMat);
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, 0.02, 35.5);
    ground.receiveShadow = true; b.group.add(ground);
    // 塑胶跑道环（圆角矩形环面，颗粒贴图+褪色道线）
    const trackTex = pgCanvas(pgMax ? 1024 : 512, (c, s) => {
      c.fillStyle = '#74423c'; c.fillRect(0, 0, s, s);
      for (let i = 0; i < s * 14; i++) {
        const v = prnd();
        c.fillStyle = v < 0.5 ? 'rgba(46,26,24,0.5)' : v < 0.85 ? 'rgba(122,72,62,0.45)' : 'rgba(150,140,128,0.35)';
        c.fillRect(prnd() * s, prnd() * s, 2, 2);
      }
      for (let i = 0; i < 26; i++) { // 磨损露水泥
        const x = prnd() * s, y = prnd() * s, r = 14 + prnd() * 60;
        const g = c.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, 'rgba(96,94,88,0.4)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
      }
    });
    trackTex.repeat.set(0.24, 0.24);
    const roundedRect = (w: number, d: number, r: number) => {
      const s = new THREE.Shape(); const x = -w / 2, y = -d / 2;
      s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
      s.lineTo(x + w, y + d - r); s.absarc(x + w - r, y + d - r, r, 0, Math.PI / 2);
      s.lineTo(x + r, y + d); s.absarc(x + r, y + d - r, r, Math.PI / 2, Math.PI);
      s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
      return s;
    };
    const ringMesh = (ow: number, od: number, iw: number, id: number, mat: THREE.Material, y: number) => {
      const shape = roundedRect(ow, od, Math.min(ow, od) / 2 - 0.01);
      shape.holes.push(roundedRect(iw, id, Math.min(iw, id) / 2 - 0.01) as unknown as THREE.Path);
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), mat);
      mesh.rotation.x = -Math.PI / 2; mesh.position.set(0, y, 35.5);
      mesh.receiveShadow = true; b.group.add(mesh); return mesh;
    };
    ringMesh(52, 34, 43.6, 25.6, new THREE.MeshStandardMaterial({
      map: trackTex, color: 0xc4b2a6, roughness: 0.62, metalness: 0.02, envMapIntensity: 0.9,
    }), 0.035);
    const laneMat = new THREE.MeshStandardMaterial({
      color: 0xd8dcd2, roughness: 0.8, transparent: true, opacity: 0.42, depthWrite: false,
    });
    for (const inset of [0.25, 1.45, 2.65, 3.85]) {
      ringMesh(52 - inset * 2, 34 - inset * 2, 51.82 - inset * 2, 33.82 - inset * 2, laneMat, 0.045);
    }
    // 积水洼（雨夜倒影：低粗糙+环境反射，形状不规则）
    const puddleMat2 = new THREE.MeshStandardMaterial({
      color: 0x36444e, roughness: 0.05, metalness: 0.65, transparent: true, opacity: 0.85, envMapIntensity: 1.6,
    });
    for (const [px, pz, pr] of [[-12, 26, 3], [10, 40, 2.6], [-4, 48, 2.2], [16, 22, 1.8], [-19, 44, 2.4], [6, 30, 1.6], [-7, 38, 1.9], [20, 47, 2.1]] as const) {
      const shape = new THREE.Shape();
      for (let i = 0; i <= 14; i++) {
        const a = i / 14 * Math.PI * 2, rr = pr * (0.72 + prnd() * 0.45);
        const vx = Math.cos(a) * rr, vy = Math.sin(a) * rr * 0.55;
        if (i === 0) shape.moveTo(vx, vy); else shape.lineTo(vx, vy);
      }
      const puddle = new THREE.Mesh(new THREE.ShapeGeometry(shape), puddleMat2);
      puddle.rotation.x = -Math.PI / 2; puddle.position.set(px, 0.05, pz);
      b.group.add(puddle);
    }
    // 围墙+墙垛+压顶+铁丝网（菱形网纹理）+斜撑刺丝
    const chainTex = pgCanvas(256, (c, s) => {
      c.clearRect(0, 0, s, s); c.strokeStyle = 'rgba(150,148,140,0.9)'; c.lineWidth = 2;
      for (let i = -s; i < s * 2; i += 32) {
        c.beginPath(); c.moveTo(i, 0); c.lineTo(i + s, s); c.stroke();
        c.beginPath(); c.moveTo(i + s, 0); c.lineTo(i, s); c.stroke();
      }
    });
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.8, metalness: 0.5 });
    const perimeter = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const ry = Math.atan2(x1 - x0, z1 - z0);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.6, len), repeatMat(m.plaster, len / 3, 0.9));
      wall.position.set((x0 + x1) / 2, 1.3, (z0 + z1) / 2); wall.rotation.y = ry;
      wall.castShadow = true; wall.receiveShadow = true; b.group.add(wall);
      const coping = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, len), repeatMat(m.stone, len / 3, 0.3));
      coping.position.set((x0 + x1) / 2, 2.67, (z0 + z1) / 2); coping.rotation.y = ry;
      coping.castShadow = true; b.group.add(coping);
      const netTex = chainTex.clone(); netTex.needsUpdate = true;
      netTex.repeat.set(len / 0.55, 2);
      const net = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.1),
        new THREE.MeshStandardMaterial({
          map: netTex, transparent: true, alphaTest: 0.25, side: THREE.DoubleSide,
          color: 0x8a8578, roughness: 0.6, metalness: 0.6,
        }));
      net.position.set((x0 + x1) / 2, 3.3, (z0 + z1) / 2); net.rotation.y = ry + Math.PI / 2;
      b.group.add(net);
      const n = Math.floor(len / 3);
      for (let i = 0; i <= n; i++) {
        const t = n === 0 ? 0 : i / n;
        const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
        if (i % 2 === 0) { // 墙垛
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.62, 2.85, 0.62), repeatMat(m.plaster, 0.5, 1));
          pier.position.set(px, 1.42, pz); pier.castShadow = true; b.group.add(pier);
        }
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.25, 5), fenceMat);
        post.position.set(px, 3.25, pz); post.rotation.z = 0.3; b.group.add(post);
      }
      for (const wy of [3.62, 3.85]) { // 两道刺丝
        const wire = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, len), fenceMat);
        wire.position.set((x0 + x1) / 2 + Math.cos(ry) * (wy - 3.6), wy, (z0 + z1) / 2 - Math.sin(ry) * (wy - 3.6));
        wire.rotation.y = ry; b.group.add(wire);
      }
      b.invisibleCollider(Math.min(x0, x1) - 0.25, Math.max(x0, x1) + 0.25,
        Math.min(z0, z1) - 0.25, Math.max(z0, z1) + 0.25, 0, 3.9, 'wall');
    };
    perimeter(-30, 15, -30, 56); perimeter(30, 15, 30, 56);
    perimeter(-30, 56, -1.7, 56); perimeter(1.7, 56, 30, 56);
    // 篮球架：斜撑臂+亚克力篮板白框+篮筐网+底座护垫锈蚀
    const boardTex = pgCanvas(512, (c, s) => {
      c.fillStyle = 'rgba(168,178,182,0.92)'; c.fillRect(0, 0, s, s);
      for (let i = 0; i < 900; i++) {
        c.fillStyle = `rgba(${90 + prnd() * 60 | 0},${88 + prnd() * 50 | 0},80,0.25)`;
        c.fillRect(prnd() * s, prnd() * s, 3, 3);
      }
      c.strokeStyle = 'rgba(226,230,224,0.85)'; c.lineWidth = 10;
      c.strokeRect(14, 14, s - 28, s - 28);
      c.strokeRect(s * 0.36, s * 0.52, s * 0.28, s * 0.34);
      c.strokeStyle = 'rgba(40,40,42,0.55)'; c.lineWidth = 3; // 裂纹
      c.beginPath(); c.moveTo(s * 0.7, 0); c.lineTo(s * 0.62, s * 0.4); c.lineTo(s * 0.78, s * 0.75); c.stroke();
    });
    boardTex.wrapS = boardTex.wrapT = THREE.ClampToEdgeWrapping;
    for (const [hx, hz, ry] of [[-10, 35.5, Math.PI / 2], [10, 35.5, -Math.PI / 2]] as const) {
      const g = new THREE.Group(); g.position.set(hx, 0, hz); g.rotation.y = ry;
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.9),
        new THREE.MeshStandardMaterial({ color: 0x3c4650, roughness: 0.85 }));
      base.position.set(0, 0.45, -0.7); base.castShadow = true; g.add(base);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 3.9, 10), m.iron);
      pole.position.set(0, 1.95, -0.55); pole.castShadow = true; g.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.5), m.iron);
      arm.position.set(0, 3.72, 0.05); arm.rotation.x = 0.18; g.add(arm);
      const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.7, 6), m.iron);
      brace.position.set(0, 3.15, -0.15); brace.rotation.x = 1.05; g.add(brace);
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.05, 0.05),
        new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.42, metalness: 0.05, envMapIntensity: 0.9 }));
      board.position.set(0, 3.45, 0.72); board.castShadow = true; g.add(board);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.022, 6, 20),
        new THREE.MeshStandardMaterial({ color: 0x8a4a30, roughness: 0.6, metalness: 0.6 }));
      rim.rotation.x = Math.PI / 2; rim.position.set(0, 3.05, 1.02); g.add(rim);
      const netGeo = new THREE.CylinderGeometry(0.23, 0.15, 0.4, 12, 4, true);
      const net = new THREE.Mesh(netGeo, new THREE.MeshBasicMaterial({
        color: 0xb8b4a4, wireframe: true, transparent: true, opacity: 0.55,
      }));
      net.position.set(0, 2.84, 1.02); g.add(net);
      b.group.add(g);
      b.invisibleCollider(hx - 0.55, hx + 0.55, hz - 0.55, hz + 0.55, 0, 3.9, 'wall');
    }
    // 足球门（东西两端，门柱+横梁+球网，不挡中央铁门动线）
    for (const [gx, ry] of [[-18.5, Math.PI / 2], [18.5, -Math.PI / 2]] as const) {
      const g = new THREE.Group(); g.position.set(gx, 0, 35.5); g.rotation.y = ry;
      const postMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a2, roughness: 0.55, metalness: 0.6 });
      for (const sx of [-2.5, 2.5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8), postMat);
        post.position.set(sx, 1.1, 0); post.castShadow = true; g.add(post);
        const back = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.5, 6), m.iron);
        back.position.set(sx, 1.0, -0.75); back.rotation.x = 0.72; g.add(back);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 5.1, 8), postMat);
      bar.rotation.z = Math.PI / 2; bar.position.y = 2.2; g.add(bar);
      const netTex2 = chainTex.clone(); netTex2.needsUpdate = true; netTex2.repeat.set(16, 7);
      const netMat = new THREE.MeshStandardMaterial({
        map: netTex2, transparent: true, alphaTest: 0.2, side: THREE.DoubleSide,
        color: 0xa8a498, roughness: 0.9,
      });
      const backNet = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.2), netMat);
      backNet.position.set(0, 1.1, -1.45); backNet.rotation.x = 0.18; g.add(backNet);
      const topNet = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.5), netMat);
      topNet.rotation.x = -Math.PI / 2 + 0.18; topNet.position.set(0, 2.12, -0.72); g.add(topNet);
      b.group.add(g);
      b.invisibleCollider(gx - 0.18, gx + 0.18, 33, 33.35, 0, 2.2, 'wall');
      b.invisibleCollider(gx - 0.18, gx + 0.18, 37.65, 38, 0, 2.2, 'wall');
    }
    // 看台：五级水泥台阶+褪色座椅排+过道栏杆（西长东短）
    const seatMats = [0x4a5a68, 0x6a4a44, 0x54604e].map((col) =>
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.9 }));
    const bleachers = (side: -1 | 1, z0: number, z1: number) => {
      const len = z1 - z0, cz = (z0 + z1) / 2;
      for (let i = 0; i < 5; i++) {
        const w = 4.6 - i * 0.82, x = side * (27.9 - i * 0.41), topY = 0.5 + i * 0.5;
        b.box(w, topY, len, repeatMat(m.stone, 1.2, len / 3), x, topY / 2, cz,
          { collide: true, shadow: true });
        b.registerStandable(x, cz, w / 2, len / 2, 0, topY);
        for (let sIdx = 0; sIdx < Math.floor(len / 0.62); sIdx++) {
          if ((sIdx * 7 + i * 3) % 9 === 4) continue; // 缺失座椅
          const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.07, 0.5),
            seatMats[(sIdx + i) % 3]);
          seat.position.set(side * (26.15 + i * 0.82), topY + 0.24, z0 + 0.4 + sIdx * 0.62);
          seat.castShadow = true; b.group.add(seat);
          const backr = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.5), seat.material);
          backr.position.set(side * (26.36 + i * 0.82), topY + 0.46, z0 + 0.4 + sIdx * 0.62);
          b.group.add(backr);
        }
      }
      for (const az of [z0 + len * 0.33, z0 + len * 0.66]) { // 过道扶手
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 5.2, 6), m.iron);
        rail.position.set(side * 27.9, 1.85, az); rail.rotation.z = side * 1.08; b.group.add(rail);
      }
    };
    bleachers(-1, 24, 48); bleachers(1, 28, 44);
    // 升旗台（西北角）：三级台+石基座+旗杆+破损旗面
    {
      b.box(5.2, 0.35, 3.8, repeatMat(m.stone, 1.6, 0.5), -23.5, 0.17, 19.5, { collide: true, shadow: true });
      b.box(4.2, 0.35, 3.0, repeatMat(m.stone, 1.3, 0.5), -23.5, 0.5, 19.5, { collide: true });
      b.box(3.2, 0.35, 2.3, repeatMat(m.stone, 1, 0.5), -23.5, 0.85, 19.5, { collide: true });
      b.registerStandable(-23.5, 19.5, 1.6, 1.15, 0, 1.03);
      b.box(1.0, 1.1, 1.0, repeatMat(m.stone, 0.5, 0.5), -23.5, 1.55, 19.5, { collide: true, shadow: true });
      b.cyl(0.035, 0.06, 11, rustMat, -23.5, 7.4, 19.5, { seg: 8 });
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.25, 10, 6),
        new THREE.MeshStandardMaterial({ color: 0x6e2a28, roughness: 1, side: THREE.DoubleSide }));
      const fp = flag.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < fp.count; i++) fp.setZ(i, Math.sin(fp.getX(i) * 2.6) * 0.14);
      flag.geometry.computeVertexNormals();
      flag.position.set(-22.5, 12.1, 19.5); b.group.add(flag);
    }
    // 树木花坛：混凝土树池+弯曲树干+暗色树冠；北沿花坛避开侧门
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3e342a, roughness: 1 });
    const leafMats = [0x2e3d2a, 0x36462e, 0x28382c].map((col) =>
      new THREE.MeshStandardMaterial({ color: col, roughness: 1, flatShading: true }));
    const tree = (tx: number, tz: number, scale: number) => {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.5, 14, 1, true),
        repeatMat(m.stone, 3, 0.4));
      ring.position.set(tx, 0.25, tz); ring.castShadow = true; b.group.add(ring);
      const soil = new THREE.Mesh(new THREE.CircleGeometry(1.12, 14),
        new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 1 }));
      soil.rotation.x = -Math.PI / 2; soil.position.set(tx, 0.46, tz); b.group.add(soil);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.3, 3.4, 8), trunkMat);
      trunk.position.set(tx, 2.1, tz); trunk.rotation.z = (prnd() - 0.5) * 0.14;
      trunk.castShadow = true; b.group.add(trunk);
      for (let i = 0; i < 4; i++) {
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 2.1, 6), trunkMat);
        const a = i * 1.7 + prnd();
        branch.position.set(tx + Math.cos(a) * 0.8, 4.1 + prnd() * 0.7, tz + Math.sin(a) * 0.8);
        branch.rotation.set(Math.sin(a) * 0.85, 0, Math.cos(a) * 0.85);
        b.group.add(branch);
      }
      for (let i = 0; i < 6; i++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry((1.25 + prnd() * 0.85) * scale, 1),
          leafMats[i % 3]);
        blob.position.set(tx + (prnd() - 0.5) * 2.6 * scale, 4.9 + prnd() * 1.7, tz + (prnd() - 0.5) * 2.6 * scale);
        blob.scale.y = 0.78; blob.castShadow = true; b.group.add(blob);
      }
      b.invisibleCollider(tx - 0.4, tx + 0.4, tz - 0.4, tz + 0.4, 0, 3.6, 'wall');
    };
    tree(-27.5, 52.5, 1.1); tree(27.5, 19.5, 1); tree(27.5, 50.5, 1.15);
    tree(-14, 52.8, 0.9); tree(14, 52.8, 0.95); tree(24.5, 17.8, 0.85);
    for (const [fx0, fx1] of [[-18, -6], [6, 18]] as const) { // 北沿花坛（避侧门±21.5与中央）
      const fw = fx1 - fx0;
      b.box(fw, 0.55, 1.1, repeatMat(m.stone, fw / 3, 0.4), (fx0 + fx1) / 2, 0.27, 16.6,
        { collide: true, shadow: true });
      b.box(fw - 0.25, 0.12, 0.9, new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 1 }),
        (fx0 + fx1) / 2, 0.58, 16.6);
      for (let i = 0; i < fw / 1.15; i++) {
        const shrub = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42 + prnd() * 0.3, 1), leafMats[i % 3]);
        shrub.position.set(fx0 + 0.7 + i * 1.15, 0.92, 16.6 + (prnd() - 0.5) * 0.3);
        shrub.scale.y = 0.75; shrub.castShadow = true; b.group.add(shrub);
      }
    }
    // 路灯：弯臂+灯头冷白光（终局绕桩照明）+灯杆底座
    for (const [lx, lz] of [[-20, 22], [20, 22], [-20, 49], [20, 49], [-6, 52], [6, 52]] as const) {
      b.cyl(0.16, 0.22, 0.7, repeatMat(m.stone, 0.6, 0.4), lx, 0.35, lz, { seg: 8, collide: true });
      b.cyl(0.05, 0.075, 5.6, m.iron, lx, 3.1, lz, { seg: 8, collide: true });
      const dirx = lx > 0 ? -1 : 1;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.7, 6), m.iron);
      arm.position.set(lx + dirx * 0.75, 5.95, lz); arm.rotation.z = Math.PI / 2 - 0.22 * dirx;
      b.group.add(arm);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.14, 0.34),
        new THREE.MeshStandardMaterial({
          color: 0x2c3438, roughness: 0.5, metalness: 0.6,
          emissive: 0xcfe2f2, emissiveIntensity: 1.6,
        }));
      head.position.set(lx + dirx * 1.45, 6.08, lz); b.group.add(head);
      b.tubeCeiling(lx + dirx * 1.45, 5.95, lz, 0);
    }
    // 落叶堆/杂物：纸箱、旧轮胎、倒伏标杆（绕桩掩体，避中央动线）
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x5a4a2c, roughness: 1 });
    for (const [lx, lz] of [[-16, 30], [13, 44], [-9, 20], [22, 34], [-22, 42]] as const) {
      const pile = new THREE.Mesh(new THREE.ConeGeometry(1.1 + prnd() * 0.5, 0.42, 12), leafMat);
      pile.position.set(lx, 0.2, lz); pile.scale.z = 0.75; pile.castShadow = true; b.group.add(pile);
    }
    for (const [tx, tz, ry] of [[-15, 46, 0.4], [17, 27, -0.3]] as const) {
      for (let i = 0; i < 3; i++) {
        const tire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.13, 8, 18),
          new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.95 }));
        tire.rotation.x = Math.PI / 2; tire.rotation.z = ry + i * 0.2;
        tire.position.set(tx + (prnd() - 0.5) * 0.15, 0.15 + i * 0.27, tz);
        tire.castShadow = true; b.group.add(tire);
      }
      b.invisibleCollider(tx - 0.5, tx + 0.5, tz - 0.5, tz + 0.5, 0, 0.95, 'wall');
    }
    b.box(1.1, 0.8, 1.1, repeatMat(m.darkWood, 1, 1), 15.5, 0.4, 45.5, { collide: true, shadow: true });
    b.box(0.85, 0.65, 0.85, repeatMat(m.darkWood, 1, 1), 15.4, 1.12, 45.6, { collide: true, shadow: true });
    for (const sx of [-1, 1]) {
      b.box(0.7, 3.8, 0.7, m.stone, sx * 2.05, 1.9, 56, { collide: true, shadow: true });
    }
    b.box(4.8, 0.45, 0.4, m.stone, 0, 3.85, 56);
    gateLeaf = new THREE.Group();
    gateLeaf.position.set(-1.7, 0, 56);
    for (let i = 0; i < 8; i++) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.3, 6), darkMat);
      bar.position.set(0.25 + i * 0.43, 1.65, 0); gateLeaf.add(bar);
    }
    for (const y2 of [0.5, 1.7, 2.9]) {
      const railBar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.08), darkMat);
      railBar.position.set(1.7, y2, 0); gateLeaf.add(railBar);
    }
    const gateLock = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x8a743c, metalness: 0.8, roughness: 0.45 }));
    gateLock.position.set(3.15, 1.45, -0.12); gateLeaf.add(gateLock);
    b.group.add(gateLeaf);
    gateCollider = { minX: -1.8, maxX: 1.8, minZ: 55.8, maxZ: 56.2, minY: 0, maxY: 3.4, blocksSight: false, tag: 'gate' };
    b.colliders.push(gateCollider);
    for (const sx of [-1, 1]) {
      const lampMat = new THREE.MeshStandardMaterial({
        color: 0x2a0d0d, emissive: 0xff2015, emissiveIntensity: 0.25, roughness: 0.4,
      });
      gateLampMats.push(lampMat);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.16), lampMat);
      lamp.position.set(sx * 2.05, 3.55, 55.6); b.group.add(lamp);
    }
    const reader = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.4, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x1c2228, emissive: 0xff2a1e, emissiveIntensity: 0.5, roughness: 0.5 }));
    reader.position.set(2.05, 1.35, 55.58); b.group.add(reader);
    gateLampMats.push(reader.material as THREE.MeshStandardMaterial);
  }

  const propGroups: Record<string, THREE.Group> = {};
  const mkProp = (id: string, x: number, y: number, z: number, build: (g: THREE.Group) => void) => {
    const g = new THREE.Group(); g.position.set(x, y, z); build(g);
    b.group.add(g); propGroups[id] = g; return g;
  };
  const paperMat = new THREE.MeshStandardMaterial({ color: 0xcfc8b4, roughness: 1, emissive: 0x4a4230, emissiveIntensity: 0.55 });
  mkProp('dutyRecord', 26.5, 0.78, 5.2, (g) => {
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.58), paperMat);
    paper.rotation.y = 0.3; g.add(paper);
  });
  desk(26.5, 0, 5.2, 0.3);
  mkProp('uvLamp', -23, 0.8, -14.5, (g) => {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.38, 12),
      new THREE.MeshStandardMaterial({ color: 0x2a2e38, roughness: 0.35, metalness: 0.6, emissive: 0x2a1650, emissiveIntensity: 0.8 }));
    body.rotation.z = Math.PI / 2.3; g.add(body);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.065, 14),
      new THREE.MeshBasicMaterial({ color: 0xb98aff }));
    lens.position.set(0.16, 0.08, 0); lens.rotation.y = Math.PI / 2.6; g.add(lens);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0x8a5aff, transparent: true, opacity: 0.1, depthWrite: false }));
    g.add(halo);
  });
  desk(-23, 0, -14.5, 0.2);
  mkProp('diary', -9, 0.78, -13.2, (g) => {
    const book = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.46),
      new THREE.MeshStandardMaterial({ color: 0x5a463c, roughness: 1, emissive: 0x2e2018, emissiveIntensity: 0.6 }));
    book.rotation.y = -0.4; g.add(book);
  });
  desk(-9, 0, -13.2, -0.2);
  mkProp('fuseBox', -13.5, 0, -17.6, (g) => {
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x4c565e, roughness: 0.55, metalness: 0.7 }));
    boxMesh.position.y = 0.28; boxMesh.castShadow = true; g.add(boxMesh);
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 16),
      new THREE.MeshStandardMaterial({ color: 0x8a743c, metalness: 0.8, roughness: 0.4 }));
    dial.rotation.x = Math.PI / 2; dial.position.set(0, 0.32, 0.32); g.add(dial);
  });
  b.invisibleCollider(-14, -13, -18, -17.2, 0, 0.6, 'wall');
  const uvDigitsCanvas = document.createElement('canvas');
  uvDigitsCanvas.width = 512; uvDigitsCanvas.height = 256;
  const uvDigitsTex = new THREE.CanvasTexture(uvDigitsCanvas);
  uvDigitsTex.colorSpace = THREE.SRGBColorSpace;
  const uvDigitsMat = new THREE.MeshBasicMaterial({
    map: uvDigitsTex, transparent: true, opacity: 0, depthWrite: false,
  });
  {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.7), uvDigitsMat);
    plane.position.set(-10, 2.0, -18.72);
    b.group.add(plane);
    blackboard(-10, 0, -18.85, 0, 4.6);
  }
  mkProp('powerPanel', 25, 0, -18.35, (g) => {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.1, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x3e4a4c, roughness: 0.6, metalness: 0.55 }));
    cab.position.y = 1.05; cab.castShadow = true; g.add(cab);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x14181c, roughness: 0.8 }));
    slot.position.set(-0.3, 1.45, 0.25); g.add(slot);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), rustMat);
    lever.position.set(0.45, 1.1, 0.3); lever.rotation.z = 0.7; g.add(lever);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x8a2a22, roughness: 0.6 }));
    knob.position.set(0.68, 0.82, 0.3); g.add(knob);
  });
  b.invisibleCollider(24.2, 25.8, -18.6, -18.1, 0, 2.1, 'wall');
  mkProp('medicalRecord', 26.5, 4.78, -3, (g) => {
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.56), paperMat);
    paper.rotation.y = -0.25; g.add(paper);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.05),
      new THREE.MeshBasicMaterial({ color: 0xa03a34 }));
    cross.position.y = 0.015; g.add(cross);
  });
  desk(26.5, 4, -3, -0.2);
  mkProp('safe', 27.5, 4, -17.7, (g) => {
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 0.75),
      new THREE.MeshStandardMaterial({ color: 0x333a40, roughness: 0.45, metalness: 0.75 }));
    boxMesh.position.y = 0.58; boxMesh.castShadow = true; g.add(boxMesh);
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.07, 18),
      new THREE.MeshStandardMaterial({ color: 0x9a8a5a, metalness: 0.85, roughness: 0.35 }));
    dial.rotation.x = Math.PI / 2; dial.position.set(0.22, 0.72, 0.4); g.add(dial);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.06), darkMat);
    handle.position.set(-0.22, 0.55, 0.4); g.add(handle);
  });
  b.invisibleCollider(27, 28, -18.1, -17.3, 4, 5.2, 'wall');

  // 11步链新道具：305危化品柜/402录音机/501暗格
  mkProp('chemCabinet', -28.2, 8, -4, (g) => {
    g.rotation.y = Math.PI / 2; // 西翼房间：柜门朝东对着房间（旧朝南贴墙侧面）
    const shellMat = new THREE.MeshStandardMaterial({ color: 0x5a4a28, roughness: 0.5, metalness: 0.6 });
    const innerMat = new THREE.MeshStandardMaterial({ color: 0x2e2a22, roughness: 0.9 });
    const panel = (w: number, h: number, d: number, x: number, y: number, z: number, mat = shellMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; g.add(m); return m;
    };
    panel(1.1, 1.9, 0.06, 0, 0.95, -0.27, innerMat); // 背板
    panel(0.06, 1.9, 0.6, -0.52, 0.95, 0); panel(0.06, 1.9, 0.6, 0.52, 0.95, 0);
    panel(1.1, 0.06, 0.6, 0, 1.87, 0); panel(1.1, 0.06, 0.6, 0, 0.03, 0);
    panel(1.0, 0.04, 0.52, 0, 0.62, 0, innerMat); // 隔层
    // 柜门（左铰链，输编号后打开）
    const door = new THREE.Group(); door.position.set(-0.55, 0, 0.3); g.add(door);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 0.05), shellMat);
    leaf.position.set(0.55, 0.95, 0); leaf.castShadow = true; door.add(leaf);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.18, 0.02),
      new THREE.MeshStandardMaterial({ color: 0xa87e22, roughness: 0.55, emissive: 0x3a2a08, emissiveIntensity: 0.7 }));
    stripe.position.set(0.55, 1.55, 0.04); door.add(stripe);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: 0.85, roughness: 0.35 }));
    handle.position.set(1.0, 0.95, 0.06); door.add(handle);
    propGroups.chemDoor = door;
    // 柜内撬棍：大号红身斜靠+弯爪+橙色光晕，开柜一眼可见
    const crow = new THREE.Group(); crow.position.set(0.02, 0.1, 0.08); crow.rotation.z = -0.32; g.add(crow);
    const crowMat = new THREE.MeshStandardMaterial({
      color: 0xb83a26, roughness: 0.38, metalness: 0.55, emissive: 0x7a1e0e, emissiveIntensity: 0.85,
    });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 1.25, 10), crowMat);
    shaft.position.y = 0.62; crow.add(shaft);
    const claw = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.034, 8, 14, Math.PI * 0.85), crowMat);
    claw.position.set(-0.1, 1.28, 0); claw.rotation.z = 2.2; crow.add(claw);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.02), crowMat);
    tip.position.set(0.05, 0.02, 0); tip.rotation.z = 0.5; crow.add(tip);
    const crowHalo = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 1.35, 10),
      new THREE.MeshBasicMaterial({ color: 0xff7a3c, transparent: true, opacity: 0.08, depthWrite: false }));
    crowHalo.position.y = 0.65; crow.add(crowHalo);
    propGroups.crowbar = crow;
    // 柜内 4F 钥匙：大号黄铜挂左侧
    const key = new THREE.Group(); key.position.set(-0.3, 1.35, 0.12); key.rotation.z = 0.25; g.add(key);
    const brass = new THREE.MeshStandardMaterial({
      color: 0xc9a24a, metalness: 0.85, roughness: 0.3, emissive: 0x6a4d12, emissiveIntensity: 0.9,
    });
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.028, 8, 18), brass); key.add(bow);
    const kshaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.34, 8), brass);
    kshaft.position.y = -0.24; key.add(kshaft);
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.03), brass);
    tooth.position.set(0.05, -0.36, 0); key.add(tooth);
    const tooth2 = tooth.clone(); tooth2.position.y = -0.27; key.add(tooth2);
    propGroups.key4f = key;
  });
  b.invisibleCollider(-28.8, -27.6, -4.4, -3.6, 8, 10, 'wall');
  mkProp('broadcastLog', -10, 12.78, -16, (g) => {
    const rec = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x2c3034, roughness: 0.45, metalness: 0.5 }));
    g.add(rec);
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 14),
      new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: 0.8, roughness: 0.35, emissive: 0x333a40, emissiveIntensity: 0.8 }));
    reel.position.set(-0.13, 0.1, 0); g.add(reel);
    const reel2 = reel.clone(); reel2.position.x = 0.13; g.add(reel2);
  });
  desk(-10, 12, -16, 0.15);
  mkProp('secret501', -28, 16, -17.8, (g) => {
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.5, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x3a3630, roughness: 0.7 }));
    boxMesh.position.y = 0.75; boxMesh.castShadow = true; g.add(boxMesh);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x14181c, roughness: 0.8 }));
    slot.position.set(0, 1.1, 0.27); g.add(slot);
    const tape = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x24303c, roughness: 0.5, emissive: 0x1a3a4a, emissiveIntensity: 0.9 }));
    tape.position.set(-0.2, 0.72, 0.28); g.add(tape);
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.02),
      new THREE.MeshStandardMaterial({ color: 0xcfd8dc, roughness: 0.4, emissive: 0x2a5a4a, emissiveIntensity: 0.9 }));
    card.position.set(0.28, 0.72, 0.28); card.rotation.z = -0.15; g.add(card);
  });
  b.invisibleCollider(-28.7, -27.3, -18.1, -17.4, 16, 17.6, 'wall');
  // 楼梯间冷灰喷漆楼层号（中央梯+两翼梯，每层）
  for (let f = 0; f < FLOORS; f++) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
    const cx = cv.getContext('2d')!;
    cx.clearRect(0, 0, 256, 256);
    cx.fillStyle = 'rgba(150,165,175,0.85)';
    cx.font = '900 170px sans-serif'; cx.textAlign = 'center';
    cx.fillText(`${f + 1}F`, 128, 185);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    for (const [px, pz, ry] of [[0, -18.7, 0], [-26.5, 14.7, Math.PI], [26.5, 14.7, Math.PI]] as const) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), mat);
      plane.position.set(px, f * F + 2.1, pz); plane.rotation.y = ry;
      b.group.add(plane);
    }
  }

  for (const d of roomDoors) {
    // 挂锁绑门扇枢轴、贴把手下方随门转动（旧版静态挂门洞中心+被距离剔除强制显示
    // =开门后锁悬在门洞中间，Ma 12-27 截图）。正反两面各一把，哪侧来都看得见。
    const lock = new THREE.Group();
    lock.name = 'doorLock';
    lock.userData.noCull = true; // visible 由锁状态驱动，剔除系统不许碰
    const w = d.leafW ?? d.width - 0.06;
    lock.position.set(w - 0.14, 0.9, 0); // 把手正下方（把手 local x=w-0.14,y=1.05）
    const haspMat = new THREE.MeshStandardMaterial({ color: 0x3c4145, metalness: 0.7, roughness: 0.55 });
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x6e5c34, metalness: 0.75, roughness: 0.5 });
    const shackleMat = new THREE.MeshStandardMaterial({ color: 0x8b9094, metalness: 0.85, roughness: 0.4 });
    for (const side of [1, -1]) {
      const asm = new THREE.Group();
      asm.position.z = side * 0.08;
      if (side < 0) asm.rotation.y = Math.PI;
      const hasp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.02), haspMat);
      hasp.position.set(0, 0.12, -0.03); asm.add(hasp); // 横门闩扣板贴门扇面
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, 0.04), bodyMat);
      body.position.y = -0.02; asm.add(body);
      const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.009, 6, 12, Math.PI), shackleMat);
      shackle.position.y = 0.03; asm.add(shackle);
      lock.add(asm);
    }
    lock.visible = false;
    d.pivot.add(lock);
    d.lockMesh = lock;
  }

  const sideDoorColliders: PuzzleData['sideDoorColliders'] = [];
  const sideDoorLeaves: THREE.Group[] = [];
  const sideExits = [-21.5, 21.5].map((sx, i) => {
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0x330d0d, emissive: 0xff2a1e, emissiveIntensity: 1.6, roughness: 0.4,
    });
    // 门框只做边框（整块实心板会让开门后穿模）
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3f42, roughness: 0.6, metalness: 0.5 });
    for (const [fw, fh, fx, fy] of [[0.16, 2.7, sx - 0.88, 1.35], [0.16, 2.7, sx + 0.88, 1.35], [1.92, 0.18, sx, 2.68]] as const) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 0.16), frameMat);
      frame.position.set(fx, fy, 15.12); b.group.add(frame);
    }
    const leaf = new THREE.Group();
    leaf.position.set(sx - 0.8, 0, 15);
    const leafMesh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.5, 0.09), darkMat);
    leafMesh.position.set(0.8, 1.25, 0); leafMesh.castShadow = true; leaf.add(leafMesh);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.09, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.35, metalness: 0.8 }));
    bar.position.set(0.8, 1.05, -0.1); leaf.add(bar);
    b.group.add(leaf);
    sideDoorLeaves.push(leaf);
    const col: PuzzleData['sideDoorColliders'][number] = {
      minX: sx - 0.85, maxX: sx + 0.85, minZ: 14.82, maxZ: 15.18,
      minY: 0, maxY: 2.6, blocksSight: true, tag: 'sidedoor',
    };
    b.colliders.push(col);
    sideDoorColliders.push(col);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.1), lampMat);
    lamp.position.set(sx, 2.88, 14.82); b.group.add(lamp);
    b.exitSign(sx, 3.15, 14.84, Math.PI);
    return {
      id: i, name: i === 0 ? '西翼操场侧门' : '东翼操场侧门',
      pos: new THREE.Vector3(sx, 0, 15), lampMat,
    };
  });
  const doorIdByCode: Record<string, number> = {};
  ROOMS.forEach((r, i) => { doorIdByCode[r.code] = roomDoors[i].id; });
  const stairDoorIds: { floor: number; id: number }[] = [];
  for (let f = 0; f < FLOORS; f++) {
    const base = ROOMS.length + f * 5;
    stairDoorIds.push(
      { floor: f, id: roomDoors[base].id },
      { floor: f, id: roomDoors[base + 1].id },
      { floor: f, id: roomDoors[base + 2].id },
    );
  }
  const uvChemCanvas = document.createElement('canvas');
  uvChemCanvas.width = 512; uvChemCanvas.height = 256;
  const uvChemTex = new THREE.CanvasTexture(uvChemCanvas);
  uvChemTex.colorSpace = THREE.SRGBColorSpace;
  const uvChemMat = new THREE.MeshBasicMaterial({
    map: uvChemTex, transparent: true, opacity: 0, depthWrite: false,
  });
  {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), uvChemMat);
    plane.position.set(-27.82, 9.5, -4); plane.rotation.y = Math.PI / 2;
    b.group.add(plane);
  }
  const puzzle: PuzzleData = {
    points: [
      { id: 'dutyRecord', pos: new THREE.Vector3(26.5, 0.8, 5.2), label: '阅读值班记录' },
      { id: 'uvLamp', pos: new THREE.Vector3(-23, 0.8, -14.5), label: '拿取 UV 紫光灯' },
      { id: 'diary', pos: new THREE.Vector3(-9, 0.8, -13.2), label: '翻看残缺日记' },
      { id: 'uvWall', pos: new THREE.Vector3(-10, 1.4, -17.2), label: '用 UV 照墙面' },
      { id: 'fuseBox', pos: new THREE.Vector3(-13.5, 0.4, -17.6), label: '铁皮密码箱' },
      { id: 'powerPanel', pos: new THREE.Vector3(25, 1.1, -18.1), label: '104 配电柜' },
      { id: 'medicalRecord', pos: new THREE.Vector3(26.5, 4.8, -3), label: '翻找病历单' },
      { id: 'safe', pos: new THREE.Vector3(27.5, 4.6, -17.7), label: '教务处保险箱' },
      { id: 'chemCabinet', pos: new THREE.Vector3(-28.2, 8.9, -4), label: '危化品柜' },
      { id: 'pry402', pos: new THREE.Vector3(-12.5, 13.1, -11.2), label: '402 广播室门' },
      { id: 'broadcastLog', pos: new THREE.Vector3(-10, 12.8, -16), label: '录音日志' },
      { id: 'lock501', pos: new THREE.Vector3(-20.5, 17.1, -11.2), label: '501 锁具' },
      { id: 'secret501', pos: new THREE.Vector3(-28, 16.9, -17.8), label: '校长室暗格' },
      { id: 'gate', pos: new THREE.Vector3(0, 1.2, 55.2), label: '操场中央铁门' },
    ],
    doorIdByCode, stairDoorIds,
    uvDigitsMat, uvDigitsCanvas, uvChemMat, uvChemCanvas,
    sideDoorColliders, sideDoorLeaves,
    gatePos: new THREE.Vector3(0, 0, 56),
    gateCollider, gateLeaf, gateLampMats,
    propGroups,
  };

  // ---------- 警报灯 ----------
  const alarmMats: THREE.MeshStandardMaterial[] = [];
  const switchPoints = [
    buildSwitchPoint(b, 0, '104配电监控室合闸', 28, 0, -18.72, 0),
    buildSwitchPoint(b, 1, '508顶层电控室合闸', 29.72, 16, 5.5, -Math.PI / 2),
  ];
  for (let f = 0; f < FLOORS; f++) {
    buildAlarmLamp(b, -12, f * F + 3.3, -11.2, 0, alarmMats);
    buildAlarmLamp(b, 12, f * F + 3.3, -11.2, 0, alarmMats);
    buildAlarmLamp(b, -22.7, f * F + 3.3, 5.5, Math.PI / 2, alarmMats);
    buildAlarmLamp(b, 22.7, f * F + 3.3, 5.5, -Math.PI / 2, alarmMats);
  }

  // ---------- 画质升级（参考《十四樓》）：实用光源光池/湿地面/体积光/暖窗/道具密度 ----------
  // 重效果进 fxGroup（引擎按画质档整组开关：中/低档关保帧率）；
  // 便宜静态道具（对联/海报/管道/纸片/墙渍）常驻。全部无碰撞、不挡门洞/楼梯口。
  const fxGroup = new THREE.Group();
  fxGroup.name = 'schoolFx';
  {
    let seedN = 1234567;
    const rnd = () => { seedN = (seedN * 1103515245 + 12345) & 0x7fffffff; return seedN / 0x7fffffff; };
    const push = (arr: THREE.BufferGeometry[], geo: THREE.BufferGeometry,
      x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1) => {
      const m4 = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(s, s, s));
      geo.applyMatrix4(m4);
      arr.push(geo);
    };
    const merged = (arr: THREE.BufferGeometry[], mat: THREE.Material, parent: THREE.Object3D) => {
      if (!arr.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(arr)!, mat);
      parent.add(mesh);
    };
    // 走廊灯位（与 tubeCeiling 布点一致）：北走廊 x 向、翼走廊 z 向
    const tubePts: { x: number; y: number; z: number; axis: 'x' | 'z' }[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (const x of [-24, -12, 0, 12, 24]) tubePts.push({ x, y: f * F, z: -9.75, axis: 'x' });
      for (const z of [-4, 4, 12]) {
        tubePts.push({ x: -21.5, y: f * F, z, axis: 'z' });
        tubePts.push({ x: 21.5, y: f * F, z, axis: 'z' });
      }
    }
    // 假体积光锥：灯下加色锥体，shader 按高度+视角衰减边缘（纯透明锥会像实心三角板）
    const cones: THREE.BufferGeometry[] = [];
    for (const p of tubePts) {
      push(cones, new THREE.ConeGeometry(1.15, 3.35, 18, 1, true), p.x, p.y + 1.88, p.z);
    }
    merged(cones, new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, fog: false,
      uniforms: { uColor: { value: new THREE.Color(0x8fc4f2) } },
      vertexShader: /* glsl */`
        varying vec3 vWorld; varying vec3 vNormal;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        varying vec3 vWorld; varying vec3 vNormal;
        void main() {
          float h = fract(vWorld.y / 4.0) * 4.0; // 锥在本层内的高度 0.2..3.55
          float vFade = smoothstep(0.15, 1.1, h) * smoothstep(3.6, 2.6, h);
          vec3 viewDir = normalize(cameraPosition - vWorld);
          float rim = abs(dot(normalize(vNormal), viewDir));
          float a = vFade * pow(rim, 1.6) * 0.032;
          gl_FragColor = vec4(uColor, a);
        }`,
    }), fxGroup);
    // 湿地面高光条：灯下纵向 streak（渐变 alpha 贴图伪造积水反射）
    const streakTex = (() => {
      const cv = document.createElement('canvas'); cv.width = 64; cv.height = 256;
      const ctx = cv.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.85)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 256);
      const g2 = ctx.createLinearGradient(0, 0, 64, 0);
      g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.5, 'rgba(0,0,0,0)');
      g2.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = g2; ctx.fillRect(0, 0, 64, 256);
      const tex = new THREE.CanvasTexture(cv);
      return tex;
    })();
    const coldStreaks: THREE.BufferGeometry[] = [];
    for (const p of tubePts) {
      push(coldStreaks, new THREE.PlaneGeometry(1.45, 6.2), p.x, p.y + 0.055, p.z,
        -Math.PI / 2, 0, p.axis === 'x' ? Math.PI / 2 : 0);
    }
    merged(coldStreaks, new THREE.MeshBasicMaterial({
      map: streakTex, color: 0x7fb2e8, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }), fxGroup);
    // 暖窗光：部分教室门上气窗透暖黄光（冷暖对比）+ 地面暖色 streak
    const warmWins: THREE.BufferGeometry[] = [];
    const warmStreaks: THREE.BufferGeometry[] = [];
    ROOMS.forEach((r, i) => {
      if ((i * 7 + r.floor * 3) % 5 !== 0) return; // 昏暗轮:约 1/5 教室透暖光,大半全黑
      const y = r.floor * F;
      // 门侧教室窗透暖光（避开门牌/对联：切向偏 1.65m）
      const tx = r.door.nz, tz = r.door.nx;
      const wx = r.door.x + tx * 1.65 + r.door.nx * 0.21;
      const wz = r.door.z + tz * 1.65 + r.door.nz * 0.21;
      push(warmWins, new THREE.PlaneGeometry(0.9, 1.15), wx, y + 2.05, wz,
        0, Math.atan2(r.door.nx, r.door.nz), 0);
      push(warmStreaks, new THREE.PlaneGeometry(0.9, 3.2),
        wx + r.door.nx * 1.6, y + 0.06, wz + r.door.nz * 1.6,
        -Math.PI / 2, 0, Math.atan2(r.door.nx, r.door.nz));
    });
    const warmTex = (() => { // 暖窗：窗框十字+半拉窗帘+污渍，不是平板黄块
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 160;
      const ctx = cv.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, 0, 160);
      g.addColorStop(0, '#ffc98a'); g.addColorStop(0.6, '#f0a558'); g.addColorStop(1, '#c47c3a');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 160);
      ctx.fillStyle = 'rgba(90,52,30,0.55)'; // 窗帘影
      ctx.fillRect(0, 0, 34, 160); ctx.fillRect(96, 0, 32, 110);
      ctx.fillStyle = '#2c2620'; // 窗框
      ctx.fillRect(60, 0, 8, 160); ctx.fillRect(0, 76, 128, 8);
      ctx.strokeStyle = '#241e18'; ctx.lineWidth = 10; ctx.strokeRect(0, 0, 128, 160);
      ctx.fillStyle = 'rgba(40,30,22,0.35)';
      ctx.fillRect(70, 110, 58, 50);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    })();
    const warmMat = new THREE.MeshBasicMaterial({ map: warmTex, color: 0xffd9ae });
    warmMat.color.multiplyScalar(0.75); // 昏暗轮:暖窗压暗,不再超亮泛光
    merged(warmWins, warmMat, fxGroup);
    merged(warmStreaks, new THREE.MeshBasicMaterial({
      map: streakTex, color: 0xff9a4d, transparent: true, opacity: 0.16, // 昏暗轮:暖窗地面光晕压暗
      blending: THREE.AdditiveBlending, depthWrite: false,
    }), fxGroup);
    // 走廊尽头青色微光锚点（看不到头的压迫感）
    const endGlows: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      const y = f * F + 1.8;
      push(endGlows, new THREE.PlaneGeometry(3.4, 3.6), -29.55, y, -9.75, 0, Math.PI / 2, 0);
      push(endGlows, new THREE.PlaneGeometry(3.4, 3.6), 29.55, y, -9.75, 0, -Math.PI / 2, 0);
      push(endGlows, new THREE.PlaneGeometry(3, 3.6), -21.5, y, 14.55, 0, Math.PI, 0);
      push(endGlows, new THREE.PlaneGeometry(3, 3.6), 21.5, y, 14.55, 0, Math.PI, 0);
    }
    const glowTex2 = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const ctx = cv.getContext('2d')!;
      const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(cv);
    })();
    merged(endGlows, new THREE.MeshBasicMaterial({
      map: glowTex2, color: 0x2e7d86, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }), fxGroup);
    // 走廊积水洼（镜面湿斑，映手电/灯光）
    const puddles: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (let i = 0; i < 7; i++) {
        const north = i < 5;
        const px = north ? -26 + rnd() * 52 : (i % 2 ? -21.5 : 21.5) + (rnd() - 0.5);
        const pz = north ? -9.75 + (rnd() - 0.5) * 1.6 : -6 + rnd() * 18;
        push(puddles, new THREE.CircleGeometry(0.45 + rnd() * 0.55, 16),
          px, f * F + 0.045, pz, -Math.PI / 2, 0, rnd() * 3, 1);
      }
    }
    merged(puddles, new THREE.MeshStandardMaterial({
      color: 0x46586a, roughness: 0.12, metalness: 0.25, envMapIntensity: 1.3,
      transparent: true, opacity: 0.35,
    }), fxGroup);
    // 光束浮尘：只撒走廊体积内（手电/灯下可见）
    {
      const N = 0; // Ma 12-27晚:光束浮尘一并关掉,不留白点
      const pos = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const f = Math.floor(rnd() * FLOORS);
        const zone = rnd();
        if (zone < 0.6) { pos[i * 3] = -29 + rnd() * 58; pos[i * 3 + 2] = -11.2 + rnd() * 3; }
        else if (zone < 0.8) { pos[i * 3] = -22.8 + rnd() * 2.6; pos[i * 3 + 2] = -7 + rnd() * 21; }
        else { pos[i * 3] = 20.2 + rnd() * 2.6; pos[i * 3 + 2] = -7 + rnd() * 21; }
        pos[i * 3 + 1] = f * F + 0.2 + rnd() * 3.2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const dc2 = document.createElement('canvas'); dc2.width = dc2.height = 64;
      const dctx2 = dc2.getContext('2d')!;
      const dg2 = dctx2.createRadialGradient(32, 32, 0, 32, 32, 32);
      dg2.addColorStop(0, 'rgba(255,255,255,0.9)');
      dg2.addColorStop(0.4, 'rgba(255,255,255,0.35)');
      dg2.addColorStop(1, 'rgba(255,255,255,0)');
      dctx2.fillStyle = dg2; dctx2.fillRect(0, 0, 64, 64);
      fxGroup.add(new THREE.Points(geo, new THREE.PointsMaterial({
        color: 0xafc4d8, size: 0.01, map: new THREE.CanvasTexture(dc2),
        transparent: true, opacity: 0.1,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })));
    }
    // ---- 常驻道具密度（便宜静态件，贴墙/贴地，不挡路）----
    // 红对联：教室门两侧（唯一饱和红锚点）
    const coupletTex = (() => {
      const cv = document.createElement('canvas'); cv.width = 64; cv.height = 320;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#7e1f1a'; ctx.fillRect(0, 0, 64, 320);
      ctx.fillStyle = 'rgba(20,14,10,0.88)';
      ctx.font = 'bold 40px serif'; ctx.textAlign = 'center';
      '勤学苦练'.split('').forEach((ch, i) => ctx.fillText(ch, 32, 58 + i * 72));
      ctx.fillStyle = 'rgba(30,30,34,0.35)'; // 污损
      ctx.fillRect(0, 210, 64, 60); ctx.fillRect(38, 40, 26, 90);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    })();
    const couplets: THREE.BufferGeometry[] = [];
    for (const r of ROOMS) {
      const y = r.floor * F;
      const tx = r.door.nz, tz = r.door.nx; // 门面切向
      for (const s of [-1, 1]) {
        push(couplets, new THREE.PlaneGeometry(0.24, 1.55),
          r.door.x + tx * s * 1.02 + r.door.nx * 0.21,
          y + 1.5,
          r.door.z + tz * s * 1.02 + r.door.nz * 0.21,
          0, Math.atan2(r.door.nx, r.door.nz), (rnd() - 0.5) * 0.04);
      }
    }
    merged(couplets, new THREE.MeshStandardMaterial({ map: coupletTex, roughness: 0.95 }), b.group);
    // 褪色标语海报（北走廊墙面，避开门洞/公告栏/储物柜）
    const posterTex = (() => {
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#6d7276'; ctx.fillRect(0, 0, 256, 160);
      ctx.fillStyle = 'rgba(126,31,26,0.75)'; ctx.fillRect(0, 0, 256, 44);
      ctx.fillStyle = 'rgba(220,222,218,0.8)';
      ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('好好学习', 128, 34);
      ctx.fillStyle = 'rgba(40,44,48,0.55)';
      for (let i = 0; i < 4; i++) ctx.fillRect(28, 66 + i * 22, 200 - i * 26, 9);
      ctx.fillStyle = 'rgba(24,28,30,0.4)';
      ctx.fillRect(150, 90, 106, 70);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    })();
    const posters: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (const px of [-17.2, 17.2, -8.6, 8.6]) {
        push(posters, new THREE.PlaneGeometry(1.7, 1.05), px, f * F + 1.95, -11.29,
          0, 0, (rnd() - 0.5) * 0.05);
      }
      for (const sx of [-1, 1]) {
        push(posters, new THREE.PlaneGeometry(1.7, 1.05), sx * 22.79, f * F + 1.95, 0.5,
          0, sx < 0 ? Math.PI / 2 : -Math.PI / 2, (rnd() - 0.5) * 0.05);
      }
    }
    merged(posters, new THREE.MeshStandardMaterial({ map: posterTex, color: 0x7e888e, roughness: 1 }), b.group);
    // 天花锈管道（走廊顶角长管+支管）
    const pipes: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      const y = f * F;
      push(pipes, new THREE.CylinderGeometry(0.07, 0.07, 58, 8), 0, y + 3.38, -11.05, 0, 0, Math.PI / 2);
      push(pipes, new THREE.CylinderGeometry(0.045, 0.045, 58, 6), 0, y + 3.2, -11.12, 0, 0, Math.PI / 2);
      for (const sx of [-1, 1]) {
        push(pipes, new THREE.CylinderGeometry(0.07, 0.07, 22, 8), sx * 22.75, y + 3.38, 3.5, Math.PI / 2, 0, 0);
      }
    }
    merged(pipes, rustMat, b.group);
    // 散落纸片/掉落吊顶板（走廊地面）
    const papers: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (let i = 0; i < 26; i++) {
        const north = rnd() < 0.65;
        const px = north ? -28 + rnd() * 56 : (rnd() < 0.5 ? -21.5 : 21.5) + (rnd() - 0.5) * 2;
        const pz = north ? -9.75 + (rnd() - 0.5) * 2.6 : -6 + rnd() * 19;
        push(papers, new THREE.PlaneGeometry(0.3, 0.42), px, f * F + 0.04 + rnd() * 0.012, pz,
          -Math.PI / 2, 0, rnd() * 3.14);
      }
    }
    merged(papers, new THREE.MeshStandardMaterial({
      color: 0x9aa0a2, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1,
    }), b.group);
    // 墙面水渍霉斑贴花（北走廊+翼走廊墙面）
    const wallStains: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (let i = 0; i < 10; i++) {
        push(wallStains, new THREE.PlaneGeometry(1.4 + rnd() * 1.6, 1.6 + rnd() * 1.4),
          -28 + rnd() * 56, f * F + 0.9 + rnd() * 1.8, -11.3, 0, 0, rnd() * 3.14);
      }
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          push(wallStains, new THREE.PlaneGeometry(1.4 + rnd() * 1.4, 1.6 + rnd() * 1.2),
            sx * 22.8, f * F + 0.9 + rnd() * 1.8, -5 + rnd() * 17,
            0, sx < 0 ? Math.PI / 2 : -Math.PI / 2, rnd() * 3.14);
        }
      }
    }
    merged(wallStains, m.stain, b.group);
    // 写实化细节：走廊踢脚线（墙根暗压条，遮墙地接缝）+ 教室门框压条 + 天花水渍
    const skirt: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      const y = f * F;
      push(skirt, new THREE.BoxGeometry(59.6, 0.14, 0.04), 0, y + 0.07, -11.32);
      push(skirt, new THREE.BoxGeometry(59.6, 0.14, 0.04), 0, y + 0.07, -8.18);
      for (const sx of [-1, 1]) {
        push(skirt, new THREE.BoxGeometry(0.04, 0.14, 22.6), sx * 22.82, y + 0.07, 3.5);
        push(skirt, new THREE.BoxGeometry(0.04, 0.14, 22.6), sx * 20.18, y + 0.07, 3.5);
      }
    }
    merged(skirt, darkMat, b.group);
    const trims: THREE.BufferGeometry[] = [];
    for (const r of ROOMS) {
      const y = r.floor * F;
      const tx = r.door.nz, tz = r.door.nx;
      const ry = Math.atan2(r.door.nx, r.door.nz);
      for (const sd of [-1, 1]) {
        push(trims, new THREE.BoxGeometry(0.09, 2.56, 0.05),
          r.door.x + tx * sd * 0.82 + r.door.nx * 0.2, y + 1.28,
          r.door.z + tz * sd * 0.82 + r.door.nz * 0.2, 0, ry, 0);
      }
      push(trims, new THREE.BoxGeometry(1.73, 0.09, 0.05),
        r.door.x + r.door.nx * 0.2, y + 2.6, r.door.z + r.door.nz * 0.2, 0, ry, 0);
    }
    merged(trims, rustMat, b.group);
    const ceilStains: THREE.BufferGeometry[] = [];
    for (let f = 0; f < FLOORS; f++) {
      for (let i = 0; i < 7; i++) {
        push(ceilStains, new THREE.PlaneGeometry(1.6 + rnd() * 2, 1.6 + rnd() * 2),
          -27 + rnd() * 54, f * F + 3.58, -9.75 + (rnd() - 0.5) * 2.4,
          Math.PI / 2, 0, rnd() * 3.14);
      }
    }
    merged(ceilStains, m.stain, b.group);

    // 写实第三轮:墙面污渍/水痕贴花打散贴图重复(走廊双墙,避门洞)
    {
      const decals: THREE.BufferGeometry[] = [];
      const doorXs = ROOMS.filter((r) => r.door.z < -7 && r.door.z > -13).map((r) => r.door.x);
      for (let f = 0; f < FLOORS; f++) {
        for (let i = 0; i < 34; i++) {
          const x = -28 + rnd() * 56;
          if (doorXs.some((dx) => Math.abs(dx - x) < 1.4)) continue;
          const northWall = rnd() < 0.5;
          push(decals, new THREE.PlaneGeometry(0.9 + rnd() * 2.2, 0.7 + rnd() * 1.9),
            x, f * F + 0.5 + rnd() * 2.6, northWall ? -11.34 : -8.16,
            0, northWall ? 0 : Math.PI, (rnd() - 0.5) * 0.2);
        }
        for (const sx of [-1, 1]) for (let i = 0; i < 12; i++) {
          const z = -6 + rnd() * 19;
          push(decals, new THREE.PlaneGeometry(0.9 + rnd() * 2, 0.7 + rnd() * 1.8),
            sx * 21.5 + (rnd() < 0.5 ? -1.34 : 1.34), f * F + 0.5 + rnd() * 2.6, z,
            0, rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2, (rnd() - 0.5) * 0.2);
        }
      }
      merged(decals, m.stain, b.group);
      // 天花管道+电线:走廊顶双管+垂线(合并零碰撞)
      const pipes: THREE.BufferGeometry[] = [];
      for (let f = 0; f < FLOORS; f++) {
        for (const dz of [-10.9, -8.6]) {
          push(pipes, new THREE.CylinderGeometry(0.055, 0.055, 58, 8), 0, f * F + 3.42, dz, 0, 0, Math.PI / 2);
        }
        for (const sx of [-21.5]) {
          push(pipes, new THREE.CylinderGeometry(0.05, 0.05, 22, 8), sx - 1.1, f * F + 3.42, 3.5, Math.PI / 2, 0, 0);
          push(pipes, new THREE.CylinderGeometry(0.05, 0.05, 22, 8), -sx + 1.1, f * F + 3.42, 3.5, Math.PI / 2, 0, 0);
        }
        for (let i = 0; i < 9; i++) { // 垂落电线
          const x = -26 + rnd() * 52, len = 0.4 + rnd() * 0.9;
          push(pipes, new THREE.CylinderGeometry(0.012, 0.012, len, 5),
            x, f * F + 3.55 - len / 2, -9.75 + (rnd() - 0.5) * 2, (rnd() - 0.5) * 0.35, 0, (rnd() - 0.5) * 0.35);
        }
      }
      merged(pipes, m.iron, b.group);
      // 地面磨损路径:走廊中央人流磨亮/磨黑带(半透明长条分段错位)
      const wear: THREE.BufferGeometry[] = [];
      for (let f = 0; f < FLOORS; f++) {
        for (let x = -27; x < 27; x += 3.1) {
          push(wear, new THREE.PlaneGeometry(3.2, 1.15 + rnd() * 0.5),
            x + (rnd() - 0.5) * 0.4, f * F + 0.055, -9.75 + (rnd() - 0.5) * 0.35, -Math.PI / 2, 0, (rnd() - 0.5) * 0.06);
        }
        for (const sx of [-21.5, 21.5]) for (let z = -6; z < 13; z += 3.1) {
          push(wear, new THREE.PlaneGeometry(1.1 + rnd() * 0.4, 3.2),
            sx + (rnd() - 0.5) * 0.3, f * F + 0.055, z, -Math.PI / 2, 0, (rnd() - 0.5) * 0.06);
        }
      }
      merged(wear, new THREE.MeshStandardMaterial({
        color: 0x14181a, roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.34,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
      }), fxGroup);
      // 房间杂物密度:书堆/纸箱/倒椅影(贴墙,避门)
      const clutter: THREE.BufferGeometry[] = [];
      for (const r of ROOMS) {
        if (r.type === 'toilet') continue;
        const y = r.floor * F;
        for (let i = 0; i < 4; i++) {
          const px = r.x0 + 0.7 + rnd() * Math.max(1, (r.x1 - r.x0 - 1.4));
          const pz = (rnd() < 0.5 ? r.z0 + 0.55 : r.z1 - 0.55);
          if (Math.hypot(px - r.door.x, pz - r.door.z) < 1.8) continue;
          push(clutter, new THREE.BoxGeometry(0.42, 0.16 + rnd() * 0.22, 0.32),
            px, y + 0.12, pz, 0, rnd() * 3, 0);
        }
      }
      merged(clutter, m.darkWood, b.group);
    }
  }

  // ---------- 学校下雨（Ma 12-27:室外中庭/操场/窗外下雨,室内不下）----------
  const rain = (() => {
    const N = 2600;
    const pos = new Float32Array(N * 3);
    const speeds = new Float32Array(N);
    // 室外区:中庭(-20..20,-8..15) 操场(-30..30,15..56) 北立面外(-32..32,-26..-19) 东西外侧
    const zones: [number, number, number, number, number][] = [
      [-20, 20, -8, 15, 0.42], [-30, 30, 15, 56, 0.34],
      [-32, 32, -26, -19.2, 0.14], [-38, -30.2, -19, 15, 0.05], [30.2, 38, -19, 15, 0.05],
    ];
    for (let i = 0; i < N; i++) {
      let r = Math.random(), z = zones[0];
      for (const zn of zones) { if (r < zn[4]) { z = zn; break; } r -= zn[4]; }
      pos[i * 3] = z[0] + Math.random() * (z[1] - z[0]);
      pos[i * 3 + 1] = Math.random() * 22;
      pos[i * 3 + 2] = z[2] + Math.random() * (z[3] - z[2]);
      speeds[i] = 11 + Math.random() * 6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const cv = document.createElement('canvas'); cv.width = 16; cv.height = 64;
    const ctx = cv.getContext('2d')!;
    const gr = ctx.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(190,210,230,0)');
    gr.addColorStop(0.5, 'rgba(190,210,230,0.85)');
    gr.addColorStop(1, 'rgba(190,210,230,0)');
    ctx.fillStyle = gr; ctx.fillRect(7, 0, 2, 64);
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xaec6da, size: 0.15, map: new THREE.CanvasTexture(cv),
      transparent: true, opacity: 0.42, depthWrite: false,
    }));
    pts.frustumCulled = false;
    pts.userData.speeds = speeds;
    pts.userData.top = 22;
    b.group.add(pts);
    return pts;
  })();

  b.group.add(fxGroup);

  return {
    mapId: 'school',
    group: b.group,
    colliders: b.colliders,
    keys, keySpots, notes, wardrobes, roomDoors,
    candles: b.candles,
    waypoints, edges, ghostSpawns,
    rooms: mapRooms,
    doorways: mapDoorways,
    doorPos: new THREE.Vector3(0, 0, 14.4),
    sideExits, switchPoints, alarmMats, puzzle,
    windowGlass: glassMat, // 闪电时全部窗户玻璃同步闪白
    doorChains: gateChains,
    dust,
    fxGroup,
    rain,
    auditMeshes,
    standables: b.standables,
    studentStats,
  };
}
