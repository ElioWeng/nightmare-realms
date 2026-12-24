import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { PLAYER_COLORS, type NetPlayerInfo } from './game/net';

/**
 * 3D 等候大厅站位 + 名字视觉层（纯视觉，不动建房/加房/同步逻辑）。
 * 绑定 playerList：每玩家映射一个 3D 角色（复用远程玩家造型），弧形站位房主 C 位、
 * 两侧依次最多 4 人；加入/离开淡入淡出，呼吸待机动画。
 * 脚下偏前 Sprite+CanvasTexture 名牌始终朝镜头：暗色半透明液态玻璃圆角胶囊白昵称，
 * 房主金色皇冠；准备后名牌边框 + 脚底光环高亮青绿呼吸脉动，未准备冷白暗灰。
 * 镜头正对弧形站位轻微呼吸晃动；废弃学校冷灰水泥 + 惨白顶灯微闪 + FogExp2。
 */

interface LobbyActor {
  id: string;
  group: THREE.Group;
  body: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  head: THREE.Mesh;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  nameSprite: THREE.Sprite;
  nameTex: THREE.CanvasTexture;
  mats: THREE.Material[];
  target: THREE.Vector3;
  opacity: number; // 淡入淡出 0..1
  leaving: boolean;
  phase: number;
  nameKey: string; // name|host|ready，变化才重绘名牌纹理
}

// 弧形站位：房主 C 位靠前，两侧依次排开（最多 4 人）
const SLOTS = [
  { x: 0, z: 0.5 },
  { x: -1.75, z: 0 },
  { x: 1.75, z: 0 },
  { x: -3.35, z: -0.55 },
];

function concreteTexture(base: string, stain: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);
  // 模板板缝
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);
  ctx.beginPath(); ctx.moveTo(128, 0); ctx.lineTo(128, 256); ctx.stroke();
  // 水渍霉斑
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 8 + Math.random() * 42;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, stain);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // 细裂纹
  ctx.strokeStyle = 'rgba(20,24,26,0.5)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    let x = Math.random() * 256, y = Math.random() * 256;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let j = 0; j < 5; j++) { x += (Math.random() - 0.5) * 44; y += Math.random() * 30; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 名牌纹理：液态玻璃胶囊 + 白昵称 + 房主金皇冠 + 准备状态边框 */
function drawNameplate(info: NetPlayerInfo): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d')!;
  const ready = !!info.ready;
  // 胶囊底（暗色半透明 + 高光）
  const grad = ctx.createLinearGradient(0, 14, 0, 114);
  grad.addColorStop(0, 'rgba(46,56,64,0.82)');
  grad.addColorStop(0.5, 'rgba(16,22,28,0.86)');
  grad.addColorStop(1, 'rgba(8,12,16,0.9)');
  ctx.beginPath();
  ctx.roundRect(10, 16, 492, 96, 48);
  ctx.fillStyle = grad;
  ctx.fill();
  // 细描边高光：准备青绿 / 未准备冷白暗灰
  ctx.strokeStyle = ready ? 'rgba(46,230,184,0.98)' : 'rgba(190,205,215,0.45)';
  ctx.lineWidth = ready ? 5 : 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(16, 20, 480, 40, 20);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();

  let tx = 256;
  if (info.host) {
    // 金色皇冠
    const cx = 92, cy = 64;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(-30, 16); ctx.lineTo(-34, -16); ctx.lineTo(-14, 2);
    ctx.lineTo(0, -24); ctx.lineTo(14, 2); ctx.lineTo(34, -16); ctx.lineTo(30, 16);
    ctx.closePath();
    const gold = ctx.createLinearGradient(0, -26, 0, 18);
    gold.addColorStop(0, '#ffe9a3'); gold.addColorStop(0.55, '#f5c542'); gold.addColorStop(1, '#b8860b');
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.strokeStyle = 'rgba(90,60,0,0.8)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#fff3c4';
    for (const px of [-34, 0, 34]) { ctx.beginPath(); ctx.arc(px, px === 0 ? -28 : -20, 5, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    tx = 288;
  }
  // 昵称
  const name = (info.name || '探险者').slice(0, 10);
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#ffffff';
  const maxW = info.host ? 330 : 430;
  const tw = ctx.measureText(name).width;
  if (tw > maxW) ctx.font = `bold ${Math.max(26, 46 * maxW / tw)}px sans-serif`;
  ctx.fillText(name, tx, ready ? 56 : 64);
  ctx.shadowBlur = 0;
  if (ready) {
    ctx.font = 'bold 25px sans-serif';
    ctx.fillStyle = '#2ee6b8';
    ctx.fillText('✓ 已准备', tx, 94);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildActor(info: NetPlayerInfo): LobbyActor {
  const color = PLAYER_COLORS[info.color] ?? 0x888888;
  const coat = new THREE.MeshStandardMaterial({ color, roughness: 0.88, transparent: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.95, transparent: true });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc9a183, roughness: 0.8, transparent: true });
  const mats: THREE.Material[] = [coat, dark, skin];
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.52, 4, 10), coat);
  torso.position.y = 1.02;
  body.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skin);
  head.position.y = 1.56;
  body.add(head);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.175, 0.09, 12), dark);
  cap.position.y = 1.68;
  body.add(cap);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.46, 0.18), dark);
  pack.position.set(0, 1.08, -0.26);
  body.add(pack);

  const mkLimb = (x: number, y: number, len: number, r: number, mat: THREE.Material) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const limb = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 3, 8), mat);
    limb.position.y = -(len / 2 + r);
    pivot.add(limb);
    body.add(pivot);
    return pivot;
  };
  const armL = mkLimb(-0.3, 1.32, 0.44, 0.07, coat);
  const armR = mkLimb(0.3, 1.32, 0.44, 0.07, coat);
  armR.rotation.x = -0.55; // 半举手电待机
  mkLimb(-0.12, 0.72, 0.52, 0.085, dark);
  mkLimb(0.12, 0.72, 0.52, 0.085, dark);

  const torch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.04, 0.16, 8),
    new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5, metalness: 0.6, transparent: true }),
  );
  mats.push(torch.material as THREE.Material);
  torch.rotation.x = Math.PI / 2 - 0.5;
  torch.position.set(0.3, 1.06, 0.34);
  body.add(torch);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffe2b0, transparent: true, opacity: 0.022,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  mats.push(coneMat);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.85, 3.6, 16, 1, true), coneMat);
  cone.rotation.x = -Math.PI / 2 - 0.42;
  cone.position.set(0.3, 0.72, 1.85);
  body.add(cone);

  // 脚底光环：未准备冷白暗灰 / 准备青绿（脉动在 tick 里）
  const ringMat = new THREE.MeshBasicMaterial({
    color: info.ready ? 0x2ee6b8 : 0x8fa3ad, transparent: true, opacity: 0.35,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.52, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  group.add(ring);

  // 脚下偏前名牌 Sprite（始终朝镜头）
  const nameTex = drawNameplate(info);
  const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: nameTex, transparent: true, depthTest: false, opacity: 0,
  }));
  nameSprite.scale.set(1.5, 0.375, 1);
  nameSprite.position.set(0, 0.3, 0.68);
  nameSprite.renderOrder = 10;
  group.add(nameSprite);

  return {
    id: info.id, group, body, armL, armR, head, ring, nameSprite, nameTex, mats,
    target: new THREE.Vector3(), opacity: 0, leaving: false,
    phase: Math.random() * Math.PI * 2,
    nameKey: `${info.name}|${info.host ? 1 : 0}|${info.ready ? 1 : 0}`,
  };
}

export function LobbyScene({ players }: { players: NetPlayerInfo[] }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const playersRef = useRef(players);
  playersRef.current = players;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0d10);
    scene.fog = new THREE.FogExp2(0x0a0d10, 0.05);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
    camera.position.set(0, 1.8, 7.4);

    // 废弃学校冷灰水泥：地板 + 背墙 + 立柱 + 破窗框剪影
    const floorTex = concreteTexture('#3a4046', 'rgba(18,24,22,0.5)');
    floorTex.repeat.set(6, 4);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 16),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.92 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = 1;
    scene.add(floor);
    const wallTex = concreteTexture('#454d54', 'rgba(22,30,28,0.55)');
    wallTex.repeat.set(5, 2);
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 7),
      new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.94 }),
    );
    wall.position.set(0, 3.5, -3.4);
    scene.add(wall);
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14181c, roughness: 0.95 });
    const rustMat = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 0.85, metalness: 0.35 });
    for (const x of [-6.4, -3.2, 3.2, 6.4]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.6), darkMat);
      win.position.set(x, 3.1, -3.38);
      scene.add(win);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.09, 0.06), rustMat);
      frame.position.set(x, 4.42, -3.36);
      scene.add(frame);
      const sill = frame.clone();
      sill.position.y = 1.78;
      scene.add(sill);
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.6, 0.06), rustMat);
      mullion.position.set(x, 3.1, -3.36);
      scene.add(mullion);
    }
    for (const x of [-4.9, 4.9]) {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 7, 0.55),
        new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.94 }),
      );
      pillar.position.set(x, 3.5, -2.6);
      scene.add(pillar);
    }

    // 惨白顶灯（微闪）+ 冷色环境光 + 正面补光看清名牌
    scene.add(new THREE.AmbientLight(0x9fb4c0, 0.5));
    const topLight = new THREE.SpotLight(0xe8f2f2, 55, 22, Math.PI / 3.2, 0.65, 1.6);
    topLight.position.set(0, 6.4, 2.2);
    topLight.target.position.set(0, 0.8, 0);
    scene.add(topLight, topLight.target);
    const fill = new THREE.PointLight(0xcfe4ee, 7, 14, 1.8);
    fill.position.set(0, 2.0, 5.6);
    scene.add(fill);
    // 顶灯灯管
    const tube = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.07, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xdff2f2 }),
    );
    tube.position.set(0, 5.1, 0.6);
    scene.add(tube);

    const actors = new Map<string, LobbyActor>();
    const clock = new THREE.Clock();
    let raf = 0;
    let disposed = false;

    const resize = () => {
      const w = mount.clientWidth || 1, h = mount.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // 窄屏拉远镜头保证 4 人弧形站位都在画面里
      camera.position.z = camera.aspect < 0.8 ? 10.5 : camera.aspect < 1.2 ? 8.6 : 7.4;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const syncActors = () => {
      const list = [...playersRef.current].slice(0, 4);
      // 房主 C 位，其余按加入顺序两侧依次
      const ordered = [...list].sort((a, b) => Number(b.host) - Number(a.host));
      const seen = new Set<string>();
      ordered.forEach((info, i) => {
        seen.add(info.id);
        let actor = actors.get(info.id);
        if (!actor) {
          actor = buildActor(info);
          actor.group.position.set(SLOTS[i].x, 0, SLOTS[i].z);
          actors.set(info.id, actor);
          scene.add(actor.group);
        }
        actor.leaving = false;
        actor.target.set(SLOTS[i].x, 0, SLOTS[i].z);
        // 昵称/房主/准备变化：重绘名牌纹理并释放旧纹理
        const key = `${info.name}|${info.host ? 1 : 0}|${info.ready ? 1 : 0}`;
        if (key !== actor.nameKey) {
          actor.nameKey = key;
          const old = actor.nameTex;
          actor.nameTex = drawNameplate(info);
          (actor.nameSprite.material as THREE.SpriteMaterial).map = actor.nameTex;
          (actor.nameSprite.material as THREE.SpriteMaterial).needsUpdate = true;
          old.dispose();
        }
        actor.ring.material.color.setHex(info.ready ? 0x2ee6b8 : 0x8fa3ad);
        actor.ring.userData.ready = !!info.ready;
      });
      for (const actor of actors.values()) {
        if (!seen.has(actor.id)) actor.leaving = true; // 离开淡出后移除
      }
      mount.dataset.playerCount = String(list.length);
      mount.dataset.playerNames = list.map((p) => p.name).join(',');
    };

    const tick = () => {
      if (disposed) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      syncActors();
      // 顶灯微闪（克制，不频闪）
      const flick = Math.sin(t * 23.7) > 0.965 ? 0.55 : 1;
      topLight.intensity = 55 * flick * (0.96 + 0.04 * Math.sin(t * 7.3));
      (tube.material as THREE.MeshBasicMaterial).color.setHex(flick < 1 ? 0x9db8b8 : 0xdff2f2);
      // 镜头呼吸晃动
      camera.position.x = Math.sin(t * 0.32) * 0.14;
      camera.position.y = 1.8 + Math.sin(t * 0.45) * 0.05;
      camera.lookAt(0, 1.02, 0);

      for (const actor of [...actors.values()]) {
        // 淡入淡出
        actor.opacity = THREE.MathUtils.clamp(
          actor.opacity + (actor.leaving ? -dt * 2.2 : dt * 2.2), 0, 1);
        if (actor.leaving && actor.opacity <= 0) {
          scene.remove(actor.group);
          actor.nameTex.dispose();
          actor.group.traverse((o) => {
            const mesh = o as THREE.Mesh;
            mesh.geometry?.dispose?.();
          });
          for (const m of actor.mats) m.dispose();
          actors.delete(actor.id);
          continue;
        }
        const o = actor.opacity;
        for (const m of actor.mats) {
          const sm = m as THREE.MeshStandardMaterial;
          sm.opacity = m === actor.mats[actor.mats.length - 1] ? 0.022 * o : o;
        }
        (actor.nameSprite.material as THREE.SpriteMaterial).opacity = o;
        // 站位平滑移动（新人加入时老玩家让位不跳变）
        actor.group.position.lerp(actor.target, Math.min(1, dt * 5));
        actor.group.rotation.y = -actor.group.position.x * 0.055; // 弧形朝向镜头微收
        // 呼吸待机：身体起伏 + 手臂微摆 + 头微倾
        const br = Math.sin(t * 1.7 + actor.phase);
        actor.body.position.y = br * 0.016;
        actor.body.scale.y = 1 + br * 0.008;
        actor.armL.rotation.x = Math.sin(t * 1.7 + actor.phase) * 0.07;
        actor.armR.rotation.x = -0.55 + Math.sin(t * 1.7 + actor.phase + 0.6) * 0.05;
        actor.head.rotation.z = Math.sin(t * 0.6 + actor.phase) * 0.045;
        // 脚底光环：准备青绿呼吸脉动 / 未准备冷白暗灰静置
        const ready = !!actor.ring.userData.ready;
        const pulse = ready ? 0.62 + 0.33 * (0.5 + 0.5 * Math.sin(t * 3.4 + actor.phase)) : 0.32;
        actor.ring.material.opacity = pulse * o;
        const rs = ready ? 1 + 0.1 * Math.sin(t * 3.4 + actor.phase) : 1;
        actor.ring.scale.set(rs, rs, 1);
      }
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      for (const actor of actors.values()) actor.nameTex.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose?.();
      });
      floorTex.dispose();
      wallTex.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-lobby-scene="1"
      aria-label="3D 等候大厅站位"
      className="absolute inset-0 overflow-hidden"
    />
  );
}
