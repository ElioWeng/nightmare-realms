import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MODEL_CONFIG } from './config';

/**
 * 程序化女鬼：垂到腰的黑长发完全遮脸 + 破旧脏白长裙（下摆撕裂布条）
 * + 苍白细长手臂长指甲 + 裙下无脚、离地漂浮。分部件建模、按材质合并几何
 * 控制 draw call，总三角面约 2500。若 config.ts 里配置了 monsterUrl
 * （.glb/.gltf），则用 GLTFLoader 加载外部模型替换；失败回退程序化女鬼。
 */
export interface MonsterRig {
  group: THREE.Group;
  /** 躯干组（枢轴在腰部，engine 追击/扑击时前倾 rotation.x） */
  body: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  /** 长发组（枢轴在头顶后，engine 做飘动 rotation.x/z） */
  cloak: THREE.Group;
  /** 长裙合并件（engine 做裙摆摆动 rotation.y/z） */
  robe: THREE.Object3D;
  /** 追击/贴近时从发缝露出的苍白脸一角+一只眼（engine 控制 visible） */
  facePeek: THREE.Object3D;
  /** 被抓突脸时整张惨白脸（发缝大开、黑眼窝、撕裂嘴张开），平时隐藏 */
  faceFull: THREE.Object3D;
  /** 张开的黑洞嘴（engine 按状态缩放：巡逻半闭、追击张大） */
  mouth: THREE.Object3D;
  eyeLight: THREE.PointLight;
  /** 半透明闪烁（巡逻/警觉时隐时现，追击实体化）：engine 每帧调用 */
  setGhostOpacity(v: number): void;
  setExternal(model: THREE.Object3D): void;
}

function part(
  list: THREE.BufferGeometry[], geo: THREE.BufferGeometry,
  x: number, y: number, z: number,
  rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1,
  order: THREE.EulerOrder = 'XYZ',
) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  list.push(geo);
}

function merged(list: THREE.BufferGeometry[], mat: THREE.Material, shadow = false): THREE.Mesh {
  const mesh = new THREE.Mesh(mergeGeometries(list)!, mat);
  mesh.castShadow = shadow;
  return mesh;
}

/** 脏白裙布纹理：冷灰白底 + 灰污渍 + 下摆撕裂暗口/泥污（避免烛光下泛黄成米黄） */
function dressTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#6e7377';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) { // 布纹噪点（中性灰）
    const v = 118 + Math.random() * 88 | 0;
    g.fillStyle = `rgba(${v},${v + 3},${v + 6},${0.05 + Math.random() * 0.1})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 5, 1 + Math.random() * 3);
  }
  for (let x = 0; x < 256; x += 14 + Math.random() * 10) { // 竖向褶皱暗纹
    g.fillStyle = `rgba(62,68,72,${0.1 + Math.random() * 0.09})`;
    g.fillRect(x, 0, 4 + Math.random() * 7, 256);
  }
  for (let i = 0; i < 26; i++) { // 灰污渍团（去黄）
    const x = Math.random() * 256, y = Math.random() * 256, r = 14 + Math.random() * 46;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${86 + Math.random() * 26 | 0},${90 + Math.random() * 24 | 0},${94 + Math.random() * 22 | 0},${0.1 + Math.random() * 0.16})`);
    grad.addColorStop(1, 'rgba(88,92,96,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 22; i++) { // 血渍暗斑（参考图裙身大片暗红褐污渍）
    const x = Math.random() * 256, y = 40 + Math.random() * 216, r = 8 + Math.random() * 34;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${58 + Math.random() * 22 | 0},${30 + Math.random() * 14 | 0},${28 + Math.random() * 12 | 0},${0.16 + Math.random() * 0.22})`);
    grad.addColorStop(1, 'rgba(60,32,30,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 40; i++) { // 破洞小黑点
    g.fillStyle = `rgba(24,26,28,${0.35 + Math.random() * 0.4})`;
    g.beginPath();
    g.arc(Math.random() * 256, 60 + Math.random() * 196, 1 + Math.random() * 3.2, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 6; i++) { // 淡锈色痕（克制）
    const x = Math.random() * 256, y = 70 + Math.random() * 160;
    g.strokeStyle = `rgba(104,68,56,${0.08 + Math.random() * 0.1})`;
    g.lineWidth = 1.5 + Math.random() * 3;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + (Math.random() - 0.5) * 22, y + 26, x + (Math.random() - 0.5) * 14, y + 48 + Math.random() * 40);
    g.stroke();
  }
  for (let i = 0; i < 30; i++) { // 下摆撕裂暗口（尖角向上）
    const x = Math.random() * 256, w = 5 + Math.random() * 11, h = 24 + Math.random() * 58;
    g.fillStyle = `rgba(32,35,37,${0.5 + Math.random() * 0.3})`;
    g.beginPath();
    g.moveTo(x, 256); g.lineTo(x + w, 256); g.lineTo(x + w / 2, 256 - h);
    g.closePath(); g.fill();
  }
  g.fillStyle = 'rgba(58,62,65,0.5)'; // 顶部暗色滚边（裙腰/领口/袖山）
  g.fillRect(0, 0, 256, 16);
  const mud = g.createLinearGradient(0, 196, 0, 256); // 下摆泥污（冷灰）
  mud.addColorStop(0, 'rgba(52,55,57,0)');
  mud.addColorStop(1, 'rgba(44,47,49,0.52)');
  g.fillStyle = mud;
  g.fillRect(0, 196, 256, 60);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 发丝纹理：近乎不透明的黑底 + 竖直发束高光线，只有发梢下缘镂空参差。
 * 旧版整片靠稀疏发丝线条 + alphaTest，覆盖率不足且顶部压实区被埋进头里，
 * 正面只剩几缕垂在胸前；新版发帘壳靠这张纹理读出成束长发而非透明纸。
 */
function hairTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#070708';
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 300; i++) {
    const x = Math.random() * 128;
    const sway = (Math.random() - 0.5) * 12;
    const len = 215 + Math.random() * 41;
    const hi = Math.random() < 0.08; // 少量冷灰高光发束，手电下读出束感
    const shade = hi ? 34 + Math.random() * 18 : 10 + Math.random() * 20;
    g.strokeStyle = `rgba(${shade | 0},${(shade + 4) | 0},${(shade + 12) | 0},${0.35 + Math.random() * 0.35})`;
    g.lineWidth = 1 + Math.random() * 2.2;
    g.beginPath();
    g.moveTo(x, -4);
    g.quadraticCurveTo(x + sway * 0.4, len * 0.55, x + sway, len);
    g.stroke();
  }
  // 束间深缝 + 发梢参差镂空（alphaTest 抠掉，缝后是黑色内衬，读成发束分隔）
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 4; i++) {
    const x = 12 + i * 30 + Math.random() * 14;
    const w = 2 + Math.random() * 2.5;
    const top = 70 + Math.random() * 70;
    g.fillStyle = 'rgba(0,0,0,0.85)';
    g.beginPath();
    g.moveTo(x, 258); g.lineTo(x + w, 258); g.lineTo(x + w / 2, top);
    g.closePath(); g.fill();
  }
  for (let x = -4; x < 132; x += 3 + Math.random() * 5) {
    const w = 2.5 + Math.random() * 5.5;
    const h = 16 + Math.random() * 68;
    g.fillStyle = `rgba(0,0,0,${Math.random() < 0.75 ? 1 : 0.55})`;
    g.beginPath();
    g.moveTo(x, 258); g.lineTo(x + w, 258); g.lineTo(x + w / 2, 256 - h);
    g.closePath(); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 长发帘壳：开口圆柱弧面，顶部两行向头顶收拢衔接发盖，
 * 表面带发束隆起波纹、下缘参差。theta 以正面 +z 为 0（x=sinθ, z=cosθ）。
 */
function hairCurtain(
  rTop: number, rBottom: number, height: number,
  thetaStart: number, thetaLength: number, radialSegs: number, uvRepeat: number,
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, height, radialSegs, 4, true, thetaStart, thetaLength);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const theta = Math.atan2(x, z);
    const v = (y + height / 2) / height; // 0 下缘 → 1 顶部
    const profile = v > 0.99 ? 0.74 : v > 0.74 ? 0.93 : 1; // 顶部收拢贴头
    const clump = 1 + 0.04 * Math.sin(theta * 11 + 1.7) + 0.025 * Math.sin(theta * 23 + 0.6);
    if (v < 0.26) y += (0.07 * Math.sin(theta * 17 + 3.1) + 0.05 * Math.sin(theta * 29 + 1.2)) * (0.26 - v) / 0.26;
    x *= 0.92 * profile * clump; // 椭圆截面：两侧收窄，避免头盔感
    z *= profile * clump;
    pos.setXYZ(i, x, y, z);
  }
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * uvRepeat);
  geo.computeVertexNormals();
  return geo;
}

let sharedDressTex: THREE.Texture | null = null;
let sharedHairTex: THREE.Texture | null = null;
let sharedSkinTex: THREE.Texture | null = null;

/** 惨白发青皮肤：青灰底 + 细青筋网纹（手背/脖子近看瘆人） */
function skinTexture(): THREE.Texture {
  if (sharedSkinTex) return sharedSkinTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#bcc2b2';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 500; i++) {
    const v = 150 + Math.random() * 60 | 0;
    g.fillStyle = `rgba(${v - 14},${v},${v - 22},${0.06 + Math.random() * 0.1})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 4, 1 + Math.random() * 3);
  }
  for (let i = 0; i < 34; i++) { // 青筋：分叉细线
    let x = Math.random() * 128, y = Math.random() * 128;
    g.strokeStyle = `rgba(74,96,104,${0.25 + Math.random() * 0.3})`;
    g.lineWidth = 0.8 + Math.random() * 1.1;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += (Math.random() - 0.5) * 34; y += 8 + Math.random() * 20;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedSkinTex = tex;
  return tex;
}

/** variant 0/1/2：身高/裙色/发长微调区分女鬼，共享纹理控性能 */
export function buildMonster(variant = 0): MonsterRig {
  const group = new THREE.Group();
  sharedDressTex ??= dressTexture();
  sharedHairTex ??= hairTexture();
  const dressMat = new THREE.MeshStandardMaterial({
    map: sharedDressTex, roughness: 0.96, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.35,
    transparent: true, opacity: 0.97, emissive: 0x0a0d10, emissiveIntensity: 0.28,
    // 冷灰白 tint（旧版暖米色 × 暖纹理，烛光下整裙泛黄成大圆锥）
    color: [0x92989c, 0x868e93, 0x7c858c][variant % 3], // 参考图灰白脏裙（非纯白）
  });
  const skinMat = new THREE.MeshStandardMaterial({ map: skinTexture(), color: 0x8f9288, roughness: 0.66, envMapIntensity: 0.35 });
  const hairMat = new THREE.MeshStandardMaterial({
    // 不透明 + alphaTest 只抠发梢：深度正确、遮脸可靠，不再是半透明纸片
    map: sharedHairTex, alphaTest: 0.45,
    roughness: 0.7, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.3,
  });
  const hairSolidMat = new THREE.MeshStandardMaterial({
    color: 0x0a0a0d, roughness: 0.6, metalness: 0.08, side: THREE.DoubleSide,
  });
  const nailMat = new THREE.MeshStandardMaterial({ color: 0x241d20, roughness: 0.4 }); // 长黑指甲
  const darkMat = new THREE.MeshBasicMaterial({ color: 0x050505 });

  // 躯干组：枢轴在腰部（y=1.05），前倾时裙摆基本不动
  const body = new THREE.Group();
  body.position.y = 1.05;
  group.add(body);
  const B = -1.05;

  // ---- 脏白长裙（合并）：窄肩胸 + 收腰 + 收窄裙摆带褶 + 撕裂下摆布条 ----
  const dressGeos: THREE.BufferGeometry[] = [];
  part(dressGeos, new THREE.CylinderGeometry(0.155, 0.225, 0.78, 11, 1), 0, 1.74 + B, 0, 0, 0, 0, 1.05, 1, 0.72); // 窄胸收腰（比例不对劲）
  part(dressGeos, new THREE.SphereGeometry(0.21, 10, 7), 0, 2.06 + B, 0, 0, 0, 0, 1.18, 0.55, 0.75); // 窄肩
  part(dressGeos, new THREE.SphereGeometry(0.2, 9, 7), 0, 2.14 + B, -0.13, 0.5, 0, 0, 1.05, 0.85, 0.8); // 驼背隆起（参考图前倾扑击）
  { // 裙身：下摆半径 0.66→0.50 去圆锥感，表面加竖向褶皱起伏
    const skirt = new THREE.CylinderGeometry(0.26, 0.58, 1.3, 20, 3, true);
    const pos = skirt.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const theta = Math.atan2(x, z);
      const fold = 1 + 0.09 * Math.sin(theta * 9 + 0.8) * (0.65 - y) / 1.3
        + 0.05 * Math.sin(theta * 17 + 2.2) * (0.65 - y) / 1.3; // 裙身褶皱垂坠
      let ny = y;
      if (y < -0.6) ny = y + Math.abs(Math.sin(theta * 7 + 1.3)) * 0.34
        + Math.abs(Math.sin(theta * 13 + 0.4)) * 0.16; // 大锯齿撕裂下摆（到小腿）
      pos.setXYZ(i, x * fold, ny, z * fold);
    }
    skirt.computeVertexNormals();
    part(dressGeos, skirt, 0, 0.86 + B, 0); // 宽大垂坠裙摆（参考图），下摆锯齿露小腿/赤脚
  }
  for (let i = 0; i < 22; i++) { // 锯齿下摆长布条（参考图尖角垂布，最长近拖地不穿地）
    const a = (i / 22) * Math.PI * 2;
    const len = 0.34 + ((i * 53) % 7) * 0.07;
    part(dressGeos, new THREE.ConeGeometry(0.13, len, 4),
      Math.cos(a) * 0.5, 0.46 - len / 2 + B, Math.sin(a) * 0.5,
      Math.PI, 0, Math.cos(a) * 0.2, 1, 1, 0.3);
  }
  const robe = merged(dressGeos, dressMat, true);
  body.add(robe);

  // ---- 头部：苍白脸藏在长发后（平时只露下巴轮廓） ----
  const head = new THREE.Group();
  head.position.y = 2.42 + B;
  head.position.z = 0.05; // 头微微前探
  const skinGeos: THREE.BufferGeometry[] = [];
  part(skinGeos, new THREE.SphereGeometry(0.175, 11, 9), 0, 0, 0, 0, 0, 0, 0.8, 1.28, 0.88); // 小头颅（比例不对劲）
  part(skinGeos, new THREE.SphereGeometry(0.11, 8, 6), 0, -0.21, 0.03, 0, 0, 0, 0.78, 1.1, 0.82); // 下颌
  part(skinGeos, new THREE.CylinderGeometry(0.052, 0.07, 0.36, 7), 0, -0.42, 0); // 细长脖子
  head.add(merged(skinGeos, skinMat, true));

  // 中分发缝半露脸（参考图）：惨白灰脸 + 双白眼无瞳 + 张开黑洞嘴，
  // 坐标以头心为原点，挂 cloak 下与发帘同动；嘴单独成件供 engine 缩放张合
  const facePeek = new THREE.Group();
  const peekDark: THREE.BufferGeometry[] = [];
  part(peekDark, new THREE.SphereGeometry(0.034, 8, 6), -0.056, 0.035, 0.138, 0, -0.3, 0, 1.15, 0.8, 0.45); // 左眼窝暗影
  part(peekDark, new THREE.SphereGeometry(0.034, 8, 6), 0.056, 0.035, 0.138, 0, 0.3, 0, 1.15, 0.8, 0.45); // 右眼窝暗影
  part(peekDark, new THREE.ConeGeometry(0.016, 0.07, 5), 0, -0.035, 0.152, 2.7, 0, 0); // 鼻影
  facePeek.add(merged(peekDark, new THREE.MeshStandardMaterial({ color: 0x2c2f2c, roughness: 0.8 })));
  const peekEyes: THREE.BufferGeometry[] = [];
  part(peekEyes, new THREE.SphereGeometry(0.021, 8, 6), -0.056, 0.032, 0.152, 0, -0.3, 0, 1.2, 0.75, 0.5); // 白眼无瞳
  part(peekEyes, new THREE.SphereGeometry(0.021, 8, 6), 0.056, 0.032, 0.152, 0, 0.3, 0, 1.2, 0.75, 0.5);
  facePeek.add(merged(peekEyes, new THREE.MeshBasicMaterial({ color: 0xdfe4da })));
  const mouthGeos: THREE.BufferGeometry[] = [];
  part(mouthGeos, new THREE.SphereGeometry(0.042, 9, 7), 0, 0, 0, 0, 0, 0, 0.82, 1.25, 0.45); // 张开黑洞嘴
  const mouth = merged(mouthGeos, new THREE.MeshBasicMaterial({ color: 0x070303 }));
  mouth.position.set(0, -0.145, 0.138);
  facePeek.add(mouth);
  const peekStain: THREE.BufferGeometry[] = []; // 脸颊污渍血痕
  part(peekStain, new THREE.SphereGeometry(0.03, 7, 5), -0.085, -0.09, 0.115, 0, -0.6, 0.4, 0.7, 1.5, 0.3);
  part(peekStain, new THREE.SphereGeometry(0.024, 7, 5), 0.09, -0.05, 0.11, 0, 0.6, -0.3, 0.7, 1.3, 0.3);
  facePeek.add(merged(peekStain, new THREE.MeshStandardMaterial({ color: 0x4c3532, roughness: 0.85 })));

  // 突脸整脸（参考图）：窄灰脸+颧骨下颌、中分发丝压两侧、白眼、张嘴黑洞、污渍
  const faceFull = new THREE.Group();
  const fullSkin: THREE.BufferGeometry[] = [];
  part(fullSkin, new THREE.SphereGeometry(0.175, 13, 11), 0, 0.02, 0.2, 0, 0, 0, 0.78, 1.08, 0.66); // 颅顶额头
  part(fullSkin, new THREE.SphereGeometry(0.13, 11, 9), 0, -0.13, 0.21, 0, 0, 0, 0.82, 1.05, 0.62); // 颧骨脸颊
  part(fullSkin, new THREE.SphereGeometry(0.085, 9, 7), 0, -0.3, 0.21, 0, 0, 0, 0.78, 1.2, 0.6); // 窄下颌下巴
  faceFull.add(merged(fullSkin, new THREE.MeshStandardMaterial({ color: 0x6f756e, roughness: 0.92 }))); // 灰脸受光有明暗（非惨白蛋）
  const fullDark: THREE.BufferGeometry[] = [];
  part(fullDark, new THREE.SphereGeometry(0.034, 9, 7), -0.06, 0.03, 0.295, 0, -0.3, 0.18, 1.35, 0.62, 0.45); // 眼窝暗影（扁杏仁斜吊，非大黑圈）
  part(fullDark, new THREE.SphereGeometry(0.034, 9, 7), 0.06, 0.03, 0.295, 0, 0.3, -0.18, 1.35, 0.62, 0.45);
  part(fullDark, new THREE.BoxGeometry(0.018, 0.09, 0.02), 0, -0.055, 0.31, 0.15, 0, 0); // 鼻梁暗影（细，不做黑楔子）
  part(fullDark, new THREE.SphereGeometry(0.052, 10, 8), 0, -0.195, 0.29, 0, 0, 0, 0.8, 1.55, 0.45); // 张嘴黑洞（竖长撕裂）
  faceFull.add(merged(fullDark, new THREE.MeshBasicMaterial({ color: 0x060303 })));
  const fullEyes: THREE.BufferGeometry[] = [];
  part(fullEyes, new THREE.SphereGeometry(0.019, 8, 6), -0.06, 0.027, 0.312, 0, -0.3, 0.18, 1.45, 0.55, 0.5); // 白眼无瞳（小而扁，斜吊）
  part(fullEyes, new THREE.SphereGeometry(0.019, 8, 6), 0.06, 0.027, 0.312, 0, 0.3, -0.18, 1.45, 0.55, 0.5);
  faceFull.add(merged(fullEyes, new THREE.MeshBasicMaterial({ color: 0xc9d2c4 })));
  const fullStain: THREE.BufferGeometry[] = []; // 脸部污渍/血痕/嘴角暗纹
  part(fullStain, new THREE.SphereGeometry(0.045, 8, 6), -0.1, -0.12, 0.26, 0, -0.7, 0.5, 0.65, 1.6, 0.3);
  part(fullStain, new THREE.SphereGeometry(0.038, 8, 6), 0.105, -0.06, 0.25, 0, 0.7, -0.4, 0.65, 1.4, 0.3);
  part(fullStain, new THREE.BoxGeometry(0.09, 0.014, 0.015), -0.07, -0.185, 0.3, 0, -0.4, -0.5);
  part(fullStain, new THREE.BoxGeometry(0.09, 0.014, 0.015), 0.07, -0.185, 0.3, 0, 0.4, 0.5);
  faceFull.add(merged(fullStain, new THREE.MeshBasicMaterial({ color: 0x45302c })));
  const fullHair: THREE.BufferGeometry[] = []; // 中分发丝压住脸两侧
  for (const sx of [-1, 1]) {
    part(fullHair, new THREE.PlaneGeometry(0.11, 0.85, 1, 3), sx * 0.145, -0.12, 0.27, -0.06, sx * 0.35, sx * 0.1, 1, 1, 1, 'YXZ');
    part(fullHair, new THREE.PlaneGeometry(0.07, 0.7, 1, 3), sx * 0.1, -0.05, 0.3, -0.04, sx * 0.18, sx * 0.16, 1, 1, 1, 'YXZ');
  }
  faceFull.add(merged(fullHair, new THREE.MeshBasicMaterial({
    map: sharedHairTex, alphaTest: 0.4, side: THREE.DoubleSide,
  })));
  faceFull.visible = false;
  body.add(head); // facePeek 稍后挂到 cloak 下，与发缝同动（歪头不甩偏长发）

  // ---- 黑长发：发盖 + 正面/两侧发帘壳垂到腰遮整脸 + 外层发束片 + 背后长发 ----
  // 旧版只有 r=0.205 的发束面片且正面 rx=-0.26 把上半截倾进头颅里（脸前表面
  // z≈0.19，发片在脸高处 z≈0.09），只剩发梢垂在胸前、整张脸露在外面。
  // 新版发帘壳半径 0.27→0.37 全程在脸外，内衬黑壳封底，外层发束片叠出厚度。
  const cloak = new THREE.Group();
  cloak.position.set(0, 2.5 + B, -0.02); // 枢轴在头顶，飘动时发梢摆幅最大
  const hairGeos: THREE.BufferGeometry[] = [];
  // 正面+两侧发帘：两段弧面，中间留 θ 0.20~0.44 的发缝给露脸件
  // 中分：正面留 θ -0.27~0.27 发缝，灰脸半露（参考图）；发长垂到腰下
  part(hairGeos, hairCurtain(0.26, 0.4, 1.46, -2.05, 1.78, 18, 2.0), 0, -0.7, 0.01);
  part(hairGeos, hairCurtain(0.26, 0.4, 1.46, 0.27, 1.78, 18, 2.0), 0, -0.7, 0.01);
  // 背后长发帘（更长，垂到腰下），与两侧弧面在耳后交叠无缝
  part(hairGeos, hairCurtain(0.26, 0.39, 1.44, 1.92, 2.44, 18, 2.4), 0, -0.68, -0.01);
  // 外层发束片：上端埋进发帘、下端垂出帘外压在裙身上，叠出成束厚度
  const strandAngles = [-1.9, -1.52, -1.14, -0.76, -0.45, 0.45, 0.76, 1.14, 1.52, 1.9]; // 中分不压脸
  strandAngles.forEach((a, i) => {
    const len = 1.5 + ((i * 29) % 3) * 0.1;
    part(hairGeos, new THREE.PlaneGeometry(0.13, len, 1, 3),
      Math.sin(a) * 0.29, -0.64, Math.cos(a) * 0.315 + 0.01,
      -0.15, a, 0, 1, 1, 1, 'YXZ'); // YXZ：先绕头转向，再让发梢向外垂
  });
  // 发缝两侧的窄发束：压住发缝边缘，露眼时像从发丝间透出来
  for (const a of [-0.34, 0.34]) { // 中缝两侧窄发束压边，脸从发丝间半露
    part(hairGeos, new THREE.PlaneGeometry(0.085, 1.38, 1, 3),
      Math.sin(a) * 0.272, -0.58, Math.cos(a) * 0.295 + 0.01,
      -0.05, a, 0, 1, 1, 1, 'YXZ');
  }
  // 背后外层发束片（错开一层，背面也有厚度）
  part(hairGeos, new THREE.PlaneGeometry(0.5, 1.5, 1, 3), 0.03, -0.7, -0.33,
    -0.12, Math.PI, 0, 1, 1, 1, 'YXZ');
  cloak.add(merged(hairGeos, hairMat, true));
  // 发盖 + 内衬黑壳：封住发帘内侧，巡逻时发缝后只见黑、不见脸
  const capGeos: THREE.BufferGeometry[] = [];
  part(capGeos, new THREE.SphereGeometry(0.205, 11, 7, 0, Math.PI * 2, 0, Math.PI * 0.58),
    0, -0.02, -0.01, 0.18, 0, 0, 0.92, 0.94, 0.98);
  part(capGeos, hairCurtain(0.235, 0.345, 1.34, -2.02, 1.72, 16, 1), 0, -0.62, 0.005); // 内衬避开中缝
  part(capGeos, hairCurtain(0.235, 0.345, 1.34, 0.3, 1.72, 16, 1), 0, -0.62, 0.005);
  cloak.add(merged(capGeos, hairSolidMat));
  facePeek.position.set(0, -0.08, 0.065); // 半露脸坐标以头心为原点，换算到 cloak 下
  cloak.add(facePeek);
  faceFull.position.set(0, -0.1, 0.1); // 贴到发帘前方，发缝大开整脸露出
  cloak.add(faceFull);
  cloak.scale.y = [1, 0.94, 1.07][variant % 3]; // 发长微调区分
  body.add(cloak);

  // ---- 苍白细长手臂 + 长手指长指甲（垂身侧，追击时前伸抓） ----
  const makeArm = (side: 1 | -1): THREE.Group => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.3, 2.04 + B, 0);
    const sleeveGeos: THREE.BufferGeometry[] = [];
    part(sleeveGeos, new THREE.CylinderGeometry(0.125, 0.175, 0.62, 9, 2, true), 0, -0.3, 0, 0, 0, side * 0.06); // 宽大破袖（参考图）
    part(sleeveGeos, new THREE.ConeGeometry(0.16, 0.34, 6), 0, -0.06, 0, 0, 0, side * 0.2, 1, 1, 0.8); // 肩部垂布
    for (let i = 0; i < 4; i++) { // 袖口撕裂垂布条（长短参差垂到小臂）
      const a = (i / 4) * Math.PI * 2 + side * 0.4;
      const len = 0.34 + ((i * 37) % 3) * 0.13;
      part(sleeveGeos, new THREE.ConeGeometry(0.075, len, 4),
        Math.cos(a) * 0.17, -0.62 - len / 2, Math.sin(a) * 0.17,
        Math.PI, 0, Math.cos(a) * 0.18, 1, 1, 0.32);
    }
    arm.add(merged(sleeveGeos, dressMat));
    const skinArmGeos: THREE.BufferGeometry[] = [];
    part(skinArmGeos, new THREE.CylinderGeometry(0.038, 0.027, 0.92, 6), 0, -0.84, 0.01, 0.04, 0, 0); // 细长小臂垂到膝下
    part(skinArmGeos, new THREE.SphereGeometry(0.062, 7, 5), 0, -1.34, 0.03, 0, 0, 0, 0.78, 1.45, 0.5); // 手掌指节突出
    const nailGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) { // 五指细长
      const fx = -0.052 + i * 0.026;
      const spread = (i - 2) * 0.14;
      const flen = i === 2 ? 0.27 : 0.22 - Math.abs(i - 2) * 0.025;
      // 手指两节扭曲：基节向前、末节反折
      part(skinArmGeos, new THREE.CylinderGeometry(0.01, 0.008, flen * 0.55, 4, 1, true),
        fx, -1.42 - flen * 0.27, 0.045, 0.42, 0, spread);
      part(skinArmGeos, new THREE.CylinderGeometry(0.008, 0.006, flen * 0.5, 4, 1, true),
        fx + spread * 0.06, -1.42 - flen * 0.72, 0.085, -0.25, 0, spread * 1.4);
      part(nailGeos, new THREE.ConeGeometry(0.009, 0.21, 4), // 长黑指甲（参考图弯爪）
        fx + spread * 0.12, -1.46 - flen - 0.03, 0.075, Math.PI + 0.2, 0, spread);
    }
    arm.add(merged(skinArmGeos, skinMat));
    arm.add(merged(nailGeos, nailMat));
    arm.rotation.z = side * 0.1;
    body.add(arm);
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // 露一只赤脚（参考图）：灰脏小腿从锯齿裙摆下伸出，脚尖下垂、脚趾简化
  const footGeos: THREE.BufferGeometry[] = [];
  part(footGeos, new THREE.CylinderGeometry(0.045, 0.032, 0.5, 7), 0.19, 0.34, 0.16, 0.18, 0, -0.06); // 小腿
  part(footGeos, new THREE.SphereGeometry(0.055, 8, 6), 0.2, 0.1, 0.22, 0.7, 0, 0, 0.85, 0.62, 1.9); // 脚掌脚尖下垂
  for (let i = 0; i < 5; i++) { // 脚趾
    part(footGeos, new THREE.SphereGeometry(0.016 - Math.abs(i - 1) * 0.002, 6, 5),
      0.165 + i * 0.018, 0.045, 0.315 - Math.abs(i - 1) * 0.008, 0, 0, 0, 1, 0.8, 1.5);
  }
  const foot = merged(footGeos, skinMat);
  group.add(foot);

  // 冷白微光（替代红眼光）：贴近时照亮长发/白裙轮廓
  const eyeLight = new THREE.PointLight(0xaec6e8, 0, 5.5, 1.8);
  eyeLight.position.set(0, 2.3 + B, 0.4);
  body.add(eyeLight);

  group.scale.set(0.94, [1.02, 0.97, 1.07][variant % 3], 0.94); // 拉长身形、身高略有差异
  const ghostMats = [dressMat, skinMat, hairMat, hairSolidMat, nailMat];
  for (const mt of ghostMats) { mt.transparent = true; }
  const rig: MonsterRig = {
    group, body, head, armL, armR, cloak, robe, facePeek, faceFull, mouth, eyeLight,
    setGhostOpacity(v: number) {
      for (const mt of ghostMats) mt.opacity = v;
      dressMat.opacity = Math.min(0.97, v);
    },
    setExternal(model: THREE.Object3D) {
      for (const child of [...group.children]) child.visible = false;
      group.add(eyeLight);
      eyeLight.position.set(0, 2.3, 0.4);
      eyeLight.visible = true;
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const scale = size.y > 0.01 ? 2.55 / size.y : 1;
      model.scale.setScalar(scale);
      model.position.y = -box.min.y * scale;
      model.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      group.add(model);
    },
  };
  return rig;
}

/** 按配置尝试加载外部怪物 / 装饰模型；失败静默回退 */
export function loadExternalModels(scene: THREE.Scene, rig: MonsterRig) {
  const loader = new GLTFLoader();
  if (MODEL_CONFIG.monsterUrl) {
    loader.load(
      MODEL_CONFIG.monsterUrl,
      (gltf) => rig.setExternal(gltf.scene),
      undefined,
      () => console.warn('[CastleEscape] 怪物模型加载失败，已回退程序化女鬼:', MODEL_CONFIG.monsterUrl),
    );
  }
  for (const prop of MODEL_CONFIG.props) {
    loader.load(
      prop.url,
      (gltf) => {
        const obj = gltf.scene;
        obj.position.set(...prop.position);
        obj.rotation.y = prop.rotationY ?? 0;
        obj.scale.setScalar(prop.scale ?? 1);
        obj.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        scene.add(obj);
      },
      undefined,
      () => console.warn('[CastleEscape] 装饰模型加载失败，已忽略:', prop.url),
    );
  }
}
