/** 第4图 SHE MUST LIVE（旧宅守夜）：封闭三层住宅 B1地下室/1F客厅/2F女儿卧室
 * 冷灰阴湿剥落墙皮+惨白冷蓝光，禁暖黄。只借守夜机制，不抄任何素材/文案。 */
import * as THREE from 'three';
import {
  Builder, hasLineOfSight, type CastleData, type MapRoom, type RoomDoor,
  type Wardrobe, type Waypoint, type GhostSpawnCandidate,
} from './castle';

export const HOUSE = { halfW: 12, halfD: 8, floorH: 4, yardZ: 16 };
const F = 4;
// 东侧直跑楼梯 x[9,11.4] z[6低 -> -2高]
export function houseGroundCandidates(x: number, z: number, standables: { cx: number; cz: number; hw: number; hd: number; cos: number; sin: number; topY: number }[], includeFurniture = true): number[] {
  const out = [0, F, F * 2];
  if (x > 8.8 && x < 11.6 && z > -2.4 && z < 6.4) {
    const u = Math.min(1, Math.max(0, (6 - z) / 8));
    out.push(u * F, F + u * F);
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
  let doorId = 0, wid = 0;
  const gap = (c: number, w = 1.3): [number, number] => [c - w / 2, c + w / 2];
  const addDoor = (floor: number, x: number, z: number, nx: number, nz: number, label: string) => {
    const d = b.roomDoor(doorId++, floor, x, floor * F, z, nx, nz, 1.3, 1, (doorId % 3 === 0 ? 0.45 : 0), label);
    roomDoors.push(d);
    doorways.push({ floor, x, z, nx, nz });
    return d;
  };
  const coldLamp = new THREE.MeshStandardMaterial({
    color: 0x2a3438, emissive: 0xbfe0f2, emissiveIntensity: 1.15, roughness: 0.5,
  });
  const wetFloor = m.floor.clone();
  wetFloor.roughness = 0.22; wetFloor.envMapIntensity = 1.5; // 潮湿反光

  for (let f = 0; f < 3; f++) {
    const y = f * F;
    // 楼板（楼梯井开口 x9..11.4 z-2..6，顶层封顶）
    const slab = (x0: number, x1: number, z0: number, z1: number, topY: number) => {
      b.box(x1 - x0, 0.3, z1 - z0, [m.plaster, m.plaster, wetFloor, m.ceiling, m.plaster, m.plaster],
        (x0 + x1) / 2, topY - 0.15, (z0 + z1) / 2);
    };
    if (f === 0) slab(-12, 12, -8, 8, 0.02);
    slab(-12, 9, -8, 8, y + F);
    slab(9, 12, -8, -2, y + F);
    slab(9, 12, 6, 8, y + F);
    slab(11.4, 12, -2, 6, y + F);
    // 外墙（南墙1F留正门洞，前院）
    b.wall('x', -8, -12, 12, y, [], m.plaster, 0.36, { height: F, doorH: 2.45 });
    b.wall('x', 8, -12, 12, y, f === 1 ? [gap(0, 1.6)] : [], m.plaster, 0.36, { height: F, doorH: 2.45 });
    b.wall('z', -12, -8, 8, y, [], m.plaster, 0.36, { height: F, doorH: 2.45 });
    b.wall('z', 12, -8, 8, y, [], m.plaster, 0.36, { height: F, doorH: 2.45 });
    // 内隔墙：走廊 z=1 横墙 + 纵墙 x=-3
    b.wall('x', 1, -12, 9, y, [gap(-7), gap(2)], m.plaster, 0.3, { height: F, doorH: 2.45 });
    b.wall('z', -3, -8, 1, y, [gap(-3.5)], m.plaster, 0.3, { height: F, doorH: 2.45 });
    addDoor(f, -7, 1, 0, 1, f === 0 ? '储藏室' : f === 1 ? '客厅' : '女儿卧室');
    addDoor(f, 2, 1, 0, 1, f === 0 ? '地下室' : f === 1 ? '厨房' : '主卧');
    addDoor(f, -3, -3.5, 1, 0, f === 0 ? '锅炉房' : f === 1 ? '书房' : '儿童房');
    // 房间登记（小地图）
    const names = f === 0 ? ['锅炉房', '地下室', '储藏室', '地下走廊']
      : f === 1 ? ['书房', '厨房', '客厅', '走廊'] : ['儿童房', '主卧', '女儿卧室', '走廊'];
    rooms.push(
      { name: names[0], floor: f, x0: -12, x1: -3, z0: -8, z1: 1 },
      { name: names[1], floor: f, x0: -3, x1: 9, z0: -8, z1: 1 },
      { name: names[2], floor: f, x0: -12, x1: 9, z0: 1, z1: 8 },
      { name: names[3], floor: f, x0: 9, x1: 12, z0: -8, z1: 8 },
    );
    // 冷蓝顶灯 + 剥落污渍
    for (const [lx, lz] of [[-7, -3.5], [2, -3.5], [-4, 4.5], [5, 4.5]] as const) {
      b.box(0.9, 0.08, 0.28, coldLamp, lx, y + 3.62, lz);
      b.candle(lx, y + 3.3, lz, false);
    }
    b.stainDecal(-6, y + 0.03, -3, 3.2);
    b.stainDecal(3, y + 0.03, 4, 2.6);
    b.cobweb(-11.3, y + 3.3, -7.3, 0.6, 1.2);
    // 家具：沙发/床/桌/柜（躲藏衣柜+床底视觉）
    b.box(2.6, 0.85, 1.05, m.darkWood, -7, y + 0.43, 6.6, { collide: true, shadow: true }); // 沙发/床
    b.registerStandable(-7, 6.6, 1.3, 0.52, 0, y + 0.85);
    b.box(1.9, 0.75, 0.95, m.darkWood, 3.5, y + 0.38, -5.5, { collide: true, shadow: true });
    b.box(1.4, 1.9, 0.5, m.darkWood, -11.2, y + 0.95, -5, { collide: true, blocksSight: true, shadow: true });
    b.box(0.9, 0.6, 0.9, m.iron, 7.5, y + 0.3, 6.8, { collide: true });
    wardrobes.push(b.wardrobe(-10.8, y, 3.2, new THREE.Vector3(1, 0, 0), wid++));
    wardrobes.push(b.wardrobe(7.8, y, -6.8, new THREE.Vector3(0, 0, 1), wid++));
    // 窗（冷蓝微光+窗帘，可开关视觉件贴外墙内侧）
    for (const wx of [-8, 4]) {
      b.box(1.5, 1.7, 0.08, coldLamp, wx, y + 2.0, -7.78);
      b.box(0.55, 1.9, 0.06, m.clothWhite, wx - 0.85, y + 1.95, -7.7, { shadow: true });
      b.box(0.55, 1.9, 0.06, m.clothWhite, wx + 0.85, y + 1.95, -7.7, { shadow: true });
    }
  }
  // 楼梯台阶（两段：B1->1F, 1F->2F）
  for (let f = 0; f < 2; f++) {
    for (let i = 0; i < 16; i++) {
      const u = i / 15;
      b.box(2.3, 0.14, 0.56, m.stone, 10.2, f * F + u * F + 0.02, 5.7 - u * 7.4, { shadow: true });
    }
    // 楼梯扶手
    b.box(0.08, 0.08, 8.6, m.iron, 9.05, f * F + 2.6, 2, { ry: 0 });
  }
  // 前院：围墙+铁门（通关点）+湿地面
  b.box(24, 0.1, 8, wetFloor, 0, F - 0.02, 12);
  b.wall('x', 16, -12, 12, F, [gap(0, 2.2)], m.stone, 0.4, { height: 2.6, doorH: 2.4 });
  b.wall('z', -12, 8, 16, F, [], m.stone, 0.4, { height: 2.6, doorH: 2.4 });
  b.wall('z', 12, 8, 16, F, [], m.stone, 0.4, { height: 2.6, doorH: 2.4 });
  const gate = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.3, 0.07), m.iron);
    bar.position.set(-0.95 + i * 0.32, 1.15, 0); gate.add(bar);
  }
  const cross = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.09, 0.07), m.iron);
  cross.position.y = 1.7; gate.add(cross);
  gate.position.set(0, F, 16);
  b.group.add(gate);
  b.invisibleCollider(-1.15, 1.15, 15.8, 16.2, F, F + 2.4, 'housegate');
  // 地下室驱魔节点祭台
  b.box(1.8, 0.95, 0.9, m.stone, 2, 0.48, -6.6, { collide: true, shadow: true });
  b.candle(1.4, 1.15, -6.6, false); b.candle(2.6, 1.15, -6.6, false);
  // 女儿卧室床（2F）
  b.box(1.5, 0.65, 2.4, m.clothWhite, -8.5, F * 2 + 0.33, 5.6, { collide: true, shadow: true });
  b.registerStandable(-8.5, 5.6, 0.75, 1.2, 0, F * 2 + 0.65);

  // 航点网格 + 边（通视连边，楼梯链）
  const waypoints: Waypoint[] = [];
  for (let f = 0; f < 3; f++) {
    for (let x = -10; x <= 10; x += 2.5) {
      for (let z = -6; z <= 6; z += 2.5) {
        if (x > 8 && z > -3 && z < 7) continue; // 楼梯井
        waypoints.push({ x, y: f * F, z, floor: f });
      }
    }
    waypoints.push({ x: 10.2, y: f * F, z: 6.8, floor: f });
    if (f < 2) {
      waypoints.push({ x: 10.2, y: f * F + F / 2, z: 2, floor: f });
      waypoints.push({ x: 10.2, y: (f + 1) * F, z: -2.6, floor: f + 1 });
    }
  }
  waypoints.push({ x: 0, y: F, z: 12, floor: 1 });
  const edges = new Map<number, number[]>();
  waypoints.forEach((w, i) => {
    const list: number[] = [];
    waypoints.forEach((o, j) => {
      if (i === j) return;
      const d = Math.hypot(o.x - w.x, o.z - w.z);
      if (Math.abs(o.y - w.y) > 2.1 || d > 4.2) return;
      if (hasLineOfSight(b.colliders, w.x, w.y, w.z, o.x, o.y, o.z, { ignoreRoomDoors: true })) list.push(j);
    });
    edges.set(i, list);
  });
  const ghostSpawns: GhostSpawnCandidate[] = [
    { x: -8, y: 0, z: -5, floor: 0, room: '地下室' },
    { x: 6, y: 0, z: -5, floor: 0, room: '地下室' },
    { x: -8, y: F * 2, z: 4, floor: 2, room: '女儿卧室' },
    { x: 6, y: F * 2, z: -5, floor: 2, room: '主卧' },
    { x: -9, y: F, z: -5, floor: 1, room: '书房' },
  ];
  const dust = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3)),
    new THREE.PointsMaterial({ size: 0.01, transparent: true, opacity: 0 }),
  );
  const chains = new THREE.Group();
  return {
    mapId: 'house', group: b.group, colliders: b.colliders, candles: b.candles,
    keys: [], keySpots: [], notes: [], wardrobes, roomDoors,
    doorPos: new THREE.Vector3(0, F, 15.6), doorChains: chains,
    waypoints, ghostSpawns, rooms, doorways, auditMeshes: [],
    standables: b.standables, edges, dust,
  };
}
