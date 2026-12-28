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
      if (c.transparent && c.opacity < 0.92) { // 玻璃/镜面:环境反射拉满,手电扫过有真实高光
        c.envMapIntensity = 1.8; c.roughness = Math.min(c.roughness, 0.12);
      }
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
  for (let i = 0; i < 2600 && spots.length < 520; i++) {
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


  // 7) 建筑本体层（Ma 12-28「建筑物不够真实」）：墙面分层/壁柱/污渍水痕/
  // 管道风口暖气片/门框包边/地面拼缝积水/天花水渍。全部合并零碰撞，
  // 沿墙碰撞段生成，四图统一；凸出墙面≤0.16m 不挡路不挡门。
  const stainTex = canvasTex(256, (g, s2) => {
    g.clearRect(0, 0, s2, s2);
    for (let i = 0; i < 26; i++) {
      const x = rnd() * s2, y = rnd() * s2 * 0.55, r = 14 + rnd() * 70;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const tone = rnd() < 0.6 ? '46,44,38' : rnd() < 0.5 ? '58,64,52' : '70,58,44';
      gr.addColorStop(0, `rgba(${tone},${0.16 + rnd() * 0.26})`);
      gr.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    for (let i = 0; i < 12; i++) { // 顶部往下淌的水痕
      const x = rnd() * s2, w = 3 + rnd() * 9, len = s2 * (0.35 + rnd() * 0.65);
      const gr = g.createLinearGradient(0, 0, 0, len);
      gr.addColorStop(0, `rgba(50,48,40,${0.22 + rnd() * 0.2})`);
      gr.addColorStop(1, 'rgba(50,48,40,0)');
      g.fillStyle = gr; g.fillRect(x, 0, w, len);
    }
    for (let i = 0; i < 700; i++) { // 霉斑点
      g.fillStyle = `rgba(40,46,38,${0.15 + rnd() * 0.3})`;
      g.beginPath(); g.arc(rnd() * s2, s2 * 0.45 + rnd() * s2 * 0.55, 0.8 + rnd() * 2.6, 0, 7); g.fill();
    }
  });
  const baseGrimeTex = canvasTex(128, (g, s2) => {
    const gr = g.createLinearGradient(0, 0, 0, s2);
    gr.addColorStop(0, 'rgba(30,28,24,0)');
    gr.addColorStop(0.75, 'rgba(30,28,24,0.28)');
    gr.addColorStop(1, 'rgba(22,20,17,0.55)');
    g.fillStyle = gr; g.fillRect(0, 0, s2, s2);
  });
  const slatTex = canvasTex(128, (g, s2) => {
    g.fillStyle = '#3c4245'; g.fillRect(0, 0, s2, s2);
    for (let y = 8; y < s2 - 6; y += 14) {
      g.fillStyle = '#14181a'; g.fillRect(8, y, s2 - 16, 7);
      g.fillStyle = 'rgba(200,210,215,0.35)'; g.fillRect(8, y + 7, s2 - 16, 2);
    }
    g.strokeStyle = 'rgba(160,168,172,0.6)'; g.lineWidth = 5; g.strokeRect(2, 2, s2 - 4, s2 - 4);
  });
  const finTex = canvasTex(128, (g, s2) => {
    g.fillStyle = '#565c5e'; g.fillRect(0, 0, s2, s2);
    for (let x = 4; x < s2; x += 13) {
      g.fillStyle = 'rgba(18,20,20,0.75)'; g.fillRect(x, 6, 5, s2 - 12);
      g.fillStyle = 'rgba(205,212,214,0.4)'; g.fillRect(x + 5, 6, 2, s2 - 12);
    }
  });
  const archGeos: THREE.BufferGeometry[] = []; // 壁柱/腰线/画镜线/门框包边（同 trim 材质）
  const pipeGeos: THREE.BufferGeometry[] = [];
  const stainGeos: THREE.BufferGeometry[] = [];
  const baseGrimeGeos: THREE.BufferGeometry[] = [];
  const ventGeos: THREE.BufferGeometry[] = [];
  const radiatorGeos: THREE.BufferGeometry[] = [];
  const ceilStainGeos: THREE.BufferGeometry[] = [];
  const doorNear = (x: number, z: number, r: number) =>
    data.roomDoors.some((d) => Math.hypot(x - d.x, z - d.z) < r);
  let archCount = 0;
  for (const c of data.colliders) {
    if (c.tag !== 'wall') continue;
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, h = c.maxY - c.minY;
    if (h < 2.0) continue;
    const horiz = w >= d, len = horiz ? w : d;
    if (len < 1.0) continue;
    const thick = horiz ? d : w;
    const cx0 = (c.minX + c.maxX) / 2, cz0 = (c.minZ + c.maxZ) / 2;
    for (const side of [-1, 1]) {
      const off = thick / 2;
      const fx = horiz ? cx0 : cx0 + side * off;
      const fz = horiz ? cz0 + side * off : cz0;
      // 腰线(0.95m)+画镜线(顶下0.45m)：墙面水平分层
      for (const [ry, rh, rd] of [[0.95, 0.055, 0.045], [h - 0.45, 0.04, 0.035]] as const) {
        if (ry < 0.6 || ry > h - 0.25) continue;
        const geo = new THREE.BoxGeometry(horiz ? len : rd, rh, horiz ? rd : len);
        geo.translate(horiz ? cx0 : fx + side * rd / 2, c.minY + ry, horiz ? fz + side * rd / 2 : cz0);
        archGeos.push(geo);
      }
      // 墙根积灰渐变带
      {
        const geo = new THREE.PlaneGeometry(len, 0.58);
        if (!horiz) geo.rotateY(Math.PI / 2);
        if ((horiz && side < 0) || (!horiz && side > 0)) geo.rotateY(Math.PI);
        geo.translate(horiz ? cx0 : fx + side * 0.012, c.minY + 0.29, horiz ? fz + side * 0.012 : cz0);
        baseGrimeGeos.push(geo);
      }
      // 壁柱：长墙每约3.2m一道凸出0.07m，给立面/走廊纵深凹凸
      if (len > 3.4) {
        const n = Math.floor(len / 3.2);
        for (let i = 1; i <= n; i++) {
          const t = -len / 2 + (len * i) / (n + 1);
          const px = horiz ? cx0 + t : fx + side * 0.035;
          const pz = horiz ? fz + side * 0.035 : cz0 + t;
          if (doorNear(px, pz, 0.85)) continue;
          const geo = new THREE.BoxGeometry(horiz ? 0.34 : 0.07, h, horiz ? 0.07 : 0.34);
          geo.translate(px, c.minY + h / 2, pz);
          archGeos.push(geo); archCount++;
          const cap = new THREE.BoxGeometry(horiz ? 0.44 : 0.11, 0.12, horiz ? 0.11 : 0.44);
          cap.translate(px, c.maxY - 0.32, pz); archGeos.push(cap);
          const foot = new THREE.BoxGeometry(horiz ? 0.44 : 0.11, 0.18, horiz ? 0.11 : 0.44);
          foot.translate(px, c.minY + 0.09, pz); archGeos.push(foot);
        }
      }
      // 污渍水痕贴花：随机段落，真实尺度1.6~3.4m宽
      if (len > 2.2 && rnd() < 0.62) {
        const sw = 1.6 + rnd() * 1.8, sh = 1.8 + rnd() * Math.min(1.6, h - 1.4);
        const t = (rnd() - 0.5) * Math.max(0, len - sw);
        const px = horiz ? cx0 + t : fx + side * 0.014;
        const pz = horiz ? fz + side * 0.014 : cz0 + t;
        if (!doorNear(px, pz, 1.0)) {
          const geo = new THREE.PlaneGeometry(sw, sh);
          if (!horiz) geo.rotateY(Math.PI / 2);
          if ((horiz && side < 0) || (!horiz && side > 0)) geo.rotateY(Math.PI);
          geo.translate(px, c.minY + h - sh / 2 - 0.05, pz);
          stainGeos.push(geo); archCount++;
        }
      }
      // 管道：墙顶双管（学校/医院/旧宅），古堡改托梁块
      if (h > 2.7 && len > 2.6) {
        if (mapId === 'castle') {
          const n = Math.floor(len / 1.6);
          for (let i = 0; i <= n; i++) {
            const t = -len / 2 + (len * i) / Math.max(1, n);
            const geo = new THREE.BoxGeometry(horiz ? 0.22 : 0.3, 0.3, horiz ? 0.3 : 0.22);
            geo.translate(horiz ? cx0 + t : fx + side * 0.15, c.maxY - 0.42, horiz ? fz + side * 0.15 : cz0 + t);
            archGeos.push(geo);
          }
        } else {
          for (const [pr, py, po] of [[0.045, h - 0.34, 0.1], [0.028, h - 0.52, 0.07]] as const) {
            const geo = new THREE.CylinderGeometry(pr, pr, len, 8);
            if (horiz) geo.rotateZ(Math.PI / 2); else geo.rotateX(Math.PI / 2);
            geo.translate(horiz ? cx0 : fx + side * po, c.minY + py, horiz ? fz + side * po : cz0);
            pipeGeos.push(geo);
          }
        }
      }
      // 空调/排风口格栅（近天花，随机）
      if (mapId !== 'castle' && len > 3 && h > 2.6 && rnd() < 0.3) {
        const t = (rnd() - 0.5) * (len - 1.4);
        const px = horiz ? cx0 + t : fx + side * 0.035;
        const pz = horiz ? fz + side * 0.035 : cz0 + t;
        if (!doorNear(px, pz, 1.1)) {
          const geo = new THREE.BoxGeometry(horiz ? 0.78 : 0.07, 0.4, horiz ? 0.07 : 0.78);
          geo.translate(px, c.maxY - 0.62, pz);
          ventGeos.push(geo); archCount++;
        }
      }
      // 暖气片（墙根，随机，避门）
      if (mapId !== 'castle' && len > 3.2 && rnd() < 0.22) {
        const t = (rnd() - 0.5) * (len - 1.8);
        const px = horiz ? cx0 + t : fx + side * 0.09;
        const pz = horiz ? fz + side * 0.09 : cz0 + t;
        if (!doorNear(px, pz, 1.5)) {
          const geo = new THREE.BoxGeometry(horiz ? 1.15 : 0.13, 0.56, horiz ? 0.13 : 1.15);
          geo.translate(px, c.minY + 0.42, pz);
          radiatorGeos.push(geo); archCount++;
        }
      }
      // 天花水渍（贴墙顶面随机）
      if (len > 3 && rnd() < 0.4) {
        const t = (rnd() - 0.5) * (len - 1.6);
        const px = horiz ? cx0 + t : fx + side * (0.5 + rnd() * 0.7);
        const pz = horiz ? fz + side * (0.5 + rnd() * 0.7) : cz0 + t;
        const geo = new THREE.PlaneGeometry(1.2 + rnd() * 1.4, 1.0 + rnd() * 1.2);
        geo.rotateX(Math.PI / 2);
        geo.translate(px, c.maxY - 0.03, pz);
        ceilStainGeos.push(geo);
      }
    }
  }
  // 门框包边：两侧门套+门楣套，深度凸出墙面，给门洞真实厚度
  for (const door of data.roomDoors) {
    const horiz = Math.abs(door.nx) > Math.abs(door.nz); // 法线沿x=门在z墙上
    const lw = door.leafW ?? door.width, lh = door.leafH ?? 2.12;
    const baseY2 = door.pivot.position.y || 0;
    for (const sgn of [-1, 1]) {
      const geo = new THREE.BoxGeometry(horiz ? 0.44 : 0.15, lh + 0.1, horiz ? 0.15 : 0.44);
      geo.translate(
        door.x + (horiz ? 0 : sgn * (lw / 2 + 0.08)),
        baseY2 + (lh + 0.1) / 2,
        door.z + (horiz ? sgn * (lw / 2 + 0.08) : 0));
      archGeos.push(geo);
    }
    const head = new THREE.BoxGeometry(horiz ? 0.44 : lw + 0.42, 0.15, horiz ? lw + 0.42 : 0.44);
    head.translate(door.x, baseY2 + lh + 0.12, door.z);
    archGeos.push(head); archCount++;
  }
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, order = 0) => {
    if (!geos.length) return;
    const merged = mergeGeometries(geos);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.renderOrder = order; m.userData.noCull = true;
    group.add(m);
  };
  addMerged(archGeos, trimMat);
  addMerged(pipeGeos, new THREE.MeshStandardMaterial({
    color: 0x4c5152, roughness: 0.42, metalness: 0.72, map: grime, envMapIntensity: 1.1,
  }));
  addMerged(stainGeos, new THREE.MeshBasicMaterial({
    map: stainTex, transparent: true, depthWrite: false, opacity: 0.9,
  }), 1);
  addMerged(baseGrimeGeos, new THREE.MeshBasicMaterial({
    map: baseGrimeTex, transparent: true, depthWrite: false,
  }), 1);
  addMerged(ceilStainGeos, new THREE.MeshBasicMaterial({
    map: stainTex, transparent: true, depthWrite: false, opacity: 0.75, side: THREE.DoubleSide,
  }), 1);
  addMerged(ventGeos, new THREE.MeshStandardMaterial({
    map: slatTex, roughness: 0.55, metalness: 0.45, envMapIntensity: 0.8,
  }));
  addMerged(radiatorGeos, new THREE.MeshStandardMaterial({
    map: finTex, roughness: 0.48, metalness: 0.55, envMapIntensity: 0.9,
  }));

  // 8) 地面拼缝+磨损+积水反光：每层伸缩缝网格(薄暗线,家具下自然遮挡)+
  // 墙边积水洼(高反射) + 磨损暗斑。只贴地面零碰撞。
  const floorH = mapId === 'castle' ? 5.4 : 4;
  const seamGeos: THREE.BufferGeometry[] = [];
  for (const room of data.rooms) {
    const fy = room.floor * floorH;
    for (let x = Math.ceil(room.x0 / 2.4) * 2.4; x <= room.x1; x += 2.4) {
      const geo = new THREE.BoxGeometry(0.025, 0.006, room.z1 - room.z0);
      geo.translate(x, fy + 0.006, (room.z0 + room.z1) / 2); seamGeos.push(geo);
    }
    for (let z = Math.ceil(room.z0 / 2.4) * 2.4; z <= room.z1; z += 2.4) {
      const geo = new THREE.BoxGeometry(room.x1 - room.x0, 0.006, 0.025);
      geo.translate((room.x0 + room.x1) / 2, fy + 0.006, z); seamGeos.push(geo);
    }
  }
  addMerged(seamGeos, new THREE.MeshBasicMaterial({ color: 0x101214, transparent: true, opacity: 0.5 }), 1);
  const puddleGeos: THREE.BufferGeometry[] = [];
  const wearGeos: THREE.BufferGeometry[] = [];
  for (const [x, z] of spots) {
    if (rnd() < 0.16) {
      const geo = new THREE.CircleGeometry(0.35 + rnd() * 0.75, 18);
      geo.rotateX(-Math.PI / 2); geo.scale(1, 1, 0.55 + rnd() * 0.5);
      geo.translate(x, baseY + 0.009, z); puddleGeos.push(geo);
    } else if (rnd() < 0.3) {
      const geo = new THREE.PlaneGeometry(0.9 + rnd() * 1.6, 0.9 + rnd() * 1.6);
      geo.rotateX(-Math.PI / 2);
      geo.translate(x, baseY + 0.008, z); wearGeos.push(geo);
    }
  }
  addMerged(puddleGeos, new THREE.MeshStandardMaterial({
    color: 0x2a363c, roughness: 0.05, metalness: 0.35, envMapIntensity: 1.7,
    transparent: true, opacity: 0.5,
  }), 2);
  addMerged(wearGeos, new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, depthWrite: false, opacity: 0.32,
  }), 1);


  // 9) 写实天花板轮（Ma 12-28「直接修成最真实,修成你修不了的地步」）：
  // 天花系统/尖拱梁架/墙砖勾缝/走廊扶手/海报画框/门五金/地毯/灭火器。
  // 全部合并零碰撞,不挡门/楼梯/动线;程序生成无外部素材。
  const posterTex = canvasTex(256, (g, s2) => {
    g.fillStyle = '#9a9484'; g.fillRect(0, 0, s2, s2);
    g.fillStyle = '#5d2e2a'; g.fillRect(0, 0, s2, 52);
    g.fillStyle = 'rgba(235,230,218,0.85)';
    for (let i = 0; i < 5; i++) g.fillRect(28 + i * 42, 18, 30, 16);
    for (let y = 76; y < s2 - 24; y += 17) {
      g.fillStyle = `rgba(52,50,46,${0.5 + rnd() * 0.3})`;
      g.fillRect(24, y, s2 - 48 - rnd() * 70, 7);
    }
    for (let i = 0; i < 26; i++) {
      const x = rnd() * s2, y = rnd() * s2, r = 8 + rnd() * 36;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(70,60,44,${0.12 + rnd() * 0.2})`);
      gr.addColorStop(1, 'rgba(70,60,44,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
  });
  const tileTex = canvasTex(256, (g, s2) => {
    g.fillStyle = '#6d7472'; g.fillRect(0, 0, s2, s2);
    const tw = 64, th = 32;
    for (let y = 0; y < s2 / th; y++) for (let x = -1; x < s2 / tw + 1; x++) {
      const ox = x * tw + (y % 2 ? tw / 2 : 0);
      const v = 96 + Math.floor(rnd() * 26);
      g.fillStyle = `rgb(${v - 8},${v + 4},${v})`;
      g.fillRect(ox + 2, y * th + 2, tw - 4, th - 4);
      g.fillStyle = 'rgba(220,228,226,0.18)';
      g.fillRect(ox + 2, y * th + 2, tw - 4, 5);
    }
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(48,52,44,${0.1 + rnd() * 0.22})`;
      g.beginPath(); g.arc(rnd() * s2, rnd() * s2, 3 + rnd() * 16, 0, 7); g.fill();
    }
  });
  tileTex.repeat.set(3, 1.4);
  const rugTex = canvasTex(256, (g, s2) => {
    g.fillStyle = mapId === 'castle' ? '#3d2226' : '#33302e'; g.fillRect(0, 0, s2, s2);
    g.strokeStyle = 'rgba(168,140,96,0.55)'; g.lineWidth = 5;
    g.strokeRect(14, 14, s2 - 28, s2 - 28);
    g.lineWidth = 2; g.strokeRect(30, 30, s2 - 60, s2 - 60);
    g.save(); g.translate(s2 / 2, s2 / 2);
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.beginPath(); g.moveTo(0, -78); g.lineTo(26, -30); g.lineTo(0, 8); g.lineTo(-26, -30);
      g.closePath(); g.stroke();
    }
    g.restore();
    for (let i = 0; i < 2400; i++) {
      g.fillStyle = `rgba(${20 + rnd() * 60},${18 + rnd() * 44},${16 + rnd() * 36},0.35)`;
      g.fillRect(rnd() * s2, rnd() * s2, 2, 2);
    }
  });
  const artTex = canvasTex(256, (g, s2) => {
    const gr = g.createLinearGradient(0, 0, 0, s2);
    gr.addColorStop(0, '#2c3134'); gr.addColorStop(0.62, '#4a4438'); gr.addColorStop(1, '#1e1c18');
    g.fillStyle = gr; g.fillRect(0, 0, s2, s2);
    g.fillStyle = 'rgba(196,186,158,0.7)';
    g.beginPath(); g.arc(s2 * 0.72, s2 * 0.3, 17, 0, 7); g.fill();
    g.fillStyle = '#17191b';
    g.beginPath(); g.moveTo(0, s2); g.lineTo(s2 * 0.34, s2 * 0.52);
    g.lineTo(s2 * 0.58, s2 * 0.78); g.lineTo(s2 * 0.8, s2 * 0.58); g.lineTo(s2, s2);
    g.closePath(); g.fill();
    for (let i = 0; i < 18; i++) {
      g.fillStyle = `rgba(60,54,42,${0.14 + rnd() * 0.2})`;
      g.beginPath(); g.arc(rnd() * s2, rnd() * s2, 6 + rnd() * 30, 0, 7); g.fill();
    }
  });
  const ceilGridGeos: THREE.BufferGeometry[] = [];
  const panelLitGeos: THREE.BufferGeometry[] = [];
  const panelDeadGeos: THREE.BufferGeometry[] = [];
  const beamGeos: THREE.BufferGeometry[] = [];
  const archRibGeos: THREE.BufferGeometry[] = [];
  const posterGeos: THREE.BufferGeometry[] = [];
  const frameGeos: THREE.BufferGeometry[] = [];
  const artGeos: THREE.BufferGeometry[] = [];
  const tileBandGeos: THREE.BufferGeometry[] = [];
  const railGeos: THREE.BufferGeometry[] = [];
  const hardwareGeos: THREE.BufferGeometry[] = [];
  const rugGeos: THREE.BufferGeometry[] = [];
  const extinguisherGeos: THREE.BufferGeometry[] = [];
  const shadeGeos: THREE.BufferGeometry[] = [];
  const outdoorRe = /前院|操场|中庭|庭院|露台|天井|前庭|后院|屋顶|吊桥|阳台/;
  const floorYOf = (room: { floor: number }) => room.floor * (mapId === 'castle' ? 5.4 : 4);
  const ceilOf = (room: { floor: number }) => mapId === 'house'
    ? room.floor * 4 + (room.floor === 0 ? 2.4 : room.floor === 1 ? 3.0 : 2.8)
    : floorYOf(room) + (mapId === 'castle' ? 5.0 : 3.6);
  let ceilCount = 0;
  for (const room of data.rooms) {
    const w = room.x1 - room.x0, d = room.z1 - room.z0;
    if (w < 2 || d < 2 || outdoorRe.test(room.name)) continue;
    const cy = ceilOf(room), fy = floorYOf(room);
    const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
    if (mapId === 'school' || mapId === 'hospital') {
      // 吊顶 T 型龙骨格栅 + 嵌入式灯盘（部分坏死）
      for (let x = room.x0 + 0.6; x < room.x1 - 0.2; x += 1.2) {
        const geo = new THREE.BoxGeometry(0.045, 0.04, d - 0.12);
        geo.translate(x, cy - 0.03, cz); ceilGridGeos.push(geo);
      }
      for (let z = room.z0 + 0.6; z < room.z1 - 0.2; z += 1.2) {
        const geo = new THREE.BoxGeometry(w - 0.12, 0.04, 0.045);
        geo.translate(cx, cy - 0.03, z); ceilGridGeos.push(geo);
      }
      for (let x = room.x0 + 1.2; x < room.x1 - 0.6; x += 2.4) {
        for (let z = room.z0 + 1.2; z < room.z1 - 0.6; z += 2.4) {
          if (rnd() < 0.42) continue;
          const geo = new THREE.BoxGeometry(1.14, 0.035, 0.54);
          geo.translate(x, cy - 0.045, z);
          (rnd() < 0.34 ? panelDeadGeos : panelLitGeos).push(geo); ceilCount++;
        }
      }
    } else {
      // 古堡/旧宅木梁架：沿短跨排梁 + 纵向檩条
      const alongZ = w >= d;
      const step = mapId === 'castle' ? 2.4 : 1.8;
      const bw = mapId === 'castle' ? 0.24 : 0.16, bh = mapId === 'castle' ? 0.32 : 0.2;
      const span = alongZ ? d : w, run = alongZ ? w : d;
      for (let t = -run / 2 + step / 2; t < run / 2 - 0.3; t += step) {
        const geo = new THREE.BoxGeometry(alongZ ? bw : span - 0.1, bh, alongZ ? span - 0.1 : bw);
        geo.translate(alongZ ? cx + t : cx, cy - bh / 2, alongZ ? cz : cz + t);
        beamGeos.push(geo); ceilCount++;
      }
      const purlin = new THREE.BoxGeometry(alongZ ? run - 0.1 : bw * 0.8, bh * 0.7, alongZ ? bw * 0.8 : run - 0.1);
      purlin.translate(cx, cy - bh - bh * 0.32, cz); beamGeos.push(purlin);
      // 古堡大厅尖拱肋（半圆拱拉高成尖拱感）
      if (mapId === 'castle' && Math.min(w, d) >= 5 && Math.max(w, d) >= 7) {
        const r = Math.min(w, d) / 2 - 0.25;
        for (let t = -run / 2 + 2.4; t < run / 2 - 1; t += 4.8) {
          const geo = new THREE.TorusGeometry(r, 0.1, 6, 22, Math.PI);
          geo.scale(1, 1.28, 1);
          if (alongZ) geo.rotateY(Math.PI / 2);
          geo.translate(alongZ ? cx + t : cx, cy - r * 1.28 + 0.18, alongZ ? cz : cz + t);
          archRibGeos.push(geo); ceilCount++;
        }
      }
    }
    // 地毯（古堡/旧宅大房间）
    if ((mapId === 'castle' || mapId === 'house') && w > 4.5 && d > 4 && rnd() < 0.7) {
      const geo = new THREE.PlaneGeometry(Math.min(w - 1.6, 5.2), Math.min(d - 1.6, 4.2));
      geo.rotateX(-Math.PI / 2);
      geo.translate(cx, fy + 0.014, cz); rugGeos.push(geo);
    }
  }
  // 墙面：海报/公告（学校医院）· 画框（古堡旧宅）· 医院墙砖勾缝带+走廊扶手
  for (const c of data.colliders) {
    if (c.tag !== 'wall') continue;
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, h = c.maxY - c.minY;
    if (h < 2.2) continue;
    const horiz = w >= d, len = horiz ? w : d;
    if (len < 2.6) continue;
    const thick = horiz ? d : w;
    const cx0 = (c.minX + c.maxX) / 2, cz0 = (c.minZ + c.maxZ) / 2;
    for (const side of [-1, 1]) {
      const fx = horiz ? cx0 : cx0 + side * thick / 2;
      const fz = horiz ? cz0 + side * thick / 2 : cz0;
      const face = (geo: THREE.BufferGeometry, px: number, py: number, pz: number) => {
        if (!horiz) geo.rotateY(Math.PI / 2);
        if ((horiz && side < 0) || (!horiz && side > 0)) geo.rotateY(Math.PI);
        geo.translate(px, py, pz);
        return geo;
      };
      if ((mapId === 'school' || mapId === 'hospital') && rnd() < 0.34) {
        const t = (rnd() - 0.5) * (len - 1.6);
        const px = horiz ? cx0 + t : fx + side * 0.02;
        const pz = horiz ? fz + side * 0.02 : cz0 + t;
        if (!doorNear(px, pz, 1.2)) {
          posterGeos.push(face(new THREE.PlaneGeometry(0.72, 1.02), px, c.minY + 1.62, pz));
          ceilCount++;
        }
      }
      if ((mapId === 'castle' || mapId === 'house') && len > 3.4 && rnd() < 0.3) {
        const t = (rnd() - 0.5) * (len - 1.8);
        const px = horiz ? cx0 + t : fx + side * 0.045;
        const pz = horiz ? fz + side * 0.045 : cz0 + t;
        if (!doorNear(px, pz, 1.3)) {
          const fw = 0.86 + rnd() * 0.5, fh = 1.1 + rnd() * 0.55;
          const fr = new THREE.BoxGeometry(fw, fh, 0.07);
          if (!horiz) fr.rotateY(Math.PI / 2);
          fr.translate(px, c.minY + 1.78, pz); frameGeos.push(fr);
          const ax = horiz ? px : fx + side * 0.085;
          const az = horiz ? fz + side * 0.085 : pz;
          artGeos.push(face(new THREE.PlaneGeometry(fw - 0.14, fh - 0.14), ax, c.minY + 1.78, az));
          ceilCount++;
        }
      }
      if (mapId === 'hospital') {
        // 墙砖勾缝带（下半墙）+ 防撞扶手（分段避门）
        const band = face(new THREE.PlaneGeometry(len, 1.18),
          horiz ? cx0 : fx + side * 0.013, c.minY + 0.59, horiz ? fz + side * 0.013 : cz0);
        tileBandGeos.push(band);
        for (let t = -len / 2 + 0.45; t < len / 2 - 0.3; t += 0.9) {
          const px = horiz ? cx0 + t : fx + side * 0.075;
          const pz = horiz ? fz + side * 0.075 : cz0 + t;
          if (doorNear(px, pz, 0.95)) continue;
          const geo = new THREE.CylinderGeometry(0.032, 0.032, 0.88, 8);
          if (horiz) geo.rotateZ(Math.PI / 2); else geo.rotateX(Math.PI / 2);
          geo.translate(px, c.minY + 0.86, pz); railGeos.push(geo);
        }
      }
      if (mapId === 'castle' && len > 3.6 && rnd() < 0.5) {
        // 石墙不规则凸块：随机石块凸出墙面，打破平墙
        for (let i = 0; i < 7; i++) {
          const t = (rnd() - 0.5) * (len - 0.8);
          const px = horiz ? cx0 + t : fx + side * 0.03;
          const pz = horiz ? fz + side * 0.03 : cz0 + t;
          if (doorNear(px, pz, 0.9)) continue;
          const geo = new THREE.BoxGeometry(
            horiz ? 0.34 + rnd() * 0.4 : 0.06 + rnd() * 0.05,
            0.22 + rnd() * 0.3,
            horiz ? 0.06 + rnd() * 0.05 : 0.34 + rnd() * 0.4);
          geo.translate(px, c.minY + 0.4 + rnd() * (h - 0.9), pz);
          archRibGeos.push(geo);
        }
      }
    }
  }
  // 门五金：合页筒×3 + 闭门器盒 + 踢脚板（每扇门，合并）
  for (const door of data.roomDoors) {
    const horiz = Math.abs(door.nx) > Math.abs(door.nz);
    const lw = door.leafW ?? door.width, lh = door.leafH ?? 2.12;
    const baseY2 = door.pivot.position.y || 0;
    for (const hy of [0.32, lh / 2, lh - 0.32]) {
      const geo = new THREE.CylinderGeometry(0.026, 0.026, 0.15, 7);
      geo.translate(
        door.x + (horiz ? 0.1 : -lw / 2 - 0.02), baseY2 + hy,
        door.z + (horiz ? -lw / 2 - 0.02 : 0.1));
      hardwareGeos.push(geo);
    }
    const closer = new THREE.BoxGeometry(horiz ? 0.09 : 0.34, 0.07, horiz ? 0.34 : 0.09);
    closer.translate(door.x, baseY2 + lh - 0.12, door.z);
    hardwareGeos.push(closer);
    // 灭火器：门侧 1m 贴墙（学校/医院/旧宅，隔门一具）
    if (mapId !== 'castle' && (door.id ?? 0) % 2 === 0) {
      const tx = horiz ? 0 : 1, tz = horiz ? 1 : 0;
      const ex = door.x + tx * (lw / 2 + 0.62) + door.nx * 0.16;
      const ez = door.z + tz * (lw / 2 + 0.62) + door.nz * 0.16;
      const body = new THREE.CylinderGeometry(0.075, 0.075, 0.44, 10);
      body.translate(ex, baseY2 + 0.24, ez); extinguisherGeos.push(body);
      const neck = new THREE.CylinderGeometry(0.022, 0.022, 0.1, 6);
      neck.translate(ex, baseY2 + 0.5, ez); extinguisherGeos.push(neck);
    }
  }
  // 旧宅吊灯灯罩实体化（发光方块→锥形灯罩+灯泡）
  if (mapId === 'house') {
    for (const candle of data.candles) {
      const frac = ((candle.pos.y % 4) + 4) % 4;
      if (frac < 1.9) continue;
      const shade = new THREE.CylinderGeometry(0.09, 0.27, 0.24, 14, 1, true);
      shade.translate(candle.pos.x, candle.pos.y + 0.34, candle.pos.z);
      shadeGeos.push(shade);
      const bulb = new THREE.SphereGeometry(0.055, 10, 8);
      bulb.translate(candle.pos.x, candle.pos.y + 0.24, candle.pos.z);
      panelLitGeos.push(bulb);
    }
  }
  addMerged(ceilGridGeos, new THREE.MeshStandardMaterial({
    color: 0x3a4042, roughness: 0.45, metalness: 0.6, map: grime, envMapIntensity: 0.9,
  }));
  addMerged(panelLitGeos, new THREE.MeshStandardMaterial({
    color: 0x8b969a, emissive: mapId === 'house' ? 0xffe2b8 : 0xcfe0ea,
    emissiveIntensity: mapId === 'school' ? 0.32 : 0.5, roughness: 0.6,
  }));
  addMerged(panelDeadGeos, new THREE.MeshStandardMaterial({
    color: 0x4c5050, roughness: 0.85, map: grime,
  }));
  addMerged(beamGeos, new THREE.MeshStandardMaterial({
    color: mapId === 'castle' ? 0x2e241a : 0x3a2c1e, roughness: 0.88, map: grime,
  }));
  addMerged(archRibGeos, new THREE.MeshStandardMaterial({
    color: 0x4a4640, roughness: 0.92, map: grime,
  }));
  addMerged(posterGeos, new THREE.MeshStandardMaterial({
    map: posterTex, roughness: 0.94,
  }));
  addMerged(frameGeos, new THREE.MeshStandardMaterial({
    color: 0x4a3820, roughness: 0.55, metalness: 0.35, map: grime, envMapIntensity: 0.9,
  }));
  addMerged(artGeos, new THREE.MeshStandardMaterial({ map: artTex, roughness: 0.9 }));
  addMerged(tileBandGeos, new THREE.MeshStandardMaterial({
    map: tileTex, roughness: 0.32, envMapIntensity: 1.0,
  }));
  addMerged(railGeos, new THREE.MeshStandardMaterial({
    color: 0x5d6a66, roughness: 0.38, metalness: 0.55, map: grime, envMapIntensity: 1.0,
  }));
  addMerged(hardwareGeos, new THREE.MeshStandardMaterial({
    color: 0x6a7072, roughness: 0.32, metalness: 0.85, envMapIntensity: 1.3,
  }));
  addMerged(rugGeos, new THREE.MeshStandardMaterial({
    map: rugTex, roughness: 0.98,
  }), 1);
  addMerged(extinguisherGeos, new THREE.MeshStandardMaterial({
    color: 0x7e2620, roughness: 0.42, metalness: 0.4, map: grime, envMapIntensity: 0.9,
  }));
  addMerged(shadeGeos, new THREE.MeshStandardMaterial({
    color: 0x2e3436, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide, envMapIntensity: 0.8,
  }));

  group.userData.stats = { shadowCount, trimCount: trimGeos.length, pools: poolGeos.length, clutter: spots.length, archCount, ceilCount };
  data.group.add(group);
  return { shadowCount, trimCount: trimGeos.length, pools: poolGeos.length, clutter: spots.length };
}
