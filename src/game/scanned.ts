import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 真实扫描资产层（Poly Haven CC0，见 public/models/LICENSES.md）。
 * 只在最高画质档懒加载：程序方块道具先顶着，扫描模型加载成功后
 * 隐藏被标记 replaceable 的程序道具组；加载失败则保留程序道具，不白屏不缺件。
 * 放置坐标由各图 builder 通过 Builder.scanned() 登记，碰撞仍用原有碰撞体。
 */
export interface ScannedPlacement {
  model: string;
  x: number; y: number; z: number;
  ry?: number;
  /** 统一缩放（与 targetH 二选一，targetH 优先） */
  scale?: number;
  /** 按包围盒高度归一到该米数（模型原始尺寸不一时用这个） */
  targetH?: number;
  /** 材质压暗系数 0..1（旧化/融入暗场景，避免新家具发亮跳戏） */
  darken?: number;
  /** 贴墙/悬挂件：y 为模型中心高而非地面 */
  centerY?: boolean;
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();

function loadModel(id: string): Promise<THREE.Group> {
  let p = cache.get(id);
  if (!p) {
    p = loader.loadAsync(`models/${id}/${id}.gltf`).then((g) => g.scene);
    cache.set(id, p);
  }
  return p;
}

/** 已加载扫描件计数（验证脚本/调试读数） */
export const scannedStats = { loaded: 0, failed: 0, placements: 0 };

export async function loadScannedProps(
  parent: THREE.Group,
  placements: ScannedPlacement[],
): Promise<THREE.Group | null> {
  if (!placements.length) return null;
  const byModel = new Map<string, ScannedPlacement[]>();
  for (const pl of placements) {
    const arr = byModel.get(pl.model) ?? [];
    arr.push(pl); byModel.set(pl.model, arr);
  }
  const group = new THREE.Group();
  group.name = 'scanned-props';
  let ok = 0;
  // 实例化渲染:同模型几百件(课桌椅)合并为每子网格一个 InstancedMesh,
  // 否则 800+ draw call 手机最高档必卡。压暗用 instanceColor。
  await Promise.all([...byModel.entries()].map(async ([id, pls]) => {
    try {
      const src = await loadModel(id);
      src.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(src);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const meshes: THREE.Mesh[] = [];
      src.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
      const matrices = pls.map((pl) => {
        let s = pl.scale ?? 1;
        if (pl.targetH && size.y > 0.01) s = pl.targetH / size.y;
        const pos = new THREE.Vector3(
          pl.x - center.x * s,
          pl.centerY ? pl.y - center.y * s : pl.y - box.min.y * s,
          pl.z - center.z * s,
        );
        if (pl.ry) {
          const dx = pos.x - pl.x, dz = pos.z - pl.z;
          const c = Math.cos(pl.ry), sn = Math.sin(pl.ry);
          pos.x = pl.x + dx * c + dz * sn;
          pos.z = pl.z - dx * sn + dz * c;
        }
        const m = new THREE.Matrix4().compose(
          pos,
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pl.ry ?? 0, 0)),
          new THREE.Vector3(s, s, s),
        );
        return m;
      });
      // 空间分格:801 件全图实例每帧全画约 490 万三角,手机最高档必卡。
      // 按 18m 网格+楼层分格成多个 InstancedMesh,engine 按距离剔除整格。
      const cells = new Map<string, number[]>();
      pls.forEach((pl, i) => {
        const k = `${Math.floor(pl.x / 18)},${Math.floor(pl.y / 3.4)},${Math.floor(pl.z / 18)}`;
        const arr = cells.get(k) ?? []; arr.push(i); cells.set(k, arr);
      });
      for (const mesh of meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // 多材质网格按材质组拆实例(极少),单材质直接实例化
        const groups = mesh.geometry.groups?.length && mats.length > 1
          ? mesh.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
        for (const gdef of groups) {
          const mat = (mats[gdef.materialIndex ?? 0] as THREE.MeshStandardMaterial).clone();
          if ('envMapIntensity' in mat) mat.envMapIntensity = 0.55;
          if ('roughness' in mat) mat.roughness = Math.min(1, Math.max(0.32, mat.roughness));
          let geo = mesh.geometry;
          if (groups.length > 1) {
            geo = mesh.geometry.clone();
            geo.clearGroups();
            geo.addGroup(gdef.start, gdef.count, 0);
          }
          for (const idxs of cells.values()) {
            const inst = new THREE.InstancedMesh(geo, mat, idxs.length);
            inst.castShadow = false; // 全实例投阴影拖垮手机,接触阴影贴花已补
            inst.receiveShadow = true;
            const tmp = new THREE.Matrix4();
            const cmin = new THREE.Vector3(Infinity, Infinity, Infinity);
            const cmax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
            idxs.forEach((pi, i) => {
              tmp.multiplyMatrices(matrices[pi], mesh.matrixWorld);
              inst.setMatrixAt(i, tmp);
              const pl = pls[pi];
              const d = pl.darken ?? 0.82;
              inst.setColorAt(i, new THREE.Color(d, d, d));
              cmin.min(new THREE.Vector3(pl.x, pl.y, pl.z));
              cmax.max(new THREE.Vector3(pl.x, pl.y + 2.2, pl.z));
            });
            inst.instanceMatrix.needsUpdate = true;
            if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
            inst.frustumCulled = false; // 距离剔除走 engine 的格子包围盒
            inst.userData.cellBox = { min: cmin, max: cmax };
            group.add(inst);
          }
        }
      }
      ok += pls.length;
      scannedStats.loaded++;
    } catch {
      scannedStats.failed++;
      cache.delete(id);
    }
  }));
  scannedStats.placements = ok;
  if (!ok) return null;
  parent.add(group);
  return group;
}

/** 真实 HDRI 环境（Poly Haven CC0，最高档）：金属/湿面/玻璃反射按真实环境走 */
let hdriPromise: Promise<THREE.Texture> | null = null;
export async function loadRealEnv(renderer: THREE.WebGLRenderer): Promise<THREE.Texture | null> {
  try {
    if (!hdriPromise) {
      hdriPromise = (async () => {
        const { RGBELoader } = await import('three/examples/jsm/loaders/RGBELoader.js');
        const tex = await new RGBELoader().loadAsync('models/env/night_interior_1k.hdr');
        tex.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = new THREE.PMREMGenerator(renderer);
        const env = pmrem.fromEquirectangular(tex).texture;
        tex.dispose(); pmrem.dispose();
        return env;
      })();
    }
    return await hdriPromise;
  } catch {
    hdriPromise = null;
    return null;
  }
}
