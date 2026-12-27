/** 第4图 SHE MUST LIVE（旧宅守夜）— 按 Ma 结构图蓝图搭建：
 * 1F/2F 16×12.5m（H3.0/2.8），B1 8.5×6.5m（H2.4），前院 12×15m 铁门 5.5×3.2。
 * 玄关3.5×2.8锁死大门/客厅破沙发壁炉驱魔石雕祭坛/左翼书房监控4.5×4.6/
 * 后门走廊1.2m/右翼厨房杂物4.2×5；2F女儿卧室4.8×4.5附身床加固窗/走廊1.8m/
 * 主卧4.5×4.2镜面梳妆台落地钟/浴室；B1发电机电池架仪式盐爬行区冷藏冰柜单向窄楼梯。
 * 斑驳墙纸剥落灰泥/做旧木地板/磨损老家具/实用光死角，只借氛围不抄素材。 */
import * as THREE from 'three';
import {
  Builder, hasLineOfSight, type CastleData, type MapRoom, type RoomDoor,
  type Wardrobe, type Waypoint, type GhostSpawnCandidate,
} from './castle';

export const HOUSE = { halfW: 8, halfD: 6.25, floorH: 4, yardZ: -21.25 };
const F = 4; // 楼层节距（系统层高）；室内净高靠吊顶面板 B1 2.4/1F 3.0/2F 2.8
// 2F楼梯 x[1.9,3.4]宽1.5 z[-6.25北高 -> -0.25南低]；B1窄楼梯宽1.3 z[4.95,6.25] x[1.8西低 -> 7.8东高]
export function houseGroundCandidates(x: number, z: number, standables: { cx: number; cz: number; hw: number; hd: number; cos: number; sin: number; topY: number }[], includeFurniture = true): number[] {
  let out = [0, F, F * 2];
  if (x >= 1.82 && x <= 3.48 && z >= -6.25 && z <= -0.25) {
    // 梯井内只给坡面/踏面候选：绝不给 1F/2F 楼板，否则掉进梯井沟/吸附穿层
    const u = Math.min(1, Math.max(0, (-0.25 - z) / 6));
    const idx = Math.min(19, Math.floor(u * 20));
    out = [F + u * F, F + (idx + 1) * 0.2];
  }
  if (x >= 1.8 && x <= 7.8 && z >= 4.92 && z <= 6.28) {
    const u = Math.min(1, Math.max(0, (x - 1.8) / 6));
    const idx = Math.min(19, Math.floor(u * 20));
    out = [u * F, (idx + 1) * 0.2];
  }
  if (includeFurniture) {
    for (const st of standables) {
      const dx = x - st.cx, dz = z - st.cz;
      if (dx * dx + dz * dz > 9) continue;
      const lx = dx * st.cos - dz * st.sin;
      const lz = dx * st.sin + dz * st.cos;
      if (Math.abs(lx) <= st.hw + 0.1 && Math.abs(lz) <= st.hd + 0.1) out.push(st.topY);
    }
  }
  return out;
}

export function buildHouse(b: Builder): CastleData {
  const m = b.mats;
  const roomDoors: RoomDoor[] = [];
  const wardrobes: Wardrobe[] = [];
  const rooms: MapRoom[] = [];
  const doorways: CastleData['doorways'] = [];
  const houseWindows: NonNullable<CastleData['houseWindows']> = [];
  let doorId = 0, wid = 0;
  const gap = (c: number, w = 1.15): [number, number] => [c - w / 2, c + w / 2];
  const addDoor = (floor: number, x: number, z: number, nx: number, nz: number, label: string) => {
    const d = b.roomDoor(doorId++, floor, x, floor * F, z, nx, nz, 1.15, 1, (doorId % 3 === 0 ? 0.45 : 0), label);
    roomDoors.push(d);
    doorways.push({ floor, x, z, nx, nz });
    return d;
  };
  const coldLamp = new THREE.MeshStandardMaterial({
    color: 0x2a3438, emissive: 0xbfe0f2, emissiveIntensity: 1.1, roughness: 0.5,
  });
  const practical = new THREE.MeshStandardMaterial({ // 床头灯/壁灯实用光（冷白，不暖黄）
    color: 0x3a4046, emissive: 0xd6e6ee, emissiveIntensity: 1.5, roughness: 0.6,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x0c1418, emissive: 0x9fd4e8, emissiveIntensity: 0.85, roughness: 0.35,
  });
  const mirrorMat = new THREE.MeshStandardMaterial({
    color: 0x9fb4bc, metalness: 1, roughness: 0.06, envMapIntensity: 2.2,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x36444c, emissive: 0x8fa8bc, emissiveIntensity: 0.35,
    roughness: 0.18, metalness: 0.15, envMapIntensity: 1.6,
  });
  const wall = (axis: 'x' | 'z', fixed: number, a0: number, a1: number, y: number,
    gaps: [number, number][] = []) =>
    b.wall(axis, fixed, a0, a1, y, gaps, m.plaster, 0.3, { height: F, doorH: 2.2 });
  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number, mat = m.floor) => {
    b.box(x1 - x0, 0.3, z1 - z0, [m.plaster, m.plaster, mat, m.ceiling, m.plaster, m.plaster],
      (x0 + x1) / 2, topY - 0.15, (z0 + z1) / 2);
  };
  /** 吊顶面板（蓝图净高）+ 踢脚线 */
  const ceiling = (x0: number, x1: number, z0: number, z1: number, y: number) =>
    b.box(x1 - x0, 0.12, z1 - z0, m.ceiling, (x0 + x1) / 2, y + 0.06, (z0 + z1) / 2);
  const skirting = (x: number, y: number, z: number, len: number, alongX: boolean) =>
    b.box(alongX ? len : 0.06, 0.16, alongX ? 0.06 : len, m.darkWood, x, y + 0.08, z);

  /** 可开关窗：窗框+滑动窗扇+织物窗帘（id>=0 可交互） */
  const addWindow = (id: number, x: number, y: number, z: number, south: boolean, bolted = false) => {
    const dir = south ? -1 : 1;
    b.box(1.5, 1.7, 0.1, m.darkWood, x, y + 1.75, z);
    const sash = new THREE.Group();
    sash.position.set(x, y + 1.75, z + dir * 0.07);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.5, 0.04), glassMat);
    sash.add(glass);
    for (const bx of [-0.43, 0, 0.43]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.5, 0.06), m.darkWood);
      bar.position.x = bx; sash.add(bar);
    }
    const mid = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.06), m.darkWood);
    sash.add(mid);
    if (bolted) { // 女儿卧室窗户加固铁栓
      for (const by of [-0.5, 0.5]) {
        const bolt = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.09, 0.05), m.iron);
        bolt.position.set(0, by, dir * 0.06); sash.add(bolt);
      }
    }
    b.group.add(sash);
    b.box(0.45, 1.85, 0.07, m.clothWhite, x - 0.88, y + 1.7, z + dir * 0.14, { shadow: true });
    b.box(0.45, 1.85, 0.07, m.clothWhite, x + 0.88, y + 1.7, z + dir * 0.14, { shadow: true });
    if (id >= 0) houseWindows.push({ id, sash, baseY: y + 1.75 });
  };

  /** 床（床底躲藏） */
  const addBed = (x: number, y: number, z: number, facing: THREE.Vector3, ry = 0) => {
    b.box(1.45, 0.3, 2.3, m.darkWood, x, y + 0.4, z, { collide: true, shadow: true, ry });
    b.box(1.36, 0.2, 2.2, m.clothWhite, x, y + 0.64, z, { shadow: true, ry });
    b.box(1.36, 0.1, 1.45, m.carpet, x, y + 0.76, z + 0.32, { ry }); // 褪色被褥褶皱
    b.box(0.85, 0.13, 0.42, m.clothWhite, x, y + 0.79, z - 0.82, { ry });
    b.box(1.45, 0.95, 0.09, m.darkWood, x, y + 0.58, z - 1.18, { shadow: true, ry });
    b.registerStandable(x, z, 0.72, 1.15, ry, y + 0.74);
    wardrobes.push({
      id: wid++, pos: new THREE.Vector3(x, y, z),
      front: new THREE.Vector3(x + facing.x * 1.3, y, z + facing.z * 1.3),
      floor: Math.round(y / F),
      doorL: new THREE.Group(), doorR: new THREE.Group(),
      keySpot: new THREE.Vector3(x, y + 0.75, z),
      facing: facing.clone(), kind: 'bed',
    });
  };
  /** 暗角躲藏（储物箱/爬行区，床底同类判定） */
  const addCrateHide = (x: number, y: number, z: number, facing: THREE.Vector3) => {
    wardrobes.push({
      id: wid++, pos: new THREE.Vector3(x, y, z),
      front: new THREE.Vector3(x + facing.x * 1.25, y, z + facing.z * 1.25),
      floor: Math.round(y / F),
      doorL: new THREE.Group(), doorR: new THREE.Group(),
      keySpot: new THREE.Vector3(x, y + 0.6, z),
      facing: facing.clone(), kind: 'bed',
    });
  };
  const lamp = (x: number, y: number, z: number, pendant = false) => {
    if (pendant) b.box(0.05, 0.55, 0.05, m.iron, x, y + 0.28, z);
    b.box(0.34, 0.22, 0.34, practical, x, y, z, { shadow: true });
    b.candle(x, y - 0.25, z, false);
  };

  // ================= B1 地下室 8.5×6.5 H2.4（x[-0.5,8] z[-0.25,6.25]） =================
  slab(-0.5, 8, -0.25, 6.25, 0.02, m.stone);
  wall('x', -0.25, -0.5, 8, 0); wall('x', 6.25, -0.5, 8, 0);
  wall('z', -0.5, -0.25, 6.25, 0); wall('z', 8, -0.25, 6.25, 0);
  wall('z', 4.2, -0.25, 3.2, 0, [gap(1.5)]); // 半隔墙：仪式区/设备区
  ceiling(-0.5, 8, -0.25, 4.95, 2.4);
  // 备用燃油发电机 + 电池架 + 总电箱（保险丝）
  b.box(1.7, 1.05, 0.95, m.iron, 0.7, 0.53, 1.1, { collide: true, shadow: true });
  b.box(0.5, 0.5, 0.5, m.iron, 0.7, 1.3, 1.1);
  b.box(1.9, 1.5, 0.55, m.iron, 2.6, 0.75, 0.35, { collide: true, blocksSight: true, shadow: true }); // 电池架
  for (let i = 0; i < 3; i++) b.box(0.45, 0.32, 0.4, m.iron, 2.0 + i * 0.6, 0.45, 0.62);
  b.box(0.85, 1.15, 0.22, m.iron, 0.4, 1.45, 0.02, { shadow: true }); // 总电箱
  b.box(0.45, 0.3, 0.08, screenMat, 0.4, 1.65, 0.16);
  // 生锈锅炉 + 仪式盐盒
  b.box(1.25, 1.6, 1.1, m.iron, 6.9, 0.8, 0.9, { collide: true, blocksSight: true, shadow: true });
  for (const [sx, sz] of [[5.2, 0.6], [5.9, 0.6], [5.55, 1.25]] as const)
    b.box(0.55, 0.5, 0.55, m.clothWhite, sx, 0.25, sz, { collide: true }); // 仪式盐盒
  // 冷藏冰柜/暗格 + 可躲藏储物箱 + 爬行区
  b.box(1.9, 1.05, 0.9, m.iron, 6.8, 0.53, 3.6, { collide: true, shadow: true }); // 冷藏冰柜
  b.box(1.15, 1.15, 1.15, m.darkWood, 1.0, 0.58, 5.3, { collide: true, blocksSight: true, shadow: true });
  addCrateHide(1.0, 0, 4.15, new THREE.Vector3(0, 0, -1)); // 储物箱后暗角
  b.box(2.2, 0.75, 0.12, m.darkWood, 2.9, 1.15, 5.9, { shadow: true }); // 爬行区顶板
  b.box(0.12, 1.15, 1.1, m.darkWood, 1.85, 0.58, 5.55, { collide: true });
  addCrateHide(2.9, 0, 5.55, new THREE.Vector3(0, 0, -1)); // 爬行区躲藏
  lamp(2, 2.25, 2.5); lamp(6.2, 2.25, 2.2);
  b.stainDecal(3.5, 0.04, 3, 3);
  rooms.push({ name: '地下室', floor: 0, x0: -0.5, x1: 8, z0: -0.25, z1: 6.25 });

  // ================= 1F 16×12.5 H3.0 =================
  // 楼板（B1窄楼梯开口 z[4.95,6.25] x[1.8,7.8]）
  slab(-8, 8, -6.25, 4.95, F);
  slab(-8, 1.8, 4.95, 6.25, F); slab(7.8, 8, 4.95, 6.25, F);
  ceiling(-8, 8, -6.25, 6.25, F + 3.0);
  // 外墙（北墙玄关锁死大门洞 x0；南墙后门洞 x-2.9）
  wall('x', -6.25, -8, 8, F, [gap(0, 1.5)]);
  wall('x', 6.25, -8, 8, F, [gap(-2.9, 1.1)]);
  wall('z', -8, -6.25, 6.25, F); wall('z', 8, -6.25, 6.25, F);
  // 锁死大门 + 后门（静态门扇+碰撞，敲门幻觉点）
  b.box(1.5, 2.25, 0.14, m.darkWood, 0, F + 1.13, -6.25, { collide: true, blocksSight: true, shadow: true });
  b.box(0.3, 0.5, 0.06, m.iron, 0.45, F + 1.05, -6.14);
  b.box(1.1, 2.15, 0.12, m.darkWood, -2.9, F + 1.08, 6.25, { collide: true, blocksSight: true });
  // 玄关 3.5×2.8
  wall('z', -1.75, -6.25, -3.45, F, [gap(-4.8)]);
  wall('z', 1.75, -6.25, -3.45, F);
  wall('x', -3.45, -1.75, 1.75, F, [gap(0)]);
  addDoor(1, -1.75, -4.8, 1, 0, '客厅');
  addDoor(1, 0, -3.45, 0, 1, '玄关');
  b.box(0.09, 1.85, 0.09, m.darkWood, -1.35, F + 0.93, -5.8, { collide: true }); // 衣帽架
  b.box(1.15, 1.0, 0.4, m.darkWood, 1.25, F + 0.5, -5.95, { collide: true, shadow: true }); // 鞋柜
  b.box(0.55, 2.25, 0.38, m.darkWood, 1.35, F + 1.13, -3.85, { collide: true, blocksSight: true, shadow: true }); // 老式座钟
  b.box(0.4, 0.4, 0.05, mirrorMat, 1.35, F + 1.85, -3.64);
  b.box(2.0, 0.04, 1.6, m.carpet, 0, F + 0.03, -4.9); // 玄关地毯
  lamp(0, F + 2.55, -4.85, true);
  // 客厅（破沙发/壁炉/驱魔石雕祭坛）
  wall('x', 1.65, -8, -3.5, F, [gap(-5.5)]);
  wall('z', -1.75, -3.45, 1.65, F, [gap(-0.5)]);
  addDoor(1, -5.5, 1.65, 0, 1, '书房');
  addDoor(1, -1.75, -0.5, 1, 0, '客厅侧门');
  b.box(2.5, 0.82, 1.0, m.carpet, -5.2, F + 0.41, -1.6, { collide: true, shadow: true }); // 破沙发
  b.box(2.5, 0.55, 0.28, m.carpet, -5.2, F + 0.95, -2.05, { shadow: true });
  addCrateHide(-5.2, F, -0.75, new THREE.Vector3(0, 0, 1)); // 沙发后暗角躲藏
  b.box(1.7, 1.5, 0.55, m.stone, -7.65, F + 0.75, -3.6, { collide: true, blocksSight: true, shadow: true }); // 壁炉
  b.box(0.95, 0.8, 0.2, m.iron, -7.35, F + 0.45, -3.6);
  b.box(1.5, 0.95, 0.85, m.stone, -5.2, F + 0.48, -4.9, { collide: true, shadow: true }); // 驱魔石雕祭坛
  b.box(0.42, 0.85, 0.42, m.stone, -5.2, F + 1.35, -4.9, { shadow: true }); // 石雕
  b.candle(-5.85, F + 1.1, -4.9, false); b.candle(-4.55, F + 1.1, -4.9, false);
  b.box(1.5, 0.42, 0.75, m.darkWood, -5.2, F + 0.21, -2.9, { collide: true }); // 茶几
  addWindow(1, -5.2, F, -6.1, false); // 客厅窗 id1
  lamp(-4.8, F + 2.55, -2.2, true); // 闪烁吊灯
  skirting(-4.9, F, -6.05, 6, true); skirting(-7.8, F, -2.3, 7.5, false);
  // 左翼书房/监控室 4.5×4.6
  wall('z', -3.5, 1.65, 6.25, F, [gap(4)]);
  addDoor(1, -3.5, 4, 1, 0, '后门走廊');
  b.box(2.7, 0.82, 0.85, m.darkWood, -6, F + 0.41, 5.7, { collide: true, shadow: true }); // CCTV监控台
  for (const sx of [-7, -6, -5]) {
    b.box(0.92, 0.6, 0.07, screenMat, sx, F + 1.3, 5.95, { shadow: true });
    b.box(0.08, 0.32, 0.08, m.iron, sx, F + 0.92, 5.95);
  }
  b.box(2.2, 2.1, 0.45, m.books, -7.65, F + 1.05, 3.0, { collide: true, blocksSight: true, shadow: true, ry: Math.PI / 2 }); // 书架
  b.box(0.65, 0.72, 0.65, m.darkWood, -7.4, F + 0.36, 4.55, { collide: true }); // 收音机边桌
  b.box(0.5, 0.3, 0.26, m.iron, -7.4, F + 0.88, 4.55, { shadow: true });
  b.box(0.38, 0.16, 0.04, screenMat, -7.4, F + 0.9, 4.4);
  wardrobes.push(b.wardrobe(-4.15, F, 5.55, new THREE.Vector3(-1, 0, 0), wid++)); // 可躲衣柜
  addWindow(0, -6, F, 6.1, true); // 书房窗 id0
  lamp(-6, F + 2.55, 3.9, true);
  // 后门走廊 1.2m
  wall('z', -2.3, 1.65, 6.25, F, [gap(2.4)]);
  addDoor(1, -2.3, 2.4, 1, 0, '后门走廊');
  lamp(-2.9, F + 2.3, 4.2); // 壁灯
  // 中央大厅 + 餐厅（东北）+ 右翼厨房杂物间 4.2×5
  wall('z', 3.4, -6.25, 1.25, F, [gap(-1)]); // 餐厅西墙（楼梯东侧）
  wall('x', 1.25, 3.4, 8, F, [gap(6)]);
  wall('z', 3.8, 1.25, 4.95, F, [gap(2.4)]);
  addDoor(1, 3.4, -1, 1, 0, '餐厅');
  addDoor(1, 6, 1.25, 0, 1, '厨房');
  addDoor(1, 3.8, 2.4, 1, 0, '厨房侧门');
  b.box(2.2, 0.78, 1.1, m.darkWood, 5.7, F + 0.39, -2.6, { collide: true, shadow: true }); // 餐桌
  b.box(1.6, 2.0, 0.5, m.books, 7.65, F + 1.0, -5.2, { collide: true, blocksSight: true, ry: Math.PI / 2 });
  lamp(5.7, F + 2.55, -2.6, true);
  b.box(1.0, 1.95, 0.85, m.iron, 7.4, F + 0.98, 1.95, { collide: true, blocksSight: true, shadow: true }); // 冰箱
  b.box(1.8, 0.92, 0.85, m.iron, 5.55, F + 0.46, 4.45, { collide: true, shadow: true }); // 灶台橱柜(东侧留B1梯出口道)
  b.box(0.7, 0.06, 0.6, m.iron, 5.5, F + 0.95, 4.45);
  b.box(1.9, 1.85, 0.5, m.darkWood, 4.35, F + 0.93, 3.6, { collide: true, blocksSight: true, shadow: true, ry: Math.PI / 2 }); // 杂物货架
  b.box(1.15, 0.78, 0.65, m.darkWood, 6.2, F + 0.39, 3.35, { collide: true, shadow: true }); // 蜡烛符咒盒台
  for (const cx of [5.9, 6.2, 6.5]) b.candle(cx, F + 0.92, 3.35, false);
  b.box(0.45, 0.04, 0.32, m.paper, 6.55, F + 0.8, 3.15); // 符咒
  b.box(0.22, 0.16, 0.22, m.iron, 4.1, F + 2.45, 1.55); // 监控摄像头
  b.box(0.08, 0.08, 0.08, screenMat, 4.1, F + 2.4, 1.42);
  lamp(6, F + 2.55, 3.1, true);
  lamp(0.4, F + 2.55, 0.6, true); // 大厅吊灯
  rooms.push(
    { name: '玄关', floor: 1, x0: -1.75, x1: 1.75, z0: -6.25, z1: -3.45 },
    { name: '客厅', floor: 1, x0: -8, x1: -1.75, z0: -6.25, z1: 1.65 },
    { name: '书房·监控室', floor: 1, x0: -8, x1: -3.5, z0: 1.65, z1: 6.25 },
    { name: '后门走廊', floor: 1, x0: -3.5, x1: -2.3, z0: 1.65, z1: 6.25 },
    { name: '大厅', floor: 1, x0: -2.3, x1: 3.8, z0: -3.45, z1: 6.25 },
    { name: '餐厅', floor: 1, x0: 3.4, x1: 8, z0: -6.25, z1: 1.25 },
    { name: '厨房·杂物间', floor: 1, x0: 3.8, x1: 8, z0: 1.25, z1: 6.25 },
  );

  // ================= 2F 16×12.5 H2.8 =================
  // 楼板（2F楼梯开口 x[1.9,3.4] z[-6.25,-0.25]）
  slab(-8, 1.9, -6.25, 6.25, F * 2); slab(3.4, 8, -6.25, 6.25, F * 2);
  slab(1.9, 3.4, -0.25, 6.25, F * 2);
  slab(-8, 8, -6.25, 6.25, F * 3); // 屋顶
  ceiling(-8, 8, -6.25, 6.25, F * 2 + 2.8);
  wall('x', -6.25, -8, 8, F * 2); wall('x', 6.25, -8, 8, F * 2);
  wall('z', -8, -6.25, 6.25, F * 2); wall('z', 8, -6.25, 6.25, F * 2);
  // 女儿卧室 4.8×4.5（守夜核心）
  wall('x', -1.75, -8, -3.2, F * 2, [gap(-5.5)]);
  wall('z', -3.2, -6.25, -1.75, F * 2, [gap(-4)]);
  addDoor(2, -5.5, -1.75, 0, 1, '女儿卧室');
  addDoor(2, -3.2, -4, 1, 0, '女儿卧室侧门');
  addBed(-6, F * 2, -4.55, new THREE.Vector3(1, 0, 0)); // 附身床（床底躲藏）
  b.box(0.62, 0.62, 0.45, m.darkWood, -7.45, F * 2 + 0.31, -5.75, { collide: true, shadow: true }); // 监护床头柜
  b.box(0.3, 0.07, 0.22, m.paper, -7.45, F * 2 + 0.66, -5.75); // 圣经
  b.box(0.05, 0.34, 0.05, m.brass, -7.2, F * 2 + 0.82, -5.9); // 十字架
  b.box(0.2, 0.05, 0.05, m.brass, -7.2, F * 2 + 0.9, -5.9);
  lamp(-7.45, F * 2 + 0.95, -5.45); // 床头灯实用光
  b.box(0.5, 0.38, 0.22, m.paper, -4.1, F * 2 + 0.19, -5.85, { collide: true }); // 急救箱
  b.box(0.09, 1.05, 0.09, m.iron, -3.85, F * 2 + 0.53, -2.35, { collide: true }); // 仪式蜡烛台
  b.candle(-3.85, F * 2 + 1.18, -2.35, false);
  wardrobes.push(b.wardrobe(-7.35, F * 2, -2.5, new THREE.Vector3(1, 0, 0), wid++)); // 衣柜可躲
  addWindow(2, -6, F * 2, -6.1, false, true); // 加固铁栓窗 id2
  // 门缝透光（女儿卧室门下冷光条）
  b.box(1.05, 0.035, 0.05, practical, -5.5, F * 2 + 0.03, -1.72);
  // 2F前厅（摇椅/CCTV摄像头）+ 二层走廊 1.8m
  wall('x', -1.75, -3.2, 8, F * 2, [gap(0), gap(6)]);
  wall('x', 0.05, -8, 8, F * 2, [gap(-5.5), gap(0), gap(5.5)]);
  addDoor(2, 0, -1.75, 0, 1, '二层走廊');
  addDoor(2, 6, -1.75, 0, 1, '走廊侧门');
  addDoor(2, -5.5, 0.05, 0, 1, '主卧');
  addDoor(2, 0, 0.05, 0, 1, '儿童房');
  addDoor(2, 5.5, 0.05, 0, 1, '浴室');
  b.box(0.72, 0.95, 0.85, m.darkWood, -1.6, F * 2 + 0.48, -5.4, { collide: true, shadow: true }); // 摇椅
  b.box(0.72, 0.08, 1.05, m.darkWood, -1.6, F * 2 + 0.06, -5.4);
  b.box(0.22, 0.16, 0.22, m.iron, 7.6, F * 2 + 2.35, -5.9); // CCTV摄像头
  lamp(5.5, F * 2 + 2.3, -4, true);
  lamp(-4, F * 2 + 2.15, -0.85); lamp(4, F * 2 + 2.15, -0.85); // 走廊壁灯
  // 主卧 4.5×4.2（镜面梳妆台/落地钟/床/衣柜）
  wall('z', -3.5, 0.05, 6.25, F * 2, [gap(3.5)]);
  wall('z', 2.5, 0.05, 6.25, F * 2, [gap(4)]);
  addDoor(2, -3.5, 3.5, 1, 0, '儿童房侧门');
  addDoor(2, 2.5, 4, 1, 0, '浴室侧门');
  addBed(-5.8, F * 2, 4.6, new THREE.Vector3(1, 0, 0));
  wardrobes.push(b.wardrobe(-7.35, F * 2, 1.6, new THREE.Vector3(1, 0, 0), wid++));
  b.box(1.35, 0.78, 0.5, m.darkWood, -4.6, F * 2 + 0.39, 5.9, { collide: true, shadow: true }); // 梳妆台
  b.box(0.95, 1.15, 0.06, mirrorMat, -4.6, F * 2 + 1.45, 6.08, { shadow: true }); // 镜面反射
  b.box(0.55, 2.3, 0.4, m.darkWood, -7.55, F * 2 + 1.15, 5.8, { collide: true, blocksSight: true, shadow: true }); // 落地钟
  b.box(0.4, 0.4, 0.05, mirrorMat, -7.55, F * 2 + 1.95, 5.58);
  lamp(-4.6, F * 2 + 0.95, 5.75);
  // 儿童房（床+储物）
  addBed(0.8, F * 2, 4.9, new THREE.Vector3(-1, 0, 0));
  b.box(1.1, 1.1, 1.1, m.darkWood, -2.6, F * 2 + 0.55, 5.4, { collide: true, shadow: true });
  b.box(1.7, 1.9, 0.45, m.books, 1.9, F * 2 + 0.95, 0.55, { collide: true, blocksSight: true });
  // 浴室（浴缸/洗手台/医药柜/灭火器）
  b.box(1.85, 0.62, 0.85, m.clothWhite, 6.9, F * 2 + 0.31, 5.6, { collide: true, shadow: true, ry: Math.PI / 2 }); // 浴缸
  b.box(0.95, 0.85, 0.55, m.clothWhite, 3.4, F * 2 + 0.43, 5.9, { collide: true, shadow: true }); // 洗手台
  b.box(0.75, 0.95, 0.18, mirrorMat, 3.4, F * 2 + 1.65, 6.1); // 医药柜镜面
  b.box(0.22, 0.55, 0.22, m.iron, 7.55, F * 2 + 0.28, 1.0, { collide: true }); // 灭火器
  b.box(0.22, 0.55, 0.22, m.iron, -0.6, F * 2 + 0.28, -1.35, { collide: true }); // 走廊灭火器
  lamp(5.2, F * 2 + 2.3, 3.2, true);
  rooms.push(
    { name: '女儿卧室', floor: 2, x0: -8, x1: -3.2, z0: -6.25, z1: -1.75 },
    { name: '2F前厅', floor: 2, x0: -3.2, x1: 8, z0: -6.25, z1: -1.75 },
    { name: '二层走廊', floor: 2, x0: -8, x1: 8, z0: -1.75, z1: 0.05 },
    { name: '主卧', floor: 2, x0: -8, x1: -3.5, z0: 0.05, z1: 6.25 },
    { name: '儿童房', floor: 2, x0: -3.5, x1: 2.5, z0: 0.05, z1: 6.25 },
    { name: '浴室', floor: 2, x0: 2.5, x1: 8, z0: 0.05, z1: 6.25 },
  );

  // 实心楼梯：20级 riser0.2 tread0.3，踏面+踢面+梯身一体不悬空；两侧墙/栏杆碰撞防掉梯井
  for (let i = 0; i < 20; i++) {
    const top2 = F + (i + 1) * 0.2, zc = -0.25 - (i + 0.5) * 0.3;
    b.box(1.5, top2 - F, 0.32, m.darkWood, 2.65, (F + top2) / 2, zc, { shadow: true }); // 2F梯实心梯身
    b.box(1.54, 0.045, 0.34, m.floor, 2.65, top2 - 0.022, zc); // 踏面磨损层
    const topB = (i + 1) * 0.2, xc = 1.8 + (i + 0.5) * 0.3;
    b.box(0.32, topB, 1.3, m.stone, xc, topB / 2, 5.6, { shadow: true }); // B1梯实心梯身
    b.box(0.34, 0.045, 1.34, m.floor, xc, topB - 0.022, 5.6);
    // 栏杆（Ma截图:实心侧墙像大木梁挡视线）:低踢脚+细立柱+扶手,碰撞仍挡人
    if (i < 17) for (const sx of [1.86, 3.44]) { // 顶部3级留侧出口上2F楼板
      b.box(0.07, 0.16, 0.32, m.darkWood, sx, top2 + 0.08, zc, { shadow: true });
      b.box(0.045, 0.82, 0.045, m.darkWood, sx, top2 + 0.52, zc, { shadow: true });
      b.invisibleCollider(sx - 0.06, sx + 0.06, zc - 0.17, zc + 0.17, top2, top2 + 0.95);
    }
    b.box(0.32, 0.16, 0.07, m.darkWood, xc, topB + 0.08, 6.26, { shadow: true });
    b.box(0.045, 0.82, 0.045, m.darkWood, xc, topB + 0.52, 6.26, { shadow: true });
    b.invisibleCollider(xc - 0.17, xc + 0.17, 6.2, 6.32, topB, topB + 0.95);
    if (i < 15) {
      b.box(0.32, 0.16, 0.07, m.darkWood, xc, topB + 0.08, 4.94, { shadow: true });
      b.box(0.045, 0.82, 0.045, m.darkWood, xc, topB + 0.52, 4.94, { shadow: true });
      b.invisibleCollider(xc - 0.17, xc + 0.17, 4.88, 5.0, topB, topB + 0.95);
    } // 顶部北侧出口
  }
  // 斜扶手（跟坡度）+ 立柱
  const rail2 = b.box(0.055, 0.055, 6.6, m.darkWood, 1.86, F + 2.92, -3.25, { shadow: true });
  rail2.rotation.x = Math.atan2(F, 6);
  const rail2b = b.box(0.055, 0.055, 6.6, m.darkWood, 3.44, F + 2.92, -3.25, { shadow: true });
  rail2b.rotation.x = Math.atan2(F, 6);
  b.invisibleCollider(1.75, 3.55, -6.5, -6.15, F * 2 - 0.6, F * 2 + 3); // 梯顶北墙防穿
  b.invisibleCollider(7.75, 8.1, 4.85, 6.35, F - 0.6, F + 3); // B1梯顶东墙防穿
  // 红色锚点(全图只作锚点):红蜡烛簇/红布帘/血手印墙
  const redMat = new THREE.MeshStandardMaterial({ color: 0x7a1418, roughness: 0.55, emissive: 0x2a0204 });
  for (const [cx, cy, cz] of [[-5.85, F + 1.0, -4.55], [-4.55, F + 1.0, -5.25], [-3.85, F * 2 + 1.05, -2.35]] as const) {
    b.box(0.09, 0.26, 0.09, redMat, cx, cy + 0.13, cz, { shadow: true });
    b.candle(cx, cy + 0.3, cz, false);
  }
  b.box(0.75, 1.9, 0.06, redMat, 3.62, F + 1.45, -1.0, { shadow: true }); // 餐厅门红布帘
  // 阶段空间异变组(02:00后显形:血污/倒椅/歪画,04:00加深由引擎缩放)
  const anomaly = new THREE.Group(); anomaly.visible = false;
  const bloodMat = new THREE.MeshStandardMaterial({ color: 0x3d0508, roughness: 0.25, metalness: 0.1 });
  for (const [bx, by, bz, bs] of [[-4.6, F + 0.035, -2.4, 1.6], [0.4, F + 0.035, 1.8, 1.2],
    [-5.2, F * 2 + 0.035, -3.1, 1.4], [4.8, 0.035, 2.6, 1.5]] as const) {
    const pool = new THREE.Mesh(new THREE.CircleGeometry(bs, 20), bloodMat);
    pool.rotation.x = -Math.PI / 2; pool.position.set(bx, by, bz); pool.scale.y = 0.62;
    anomaly.add(pool);
  }
  const fallen = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 1.05), m.darkWood);
  fallen.position.set(-3.4, F + 0.12, 0.6); fallen.rotation.set(0.2, 0.7, 1.35); anomaly.add(fallen);
  const portrait = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.15, 0.06), m.books);
  portrait.position.set(1.62, F + 1.85, -4.9); portrait.rotation.z = 0.24; anomaly.add(portrait);
  const hand = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12), bloodMat);
  hand.position.set(-1.58, F + 1.55, -3.44); anomaly.add(hand);
  b.group.add(anomaly);
  const railB = b.box(7.3, 0.08, 0.08, m.iron, 4.8, 2.95, 4.94, { shadow: true });
  railB.rotation.z = Math.atan2(F, 6);
  const railBb = b.box(7.3, 0.08, 0.08, m.iron, 4.8, 2.95, 6.26, { shadow: true });
  railBb.rotation.z = Math.atan2(F, 6);

  // ================= 前院 12×15 + 铁门 5.5×3.2 =================
  b.box(12, 0.1, 15, m.stone, 0, F - 0.02, -13.75);
  b.wall('x', -21.25, -6, 6, F, [gap(0, 5.5)], m.stone, 0.35, { height: 3.2, doorH: 3.2 });
  b.wall('z', -6, -21.25, -6.25, F, [], m.stone, 0.35, { height: 3.2, doorH: 3.2 });
  b.wall('z', 6, -21.25, -6.25, F, [], m.stone, 0.35, { height: 3.2, doorH: 3.2 });
  // 锈铁丝网（围墙上半）
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x5a4a3c, metalness: 0.5, roughness: 0.8, transparent: true, opacity: 0.45, side: THREE.DoubleSide,
  });
  for (const [wx, wz, len, ry] of [[-6, -13.75, 15, Math.PI / 2], [6, -13.75, 15, Math.PI / 2], [0, -21.25, 12, 0]] as const) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.1), wireMat);
    mesh.position.set(wx, F + 2.75, wz); mesh.rotation.y = ry; b.group.add(mesh);
  }
  const gate = new THREE.Group();
  for (let i = 0; i < 15; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 3.1, 0.07), m.iron);
    bar.position.set(-2.6 + i * 0.37, 1.55, 0); gate.add(bar);
  }
  for (const cy of [0.7, 2.4]) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.1, 0.07), m.iron);
    cross.position.y = cy; gate.add(cross);
  }
  gate.position.set(0, F, -21.25);
  b.group.add(gate);
  b.invisibleCollider(-2.8, 2.8, -21.45, -21.05, F, F + 3.2, 'housegate');
  b.box(0.18, 1.25, 0.18, m.iron, 3.1, F + 0.63, -20.7, { collide: true }); // 刷卡密码锁柱
  b.box(0.3, 0.42, 0.12, screenMat, 3.1, F + 1.35, -20.62);
  // 废弃皮卡 + 燃油桶 + 照明路灯
  b.box(1.85, 0.75, 4.6, m.iron, 3.9, F + 0.75, -14.5, { collide: true, blocksSight: true, shadow: true });
  b.box(1.7, 0.85, 1.7, m.iron, 3.9, F + 1.5, -15.6, { collide: true, blocksSight: true, shadow: true });
  b.box(1.55, 0.6, 0.08, glassMat, 3.9, F + 1.55, -14.72);
  for (const [tx, tz] of [[3.05, -16.2], [4.75, -16.2], [3.05, -12.9], [4.75, -12.9]] as const)
    b.box(0.32, 0.68, 0.68, m.iron, tx, F + 0.34, tz, { collide: true });
  for (const [bx, bz] of [[-4.6, -18.5], [-3.8, -18.9], [-4.2, -17.7]] as const)
    b.box(0.58, 0.92, 0.58, m.iron, bx, F + 0.46, bz, { collide: true, shadow: true }); // 燃油桶
  b.box(0.14, 4.4, 0.14, m.iron, -5.3, F + 2.2, -20.4, { collide: true }); // 路灯杆
  b.box(0.55, 0.22, 0.4, practical, -5.3, F + 4.45, -20.4, { shadow: true });
  b.candle(-5.3, F + 4.1, -20.4, false);
  rooms.push({ name: '前院', floor: 1, x0: -6, x1: 6, z0: -21.25, z1: -6.25 });

  // 航点网格 + 边
  const waypoints: Waypoint[] = [];
  for (let f = 0; f < 3; f++) {
    for (let x = -7; x <= 7; x += 1.75) {
      for (let z = -5.25; z <= 5.25; z += 1.75) {
        if (f === 0 && (x < 0 || z < 0.5)) continue; // B1 只在东南 footprint
        if (f === 1 && x > 1.5 && x < 3.8 && z < 0) continue; // 2F楼梯井
        if (f === 2 && x > 1.5 && x < 3.8 && z < 0) continue;
        if (f === 1 && z > 4.6 && x > 1.5) continue; // B1楼梯井
        waypoints.push({ x, y: f * F, z, floor: f });
      }
    }
  }
  waypoints.push(
    { x: 2.65, y: F, z: 0.4, floor: 1 }, { x: 2.65, y: F * 1.5, z: -3.25, floor: 1 },
    { x: 2.65, y: F * 2, z: -5.6, floor: 2 },
    { x: 7.2, y: F, z: 4.2, floor: 1 }, { x: 4.8, y: F / 2, z: 5.6, floor: 0 },
    { x: 2.2, y: 0, z: 4.2, floor: 0 },
    { x: 0, y: F, z: -10, floor: 1 }, { x: 0, y: F, z: -16, floor: 1 },
    { x: 0, y: F, z: -19.8, floor: 1 },
  );
  const edges = new Map<number, number[]>();
  waypoints.forEach((w, i) => {
    const list: number[] = [];
    waypoints.forEach((o, j) => {
      if (i === j) return;
      const d = Math.hypot(o.x - w.x, o.z - w.z);
      if (Math.abs(o.y - w.y) > 2.1 || d > 3.4) return;
      if (hasLineOfSight(b.colliders, w.x, w.y, w.z, o.x, o.y, o.z, { ignoreRoomDoors: true })) list.push(j);
    });
    edges.set(i, list);
  });
  const ghostSpawns: GhostSpawnCandidate[] = [
    { x: 6.5, y: 0, z: 2, floor: 0, room: '地下室' },
    { x: -6, y: F * 2, z: -3, floor: 2, room: '女儿卧室' },
    { x: 6, y: F, z: 3, floor: 1, room: '厨房' },
    { x: -6, y: F, z: 3.5, floor: 1, room: '书房' },
    { x: -5.5, y: F * 2, z: 3, floor: 2, room: '主卧' },
  ];
  const dust = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3)),
    new THREE.PointsMaterial({ size: 0.01, transparent: true, opacity: 0 }),
  );
  return {
    mapId: 'house', group: b.group, colliders: b.colliders, candles: b.candles,
    keys: [], keySpots: [], notes: [], wardrobes, roomDoors,
    doorPos: new THREE.Vector3(0, F, -20.8), doorChains: new THREE.Group(),
    waypoints, ghostSpawns, rooms, doorways, auditMeshes: [],
    standables: b.standables, edges, dust, houseWindows, houseAnomaly: anomaly,
  };
}
