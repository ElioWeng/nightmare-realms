import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CastleData } from './castle';
import type { MapId } from './config';

/**
 * 写实化共享层（2026-12-28，Ma:最高档仍不够真实/第一眼要分不清现实）。
 * 不换玩法几何，只补真实感短板:接触阴影、墙根踢脚线+天花线、门槛、
 * 灯下光池、墙边生活杂物、纯色材质程序噪点。全部合并/实例化,零碰撞,
 * 不挡门/走廊/通关动线。素材为程序生成,无外部版权素材。
 */

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** 纯色面噪点:污渍/划痕/颗粒,乘在原色上打破塑料纯色 */
function grimeTexture() {
  const rnd = seeded(20261228);
  return canvasTex(256, (g, s) => {
    g.fillStyle = '#cfcfcf'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 2600; i++) {
      const v = 150 + Math.floor(rnd() * 105);
      g.fillStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.4})`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 3, 1 + rnd() * 3);
    }
    for (let i = 0; i < 46; i++) { // 污渍团
      const x = rnd() * s, y = rnd() * s, r = 8 + rnd() * 42;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = rnd() < 0.72;
      gr.addColorStop(0, dark ? `rgba(52,50,46,${0.10 + rnd() * 0.20})` : `rgba(235,232,222,${0.08 + rnd() * 0.12})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(60,58,52,0.35)'; // 划痕
    for (let i = 0; i < 38; i++) {
      g.lineWidth = 0.6 + rnd();
      g.beginPath();
      const x = rnd() * s, y = rnd() * s;
      g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 70, y + (rnd() - 0.5) * 70); g.stroke();
    }
    for (let i = 0; i < 16; i++) { // 水渍流痕
      const x = rnd() * s;
      const gr = g.createLinearGradient(x, 0, x + 6, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(0.5, `rgba(58,56,48,${0.10 + rnd() * 0.16})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x, rnd() * s * 0.5, 6, s * (0.3 + rnd() * 0.7));
    }
  });
}

function radialTexture(inner: string, outer: string) {
  return canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, inner); gr.addColorStop(0.62, inner.replace(/[\d.]+\)$/, '0.28)'));
    gr.addColorStop(1, outer);
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
}

const MAP_SEED: Record<MapId, number> = { school: 11, castle: 23, hospital: 37, house: 53 };
const MAP_BOUNDS: Record<MapId, [number, number, number, number]> = {
  school: [-29, 29, -18, 14], castle: [-33, 33, -23, 23],
  hospital: [-33, 33, -13, 13], house: [-7.5, 7.5, -6, 6],
};

export function applyRealismPass(data: CastleData, mapId: MapId) {
  const group = new THREE.Group();
  group.name = 'realism-pass';
  group.userData.noCull = true;
  const rnd = seeded(MAP_SEED[mapId] * 7919);
  const grime = grimeTexture();
  grime.colorSpace = THREE.SRGBColorSpace;

  // 1) 纯色材质加噪 + 按材质性质调环境反射/粗糙度(克隆去重,不动原材质共享)
  const cloned = new Map<string, THREE.MeshStandardMaterial>();
  data.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const sm = m as THREE.MeshStandardMaterial;
      if (!sm.isMeshStandardMaterial) return m;
      const hit = cloned.get(sm.uuid);
      if (hit) return hit;
      const c = sm.clone();
      if (!c.map && !c.emissiveIntensity) {
        c.map = grime;
        c.roughnessMap = grime;
      }
      // 金属/湿面多反射,织物/纸面少反射:手电照上去有材质差异
      const metal = c.metalness ?? 0;
      c.envMapIntensity = metal > 0.4 ? 1.15 : c.roughness < 0.45 ? 0.85 : 0.5;
      if (c.roughness > 0.92 && metal < 0.1) c.roughness = 0.92;
      cloned.set(sm.uuid, c);
      return c;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });

  // 2) 接触阴影:家具/道具底部径向暗斑(合并一层,贴地不闪烁)
  const shadowTex = radialTexture('rgba(0,0,0,0.62)', 'rgba(0,0,0,0)');
  const shadowGeos: THREE.BufferGeometry[] = [];
  const box = new THREE.Box3(); const size = new THREE.Vector3(); const center = new THREE.Vector3();
  data.group.updateMatrixWorld(true);
  let shadowCount = 0;
  data.group.traverse((o) => {
    if (shadowCount >= 420) return;
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.noShadowDecal) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(mesh.material) || mat?.transparent) return;
    // 用几何缓存包围盒变换,别 setFromObject 逐顶点扫(近万 mesh 会卡死启动)
    const pos = mesh.geometry?.attributes?.position;
    if (!pos || pos.count > 4000) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
    box.getSize(size); box.getCenter(center);
    if (size.x < 0.28 || size.z < 0.28 || size.x > 5.5 || size.z > 5.5) return;
    if (size.y < 0.22 || size.y > 3.2) return;
    const floorY = Math.round(box.min.y / 0.5) * 0.5;
    if (Math.abs(box.min.y - floorY) > 0.22) return; // 只给落地物
    const geo = new THREE.PlaneGeometry(size.x * 1.45 + 0.25, size.z * 1.45 + 0.25);
    geo.rotateX(-Math.PI / 2);
    geo.translate(center.x, box.min.y + 0.018, center.z);
    shadowGeos.push(geo); shadowCount++;
  });
  if (shadowGeos.length) {
    const merged = mergeGeometries(shadowGeos);
    shadowGeos.forEach((g) => g.dispose());
    const m = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({
      map: shadowTex, transparent: true, depthWrite: false, opacity: 0.85,
    }));
    m.renderOrder = 1; m.userData.noCull = true;
    group.add(m);
  }

  // 3) 墙根踢脚线 + 天花压线:沿墙碰撞段两侧细条,给墙面收边(合并)
  const trimGeos: THREE.BufferGeometry[] = [];
  const trimMat = new THREE.MeshStandardMaterial({
    color: mapId === 'castle' ? 0x2c2620 : mapId === 'house' ? 0x3a2c20 : 0x23282a,
    roughness: 0.72, metalness: 0.08, map: grime,
  });
  for (const c of data.colliders) {
    if (c.tag !== 'wall') continue;
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, h = c.maxY - c.minY;
    if (h < 2.0 || Math.max(w, d) < 1.2) continue;
    const horiz = w >= d;
    const len = horiz ? w : d;
    for (const side of [-1, 1]) {
      const off = (horiz ? d : w) / 2 + 0.016;
      const cx = (c.minX + c.maxX) / 2 + (horiz ? 0 : side * off);
      const cz = (c.minZ + c.maxZ) / 2 + (horiz ? side * off : 0);
      const base = new THREE.BoxGeometry(horiz ? len : 0.035, 0.13, horiz ? 0.035 : len);
      base.translate(cx, c.minY + 0.065, cz); trimGeos.push(base);
      const cornice = new THREE.BoxGeometry(horiz ? len : 0.05, 0.09, horiz ? 0.05 : len);
      cornice.translate(cx, c.maxY - 0.05, cz); trimGeos.push(cornice);
    }
  }
  // 4) 门槛:每扇门地面金属压条 + 门侧阴影缝
  for (const door of data.roomDoors) {
    const horiz = Math.abs(door.nx) > Math.abs(door.nz);
    const w = (door.leafW ?? door.width) + 0.1;
    const geo = new THREE.BoxGeometry(horiz ? 0.16 : w, 0.022, horiz ? w : 0.16);
    geo.translate(door.x, door.floor * 0 + (door.pivot.position.y || 0) + 0.011, door.z);
    trimGeos.push(geo);
  }
  if (trimGeos.length) {
    const merged = mergeGeometries(trimGeos);
    trimGeos.forEach((g) => g.dispose());
    const m = new THREE.Mesh(merged, trimMat);
    m.userData.noCull = true;
    group.add(m);
  }

  // 5) 灯下光池:实用光源在地面留衰减光斑,走廊纵深有明暗节奏
  const poolTex = radialTexture('rgba(255,255,255,0.55)', 'rgba(255,255,255,0)');
  const poolGeos: THREE.BufferGeometry[] = [];
  for (const candle of data.candles) {
    const floorY = Math.floor(candle.pos.y / 2) * 2;
    const r = candle.kind === 'tube' ? 3.4 : 2.2;
    const geo = new THREE.PlaneGeometry(r * 2, r * 2);
    geo.rotateX(-Math.PI / 2);
    geo.translate(candle.pos.x, Math.max(0.02, floorY + 0.02), candle.pos.z);
    poolGeos.push(geo);
  }
  if (poolGeos.length) {
    const merged = mergeGeometries(poolGeos);
    poolGeos.forEach((g) => g.dispose());
    const poolColor = mapId === 'castle' || mapId === 'house' ? 0xffb877 : 0xbdd8e8;
    const m = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({
      map: poolTex, color: poolColor, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    m.renderOrder = 2; m.userData.noCull = true;
    group.add(m);
  }

  // 6) 墙边生活杂物:纸张/瓶罐/碎块/木条,贴墙根不挡路(实例化)
  const [minX, maxX, minZ, maxZ] = MAP_BOUNDS[mapId];
  const baseY = mapId === 'house' ? 4 : 0;
  const free = (x: number, z: number) => {
    for (const c of data.colliders) {
      if (c.maxY < baseY + 0.15 || c.minY > baseY + 1.6) continue;
      if (x > c.minX - 0.32 && x < c.maxX + 0.32 && z > c.minZ - 0.32 && z < c.maxZ + 0.32) return false;
    }
    for (const d of data.roomDoors) {
      if (Math.hypot(x - d.x, z - d.z) < 1.25) return false;
    }
    return true;
  };
  const nearWall = (x: number, z: number) => data.colliders.some((c) => c.tag === 'wall'
    && x > c.minX - 0.85 && x < c.maxX + 0.85 && z > c.minZ - 0.85 && z < c.maxZ + 0.85);
  const spots: [number, number][] = [];
  for (let i = 0; i < 2600 && spots.length < 300; i++) {
    const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
    if (free(x, z) && nearWall(x, z)) spots.push([x, z]);
  }
  const dummy = new THREE.Object3D();
  const addInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material,
    list: [number, number][], place: (d: THREE.Object3D, x: number, z: number) => void) => {
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, z], i) => { dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); place(dummy, x, z); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); });
    inst.userData.noCull = true;
    group.add(inst);
  };
  const third = Math.ceil(spots.length / 3);
  addInstanced(new THREE.PlaneGeometry(0.3, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, map: grime, side: THREE.DoubleSide }),
    spots.slice(0, third), (d, x, z) => {
      d.position.set(x, baseY + 0.012 + rnd() * 0.01, z);
      d.rotation.set(-Math.PI / 2, 0, rnd() * Math.PI * 2);
      const s = 0.7 + rnd() * 0.9; d.scale.set(s, s, s);
    });
  addInstanced(new THREE.CylinderGeometry(0.035, 0.04, 0.24, 8),
    new THREE.MeshStandardMaterial({ color: 0x4a5a52, roughness: 0.25, metalness: 0.1, envMapIntensity: 1.0 }),
    spots.slice(third, third * 2), (d, x, z) => {
      const fallen = rnd() < 0.55;
      d.position.set(x, baseY + (fallen ? 0.04 : 0.12), z);
      d.rotation.set(fallen ? Math.PI / 2 : 0, rnd() * Math.PI * 2, 0);
    });
  addInstanced(new THREE.BoxGeometry(0.55, 0.035, 0.11),
    new THREE.MeshStandardMaterial({ color: 0x5c4a34, roughness: 0.9, map: grime }),
    spots.slice(third * 2), (d, x, z) => {
      d.position.set(x, baseY + 0.02 + rnd() * 0.03, z);
      d.rotation.set((rnd() - 0.5) * 0.14, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.14);
      d.scale.set(0.6 + rnd(), 1, 1);
    });

  group.userData.stats = { shadowCount, trimCount: trimGeos.length, pools: poolGeos.length, clutter: spots.length };
  data.group.add(group);
  return { shadowCount, trimCount: trimGeos.length, pools: poolGeos.length, clutter: spots.length };
}
