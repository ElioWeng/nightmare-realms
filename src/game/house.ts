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
import { repeatMat } from './textures';

export const HOUSE = { halfW: 8, halfD: 6.25, floorH: 4, yardZ: -21.25 };
const F = 4; // 楼层节距（系统层高）；室内净高靠吊顶面板 B1 2.4/1F 3.0/2F 2.8
// 2F楼梯 x[1.9,3.4]宽1.5 z[0.95南低 -> -5.05北高]+梯顶平台 z[-6.25,-5.05] 与2F齐平,
// 直走上平台再左右转入前厅(旧版梯顶顶北墙只能横跨楼板,Ma真机仍挡,已根治重构);
// B1窄楼梯宽1.3 z[4.95,6.25] x[1.2西低 -> 6.8东高]+梯顶平台 x[6.8,8] 与1F齐平,直走上平台转北进厨房
export function houseGroundCandidates(x: number, z: number, standables: { cx: number; cz: number; hw: number; hd: number; cos: number; sin: number; topY: number }[], includeFurniture = true): number[] {
  let out = [0, F, F * 2];
  if (x >= 1.82 && x <= 3.48 && z >= -5.05 && z <= 0.95) {
    // 梯段内只给坡面/踏面候选：绝不给 1F/2F 楼板，否则掉进梯井沟/吸附穿层
    const u = Math.min(1, Math.max(0, (0.95 - z) / 6));
    const idx = Math.min(19, Math.floor(u * 20));
    out = [F + u * F, F + (idx + 1) * 0.2];
  }
  if (x >= 1.82 && x <= 3.48 && z >= -6.25 && z < -5.05) out = [F * 2]; // 梯顶平台=2F地面
  if (x >= 1.2 && x <= 6.8 && z >= 4.92 && z <= 6.28) {
    const u = Math.min(1, Math.max(0, (x - 1.2) / 5.6));
    const idx = Math.min(19, Math.floor(u * 20));
    out = [u * F, (idx + 1) * 0.2];
  }
  if (x > 6.8 && x <= 8 && z >= 4.92 && z <= 6.28) out = [F]; // B1梯顶平台=1F地面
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
  // 写实第三轮·色温校准（Ma 09:29 真机整屏橙红）：贴图本色是灰绿/灰木，
  // 橙来自暖色乘子+强法线泥浆感。乘子全部拉回中性偏冷、法线压平，
  // 烛光只在近墙留一小片暖黄，暗部靠冷色半球光分层（config house 主题）。
  m.plaster.color.setHex(0x939da2); // 墙纸本色：灰青白，不再暖棕
  m.plaster.normalScale.set(0.32, 0.32); // 墙面平整，消灭泥浆浮雕
  m.plaster.aoMapIntensity = 0.55;
  m.plaster.envMapIntensity = 0.35;
  m.ceiling.color.setHex(0x828b90);
  m.ceiling.normalScale.set(0.22, 0.22); // 天花平整只留水渍色差
  m.ceiling.aoMapIntensity = 0.5;
  m.darkWood.color.setHex(0x655e54); // 木色去橙：灰棕
  m.darkWood.normalScale.set(0.45, 0.45);
  m.floor.color.setHex(0x6b6359);
  m.floor.normalScale.set(0.5, 0.5);
  m.carpet.color.setHex(0x565a5e);
  m.clothWhite.color.setHex(0x6f7478);
  m.stone.color.setHex(0x767d81);
  m.books.color.setHex(0x82868a);
  m.wallLower.color.setHex(0x5c564e);
  const roomDoors: RoomDoor[] = [];
  const wardrobes: Wardrobe[] = [];
  const rooms: MapRoom[] = [];
  const doorways: CastleData['doorways'] = [];
  const houseWindows: NonNullable<CastleData['houseWindows']> = [];
  let doorId = 0, wid = 0;
  const gap = (c: number, w = 1.15): [number, number] => [c - w / 2, c + w / 2];
  const addDoor = (floor: number, x: number, z: number, nx: number, nz: number, label: string, anim?: number) => {
    const d = b.roomDoor(doorId++, floor, x, floor * F, z, nx, nz, 1.15, 1, anim ?? (doorId % 3 === 0 ? 0.45 : 0), label);
    roomDoors.push(d);
    doorways.push({ floor, x, z, nx, nz });
    return d;
  };
  const coldLamp = new THREE.MeshStandardMaterial({
    color: 0x2a3438, emissive: 0xbfe0f2, emissiveIntensity: 0.75, roughness: 0.5,
  });
  const practical = new THREE.MeshStandardMaterial({ // 床头灯/壁灯实用光（冷白，不暖黄）
    color: 0x3a4046, emissive: 0xd6e6ee, emissiveIntensity: 0.85, roughness: 0.6,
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
  // 自建墙段（不用 b.wall 的 3.2m 大贴图块）：墙纸贴图块压到 1.35m 真实尺度，
  // 斑驳纹样回到分米级；下半段木墙裙+压条给眼睛真实比例参照（B1 除外）。
  // 碰撞/门洞/门楣与 b.wall 完全一致，只换材质重复与墙裙视觉。
  const wall = (axis: 'x' | 'z', fixed: number, a0: number, a1: number, y: number,
    gaps: [number, number][] = []) => {
    const sorted = [...gaps].sort((p, q) => p[0] - q[0]);
    const segments: [number, number][] = [];
    let cur = a0;
    for (const [ga, gb] of sorted) {
      if (ga > cur) segments.push([cur, ga]);
      cur = Math.max(cur, gb);
    }
    if (cur < a1) segments.push([cur, a1]);
    const place = (pa: number, pb: number, y0: number, y1: number) => {
      const len = pb - pa, mid = (pa + pb) / 2, h = y1 - y0;
      const mat = repeatMat(m.plaster, Math.max(0.5, len / 1.35), Math.max(0.5, h / 1.35));
      if (axis === 'x') b.box(len, h, 0.3, mat, mid, y0 + h / 2, fixed, { collide: true, blocksSight: h > 1.2, tag: 'wall' });
      else b.box(0.3, h, len, mat, fixed, y0 + h / 2, mid, { collide: true, blocksSight: h > 1.2, tag: 'wall' });
      if (y > 0 && y0 === y && h > 1.6) { // 木墙裙 0.92m + 压条（纯视觉，凸出墙面 2cm）
        const panel = repeatMat(m.wallLower, Math.max(0.5, len / 1.1), 0.85);
        const rail = repeatMat(m.darkWood, Math.max(0.5, len / 1.1), 0.3);
        if (axis === 'x') {
          b.box(len, 0.92, 0.34, panel, mid, y + 0.46, fixed);
          b.box(len, 0.055, 0.37, rail, mid, y + 0.95, fixed);
        } else {
          b.box(0.34, 0.92, len, panel, fixed, y + 0.46, mid);
          b.box(0.37, 0.055, len, rail, fixed, y + 0.95, mid);
        }
      }
    };
    for (const [pa, pb] of segments) place(pa, pb, y, y + F);
    for (const [ga, gb] of sorted) {
      place(ga, gb, y + 2.2, y + F); // 门楣
      for (const edge of [ga + 0.06, gb - 0.06]) { // 门框
        if (axis === 'x') b.box(0.12, 2.2, 0.4, repeatMat(m.darkWood, 0.4, 1.6), edge, y + 1.1, fixed);
        else b.box(0.4, 2.2, 0.12, repeatMat(m.darkWood, 0.4, 1.6), fixed, y + 1.1, edge);
      }
    }
  };
  const slab = (x0: number, x1: number, z0: number, z1: number, topY: number, mat = m.floor) => {
    const w = x1 - x0, d = z1 - z0;
    const top = repeatMat(mat, Math.max(0.6, w / 2.6), Math.max(0.6, d / 2.6)); // 地板木板 ~18cm 宽
    const under = repeatMat(m.ceiling, Math.max(0.6, w / 1.6), Math.max(0.6, d / 1.6));
    b.box(w, 0.3, d, [m.plaster, m.plaster, top, under, m.plaster, m.plaster],
      (x0 + x1) / 2, topY - 0.15, (z0 + z1) / 2);
  };
  /** 吊顶面板（蓝图净高）+ 踢脚线 */
  const ceiling = (x0: number, x1: number, z0: number, z1: number, y: number) =>
    b.box(x1 - x0, 0.12, z1 - z0,
      repeatMat(m.ceiling, Math.max(0.6, (x1 - x0) / 1.6), Math.max(0.6, (z1 - z0) / 1.6)),
      (x0 + x1) / 2, y + 0.06, (z0 + z1) / 2);
  /** 天花木梁（真实结构：梁身+两端托座，底面 2.74m 不碰头） */
  const beam = (x: number, y: number, z: number, len: number, alongX: boolean) => {
    const mat = repeatMat(m.darkWood, len / 1.4, 0.35);
    b.box(alongX ? len : 0.2, 0.2, alongX ? 0.2 : len, mat, x, y + 2.84, z, { shadow: true });
    for (const s of [-1, 1]) {
      const ex = alongX ? x + s * (len / 2 - 0.14) : x;
      const ez = alongX ? z : z + s * (len / 2 - 0.14);
      b.box(0.26, 0.3, 0.26, mat, ex, y + 2.68, ez, { shadow: true });
    }
  };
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
  // 储物箱/爬行区移北侧：B1梯脚西端落地区(x<1.2,z>4.95)必须全空，直走下梯不被家具堵
  b.box(1.15, 1.15, 1.15, m.darkWood, 0.1, 0.58, 4.0, { collide: true, blocksSight: true, shadow: true });
  addCrateHide(0.1, 0, 4.0, new THREE.Vector3(0, 0, -1)); // 储物箱后暗角
  b.box(2.2, 0.75, 0.12, m.darkWood, 1.9, 1.15, 4.55, { shadow: true }); // 爬行区顶板
  b.box(0.12, 1.15, 1.1, m.darkWood, 2.95, 0.58, 4.0, { collide: true });
  addCrateHide(1.9, 0, 4.0, new THREE.Vector3(0, 0, -1)); // 爬行区躲藏
  lamp(2, 2.25, 2.5); lamp(6.2, 2.25, 2.2);
  b.stainDecal(3.5, 0.04, 3, 3);
  rooms.push({ name: '地下室', floor: 0, x0: -0.5, x1: 8, z0: -0.25, z1: 6.25 });

  // ================= 1F 16×12.5 H3.0 =================
  // 楼板（B1窄楼梯开口 z[4.95,6.25] x[1.2,6.8]，东端梯顶平台 x[6.8,8] 与1F齐平）
  slab(-8, 8, -6.25, 4.95, F);
  slab(-8, 1.2, 4.95, 6.25, F); slab(6.8, 8, 4.95, 6.25, F);
  // 1F吊顶在梯井上方开洞（镜头/头不穿顶），平台下露楼板底面
  ceiling(-8, 1.9, -6.25, 6.25, F + 3.0); ceiling(3.4, 8, -6.25, 6.25, F + 3.0);
  ceiling(1.9, 3.4, 0.95, 6.25, F + 3.0);
  // 外墙（北墙玄关锁死大门洞 x0；南墙后门洞 x-2.9）
  wall('x', -6.25, -8, 8, F, [gap(0, 1.5)]);
  wall('x', 6.25, -8, 8, F, [gap(-2.9, 1.1)]);
  wall('z', -8, -6.25, 6.25, F); wall('z', 8, -6.25, 6.25, F);
  // 锁死大门 + 后门（静态门扇+碰撞，敲门幻觉点）
  b.box(1.5, 2.25, 0.14, m.darkWood, 0, F + 1.13, -6.25, { collide: true, blocksSight: true, shadow: true });
  b.box(0.3, 0.5, 0.06, m.iron, 0.45, F + 1.05, -6.14);
  b.box(1.1, 2.15, 0.12, m.darkWood, -2.9, F + 1.08, 6.25, { collide: true, blocksSight: true });
  // 玄关 3.5×2.8。出生点 (0,F,-4.35) yaw=1.9 面朝西南西，正对客厅茶几/沙发；
  // 西门洞必须对准这条视线轴（穿 x=-1.75 时 z≈-3.75），旧门洞 z=-4.8 错位
  // 0.5m 且门扇关闭 = 出生整屏撞墙（Ma 09:29 截图根源）。门洞南移+出生半开。
  wall('z', -1.75, -6.25, -3.45, F, [gap(-4.05)]);
  wall('z', 1.75, -6.25, -3.45, F);
  wall('x', -3.45, -1.75, 1.75, F, [gap(0)]);
  addDoor(1, -1.75, -4.05, 1, 0, '客厅', 0.88); // 出生时大开，第一眼看进客厅纵深
  addDoor(1, 0, -3.45, 0, 1, '玄关');
  b.box(0.09, 1.85, 0.09, m.darkWood, -1.35, F + 0.93, -5.8, { collide: true }); // 衣帽架
  b.replaceable(b.box(0.42, 1.12, 1.25, m.darkWood, 1.48, F + 0.56, -4.7, { collide: true, shadow: true })); // 玄关柜(程序版)
  b.scanned('vintage_cabinet_01', 1.48, F, -4.7, { ry: -Math.PI / 2, targetH: 1.12, darken: 0.85 });
  b.box(2.0, 0.04, 1.6, repeatMat(m.carpet, 1.4, 1.1), 0, F + 0.03, -4.9); // 玄关地毯
  // 玄关西墙挂画（出生画面左前景墙面细节+真实尺度参照）
  b.box(0.06, 1.0, 0.78, m.darkWood, -1.56, F + 1.78, -5.35, { shadow: true });
  b.box(0.03, 0.88, 0.66, m.portraits[0], -1.52, F + 1.78, -5.35);
  b.box(0.06, 0.72, 0.56, m.darkWood, -1.56, F + 1.68, -6.0, { shadow: true });
  b.box(0.03, 0.6, 0.44, m.portraits[1], -1.52, F + 1.68, -6.0);
  beam(0, F, -4.85, 3.5, true);
  lamp(0, F + 2.55, -4.85, true);
  // 客厅（沙发背对玄关作前景/茶几中景/电视+落地钟西墙背景/壁炉祭坛北侧）
  wall('x', 1.65, -8, -3.5, F, [gap(-5.5)]);
  wall('z', -1.75, -3.45, 1.65, F, [gap(-0.5)]);
  addDoor(1, -5.5, 1.65, 0, 1, '书房');
  addDoor(1, -1.75, -0.5, 1, 0, '客厅侧门');
  // 沙发朝西（朝电视/壁炉），出生第一眼是沙发背+茶几+电视的客厅纵深
  b.replaceable(b.box(1.0, 0.48, 2.5, m.carpet, -3.55, F + 0.36, -2.55, { collide: true, shadow: true }));
  b.replaceable(b.box(0.3, 0.78, 2.5, m.carpet, -3.08, F + 0.66, -2.55, { shadow: true }));
  b.replaceable(b.box(1.0, 0.62, 0.3, m.carpet, -3.55, F + 0.55, -3.72, { shadow: true }));
  b.replaceable(b.box(1.0, 0.62, 0.3, m.carpet, -3.55, F + 0.55, -1.38, { shadow: true }));
  b.scanned('Sofa_01', -3.55, F, -2.55, { ry: -Math.PI / 2, targetH: 0.9, darken: 0.85 });
  addCrateHide(-2.5, F, -2.55, new THREE.Vector3(1, 0, 0)); // 沙发后暗角躲藏（东侧窄道）
  b.box(0.34, 0.07, 1.15, b.crimson, -3.1, F + 0.94, -2.2, { shadow: true }); // 沙发背搭毯（扫描沙发上也保留）
  b.replaceable(b.box(0.68, 0.42, 1.32, m.darkWood, -4.85, F + 0.21, -2.55, { collide: true, shadow: true })); // 茶几(程序版)
  b.scanned('CoffeeTable_01', -4.85, F, -2.55, { ry: Math.PI / 2, targetH: 0.45, darken: 0.88 });
  b.box(2.9, 0.03, 3.5, repeatMat(m.carpet, 2, 2.4), -4.7, F + 0.025, -2.55); // 客厅地毯
  // 电视+电视柜（西墙正对沙发，出生视线轴终点）
  b.box(0.5, 0.5, 1.75, m.darkWood, -7.45, F + 0.25, -2.55, { collide: true, shadow: true });
  b.replaceable(b.box(0.1, 0.68, 1.18, screenMat, -7.45, F + 0.86, -2.55, { shadow: true }));
  b.scanned('Television_01', -7.45, F + 0.5, -2.55, { ry: Math.PI / 2, targetH: 0.7, darken: 0.55 }); // 白色机身压暗防跳戏
  // 落地钟（西墙南段，出生画面右背景）
  b.replaceable(b.box(0.42, 2.1, 0.64, m.darkWood, -7.66, F + 1.05, -0.72, { collide: true, blocksSight: true, shadow: true }));
  b.scanned('vintage_grandfather_clock_01', -7.66, F, -0.72, { ry: -Math.PI / 2, targetH: 2.1, darken: 0.85 });
  // 摇椅（西南角朝东北，画面右下中景）
  b.replaceable(b.box(0.72, 0.95, 0.85, m.darkWood, -6.85, F + 0.48, 0.72, { collide: true, shadow: true, ry: 2.36 }));
  b.scanned('Rockingchair_01', -6.85, F, 0.72, { ry: 2.36, targetH: 1.05, darken: 0.85 });
  b.box(0.55, 1.5, 1.7, repeatMat(m.stone, 1.2, 1), -7.65, F + 0.75, -4.95, { collide: true, blocksSight: true, shadow: true }); // 壁炉（西墙北段）
  b.box(0.2, 0.8, 0.95, m.iron, -7.35, F + 0.45, -4.95);
  b.box(1.5, 0.95, 0.85, m.stone, -5.2, F + 0.48, -4.9, { collide: true, shadow: true }); // 驱魔石雕祭坛
  b.box(0.42, 0.85, 0.42, m.stone, -5.2, F + 1.35, -4.9, { shadow: true }); // 石雕
  b.candle(-5.85, F + 1.1, -4.9, false); b.candle(-4.55, F + 1.1, -4.9, false);
  addWindow(1, -5.2, F, -6.1, false); // 客厅窗 id1
  beam(-4.9, F, -4.6, 6.25, true); beam(-4.9, F, -2.55, 6.25, true); beam(-4.9, F, -0.5, 6.25, true);
  lamp(-4.85, F + 2.5, -2.55, true); // 闪烁吊灯（茶几上方）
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
  wall('z', 3.4, -6.25, 1.25, F); // 餐厅西墙（楼梯东侧实墙，餐厅经厨房门进；旧西门开在梯段侧栏杆上根本走不通）
  wall('x', 1.25, 3.4, 8, F, [gap(6)]);
  wall('z', 3.8, 1.25, 4.95, F, [gap(2.4)]);
  addDoor(1, 6, 1.25, 0, 1, '厨房');
  addDoor(1, 3.8, 2.4, 1, 0, '厨房侧门');
  b.box(2.2, 0.78, 1.1, m.darkWood, 5.7, F + 0.39, -2.6, { collide: true, shadow: true }); // 餐桌
  b.box(1.6, 2.0, 0.5, m.books, 7.65, F + 1.0, -5.2, { collide: true, blocksSight: true, ry: Math.PI / 2 });
  lamp(5.7, F + 2.55, -2.6, true);
  b.box(1.0, 1.95, 0.85, m.iron, 7.4, F + 0.98, 1.95, { collide: true, blocksSight: true, shadow: true }); // 冰箱
  // 灶台西移+B1梯顶出口落地区(x>6.3,z<4.95)清空:旧位置灶台正堵出口,斜走卡死
  b.replaceable(b.box(1.8, 0.92, 0.85, m.iron, 5.35, F + 0.46, 4.45, { collide: true, shadow: true })); // 灶台(程序版)
  b.scanned('electric_stove', 5.35, F, 4.45, { ry: Math.PI, targetH: 0.9, darken: 0.88 });
  b.box(1.1, 0.9, 0.8, m.darkWood, 7.45, F + 0.45, 3.1, { collide: true, shadow: true }); // 橱柜移东墙(避出口)
  b.replaceable(b.box(0.5, 1.9, 1.5, m.darkWood, 7.68, F + 0.95, -3.3, { collide: true, blocksSight: true, shadow: true })); // 餐厅边柜(程序版)
  b.scanned('vintage_cabinet_01', 7.62, F, -3.3, { ry: -Math.PI / 2, targetH: 1.9, darken: 0.85 });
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
  // 楼板（2F楼梯开口 x[1.9,3.4] z[-5.05,0.95]，北端梯顶平台 z[-6.25,-5.05] 与2F齐平）
  slab(-8, 1.9, -6.25, 6.25, F * 2); slab(3.4, 8, -6.25, 6.25, F * 2);
  slab(1.9, 3.4, 0.95, 6.25, F * 2); slab(1.9, 3.4, -6.25, -5.05, F * 2);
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
  beam(-5.6, F * 2 - 0.2, -5.2, 4.8, true); beam(-5.6, F * 2 - 0.2, -3.2, 4.8, true); // 女儿房木梁(净高2.8)
  b.replaceable(b.box(0.62, 0.62, 0.45, m.darkWood, -7.45, F * 2 + 0.31, -5.75, { collide: true, shadow: true })); // 监护床头柜(程序版)
  b.scanned('ClassicNightstand_01', -7.45, F * 2, -5.75, { ry: Math.PI / 2, targetH: 0.62, darken: 0.88 });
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
  b.replaceable(b.box(0.72, 0.95, 0.85, m.darkWood, -1.6, F * 2 + 0.48, -5.4, { collide: true, shadow: true })); // 摇椅(程序版)
  b.replaceable(b.box(0.72, 0.08, 1.05, m.darkWood, -1.6, F * 2 + 0.06, -5.4));
  b.scanned('Rockingchair_01', -1.6, F * 2, -5.4, { ry: 0.5, targetH: 1.05, darken: 0.85 });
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
  b.replaceable(b.box(0.55, 2.1, 0.42, m.darkWood, -7.55, F * 2 + 1.05, 5.8, { collide: true, blocksSight: true, shadow: true })); // 落地钟(程序版)
  b.scanned('vintage_grandfather_clock_01', -7.55, F * 2, 5.8, { ry: 0, targetH: 2.1, darken: 0.85 });
  b.replaceable(b.box(0.6, 0.62, 0.45, m.darkWood, -7.45, F * 2 + 0.31, 3.55, { collide: true, shadow: true })); // 主卧床头柜(程序版)
  b.scanned('ClassicNightstand_01', -7.45, F * 2, 3.55, { ry: Math.PI / 2, targetH: 0.62, darken: 0.88 });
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

  // 实心楼梯：20级 riser0.2，踏面+踢面+梯身一体不悬空，视觉与地面候选逐级对齐。
  // 2F梯 tread0.3 z[0.95南低 -> -5.05北高]，顶级踏面7.8，北接梯顶平台(2F齐平8)，
  // 沿上楼方向直走上平台再左右转入前厅，不横跨、不找踏步、不跳。
  // B1梯 tread0.28 x[1.2西低 -> 6.8东高]，顶级踏面3.8，东接梯顶平台(1F齐平4)转北进厨房。
  for (let i = 0; i < 20; i++) {
    const top2 = F + (i + 1) * 0.2, zc = 0.95 - (i + 0.5) * 0.3;
    b.box(1.5, top2 - F, 0.32, m.darkWood, 2.65, (F + top2) / 2, zc, { shadow: true }); // 2F梯实心梯身
    b.box(1.54, 0.045, 0.34, m.floor, 2.65, top2 - 0.022, zc); // 踏面磨损层
    const topB = (i + 1) * 0.2, xc = 1.2 + (i + 0.5) * 0.28;
    b.box(0.3, topB, 1.3, m.stone, xc, topB / 2, 5.6, { shadow: true }); // B1梯实心梯身
    b.box(0.32, 0.045, 1.34, m.floor, xc, topB - 0.022, 5.6);
    // 梯段两侧栏杆全程（低踢脚+细立柱+碰撞）：侧边不再是出口，防掉梯井
    for (const sx of [1.86, 3.44]) {
      b.box(0.07, 0.16, 0.32, m.darkWood, sx, top2 + 0.08, zc, { shadow: true });
      b.box(0.045, 0.82, 0.045, m.darkWood, sx, top2 + 0.52, zc, { shadow: true });
      b.invisibleCollider(sx - 0.06, sx + 0.06, zc - 0.17, zc + 0.17, top2, top2 + 0.95, 'rail');
    }
    for (const sz of [4.94, 6.26]) {
      b.box(0.3, 0.16, 0.07, m.darkWood, xc, topB + 0.08, sz, { shadow: true });
      b.box(0.045, 0.82, 0.045, m.darkWood, xc, topB + 0.52, sz, { shadow: true });
      b.invisibleCollider(xc - 0.16, xc + 0.16, sz - 0.06, sz + 0.06, topB, topB + 0.95, 'rail');
    }
  }
  // 斜扶手跟坡度全程（梯顶平台上方不悬扶手：扶手止于顶级）
  const rail2 = b.box(0.055, 0.055, 6.6, m.darkWood, 1.86, F + 2.95, -2.05, { shadow: true });
  rail2.rotation.x = Math.atan2(F, 6);
  const rail2b = b.box(0.055, 0.055, 6.6, m.darkWood, 3.44, F + 2.95, -2.05, { shadow: true });
  rail2b.rotation.x = Math.atan2(F, 6);
  const railB = b.box(6.1, 0.08, 0.08, m.iron, 4.0, 2.95, 4.94, { shadow: true });
  railB.rotation.z = Math.atan2(F, 5.6);
  const railBb = b.box(6.1, 0.08, 0.08, m.iron, 4.0, 2.95, 6.26, { shadow: true });
  railBb.rotation.z = Math.atan2(F, 5.6);
  // 梯井护栏（上层楼板开口边缘）：2F开口两侧+南端、B1开口北侧+西端，
  // 平台连接处留口。视觉立柱+横杆与碰撞同位，防从上层掉进梯井。
  const guard = (x0: number, x1: number, z0: number, z1: number, y: number) => {
    const len = Math.max(x1 - x0, z1 - z0), alongX = (x1 - x0) >= (z1 - z0);
    const n = Math.max(2, Math.round(len / 0.75));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      b.box(0.045, 0.92, 0.045, m.darkWood, x0 + (x1 - x0) * t, y + 0.46, z0 + (z1 - z0) * t, { shadow: true });
    }
    b.box(alongX ? len : 0.055, 0.055, alongX ? 0.055 : len, m.darkWood,
      (x0 + x1) / 2, y + 0.95, (z0 + z1) / 2, { shadow: true });
    b.box(alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, m.darkWood,
      (x0 + x1) / 2, y + 0.5, (z0 + z1) / 2);
    b.invisibleCollider(Math.min(x0, x1) - 0.05, Math.max(x0, x1) + 0.05,
      Math.min(z0, z1) - 0.05, Math.max(z0, z1) + 0.05, y, y + 0.95, 'rail');
  };
  guard(1.86, 1.86, -5.05, 0.95, F * 2); // 2F梯井西侧
  guard(3.44, 3.44, -5.05, 0.95, F * 2); // 2F梯井东侧
  guard(1.86, 3.44, 0.95, 0.95, F * 2); // 2F梯井南端（梯脚上方）
  guard(1.2, 6.8, 4.94, 4.94, F); // B1梯井北侧（厨房侧）
  guard(1.2, 1.2, 4.94, 6.26, F); // B1梯井西端（梯脚上方）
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
        if (f === 1 && x > 1.5 && x < 3.8 && z < 1.2) continue; // 2F楼梯井
        if (f === 2 && x > 1.5 && x < 3.8 && z < 1.2) continue;
        if (f === 1 && z > 4.6 && x > 0.9 && x < 6.9) continue; // B1楼梯井
        waypoints.push({ x, y: f * F, z, floor: f });
      }
    }
  }
  waypoints.push(
    { x: 2.65, y: F, z: 1.6, floor: 1 }, { x: 2.65, y: F * 1.5, z: -2.05, floor: 1 },
    { x: 2.65, y: F * 2, z: -5.65, floor: 2 },
    { x: 7.4, y: F, z: 5.6, floor: 1 }, { x: 7.2, y: F, z: 4.2, floor: 1 },
    { x: 4.0, y: F / 2, z: 5.6, floor: 0 },
    { x: 0.6, y: 0, z: 4.2, floor: 0 },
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
