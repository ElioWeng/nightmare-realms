import * as THREE from 'three';
import { CASTLE, CASTLE_NEW, HOSPITAL, MAPS, DIFFICULTY_GHOSTS, type MapId, type MapTheme, type Difficulty } from './config';
import {
  buildMap, groundHeightAt, hasLineOfSight, syncRoomDoorCollider, DOOR_OPEN_ANGLE,
  type CastleData, type GhostSpawnCandidate, type KeySpot, type MapRoom, type Wardrobe, castleFloorH } from './castle';
import { clearRepeatMatCache } from './textures';
import { applyRealismPass } from './realism';
import { loadScannedProps, loadRealEnv, scannedStats } from './scanned';
import { clearHospitalSignCache } from './hospital';
import { buildMonster, loadExternalModels, type MonsterRig } from './monster';
import { HorrorAudio } from './audio';
import {
  loadKeybinds, normalizeCode, type Keybinds,
} from './keybinds';
import {
  PLAYER_COLORS, type NetDownedState, type NetMonsterState, type NetPlayerInfo, type NetPlayerState,
} from './net';
import {
  emptyPuzzle, journalEntries, puzzleCodes, puzzleObjective,
  type JournalEntry, type PuzzleCodes, type PuzzleFlags,
} from './puzzle';
import {
  CASTLE_POINTS, HOSPITAL_POINTS, HOUSE_POINTS, RELICS, RELIC_SPOTS, castleJournal, castleObjective,
  emptyCastleQuest, emptyHospitalQuest, emptyHouseQuest, hospitalJournal, hospitalObjective,
  houseJournal, houseObjective, relicLayout,
  type QuestPoint,
} from './quest';

export type NetRole = 'solo' | 'host' | 'guest';
export type { Difficulty };
export type PickupKind = 'key' | 'note';

export type GamePhase = 'menu' | 'playing' | 'paused' | 'jumpscare' | 'gameover' | 'wincine' | 'win';
export type MonsterState = 'patrol' | 'alert' | 'chase';

export interface HudState {
  mapId: MapId;
  keys: number;
  floor: number;
  prompt: string;
  promptAction: 'interact' | ''; // 提示对应的动作（决定显示哪个键位徽章）
  danger: number; // 0..1 怪物接近程度（晕影/心跳强度）
  hidden: boolean;
  flashlight: boolean;
  candle: boolean; // 旧宅手持红蜡烛模式
  monsterState: MonsterState;
  message: string;
  elapsed: number;
  pressure: number; // 0..1 黑暗/躲藏压迫感（暗角+呼吸）
  noteTitle: string; // 非空 = 正在阅读纸条
  noteText: string;
  notesFound: number;
  floorKeysFound: number; // 本层已找到钥匙数
  floorKeysTotal: number; // 本层钥匙总数
  noise: number; // 0..1 本地玩家脚步声响（HUD 声响指示）
  crouched: boolean; // 蹲下状态（HUD 提示 + 手机按钮高亮）
  // 队友倒地与原地复活（联机）
  downedSelf: boolean; // 自己倒地待救援（观战中）
  spectateLabel: string; // 观战对象名 / 死亡点
  nearestMateDist: number; // 最近存活队友距离（米，-1 无）
  canRevive: boolean; // 2.5m 内有倒地队友可长按复活
  reviveTargetName: string;
  reviveProgress: number; // 0..1 当前复活读条（施救/被救都显示）
  invuln: number; // 复活后免伤+加速剩余秒数
  rescueMarkers: { name: string; floor: number; dist: number; angle: number }[]; // angle 0=正前方，+右
  difficulty: Difficulty;
  ghostCount: number;
  exitGuide: { label: string; dist: number; angle: number } | null;
  switchProgress: number;
  switchUnlocked: boolean;
  alarm: boolean;
  escapedExit: string;
  escapedList: { name: string; exit: string }[];
  puzzle: {
    objective: string;
    journal: JournalEntry[];
    hasUv: boolean;
    uvOn: boolean;
    items: string[];
    pad: '' | 'fuse' | 'safe' | 'chem' | 'lock501' | 'gate';
    gateProgress: number;
    gateOpen: boolean;
    enraged: boolean;
  } | null;
}

/** 小地图数据快照（App 侧 Canvas 2D 低频绘制；女鬼位置仅密码开启「地图显示女鬼」时绘制） */
export interface MinimapData {
  mapId: MapId;
  player: { x: number; z: number; yaw: number; floor: number }; // floor 0..2
  rooms: MapRoom[];
  keys: { x: number; z: number; floor: number; taken: boolean }[];
  wardrobes: { x: number; z: number; floor: number }[];
  door: { x: number; z: number };
  ghostDist: number; // 最近女鬼距离（边框泛红警告）
  ghosts: { x: number; z: number; yaw: number; floor: number; state: MonsterState }[]; // 仅密码开启「地图显示女鬼」时才绘制
  mates: {
    name: string; color: number; x: number; z: number; floor: number;
    downed: boolean; yaw: number; hidden: boolean; reviveProgress: number;
  }[];
}

interface Callbacks {
  onHud: (hud: HudState) => void;
  onPhase: (phase: GamePhase) => void;
  /** 联机：本地玩家尝试拾取（房主由 App 应用+广播，加入者由 App 转发房主判定） */
  onNetPickup?: (kind: PickupKind, id: number) => void;
  /** 联机：本地玩家尝试开正门 */
  onNetDoor?: () => void;
  /** 联机：本地开关柜门（房主广播，客人转发房主再广播） */
  onNetWardrobe?: (id: number, open: boolean) => void;
  /** 联机：本地开关房间门（房主广播，客人转发房主再广播） */
  onNetRoomDoor?: (id: number, open: boolean) => void;
  /** 联机房主：某人被抓倒地（who='host' 为房主自己），App 广播倒地事件 */
  onDowned?: (who: string) => void;
  /** 联机房主：某人被复活，App 广播复活事件 */
  onRevived?: (who: string, rescuer: string) => void;
  /** 联机房主：全员倒地，App 广播全队失败 */
  onAllDown?: (who: string) => void;
  onSwitchUnlocked?: () => void;
  /** 学校解谜：客人请求房主判定 / 房主状态变更后广播（App 接线） */
  onPuzzleAction?: (action: string, code?: string) => void;
  onPuzzleSync?: () => void;
  onNetSideExit?: (id: number) => void;
  onEscaped?: (who: string, exitName: string) => void;
}

interface RemotePlayer {
  info: NetPlayerInfo;
  group: THREE.Group;
  body: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  cone: THREE.Mesh;
  pos: THREE.Vector3; // 当前渲染位置（插值后）
  target: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  hidden: boolean;
  flash: boolean;
  sprint: boolean;
  crouch: boolean;
  crouchBlend: number; // 蹲下姿态过渡 0..1
  downed: boolean; // 倒地待救援（躺倒姿态）
  reviveHold: boolean; // 正在长按复活（房主判定读条）
  nameSprite: THREE.Sprite;
  moving: boolean;
  noiseTier: number; // 脚步声分级 0..3（房主听觉判定）
  landNoise: boolean;
  landNoiseBig: boolean; // 高处坠落巨响（听觉半径 14m）
  animPhase: number;
  hasState: boolean;
}

interface DownedInfo {
  id: string; name: string; color: number;
  pos: THREE.Vector3; progress: number; rescuerId: string;
}

interface Ghost {
  rig: MonsterRig;
  pos: THREE.Vector3;
  yaw: number;
  state: MonsterState;
  path: number[];
  pathIdx: number;
  alert: number;
  lastKnown: THREE.Vector3;
  loseTimer: number;
  repathTimer: number;
  waitTimer: number;
  speedNow: number;
  animPhase: number;
  searchLeft: number;
  searching: boolean;
  headTilt: number;
  headTiltTarget: number;
  tiltTimer: number;
  homeFloor: number;
  spawnRoom: string; // 本局出生房间（随机出生，调试/日志用）
  netTarget: { pos: THREE.Vector3; yaw: number } | null;
  stareT: number; // 巡逻突然停住盯玩家计时
  staring: boolean;
  crawlBlend: number; // 爬行姿态 0..1（警觉搜寻/追击末段）
  twitchT: number; // 顿挫抽动计时
  stuckT: number; // 被家具/墙挡住计时（防绕行失败卡死）
  progressBest: number; // 到当前航点最佳距离（无进展检测）
  progressT: number;
  stallT: number; // 累计无进展（脱困飘过低家具判定）
  detour: THREE.Vector3[]; // 家具口袋局部绕行点
  anchorPos: THREE.Vector3; // 卡住检测锚点（位移不足判定）
  anchorT: number;
  recoveries: number; // 脱困次数（测试/调试）
  directBlockedT: number; // 直扑受阻累计（转绕行/航点）
  floatT: number; // 卡住浮升脱困计时
  patrolRetargetT: number; // 巡逻定期重选计时（玩家换层后她要跟上楼，Ma 12-27）
  lastPlayerFloorY: number; // 上次感知到的玩家楼层（换层=楼梯间动静，触发巡逻重选）
  stuckEscapeT: number; // 连续卡死累计（脱困到最近航点判定）
  scratchT: number; // 锁定柜子后柜前挠门警告剩余秒（>0 时站定挠门）
  scratchTargetId: string; // 正在挠的目标玩家 id
  stunT: number; // 冲出柜子扑空硬直剩余秒
}

const EYE = CASTLE.eyeH;
/** 碰撞体最近点:门扇线段碰撞取线段最近点,其余AABB钳制 */
function colliderClosest(c: {minX:number;maxX:number;minZ:number;maxZ:number;blocksSight:boolean;seg?:[number,number,number,number]}, x: number, z: number): [number, number] {
  if (c.seg) {
    const [ax, az, bx, bz] = c.seg;
    const abx = bx - ax, abz = bz - az;
    const t = clamp(((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz || 1), 0, 1);
    return [ax + abx * t, az + abz * t];
  }
  const sh = c.blocksSight ? 0.015 : 0.05;
  return [clamp(x, c.minX + sh, c.maxX - sh), clamp(z, c.minZ + sh, c.maxZ - sh)];
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function angleLerp(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** 确定性种子随机（mulberry32）：联机房主把种子同步给客人，全队抽到同一组女鬼出生点 */
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface GhostSpawnPick extends GhostSpawnCandidate { yaw: number }

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private pixelRatioCap = 2; // 自适应分辨率当前档（2.0 起，掉帧降档保流畅）
  private frameMsAcc = 0;
  private frameCount = 0;
  // 电影感后处理：单 pass 全屏 shader（ACES 色调映射+暗角+胶片噪点合并），
  // 场景先渲到 HalfFloat RT（线性 HDR），shader 内做曝光/ACES/sRGB。
  // 画质自适应联动：掉帧先关后处理 -> 降像素比 -> 阴影图 1024->512 -> 再降像素比。
  private postRT: THREE.WebGLRenderTarget | null = null;
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private postMat: THREE.ShaderMaterial | null = null;
  private postSupported = false;
  private postEnabled = false; // 测试/调试读数
  private qualityStage = 0; // 0=全开 1=关后处理 2=像素比-0.25 3=阴影512 4..6=像素比继续降
  // 画质档位：low 低 / mid 中 / high 高（自适应，上限全开）/ max 最高全开不自动降
  qualityMode: 'low' | 'mid' | 'high' | 'max' = 'high';
  private scannedGroup: THREE.Group | null = null;
  private scannedFor: CastleData | null = null;
  private scannedToken = 0;
  private fallbackEnv: THREE.Texture | null = null;
  private realEnv: THREE.Texture | null = null;
  private isNativeApp = (() => {
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
      return !!cap?.isNativePlatform?.() || window.location.protocol === 'capacitor:' || window.location.protocol === 'file:'; // file: = 极简WebView壳(ALink)，必须走lite低配路径，否则全画质+HalfFloat后处理黑屏
    } catch { return false; }
  })();
  // 安卓原生/虚拟安卓层（ALink 等）：WebGL 实现弱，降要求防白屏
  private isAndroidNative = this.isNativeApp && /Android/i.test(navigator.userAgent);
  /** 像素比上限：原生壳克制（横屏1.5/竖屏1.25）防 WKWebView 内存爆闪退；网页横2/竖1.5 */
  private prMaxCap() {
    const portrait = window.innerWidth < window.innerHeight;
    // 最高档给强机拉满像素比（网页横2.5/竖2.0，原生壳克制一档防内存闪退，
    // 自适应内存保护仍会掉帧降档）；默认高档不变，不卡死普通手机
    if (this.qualityMode === 'max' && !this.isAndroidNative) {
      return Math.min(window.devicePixelRatio || 1,
        this.isNativeApp ? (portrait ? 1.5 : 1.75) : (portrait ? 2.0 : 2.5));
    }
    return Math.min(window.devicePixelRatio || 1,
      this.isAndroidNative ? 1.0 : this.isNativeApp ? (portrait ? 1.25 : 1.5) : (portrait ? 1.5 : 2));
  }
  /** 帧率上限（30/60/90/120，默认 120）：rAF 跟随高刷屏，低于刷新率时按上限节流 */
  fpsCap = 120;
  private lastFrameT = 0;
  /** 真实渲染帧率（短窗口500ms，卡顿立刻掉数；非界面rAF计数） */
  fpsReal = 0;
  frameMsReal = 0;
  /** 累计真实渲染帧数,App 用差值算 FPS */
  renderCount = 0;
  private fpsStamps: number[] = [];
  private lastRenderT = 0;
  setQualityMode(mode: 'low' | 'mid' | 'high' | 'max') {
    this.qualityMode = mode;
    this.qualityStage = mode === 'max' ? 0 : mode === 'high' ? (this.isNativeApp ? 1 : 0) : mode === 'mid' ? 2 : 4;
    this.applyQuality(this.prMaxCap());
    this.refreshScanned();
  }
  /**
   * 最高档真实扫描资产：懒加载 CC0 扫描道具+真实 HDRI 环境，
   * 成功后隐藏被替换的程序方块道具；切回低档恢复程序道具与渐变环境。
   * 加载失败保留程序道具，不缺件不白屏。原生壳不加载（防内存闪退）。
   */
  private refreshScanned() {
    if (!this.castle) return;
    const want = this.qualityMode === 'max' && !this.isNativeApp;
    const setReplaceable = (vis: boolean) => this.castle.group.traverse((o) => {
      if (o.userData.replaceable) o.visible = vis;
    });
    if (!want) {
      if (this.scannedGroup) this.scannedGroup.visible = false;
      setReplaceable(true);
      if (this.fallbackEnv) this.scene.environment = this.fallbackEnv;
      return;
    }
    if (this.scannedFor === this.castle && this.scannedGroup) {
      this.scannedGroup.visible = true;
      setReplaceable(false);
      if (this.realEnv) this.scene.environment = this.realEnv;
      return;
    }
    const token = ++this.scannedToken;
    const castle = this.castle;
    void loadScannedProps(castle.group, castle.scannedPlacements ?? []).then((g) => {
      if (token !== this.scannedToken || this.castle !== castle) return;
      if (g) {
        this.scannedGroup = g;
        this.scannedFor = castle;
        g.visible = this.qualityMode === 'max';
        if (g.visible) setReplaceable(false);
        this.applyAnisotropy();
      }
    });
    if (!this.fallbackEnv) this.fallbackEnv = this.scene.environment;
    void loadRealEnv(this.renderer).then((env) => {
      if (!env) return;
      this.realEnv = env;
      if (this.qualityMode === 'max') this.scene.environment = env;
    });
  }
  setAudioMuted(muted: boolean) { this.audio.setMuted(muted); }
  setFpsCap(cap: number) {
    this.fpsCap = [30, 60, 90, 120].includes(cap) ? cap : 120;
    this.lastFrameT = 0;
  }
  private castle: CastleData;
  private mapId: MapId = 'castle';
  /** 当前地图层高：古堡蓝图 5.4m / 医院 4m */
  private get floorH(): number { return this.mapId === 'castle' ? castleFloorH : CASTLE.floorH; }
  private get floorCount(): number { return MAPS[this.mapId].floors; }
  private get worldScale(): number { return 1; } // 新古堡真实坐标建模，不再缩放（医院同为 1）
  private get theme(): MapTheme { return MAPS[this.mapId]; }
  private ghosts: Ghost[] = []; // 当前难度启用的女鬼（1/2/3 只）
  private allGhosts: Ghost[] = []; // 预建 3 只 rig，按难度启用前 N 只
  private difficulty: Difficulty = 'low';
  // 柜门状态：id -> 开/关 + 动画进度 0..1（联机同步开关，动画本地播）
  private wardrobeState = new Map<number, { open: boolean; anim: number }>();
  private roomDoorState = new Map<number, { open: boolean; anim: number }>();
  private ghostSpawnSeed = 0; // 本局女鬼出生种子（联机由房主生成并同步）
  private lastGhostSpawnKey = ''; // 上一局出生组合，避免连着两局一模一样
  private lastKeyLayoutKey = ''; // 上一局钥匙布局组合，避免连着两局一模一样
  private silhouette: MonsterRig | null = null; // 远处剪影事件（非实体不抓人）
  private silhouetteT = 0;
  // 拐角假女鬼（Ma 2026-12-28 17:01「每张地图有的拐角加一些假的女鬼，突脸吓一下」）：
  // 四图走廊拐角/楼梯转角/门口盲区触发点，玩家转过拐角朝向现身位时近距离突脸
  // +尖叫重击，约0.85秒消散。不抓人/不挡路/无碰撞/不进小地图与追击系统；
  // 每点长冷却+随机概率、全局冷却防连环；真女鬼在附近/躲柜/通关动画时不触发。
  // 联机各玩家本地独立触发（不占网络同步，队友在别处不会被隔空吓）。
  private fakeGhostPts: {
    trigger: [number, number, number]; spawn: [number, number, number];
    cooldownLeft: number; attemptCd: number; fired: number;
  }[] = [];
  private fakeGhostT = -1; // 突脸进行中计时（<0 未触发）
  private fakeGhostGlobalCd = 0;
  private fakeGhostFrom = new THREE.Vector3();
  private fakeGhostTo = new THREE.Vector3();
  private fakeGhostCount = 0;
  private audio = new HorrorAudio();
  private cb: Callbacks;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;

  phase: GamePhase = 'menu';

  // 玩家
  private player = new THREE.Vector3(0, 0, 13.6);
  private yaw = 0; // 朝北（-z）
  private stableFloor = 0; // 楼层滞后判定，HUD/小地图共用不乱跳
  currentFloorIdx = 0; // 每帧更新的楼层快照，HUD与小地图同源
  private pitch = 0;
  private keysDown = new Set<string>(); // 存 e.code（归一后）
  private keybinds: Keybinds = loadKeybinds();
  private inputSuspended = false; // 键位设置面板打开/改键监听时挂起游戏键盘输入
  private joyInput = { x: 0, y: 0 }; // x 右, y 前
  private bobPhase = 0;
  private stepAcc = 0;
  private stamina = 1;
  // 蹲下：切换式（手机按钮 / 电脑 Z 键），眼高 1.62→0.95m 平滑过渡；
  // 蹲行慢且脚步声小（听觉半径 2.5m），低家具能挡女鬼视线
  private crouched = false;
  private crouchBlend = 0;
  private hiddenIn: Wardrobe | null = null;
  private hideBaseYaw = 0;
  private sawEnterWardrobe = false; // 自己是否被任一女鬼锁定柜子（消息/HUD 用）
  // 逐鬼锁定：只有近距离亲眼看见进柜的女鬼才锁定（ghost -> 锁定过期 elapsed）
  private sawLocks = new Map<Ghost, number>();
  private remoteSawLocks = new Map<string, Map<Ghost, number>>(); // 房主侧：队友 id -> 锁定表
  private hiddenFrontParts: THREE.Object3D[] = []; // 躲藏时隐藏的柜门正面件（CSS 木门替代）
  // 跳跃物理
  private vy = 0;
  private grounded = true;
  private lastMoveDir = { x: 0, z: 0 }; // 最近移动方向（攀爬辅助判定朝向）
  private jumpGroundY = 0; // 起跳地面高度（空中碰撞参考，防跳上家具/翻栏杆/穿层）
  private landDip = 0; // 落地镜头沉降
  private camY = -1; // 镜头高度平滑（迈上台阶/家具时脚底贴顶面、镜头柔和跟随）
  // 生存资源 / 压迫感 / 纸条
  // 手电常亮（Ma 2026-12-21 定）：无限电量、无故障闪断、不可关闭
  private pressure = 0;
  private notesFound = 0;
  private readingNote: { title: string; text: string } | null = null;

  // 1 个女鬼：随机一层巡逻，听声/追击可越层，搜寻结束回自己层
  private noiseTier = 0;
  private noisePulse = 0;
  private landNoiseHard = false;
  private landNoiseBig = false; // 高处坠落巨响（听觉半径 14m）
  private landStun = 0;
  private playerStuckT = 0; // Ma定规则:被堵卡住3秒不动直接穿过去
  private playerStuckAnchor = { x: 0, z: 0 }; // 高处落地僵直计时
  private extraSobTimer = 3;

  // 光源
  private flashlight: THREE.SpotLight;
  private hemi!: THREE.HemisphereLight;
  private moon!: THREE.DirectionalLight;
  // 古堡闪电：随机 18~45 秒双闪，天空/庭院骤亮+全部窗户玻璃同步骤亮，随后雷声
  private lightningNext = 7 + Math.random() * 8; // 首闪早点来
  private lightningT = -1; // 闪电进行中计时（<0 未闪）
  private lightningLevel = 0; // 当前闪光强度 0..1（测试断言用）
  private flashTarget = new THREE.Object3D();
  private candleLights: THREE.PointLight[] = [];
  private candleTimer = 0;
  private candleSorted: CastleData['candles'] = []; // 复用排序数组，长时运行少分配
  private tmpRight = new THREE.Vector3();
  private tmpFwd = new THREE.Vector3();
  private tmpLightningSky = new THREE.Color(0x9db4cc);
  private tmpLightningGlass = new THREE.Color(0xf4f9ff);
  private hudJournalKey = '';
  private doorCodeCache: { pz: unknown; byDoor: Map<number, string>; stair: Map<number, number> } | null = null;
  private hudJournal: JournalEntry[] = [];
  private candleDim = 0; // 随机事件：烛火齐灭一瞬的剩余时间

  // 楼层可见性剔除 / 随机环境事件
  private cullables: { obj: THREE.Object3D; min: THREE.Vector3; max: THREE.Vector3 }[] = [];
  private cullTimer = 0;
  private portraits: THREE.Object3D[] = [];
  private eventTimer = 30;

  private keysCollected = 0;
  // 学校 5 节点解谜状态（房主权威，flags 同步；密码由种子推导）
  private puzzle: PuzzleFlags = emptyPuzzle();
  private codes: PuzzleCodes = puzzleCodes(1);
  private uvOn = false;
  candleMode = false; // 旧宅手持红蜡烛(小光圈火焰闪烁),与手电切换
  private candleLight: THREE.PointLight | null = null;
  private volCone: THREE.Mesh | null = null; // 手电/蜡烛体积光锥（最高/高档，丁达尔近似）
  private volMat: THREE.ShaderMaterial | null = null;
  private prevCamYaw = 0;
  private prevCamPitch = 0;
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private candleRig: THREE.Group | null = null;
  private candleFlame: THREE.Mesh | null = null;
  private puzzlePad: '' | 'fuse' | 'safe' | 'chem' | 'lock501' | 'gate' = '';
  private switchProgress = 0;
  private switchUnlocked = false;
  private alarmT = 0;
  private ghostWasActive = false;
  private alarmAt = new THREE.Vector3();
  private escapedExit = '';
  private escapedMap = new Map<string, string>();
  private selfEscaped = false;
  private elapsed = 0;
  private message = '';
  private messageTimer = 0;
  private prompt = '';
  private promptAction: 'interact' | '' = '';
  private hudTimer = 0;
  private danger = 0;
  private endTimer = -1;
  private winCineT = -1;
  private winFrom = new THREE.Vector3();
  private winFromYaw = 0;
  private jumpscareT = 0; // 突脸已持续秒数（1.3 秒后切 Game Over）
  private jumpscareGhost: Ghost | null = null;
  static readonly BASE_EXPOSURE = 1.17; // 写实轮:曝光抬回,靠光池/雾深做层次不靠死黑 // 平时曝光（原 1.22，调暗一档）
  /** 昏暗轮:学校曝光 0.98;古堡极暗轮(Ma:还是不够暗)曝光 0.78;医院/旧宅不变 */
  private get baseExposure(): number { return this.mapId === 'castle' ? 0.78 : this.mapId === 'school' ? 0.98 : Game.BASE_EXPOSURE; }
  private menuTime = 0;

  // 联机
  private netRole: NetRole = 'solo';
  private spawnIndex = 0;
  private remotes = new Map<string, RemotePlayer>();
  // 队友倒地与原地复活（房主权威，客人靠 state 同步）
  private selfId = 'host';
  private playerInfos: NetPlayerInfo[] = [];
  private downed = new Map<string, DownedInfo>();
  private invuln = new Map<string, number>(); // id -> 免伤+加速剩余秒
  private reviveHoldLocal = false; // 本地长按复活输入（电脑长按交互键 / 手机大按钮）
  private reviveSession: {
    targetId: string; rescuerId: string; progress: number; attractT: number; soundT: number;
  } | null = null;
  private spectateIdx = 0;
  private spectateDeath = false; // 观战死亡点周围（否则观战存活队友）
  private spectateYaw = 0;
  private spectatePitch = 0;
  private beacons = new Map<string, {
    group: THREE.Group; core: THREE.Mesh; glow: THREE.Sprite; light: THREE.PointLight; phase: number;
  }>();

  constructor(container: HTMLElement, cb: Callbacks, initialMap: MapId = 'castle') {
    this.cb = cb;
    (window as unknown as { __THREE?: typeof THREE }).__THREE = THREE; // 审计脚本射线检测用
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isAndroidNative,
      powerPreference: this.isAndroidNative ? 'default' : 'high-performance',
      failIfMajorPerformanceCaveat: false,
      stencil: false,
    });
    // 清晰度：像素比上限 2.0 起步（Ma：不要太糊），帧率低自动降档保流畅。
    // 竖屏（iPhone）上限 1.5：竖屏像素总量大，2.0 易触发 WebGL 上下文丢失整屏黑。
    const cw0 = Math.max(1, container.clientWidth), ch0 = Math.max(1, container.clientHeight);
    this.pixelRatioCap = this.prMaxCap();
    this.renderer.setPixelRatio(this.pixelRatioCap);
    this.renderer.setSize(cw0, ch0);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    // WebGL 上下文丢失（iOS 内存压力整屏黑）：阻止默认销毁，恢复时重设尺寸继续渲染
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => { this.onResize(); });
    this.renderer.shadowMap.enabled = !this.isAndroidNative; // lite：安卓原生关阴影
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = Game.BASE_EXPOSURE; // 平时调暗一档（原 1.22）
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    if (!this.isAndroidNative) this.initPost(); // 安卓原生默认关后处理，不建 HalfFloat RT

    this.camera = new THREE.PerspectiveCamera(
      // 近平面 0.05：贴台阶/扶手/墙时镜头不切进几何（原 0.12 上楼贴梯面明显穿模）
      72, cw0 / ch0, 0.05, 90,
    );
    this.applyViewportFov(cw0, ch0);

    this.mapId = initialMap;
    // 浓重暗色指数雾（古堡破败灰绿 / 医院灰青）
    this.scene.background = new THREE.Color(this.theme.fogColor);
    this.scene.fog = new THREE.FogExp2(this.theme.fogColor, this.theme.fogDensity);

    // 低成本环境反射：渐变等距柱环境贴图，让金属/潮湿地砖/玻璃有真实反光
    {
      const c = document.createElement('canvas'); c.width = 64; c.height = 32;
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 32);
      grad.addColorStop(0, '#7d8b91'); grad.addColorStop(0.42, '#394144');
      grad.addColorStop(0.62, '#1a1d1c'); grad.addColorStop(1, '#0a0b0a');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 32);
      g.fillStyle = 'rgba(255,240,210,0.85)'; g.fillRect(8, 5, 7, 4); // 暖窗光斑
      g.fillStyle = 'rgba(190,220,255,0.7)'; g.fillRect(42, 4, 9, 3); // 冷窗光斑
      g.fillStyle = 'rgba(255,214,160,0.55)'; g.fillRect(24, 7, 5, 3);
      g.fillStyle = 'rgba(210,230,240,0.4)'; g.fillRect(55, 8, 4, 5);
      g.fillStyle = 'rgba(120,110,90,0.35)'; g.fillRect(0, 19, 64, 3); // 地面反弹带
      const env = new THREE.CanvasTexture(c);
      env.mapping = THREE.EquirectangularReflectionMapping;
      env.colorSpace = THREE.SRGBColorSpace;
      this.scene.environment = env;
      this.scene.environmentIntensity = 0.4;
    }
    this.castle = buildMap(initialMap);
    applyRealismPass(this.castle, initialMap);
    this.scannedGroup = null; this.scannedFor = null;
    this.applyAnisotropy();
    this.scene.add(this.castle.group);
    this.setupCulling();

    for (let i = 0; i < 3; i++) { // 预建 3 只女鬼 rig，难度决定启用只数（低1/中2/高3）
      const rig = buildMonster(i);
      this.scene.add(rig.group);
      this.ghosts.push({
        rig, pos: new THREE.Vector3(0, 0, -4), yaw: Math.PI, state: 'patrol',
        path: [], pathIdx: 0, alert: 0, lastKnown: new THREE.Vector3(),
        loseTimer: 0, repathTimer: 0, waitTimer: 0, speedNow: 0,
        animPhase: i * 2.1, searchLeft: 0, searching: false, anchorPos: new THREE.Vector3(), anchorT: 0, recoveries: 0, directBlockedT: 0, floatT: 0, scratchT: 0, scratchTargetId: '', stunT: 0, patrolRetargetT: 0, lastPlayerFloorY: 0, stuckEscapeT: 0,
        headTilt: 0.3, headTiltTarget: 0.3, tiltTimer: 2 + i * 1.7,
        homeFloor: 2 - i * 2, spawnRoom: '', netTarget: null,
        stareT: 9 + i * 6, staring: false, crawlBlend: 0, twitchT: 1 + i, stuckT: 0,
        progressBest: Infinity, progressT: 0, stallT: 0, detour: [],
      });
    }
    this.allGhosts = this.ghosts;
    this.ghosts = this.allGhosts.slice(0, DIFFICULTY_GHOSTS[this.difficulty]);
    this.allGhosts.forEach((g, i) => { g.rig.group.visible = i < this.ghosts.length; });
    loadExternalModels(this.scene, this.allGhosts[0].rig); // .glb/.gltf 替换接口（见 config.ts）
    this.silhouette = buildMonster(1);
    this.silhouette.group.visible = false;
    this.scene.add(this.silhouette.group);

    // 环境光极低，靠烛光 + 手电
    this.hemi = new THREE.HemisphereLight(this.theme.hemiSky, this.theme.hemiGround, this.theme.hemiIntensity);
    this.scene.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x66788c, 0.2);
    this.moon.position.set(-6, 18, -20);
    this.scene.add(this.moon);

    // 手电筒：唯一实时阴影光源。物理衰减 decay=2（平方反比）、penumbra 0.85 边缘柔化；
    // Ma 要求亮一档：强度 100->135、距离 34->40、锥角略放宽防中心过曝（ACES 校准贴墙不白）
    this.flashlight = new THREE.SpotLight(this.theme.flashColor, 102, 42, 0.63, 1.0, 1.85);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.15;
    this.flashlight.shadow.camera.far = 38;
    this.flashlight.shadow.bias = -0.0025;
    this.flashlight.shadow.radius = 4; // PCFSoft 柔边
    this.scene.add(this.flashlight);
    this.scene.add(this.flashTarget);
    this.flashlight.target = this.flashTarget;
    // 手持红蜡烛:小光圈暖光+前景蜡烛火焰(旧宅默认,仿 SHE MUST LIVE)
    this.candleLight = new THREE.PointLight(0xffc38a, 0, 6.5, 2.0); // 真实烛光:相机白平衡后是暖黄不是橙红
    this.scene.add(this.candleLight);
    this.candleRig = new THREE.Group();
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.16, 12),
      new THREE.MeshStandardMaterial({ color: 0x8a161c, roughness: 0.45, emissive: 0x30040a }));
    wax.position.y = -0.08; this.candleRig.add(wax);
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.05, 0.015, 16),
      new THREE.MeshStandardMaterial({ color: 0x4a3a28, metalness: 0.7, roughness: 0.5 }));
    dish.position.y = -0.165; this.candleRig.add(dish);
    this.candleFlame = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 12),
      new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.95 }));
    this.candleFlame.scale.set(0.75, 1.9, 0.75); this.candleFlame.position.y = 0.035;
    this.candleRig.add(this.candleFlame);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xff8a30, transparent: true, opacity: 0.09, depthWrite: false }));
    glow.position.y = 0.04; this.candleRig.add(glow);
    this.candleRig.visible = false;
    this.candleRig.traverse((o) => { // 前景手持物不穿栏杆/墙面
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.renderOrder = 999;
        (mesh.material as THREE.Material).depthTest = false;
      }
    });
    this.scene.add(this.candleRig);
    // 体积光锥：加色混合锥体，shader 按视角/轴向衰减边缘（丁达尔近似，非真体积散射）
    this.volMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, fog: false,
      uniforms: { uColor: { value: new THREE.Color(0xbfd4e8) }, uStrength: { value: 0.16 } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main(){ vUv=uv; vN=normalize(mat3(modelMatrix)*normal);
          vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz;
          gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uStrength;
        varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 V=normalize(cameraPosition-vW);
          float rim=abs(dot(normalize(vN),V));
          float axial=smoothstep(0.0,0.35,vUv.y)*(1.0-smoothstep(0.55,1.0,vUv.y));
          float a=uStrength*axial*pow(rim,1.6);
          gl_FragColor=vec4(uColor,a);
        }`,
    });
    this.volCone = new THREE.Mesh(new THREE.ConeGeometry(3.1, 9, 24, 1, true), this.volMat);
    this.volCone.frustumCulled = false;
    this.volCone.renderOrder = 40;
    this.volCone.visible = false;
    this.scene.add(this.volCone);

    // 灯光池：全场只点亮最近 6 盏（古堡烛光 / 医院日光灯），控制光源数量
    for (let i = 0; i < 6; i++) {
      const pl = new THREE.PointLight(this.theme.lampColor, 0, 10.5, 2.0); // 烛光/灯管物理衰减
      this.scene.add(pl);
      this.candleLights.push(pl);
    }

    this.audio.setTheme(initialMap);
    this.applyTheme(); // 初始图也套主题光照(手电锥角/月光/曝光),不只切图时
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.clock.start();
    this.loop();
    this.pushHud();
  }

  /** 楼层剔除准备：给静态件算包围盒中心 Y；拾取物/锁链/灰尘不纳入（visible 被拾取逻辑占用） */
  /** 各向异性过滤开满（上限内），斜视角地面/墙面/导视牌不糊 */
  private applyAnisotropy() {
    const maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    this.castle.group.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const m of mats) {
        if (m.map) { m.map.anisotropy = maxAniso; m.map.needsUpdate = true; }
      }
    });
  }

  private setupCulling() {
    const excluded = new Set<THREE.Object3D>([this.castle.dust, this.castle.doorChains]);
    for (const k of this.castle.keys) excluded.add(k.group);
    for (const n of this.castle.notes) excluded.add(n.group);
    // visible 由玩法状态驱动的物件绝不进剔除表:剔除每帧按距离写 visible,
    // 会盖掉锁/道具状态(挂锁全门常显悬门洞、UV灯拾取后重现,Ma 12-27)
    for (const d of this.castle.roomDoors) if (d.lockMesh) excluded.add(d.lockMesh);
    if (this.castle.puzzle) for (const g of Object.values(this.castle.puzzle.propGroups)) excluded.add(g);
    for (const g of this.questPropGroups.values()) excluded.add(g);
    this.castle.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const child of this.castle.group.children) {
      if (excluded.has(child) || child.userData.noCull) continue;
      // replaceable 程序道具 visible 由最高档扫描层驱动,剔除不得覆盖(否则方块件与扫描件重叠)
      let hasReplaceable = false;
      child.traverse((o) => { if (o.userData.replaceable) hasReplaceable = true; });
      if (hasReplaceable) continue;
      if ((child as THREE.Points).isPoints || (child as THREE.Sprite).isSprite) continue;
      box.setFromObject(child);
      if (box.isEmpty() || !Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) continue;
      if (box.max.y - box.min.y > 9) continue; // 跨多层结构（楼梯井墙等）不剔除
      child.userData.cullable = true;
      this.cullables.push({ obj: child, min: box.min.clone(), max: box.max.clone() });
    }
    this.castle.group.traverse((o) => {
      if (o.name === 'portrait') this.portraits.push(o);
    });
    this.updateCulling();
  }

  private updateCulling() {
    for (const c of this.cullables) {
      // 按包围盒最近点距离剔除（不用中心点）：大合并桶中心在地图中央，
      // 玩家站边缘时中心距超限会把身边的墙整层隐藏、墙后物件悬空露出
      const dx = Math.max(c.min.x - this.player.x, 0, this.player.x - c.max.x);
      const dz = Math.max(c.min.z - this.player.z, 0, this.player.z - c.max.z);
      const dh = Math.hypot(dx, dz);
      // 垂直：与玩家楼层相邻的包围盒保留（楼梯井抬头看上层平台/栏杆）
      const dy = Math.max(c.min.y - this.player.y, 0, this.player.y - c.max.y);
      // 新古堡层高 5.4 且外前庭要仰视塔楼/钟楼：垂直剔除放宽到整栋高度（医院 6.4 不变）
      // 学校 5 层 20m：中庭仰视立面全可见，垂直剔除放宽到整栋（原 9 只剩 2 层，Ma 12-24 录屏）
      const inCourtyard = this.mapId === 'school'
        && Math.abs(this.player.x) < 20 && this.player.z > -8 && this.player.z < 16;
      const dyMax = this.mapId === 'hospital' ? 6.4
        : this.mapId === 'school' ? (inCourtyard ? 22 : 8.5) : 22;
      const dhMax = this.mapId === 'castle' ? 46 : this.mapId === 'school' ? 30 : 38;
      c.obj.visible = dy <= dyMax && dh <= dhMax;
    }
    // 扫描道具分格剔除(同距离口径):格子外整格不画,控制最高档三角数
    if (this.scannedGroup?.visible) {
      const dhMax = this.mapId === 'castle' ? 46 : this.mapId === 'school' ? 30 : 38;
      const dyMax = this.mapId === 'hospital' ? 6.4 : this.mapId === 'school' ? 8.5 : 22;
      for (const inst of this.scannedGroup.children) {
        const cb = inst.userData.cellBox as { min: THREE.Vector3; max: THREE.Vector3 } | undefined;
        if (!cb) continue;
        const dx = Math.max(cb.min.x - this.player.x, 0, this.player.x - cb.max.x);
        const dz = Math.max(cb.min.z - this.player.z, 0, this.player.z - cb.max.z);
        const dy = Math.max(cb.min.y - this.player.y, 0, this.player.y - cb.max.y);
        inst.visible = dy <= dyMax && Math.hypot(dx, dz) <= dhMax;
      }
    }
  }

  /** 竖屏加宽垂直 FOV 保水平视野（竖屏 72° 水平仅 ~36°，画面像贴墙全黑） */
  private applyViewportFov(w: number, h: number) {
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    this.camera.fov = aspect >= 1 ? 72 : Math.min(92, 72 + (1 - aspect) * 38);
    this.camera.updateProjectionMatrix();
  }

  /** 后处理初始化：HalfFloat RT + 全屏三角形单 pass shader。不支持则直渲兜底（旧路径） */
  private initPost() {
    try {
      const gl = this.renderer.getContext();
      const canFloat = !!gl.getExtension('EXT_color_buffer_half_float')
        || !!gl.getExtension('EXT_color_buffer_float');
      if (!this.renderer.capabilities.isWebGL2 || !canFloat) return;
      const size = new THREE.Vector2();
      this.renderer.getDrawingBufferSize(size);
      const depthTex = new THREE.DepthTexture(Math.max(2, size.x), Math.max(2, size.y));
      this.postRT = new THREE.WebGLRenderTarget(Math.max(2, size.x), Math.max(2, size.y), {
        type: THREE.HalfFloatType,
        samples: this.isNativeApp ? 2 : 4, // MSAA 抗锯齿；原生壳降档省内存防闪退
        depthBuffer: true,
        depthTexture: depthTex, // 最高档 SSAO/景深近似读深度
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.postMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tDiffuse: { value: this.postRT.texture },
          uTime: { value: 0 },
          uExposure: { value: Game.BASE_EXPOSURE },
          uVignette: { value: 0.34 },
          uGrain: { value: 0.007 }, // Ma 12-27:暗部噪点像白点,大幅压低
          uGrade: { value: 1 }, // 调色强度：学校1 青橙 / 医院0.8 冷青 / 古堡0.6 暖冷（写实化三图统一）
          uTexel: { value: new THREE.Vector2(1 / 960, 1 / 540) },
          tDepth: { value: depthTex },
          uMax: { value: 0 }, // 1=最高档全开（SSAO/景深/运动模糊/湿反射近似）
          uVel: { value: new THREE.Vector2(0, 0) }, // 镜头角速度（运动模糊方向）
          uNear: { value: 0.05 },
          uFar: { value: 90 },
        },
        vertexShader: /* glsl */`
          varying vec2 vUv;
          void main() {
            vUv = position.xy * 0.5 + 0.5;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */`
          uniform sampler2D tDiffuse;
          uniform float uTime;
          uniform float uExposure;
          uniform float uVignette;
          uniform float uGrain;
          uniform float uGrade;
          uniform vec2 uTexel;
          uniform sampler2D tDepth;
          uniform float uMax;
          uniform vec2 uVel;
          uniform float uNear;
          uniform float uFar;
          varying vec2 vUv;
          float linDepth(vec2 uv) {
            float d = texture2D(tDepth, uv).x;
            return (uNear * uFar) / (uFar - d * (uFar - uNear));
          }
          vec3 sceneCA(vec2 uv) {
            vec2 caDir = (uv - 0.5) * 0.0035 * uGrade * (1.0 + uMax * 0.7);
            return vec3(
              texture2D(tDiffuse, uv + caDir).r,
              texture2D(tDiffuse, uv).g,
              texture2D(tDiffuse, uv - caDir).b);
          }
          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }
          vec3 bright(vec2 uv) {
            vec3 c = texture2D(tDiffuse, uv).rgb * uExposure;
            float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            return c * smoothstep(0.85, 1.9, l); // 只让灯管/暖窗等高亮溢出
          }
          void main() {
            vec3 color = sceneCA(vUv);
            if (uMax > 0.5) {
              // 景深近似：以画面中心深度为焦平面，离焦越远采样半径越大（8 tap 泊松）
              float depth = linDepth(vUv);
              float focus = max(linDepth(vec2(0.5)), 3.0);
              float coc = clamp(abs(depth - focus) / max(focus, 1.0), 0.0, 1.0);
              coc = smoothstep(0.45, 1.0, coc) * 1.15; // 景深克制,别糊边缘 // 克制景深,过强像糊屏
              // 运动模糊近似：沿镜头转动方向拖尾采样
              vec2 vel = clamp(uVel, vec2(-0.03), vec2(0.03));
              vec3 acc = color; float wsum = 1.0;
              for (int i = 0; i < 8; i++) {
                float a = float(i) * 0.785398;
                vec2 off = vec2(cos(a), sin(a)) * uTexel * coc;
                off += vel * (float(i) / 8.0 - 0.5);
                acc += sceneCA(vUv + off); wsum += 1.0;
              }
              color = acc / wsum;
              // SSAO/接触阴影近似：深度环采样，邻居更近=凹角/接触处压暗
              float occ = 0.0;
              float rad = clamp(26.0 / max(depth, 1.0), 2.0, 14.0);
              for (int i = 0; i < 8; i++) {
                float a = float(i) * 0.785398 + 0.39;
                vec2 off = vec2(cos(a), sin(a)) * uTexel * rad;
                float nd = linDepth(vUv + off);
                occ += smoothstep(0.06, 0.9, depth - nd)
                     * (1.0 - smoothstep(0.9, 2.6, depth - nd));
              }
              color *= 1.0 - clamp(occ / 8.0, 0.0, 1.0) * 0.36;
              // 湿地面反射近似（非真 SSR）：画面下半取上方高亮纵向拉丝映在地面
              if (vUv.y < 0.52 && depth < 26.0) {
                vec2 ruv = vec2(vUv.x + sin(vUv.y * 90.0) * uTexel.x * 2.0,
                                vUv.y + (0.52 - vUv.y) * 0.85);
                color += bright(ruv) * 0.055 * smoothstep(0.52, 0.18, vUv.y);
              }
            }
            // ACES Filmic（与 three 内置同曲线）+ 曝光校准
            color *= uExposure;
            if (uGrade > 0.05) {
              // 轻泛光：8 向采样高亮区（单 pass 近似 Bloom，低档后处理关=自动关）
              vec3 glow = bright(vUv) * 0.055; // Ma白点:泛光收敛防地面高光成团
              for (int i = 0; i < 8; i++) {
                float a = float(i) * 0.785398;
                vec2 dir = vec2(cos(a), sin(a));
                glow += bright(vUv + dir * uTexel * 3.0) * 0.022;
                glow += bright(vUv + dir * uTexel * 7.0) * 0.011;
              }
              color += glow * (1.0 + uMax * 0.45);
            }
            // 横向眩光(变形镜头近似):高亮区水平拉丝
            if (uGrade > 0.05) {
              vec3 streak = vec3(0.0);
              for (int i = 1; i <= 4; i++) {
                float o = float(i) * uTexel.x * 6.0;
                streak += bright(vUv + vec2(o, 0.0)) + bright(vUv - vec2(o, 0.0));
              }
              color += streak * 0.014 * vec3(0.75, 0.88, 1.05);
            }
            color = clamp((color * (2.51 * color + 0.03))
              / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
            {
              // 电影调色（强度 uGrade）：阴影偏青、高光偏暖、降饱和、轻对比 S 曲线
              float lum0 = dot(color, vec3(0.2126, 0.7152, 0.0722));
              color = mix(vec3(lum0), color, 1.0 - (0.07 + uMax * 0.05) * uGrade); // 去饱和克制,保留材质本色 // 最高档再去饱和去塑料感
              color += (1.0 - smoothstep(0.0, 0.55, lum0)) * vec3(-0.003, 0.005, 0.008) * uGrade; // 阴影青减半
              color += smoothstep(0.45, 1.0, lum0) * vec3(0.018, 0.005, -0.013) * uGrade;
              color = mix(color, color * color * (3.0 - 2.0 * color), 0.16 * uGrade);
              color = color * (0.965 - uMax * 0.02) + vec3(0.008, 0.012, 0.016) * (1.0 - uMax * 0.45); // 黑电平不死黑,最高档更沉
              color = clamp(color, 0.0, 1.0);
            }
            // 轻微暗角（App 层基础/危险/压迫暗角仍叠加其上）
            float d = distance(vUv, vec2(0.5));
            color *= mix(1.0 - uVignette, 1.0, smoothstep(0.88, 0.42, d));
            // sRGB 编码
            color = mix(color * 12.92,
              1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
              step(0.0031308, color));
            // 胶片噪点：暗部略强、亮部克制，避免塑料过曝感
            float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
            float grain = (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 371.0) - 0.5)
              * uGrain * (1.0 - lum * 0.65);
            color += grain;
            gl_FragColor = vec4(color, 1.0);
          }`,
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(
        new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      const tri = new THREE.Mesh(geo, this.postMat);
      tri.frustumCulled = false;
      this.postScene.add(tri);
      this.postSupported = true;
      this.postEnabled = true;
    } catch {
      this.postSupported = false;
      this.postEnabled = false;
      this.postRT = null;
      this.postMat = null;
    }
  }

  /** 画质档位应用：后处理/像素比/阴影图联动（stage 见 qualityStage 注释） */
  private applyQuality(maxCap: number) {
    const stage = this.qualityStage;
    this.postEnabled = this.postSupported && stage === 0;
    // 学校重效果组（湿反光/体积光/浮尘/暖窗）：高/最高档开，中/低档整组关保帧率；
    // 自适应降到 stage>=2 时也自动关
    if (this.castle?.fxGroup) this.castle.fxGroup.visible = stage <= 1;
    if (this.castle?.rain) {
      const total = this.castle.rain.geometry.attributes.position.count;
      this.castle.rain.visible = stage < 4;
      this.castle.rain.geometry.setDrawRange(0, stage <= 1 ? total : Math.floor(total * 0.4));
    }
    const prSteps = stage <= 1 ? 0 : stage === 2 || stage === 3 ? 1 : stage - 2;
    this.pixelRatioCap = Math.max(1.0, Math.min(maxCap, maxCap - prSteps * 0.25));
    this.renderer.setPixelRatio(this.pixelRatioCap);
    const shadowSize = stage >= 3 || this.isNativeApp ? 512
      : this.qualityMode === 'max' && stage === 0 ? 2048 : 1024; // 最高档软阴影高分辨率
    if (this.flashlight && this.flashlight.shadow.mapSize.x !== shadowSize) {
      this.flashlight.shadow.mapSize.set(shadowSize, shadowSize);
      if (this.flashlight.shadow.map) {
        this.flashlight.shadow.map.dispose();
        this.flashlight.shadow.map = null;
      }
    }
    if (this.postRT) {
      const size = new THREE.Vector2();
      this.renderer.getDrawingBufferSize(size);
      this.postRT.setSize(Math.max(2, size.x), Math.max(2, size.y));
    }
    // 最高档：环境反射+Baked AO 强度拉满（真实反射/接触感）；其余档回落
    const maxOn = this.qualityMode === 'max' && stage === 0;
    this.scene.environmentIntensity = this.mapId === 'castle' ? (maxOn ? 0.12 : 0.09) : this.mapId === 'school' ? (maxOn ? 0.34 : 0.26) : maxOn ? 0.58 : 0.4; // 学校/古堡昏暗轮:环境反射压低,暗部不泛灰
    if (this.volCone) this.volCone.visible = stage <= 1 && this.phase === 'playing';
    if (this.castle) {
      this.castle.group.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
        const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
        for (const m of mats) {
          if ('aoMapIntensity' in m) m.aoMapIntensity = maxOn ? 1.35 : 1.0;
          if ('envMapIntensity' in m && m.metalness > 0.4) m.envMapIntensity = maxOn ? 1.35 : 1.15;
        }
      });
    }
  }

  /** 渲染出口：后处理开时场景->RT->全屏 shader；关时直渲 canvas（ACES 内置） */
  private renderFrame(t: number) {
    if (this.postEnabled && this.postRT && this.postMat) {
      this.postMat.uniforms.uTime.value = t;
      this.postMat.uniforms.uExposure.value = this.renderer.toneMappingExposure;
      this.postMat.uniforms.uGrade.value = this.mapId === 'house' ? 0.4 // 旧宅按现实校准:弱调色,墙纸木色本色不橙
        : this.mapId === 'school' ? 1 : this.mapId === 'hospital' ? 0.8 : 0.6;
      const maxOn = this.qualityMode === 'max' && this.qualityStage === 0;
      this.postMat.uniforms.uMax.value = maxOn ? 1 : 0;
      this.postMat.uniforms.uGrain.value = maxOn ? 0.008 : 0.005;
      this.postMat.uniforms.uVignette.value = (maxOn ? 0.35 : 0.28) + (this.mapId === 'castle' ? 0.28 : this.mapId === 'school' ? 0.14 : 0); // 学校/古堡昏暗轮:暗角加重
      const dyaw = this.camera.rotation.y - this.prevCamYaw;
      const dpitch = this.camera.rotation.x - this.prevCamPitch;
      this.prevCamYaw = this.camera.rotation.y;
      this.prevCamPitch = this.camera.rotation.x;
      (this.postMat.uniforms.uVel.value as THREE.Vector2)
        .set(maxOn ? -dyaw * 0.35 : 0, maxOn ? dpitch * 0.35 : 0);
      (this.postMat.uniforms.uTexel.value as THREE.Vector2)
        .set(1 / Math.max(2, this.postRT.width), 1 / Math.max(2, this.postRT.height));
      this.renderer.setRenderTarget(this.postRT);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.postScene, this.postCam);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private onResize = () => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth || window.innerWidth);
    const h = Math.max(1, parent.clientHeight || window.innerHeight);
    this.applyViewportFov(w, h);
    // 竖屏像素比上限 1.5 防 iOS 上下文丢失；横屏恢复 2.0 上限内当前档
    const cap = this.prMaxCap();
    this.renderer.setSize(w, h);
    this.applyQuality(cap);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.inputSuspended) return; // 设置面板/改键监听期间不触发任何游戏动作
    const code = normalizeCode(e.code);
    const bound = Object.values(this.keybinds).includes(code);
    // 已绑定键 + 方向键备用：防页面滚动 / 防空格误触聚焦的按钮
    if (bound || code.startsWith('Arrow')) e.preventDefault();
    this.keysDown.add(code);
    if (this.phase !== 'playing' || e.repeat) return;
    if (code === this.keybinds.jump) this.jump();
    else if (code === this.keybinds.interact) {
      this.reviveHoldLocal = true; // 长按复活；附近有倒地队友时不触发点按拾取
      if (!this.reviveTargetNear()) this.interact();
    }
    else if (code === this.keybinds.crouch) this.toggleCrouch();
    else if (code === 'KeyF') this.toggleCandle();
  };
  private onKeyUp = (e: KeyboardEvent) => {
    const code = normalizeCode(e.code);
    if (Object.values(this.keybinds).includes(code) || code.startsWith('Arrow')) e.preventDefault();
    this.keysDown.delete(code);
    if (code === this.keybinds.interact) this.reviveHoldLocal = false; // 松手中断复活
  };

  /** 应用新键位（App 改键/恢复默认时调用）；清空按下状态防卡键 */
  setKeybinds(binds: Keybinds) {
    this.keybinds = { ...binds };
    this.keysDown.clear();
  }

  /** 设置面板打开时挂起键盘输入，关闭后恢复 */
  setInputSuspended(suspended: boolean) {
    this.inputSuspended = suspended;
    if (suspended) this.keysDown.clear();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.postRT?.dispose();
    this.postMat?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------------- 对外控制 ----------------
  get currentMap(): MapId { return this.mapId; }

  /**
   * 切换地图：释放上一张地图全部 Geometry/Material/纹理后重建。
   * 怪物/队友模型不在地图组内，不受影响；repeat 材质缓存一并清空。
   * 返回切换后 renderer.info 计数（渲染一帧后由 getDebugState 读取更准）。
   */
  /** 释放一个 Object3D 子树全部几何/材质/纹理（去重，防长时切图/重开泄漏） */
  private disposeObject(root: THREE.Object3D) {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      const ms = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of ms) {
        mats.add(m);
        const sm = m as THREE.MeshStandardMaterial;
        for (const t of [sm.map, sm.normalMap, sm.roughnessMap, sm.emissiveMap]) if (t) texs.add(t);
        const sp = m as THREE.SpriteMaterial;
        if (sp.map) texs.add(sp.map);
      }
    });
    root.parent?.remove(root);
    for (const g of geos) g.dispose();
    for (const t of texs) t.dispose();
    for (const m of mats) m.dispose();
  }

  setMap(mapId: MapId) {
    if (mapId === this.mapId && this.castle.mapId === mapId) return;
    this.hiddenIn = null;
    this.clearHideLocks();
    this.restoreWardrobeFront();
    this.readingNote = null;
    this.disposeObject(this.castle.group);
    clearRepeatMatCache();
    clearHospitalSignCache();
    this.candleSorted = [];
    this.hudJournalKey = '';
    // 重建新地图并复位剔除/画像/世界状态
    this.mapId = mapId;
    this.castle = buildMap(mapId);
    applyRealismPass(this.castle, mapId);
    this.scannedGroup = null; this.scannedFor = null; this.scannedToken++;
    this.applyAnisotropy();
    this.scene.add(this.castle.group);
    this.cullables = [];
    this.portraits = [];
    this.setupCulling();
    this.applyQuality(this.prMaxCap()); // 新图 fx 组按当前画质档开关
    this.refreshScanned();
    // 倒地信标造型随地图（提灯/红光手电）：清掉旧的按新图重建
    for (const b of this.beacons.values()) this.disposeObject(b.group);
    this.beacons.clear();
    this.syncBeacons();
    this.applyTheme();
    this.resetWorld();
    this.pushHud();
  }

  private applyTheme() {
    const th = this.theme;
    (this.scene.background as THREE.Color).setHex(th.fogColor);
    if (this.scene.fog) {
      (this.scene.fog as THREE.FogExp2).color.setHex(th.fogColor);
      (this.scene.fog as THREE.FogExp2).density = th.fogDensity;
    } else this.scene.fog = new THREE.FogExp2(th.fogColor, th.fogDensity);
    this.hemi.color.setHex(th.hemiSky);
    this.hemi.groundColor.setHex(th.hemiGround);
    this.hemi.intensity = th.hemiIntensity;
    this.flashlight.color.setHex(th.flashColor);
    this.moon.color.setHex(this.mapId === 'castle' ? 0x54687e : 0x66788c); // 古堡月光更冷
    this.moon.intensity = this.mapId === 'castle' ? 0.02 : this.mapId === 'school' ? 0.45 : this.mapId === 'house' ? 0.22 : 0.14; // 古堡月光压到近无/学校月光压暗:夜色更沉
    this.moon.position.set(this.mapId === 'school' ? 10 : -6, 30, this.mapId === 'school' ? 42 : -20); // 学校月光从中庭南天照立面 // 医院月光压暗/学校午夜月光
    for (const pl of this.candleLights) pl.color.setHex(th.lampColor);
    // 学校/古堡昏暗轮:手电锥角收窄+距离缩短,圈内亮度不变看得清咒物线索与门,圈外基本黑
    this.flashlight.angle = this.mapId === 'castle' ? 0.42 : this.mapId === 'school' ? 0.52 : 0.63;
    this.flashlight.distance = this.mapId === 'castle' ? 24 : this.mapId === 'school' ? 34 : 42;
    this.flashlight.penumbra = this.mapId === 'castle' ? 0.55 : 1.0; // 古堡极暗轮:光圈边缘收硬,圈外纯黑(其余图恢复柔边)
    this.renderer.toneMappingExposure = this.baseExposure;
    this.audio.setTheme(this.mapId);
  }

  /**
   * 按种子抽本局 1 只女鬼出生点：每局随机选 1 层，
   * 从该图候选池随机抽房间+具体位置，朝向随机。候选池已保证 1F 离玩家 ≥15m 且不可见。
   */
  /** 设置难度（主菜单/联机房主）：启用对应只数女鬼，未启用 rig 隐藏不参与 AI/音效/小地图 */
  setDifficulty(d: Difficulty) {
    this.difficulty = d;
    const n = DIFFICULTY_GHOSTS[d];
    this.ghosts = this.allGhosts.slice(0, n);
    this.allGhosts.forEach((g, i) => { g.rig.group.visible = i < n; });
    this.pushHud();
  }
  get currentDifficulty(): Difficulty { return this.difficulty; }
  get ghostCount(): number { return this.ghosts.length; }

  private pickGhostSpawns(seed: number): GhostSpawnPick[] {
    const rng = seededRng(seed);
    const floors = this.mapId === 'school'
      ? [0, 1, 0] // 学校只开放 1-2F，女鬼也只在这两层（只数不变）
      : Array.from({ length: this.floorCount }, (_, i) => i);
    for (let i = floors.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      [floors[i], floors[j]] = [floors[j], floors[i]];
    }
    const picks: GhostSpawnPick[] = [];
    const ghostFloors = this.mapId === 'school'
      ? floors.slice(0, DIFFICULTY_GHOSTS[this.difficulty])
      : floors.slice(0, DIFFICULTY_GHOSTS[this.difficulty]);
    for (const floor of ghostFloors) { // 楼层分散：2只不同层/3只各一层
      // 学校解谜：女鬼生在开放走廊/中庭巡逻（旧版生在锁死节点房，听声挤锁门穿模）
      // 合闸前女鬼全停 2F 走廊藏匿（1F 无怪）；合闸警报后才下 1F
      const schoolOpen: GhostSpawnCandidate[] = [
        { x: -14, y: this.floorH, z: -9.7, floor: 1, room: '2F北走廊西' },
        { x: 14, y: this.floorH, z: -9.7, floor: 1, room: '2F北走廊东' },
        { x: -21.5, y: this.floorH, z: 0, floor: 1, room: '2F西翼走廊' },
        { x: 21.5, y: this.floorH, z: 0, floor: 1, room: '2F东翼走廊' },
      ];
      const pool = this.mapId === 'school'
        ? schoolOpen
        : this.castle.ghostSpawns.filter((c) => c.floor === floor);
      // 候选池兜底（理论上每层都有上百个点；为空时退回旧固定点保证能开局）
      const fallback: GhostSpawnCandidate = this.mapId === 'castle'
        ? { x: 0, y: floor * this.floorH, z: -8, floor, room: '兜底点' } // 宴会/议事/天文中央
        : this.mapId === 'school'
          ? { x: -23, y: floor * this.floorH, z: -15, floor, room: '兜底点' }
          : floor === 2
          ? { x: 13.2, y: this.floorH * 2, z: -12.5, floor, room: '兜底点' }
          : { x: -13.2, y: floor * this.floorH, z: -12.5, floor, room: '兜底点' };
      const shuffled = [...pool];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const chosen = shuffled.find((c) => picks.every(
        (p) => Math.hypot(c.x - p.x, c.z - p.z) >= 7,
      )) ?? shuffled[0] ?? fallback;
      picks.push({ ...chosen, yaw: rng() * Math.PI * 2 });
    }
    return picks;
  }

  private ghostSpawnKey(seed: number): string {
    return this.pickGhostSpawns(seed)
      .map((p) => `${p.floor}:${p.room}@${p.x.toFixed(1)},${p.z.toFixed(1)}`)
      .sort()
      .join('|');
  }

  /**
   * 按种子抽本局钥匙布局：每层 3/3/4，其中每层恰 1 把进随机柜子（共 3 把，
   * 逼玩家每层都搜柜子又不至于全翻柜），其余家具面随机；同层不同房间优先。
   * 与女鬼共用房主种子（不同随机流），联机全队一致、重开换种子即换布局。
   */
  private pickKeySpots(seed: number): KeySpot[] {
    const rng = seededRng((seed ^ 0x4b1d5eed) >>> 0);
    const shuffle = <T,>(arr: T[]): T[] => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    const need = this.mapId === 'school' ? [2, 2, 2, 2, 2] : [3, 3, 4];
    const picks: KeySpot[] = [];
    for (let f = 0; f < need.length; f++) {
      const pool = this.castle.keySpots.filter((sp) => sp.floor === f);
      const cabinets = shuffle(pool.filter((sp) => sp.wardrobeId !== undefined));
      const surfaces = shuffle(pool.filter((sp) => sp.wardrobeId === undefined));
      const chosen: KeySpot[] = [];
      if (cabinets.length) chosen.push(cabinets[0]); // 每层 1 把柜内
      const usedRooms = new Set(chosen.map((c) => c.roomKey));
      for (const sp of surfaces) { // 第一轮：不同房间优先
        if (chosen.length >= need[f]) break;
        if (usedRooms.has(sp.roomKey)) continue;
        chosen.push(sp); usedRooms.add(sp.roomKey);
      }
      for (const sp of surfaces) { // 兜底补齐（池子足够时不会走到）
        if (chosen.length >= need[f]) break;
        if (!chosen.includes(sp)) chosen.push(sp);
      }
      picks.push(...chosen.slice(0, need[f]));
    }
    return picks;
  }

  private keyLayoutKey(seed: number): string {
    return this.pickKeySpots(seed).map((sp) => sp.room).sort().join('|');
  }

  /** 把 10 把钥匙/门禁卡摆到本局抽中的候选点（桌面平躺 / 柜内斜立微光） */
  private applyKeyLayout(seed: number) {
    if (this.mapId === 'school') { // 学校改解谜模式：不再摆 10 把钥匙
      for (const k of this.castle.keys) { k.taken = true; k.group.visible = false; }
      this.lastKeyLayoutKey = 'school-puzzle';
      return;
    }
    const spots = this.pickKeySpots(seed);
    this.lastKeyLayoutKey = spots.map((sp) => sp.room).sort().join('|');
    spots.forEach((sp, i) => {
      const k = this.castle.keys[i];
      if (k) this.placeKeyAtSpot(k, sp, i);
    });
    console.info(`[CastleEscape] 钥匙布局 seed=${seed >>> 0} `
      + spots.map((sp) => sp.room).join(' / '));
  }

  /** 把一把钥匙摆到指定候选点（桌面平躺 / 柜内斜立微光） */
  private placeKeyAtSpot(k: CastleData['keys'][number], sp: KeySpot, i = 0) {
    {
      k.floor = sp.floor;
      k.room = sp.room;
      k.taken = false;
      k.group.visible = true;
      if (sp.wardrobeId !== undefined) {
        const w = this.castle.wardrobes[sp.wardrobeId];
        k.inWardrobe = sp.wardrobeId;
        k.pos.copy(w.keySpot);
        k.group.position.set(
          w.keySpot.x + w.facing.x * 0.14, w.keySpot.y + 0.24, w.keySpot.z + w.facing.z * 0.14);
        k.group.rotation.set(-0.65, Math.atan2(w.facing.x, w.facing.z), 0, 'YXZ'); // 斜立朝外，开门可见
        k.group.scale.setScalar(this.mapId === 'castle' ? 3 : 2.4);
        if (k.glint) { // 柜内微光增强（高金属度会反射柜内木色伪装，降下来才看得见）
          if (this.mapId === 'castle') {
            k.glint.color.setHex(0xffc94d); k.glint.metalness = 0.25; k.glint.roughness = 0.35;
          }
          k.glint.emissiveIntensity = 0.9;
        }
      } else {
        k.inWardrobe = undefined;
        k.pos.set(sp.x, sp.y + 0.01, sp.z);
        k.group.position.set(sp.x, sp.y + 0.012, sp.z);
        k.group.rotation.set(0, sp.ry + (i % 3) * 0.35, 0);
        k.group.scale.setScalar(1);
        if (k.glint && this.mapId === 'castle') { // 恢复黄铜本体参数
          k.glint.color.setHex(0xb08a3e); k.glint.metalness = 0.85; k.glint.roughness = 0.38;
        }
      }
    }
  }

  /** 生成与上一局组合不同的出生种子（单人开局/房主开局与重开都走这里） */
  makeGhostSpawnSeed(): number {
    for (let attempt = 0; attempt < 24; attempt++) {
      let seed: number;
      try {
        const buf = new Uint32Array(1);
        crypto.getRandomValues(buf);
        seed = buf[0];
      } catch {
        seed = (Date.now() ^ ((Math.random() * 0xffffffff) >>> 0)) >>> 0;
      }
      if (this.ghostSpawnKey(seed) !== this.lastGhostSpawnKey
        && this.keyLayoutKey(seed) !== this.lastKeyLayoutKey) return seed;
    }
    return (Date.now() ^ 0x9e3779b9) >>> 0;
  }

  start(spawnIndex = 0, ghostSpawnSeed?: number) {
    this.audio.unlock(); // 点击开始同时解锁 Web Audio
    this.audio.resume();
    this.spawnIndex = spawnIndex;
    this.resetWorld(ghostSpawnSeed ?? this.makeGhostSpawnSeed());
    this.setPhase('playing');
    const th = this.theme;
    const ghostTxt = `${this.ghosts.length} 只女鬼正在${MAPS[this.mapId].name}里飘荡`;
    const questTxt = this.mapId === 'house'
      ? '旧宅守夜：00:00 撑到 06:00，书房监控辨真假，B1 拿保险丝，客厅祭坛驱魔，再冲前院铁门'
      : this.mapId === 'castle'
      ? '仪式献祭驱魔：去宴会大厅祭坛读石碑，辨认四件真遗物，逐件搬回祭坛点火净化，封印解除后冲外庭中央铁门'
      : '电力恢复与急救撤离：先去 1F 导诊台看疏散指引，恢复电力、取院长工牌与主控芯片，启动疏散程序后冲后院救护车铁门';
    this.showMessage(this.mapId === 'school'
      ? `南校门封死了。按线索一节节解锁：先去 108 门卫室读值班记录——${ghostTxt}，解谜时她不会停`
      : this.netRole === 'solo'
      ? `${questTxt}——${ghostTxt}`
      : `合作逃生：${questTxt}；${ghostTxt}，被抓倒地等队友长按复活，全员倒地才结束`);
  }

  /** 回主菜单（联机房主断开/退出房间时） */
  backToMenu() {
    this.hiddenIn = null;
    this.clearHideLocks();
    this.restoreWardrobeFront();
    this.readingNote = null;
    this.keysDown.clear();
    this.joyInput.x = 0;
    this.joyInput.y = 0;
    this.noiseTier = 0;
    this.noisePulse = 0;
    this.crouched = false;
    this.crouchBlend = 0;
    this.clearDownedState();
    for (const g of this.ghosts) { g.alert = 0; g.state = 'patrol'; }
    this.audio.suspend();
    this.setPhase('menu');
  }

  // ---------------- 联机接口 ----------------
  setNetRole(role: NetRole) {
    this.netRole = role;
    if (role === 'solo') {
      for (const r of this.remotes.values()) this.disposeObject(r.group);
      this.remotes.clear();
      for (const g of this.ghosts) g.netTarget = null;
      this.selfId = 'host';
      this.playerInfos = [];
      this.clearDownedState();
    }
  }

  get role(): NetRole { return this.netRole; }

  /** 本地玩家紧凑状态包（12Hz 上报/广播） */
  getLocalNetState(): NetPlayerState {
    const flags = (this.hiddenIn && !this.selfDowned ? 1 : 0) | (this.flashOn() ? 2 : 0)
      | (this.sprinting ? 4 : 0) | ((this.joyInput.x !== 0 || this.joyInput.y !== 0
        || this.keysDown.size > 0) && !this.hiddenIn ? 8 : 0)
      | ((this.hiddenIn ? 0 : this.noiseTier) << 4) | (this.noisePulse > 0 ? 64 : 0)
      | (this.crouched && !this.hiddenIn ? 128 : 0)
      | (this.noisePulse > 0 && this.landNoiseBig ? 256 : 0)
      | (this.reviveHoldLocal && !this.selfDowned ? 512 : 0)
      | (this.selfDowned ? 1024 : 0)
      | ((this.invuln.get(this.selfId) ?? 0) > 0 ? 2048 : 0);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return [r2(this.player.x), r2(this.player.y), r2(this.player.z),
      r2(this.yaw), r2(this.pitch), flags];
  }

  getMonsterNetState(): NetMonsterState {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return this.ghosts.map((g) => [
      r2(g.pos.x), r2(g.pos.y), r2(g.pos.z), r2(g.yaw),
      g.state === 'chase' ? 2 : g.state === 'alert' ? 1 : 0, r2(g.speedNow),
    ]) as NetMonsterState;
  }

  /** 加入者：接收房主广播的 1 个女鬼状态（本地不跑 AI，插值渲染） */
  applyMonsterNetState(s: NetMonsterState) {
    const list = (Array.isArray(s[0]) ? s : [s]) as [number, number, number, number, number, number][];
    list.forEach((st, i) => {
      const g = this.ghosts[i];
      if (!g) return;
      if (!g.netTarget) g.netTarget = { pos: new THREE.Vector3(), yaw: 0 };
      g.netTarget.pos.set(st[0], st[1], st[2]);
      g.netTarget.yaw = st[3];
      g.state = st[4] === 2 ? 'chase' : st[4] === 1 ? 'alert' : 'patrol';
      g.speedNow = st[5];
      if (g.pos.distanceTo(g.netTarget.pos) > 6) {
        g.pos.copy(g.netTarget.pos);
        g.yaw = st[3];
      }
    });
  }

  /** 同步队友名单（不含自己）：新建/移除远端角色模型 */
  setRemotePlayers(infos: NetPlayerInfo[]) {
    const keep = new Set(infos.map((i) => i.id));
    for (const [id, r] of this.remotes) {
      if (!keep.has(id)) {
        this.disposeObject(r.group);
        this.remotes.delete(id);
      }
    }
    for (const info of infos) {
      if (!this.remotes.has(info.id)) {
        const r = this.buildRemotePlayer(info);
        this.remotes.set(info.id, r);
        this.scene.add(r.group);
      }
    }
  }

  applyRemoteStates(states: Record<string, NetPlayerState>) {
    for (const [id, s] of Object.entries(states)) {
      const r = this.remotes.get(id);
      if (!r) continue;
      r.target.set(s[0], s[1], s[2]);
      r.targetYaw = s[3];
      const wasHidden = r.hidden;
      r.hidden = (s[5] & 1) !== 0;
      if (this.netRole === 'host' && r.hasState && wasHidden !== r.hidden) {
        if (r.hidden) {
          // 队友进柜：房主按各女鬼真实视线判定是否锁定（远/隔墙不锁）
          const w = this.castle.wardrobes.reduce((best, cand) =>
            cand.pos.distanceTo(r.target) < best.pos.distanceTo(r.target) ? cand : best);
          this.evaluateHideSighting(r.target, w, id);
        } else {
          this.scratchEscape(id); // 挠门时冲出：扑空硬直
          this.remoteSawLocks.delete(id);
        }
      }
      r.flash = true; // 手电常亮：忽略旧版客户端的开关位
      r.sprint = (s[5] & 4) !== 0;
      r.moving = (s[5] & 8) !== 0;
      r.noiseTier = (s[5] >> 4) & 3;
      r.landNoise = (s[5] & 64) !== 0;
      r.landNoiseBig = (s[5] & 256) !== 0;
      r.crouch = (s[5] & 128) !== 0;
      r.reviveHold = (s[5] & 512) !== 0;
      r.downed = this.downed.has(id);
      if (!r.hasState || r.pos.distanceTo(r.target) > 6) {
        r.pos.copy(r.target);
        r.yaw = s[3];
      }
      r.hasState = true;
    }
  }

  // ---------------- 队友倒地与原地复活 ----------------
  get selfDowned(): boolean { return this.downed.has(this.selfId); }
  private isDowned(id: string): boolean { return this.downed.has(id); }
  private invulnLeft(id: string): number { return this.invuln.get(id) ?? 0; }

  /** App 同步自己 id 与全队名单（房主全员倒地判定/倒地者姓名颜色） */
  setNetIdentity(myId: string, infos: NetPlayerInfo[]) {
    this.selfId = myId || 'host';
    this.playerInfos = infos;
  }

  /** 队友断开：移除其倒地状态（信标消失），剩余全员倒地则判定失败 */
  removeRemotePlayer(id: string) {
    if (this.downed.delete(id)) this.syncBeacons();
    this.invuln.delete(id);
    if (this.reviveSession?.targetId === id || this.reviveSession?.rescuerId === id) {
      this.reviveSession = null;
    }
    this.checkAllDown(id);
  }

  private clearDownedState() {
    this.downed.clear();
    this.invuln.clear();
    this.reviveSession = null;
    this.reviveHoldLocal = false;
    this.spectateDeath = false;
    this.spectateIdx = 0;
    this.syncBeacons();
    for (const r of this.remotes.values()) r.downed = false;
  }

  /** 手机大按钮长按复活（电脑长按交互键走键盘路径） */
  setReviveHold(hold: boolean) {
    this.reviveHoldLocal = hold && !this.selfDowned && this.phase === 'playing';
  }

  /** 2.5m 内最近的倒地队友（可长按复活目标） */
  private reviveTargetNear(): DownedInfo | null {
    if (this.selfDowned || this.netRole === 'solo') return null;
    let best: DownedInfo | null = null;
    let bestD = Infinity;
    for (const d of this.downed.values()) {
      if (d.id === this.selfId) continue;
      const horiz = Math.hypot(d.pos.x - this.player.x, d.pos.z - this.player.z);
      if (horiz <= 2.5 && Math.abs(d.pos.y - this.player.y) < 2.2 && horiz < bestD) {
        best = d; bestD = horiz;
      }
    }
    return best;
  }

  /** 存活队友列表（观战切换用） */
  private aliveMates(): RemotePlayer[] {
    return [...this.remotes.values()].filter((r) => r.hasState && !this.downed.has(r.info.id));
  }

  /** 观战切换：存活队友之间轮换，最后切到死亡点周围视角（Tab/Q 键或手机按钮） */
  cycleSpectate() {
    if (!this.selfDowned) return;
    const mates = this.aliveMates();
    if (this.spectateDeath || mates.length === 0) {
      this.spectateDeath = false;
      this.spectateIdx = 0;
    } else if (this.spectateIdx + 1 < mates.length) {
      this.spectateIdx++;
    } else {
      this.spectateDeath = true;
      const d = this.downed.get(this.selfId);
      this.spectateYaw = this.yaw;
      this.spectatePitch = -0.12;
      if (d) this.spectateYaw = Math.atan2(-(0 - d.pos.x), -(0 - d.pos.z)) * 0 + this.yaw;
    }
    this.spectateYaw = this.spectateDeath ? this.spectateYaw : 0;
    this.spectatePitch = this.spectateDeath ? this.spectatePitch : 0;
    this.pushHud();
  }

  private spectateTarget(): RemotePlayer | null {
    if (this.spectateDeath) return null;
    const mates = this.aliveMates();
    if (!mates.length) return null;
    return mates[Math.min(this.spectateIdx, mates.length - 1)];
  }

  private enterDownedLocal() {
    this.hiddenIn = null;
    this.clearHideLocks();
    this.restoreWardrobeFront();
    this.crouched = false;
    this.noiseTier = 0;
    this.noisePulse = 0;
    this.joyInput.x = 0;
    this.joyInput.y = 0;
    this.keysDown.clear();
    this.reviveHoldLocal = false;
    this.readingNote = null;
    this.spectateDeath = false;
    this.spectateIdx = 0;
    this.spectateYaw = 0;
    this.spectatePitch = 0;
    this.audio.downed();
    this.showMessage('你被女鬼抓倒了——等待队友救援');
    this.pushHud();
  }

  private exitDownedLocal() {
    this.audio.reviveDone();
    this.showMessage('你被救起来了——3 秒加速+免伤，快跑！');
    this.pushHud();
  }

  /** 房主权威：某人被贴脸抓获 → 原地倒地（信标+观战），女鬼不守尸转去搜寻别处 */
  private downPlayer(id: string, ghost: Ghost) {
    if (this.downed.has(id) || this.invulnLeft(id) > 0 || this.phase !== 'playing') return;
    const info = this.playerInfos.find((p) => p.id === id);
    const remote = this.remotes.get(id);
    const pos = id === this.selfId ? this.player.clone() : (remote?.target.clone() ?? this.player.clone());
    pos.y = Math.round(pos.y / this.floorH) * this.floorH; // 倒地在楼层地面
    this.downed.set(id, {
      id, name: info?.name ?? remote?.info.name ?? '队友',
      color: info?.color ?? remote?.info.color ?? 1,
      pos, progress: 0, rescuerId: '',
    });
    if (remote) remote.downed = true;
    this.syncBeacons();
    if (id === this.selfId) this.enterDownedLocal();
    else {
      this.audio.downed();
      this.showMessage(`${info?.name ?? '队友'} 倒地了——去救他！（看小地图闪烁标记）`);
    }
    // 女鬼不守倒地者：警觉衰减、朝远离倒地点方向搜寻，之后照常巡逻/追存活玩家
    ghost.alert = 0.35;
    const away = Math.atan2(ghost.pos.x - pos.x, ghost.pos.z - pos.z);
    ghost.lastKnown.set(
      clamp(pos.x + Math.sin(away) * 7, this.mapId === 'castle' ? -32 : -20, this.mapId === 'castle' ? 32 : 20), pos.y,
      clamp(pos.z + Math.cos(away) * 7, this.mapId === 'castle' ? -22 : -14, this.mapId === 'castle' ? 22 : 14),
    );
    ghost.searching = false;
    ghost.loseTimer = 0;
    if (ghost.state === 'chase') this.setMonsterState(ghost, 'alert');
    this.pathTo(ghost, ghost.lastKnown);
    this.cb.onDowned?.(id);
    this.checkAllDown(id);
    this.pushHud();
  }

  private checkAllDown(lastId: string) {
    if (this.netRole !== 'host' || this.phase !== 'playing') return;
    const total = this.playerInfos.length || (this.remotes.size + 1);
    if (total >= 2 && this.downed.size >= total) {
      this.cb.onAllDown?.(lastId);
      this.forceGameOver(lastId === this.selfId);
    }
  }

  /** 房主广播用倒地同步包 */
  getDownedSync(): NetDownedState[] {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return [...this.downed.values()].map((d) => ({
      id: d.id, name: d.name, color: d.color,
      x: r2(d.pos.x), y: r2(d.pos.y), z: r2(d.pos.z),
      progress: Math.round(d.progress * 100) / 100, rescuerId: d.rescuerId,
    }));
  }

  getInvulnSync(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, left] of this.invuln) if (left > 0) out[id] = Math.round(left * 10) / 10;
    return out;
  }

  /** 加入者：应用房主倒地/免伤同步（自己倒地进观战，自己被救恢复第一人称） */
  applyDownedSync(list: NetDownedState[] | undefined, inv: Record<string, number> | undefined) {
    if (this.netRole !== 'guest') return;
    const wasDowned = this.selfDowned;
    const next = new Map<string, DownedInfo>();
    for (const d of list ?? []) {
      next.set(d.id, {
        id: d.id, name: d.name, color: d.color,
        pos: new THREE.Vector3(d.x, d.y, d.z),
        progress: d.progress ?? 0, rescuerId: d.rescuerId ?? '',
      });
    }
    this.downed = next;
    for (const r of this.remotes.values()) r.downed = next.has(r.info.id);
    this.syncBeacons();
    if (inv) {
      this.invuln = new Map(Object.entries(inv).filter(([, v]) => v > 0));
    }
    const nowDowned = this.selfDowned;
    if (!wasDowned && nowDowned && this.phase === 'playing') {
      // 倒地坐标以房主判定为准，本地位置对齐信标
      const d = next.get(this.selfId);
      if (d) this.player.copy(d.pos);
      this.enterDownedLocal();
    } else if (wasDowned && !nowDowned && this.phase === 'playing') {
      this.exitDownedLocal();
    }
    this.pushHud();
  }

  /** 救援读条推进（房主权威）：长按 4.5 秒，松手/离开 2.5m/施救者倒地则清零 */
  private updateRevive(dt: number) {
    // 免伤计时（全员本地递减，房主同步校准客人）
    for (const [id, left] of this.invuln) {
      const next = left - dt;
      if (next <= 0) this.invuln.delete(id);
      else this.invuln.set(id, next);
    }
    if (this.netRole !== 'host' || this.phase !== 'playing') return;
    // 找最近的（施救者, 倒地者）有效配对
    const rescuers: { id: string; pos: THREE.Vector3; hold: boolean }[] = [];
    if (!this.selfDowned) {
      rescuers.push({ id: this.selfId, pos: this.player, hold: this.reviveHoldLocal });
    }
    for (const r of this.remotes.values()) {
      if (r.hasState && !this.downed.has(r.info.id)) {
        rescuers.push({ id: r.info.id, pos: r.target, hold: r.reviveHold });
      }
    }
    let pair: { target: DownedInfo; rescuerId: string; dist: number } | null = null;
    for (const d of this.downed.values()) {
      for (const r of rescuers) {
        if (!r.hold || r.id === d.id) continue;
        const horiz = Math.hypot(d.pos.x - r.pos.x, d.pos.z - r.pos.z);
        if (horiz <= 2.5 && Math.abs(d.pos.y - r.pos.y) < 2.2
          && (!pair || horiz < pair.dist)) {
          pair = { target: d, rescuerId: r.id, dist: horiz };
        }
      }
    }
    if (!pair) {
      if (this.reviveSession) {
        const d = this.downed.get(this.reviveSession.targetId);
        if (d) { d.progress = 0; d.rescuerId = ''; } // 中断清零，更紧张
        this.reviveSession = null;
        this.pushHud();
      }
      return;
    }
    if (!this.reviveSession
      || this.reviveSession.targetId !== pair.target.id
      || this.reviveSession.rescuerId !== pair.rescuerId) {
      this.reviveSession = {
        targetId: pair.target.id, rescuerId: pair.rescuerId,
        progress: 0, attractT: 0.4, soundT: 0,
      };
    }
    const s = this.reviveSession;
    s.progress = Math.min(1, s.progress + dt / 4.5);
    pair.target.progress = s.progress;
    pair.target.rescuerId = s.rescuerId;
    // 救援声：施救/被救是自己时本地可闻（提灯嗡鸣/手电电流+低语）
    s.soundT -= dt;
    if (s.soundT <= 0) {
      s.soundT = 0.55;
      if (s.rescuerId === this.selfId || s.targetId === this.selfId) {
        this.audio.reviveTick(s.progress);
      }
    }
    // 救援声吸引：每 1.5 秒判定，8.5m 内（隔层减半概率）女鬼 50% 转警觉朝救援点来；
    // 正在追击存活玩家的女鬼不打断
    s.attractT -= dt;
    if (s.attractT <= 0) {
      s.attractT = 1.5;
      for (const g of this.ghosts) {
        if (g.state === 'chase') continue;
        const dist = g.pos.distanceTo(pair.target.pos);
        const floorDiff = Math.abs(g.pos.y - pair.target.pos.y) / this.floorH;
        if (dist < 8.5 && Math.random() < (floorDiff >= 0.75 ? 0.25 : 0.5)) {
          g.alert = Math.max(g.alert, 0.55);
          g.lastKnown.copy(pair.target.pos);
          g.searching = false;
          g.loseTimer = 0;
          if (g.state === 'patrol') this.setMonsterState(g, 'alert');
          this.pathTo(g, pair.target.pos);
        }
      }
    }
    if (s.progress >= 1) {
      const targetId = s.targetId;
      const rescuerId = s.rescuerId;
      this.downed.delete(targetId);
      const remote = this.remotes.get(targetId);
      if (remote) remote.downed = false;
      this.syncBeacons();
      this.invuln.set(targetId, 3); // 被救者+施救者 3 秒加速+免伤，防守尸秒杀
      this.invuln.set(rescuerId, 3);
      this.reviveSession = null;
      if (targetId === this.selfId) this.exitDownedLocal();
      else if (rescuerId === this.selfId) {
        this.audio.reviveDone();
        this.showMessage('救起来了——3 秒加速+免伤，快跑！');
      } else {
        const info = this.playerInfos.find((p) => p.id === targetId);
        this.showMessage(`${info?.name ?? '队友'} 被救起来了`);
      }
      this.cb.onRevived?.(targetId, rescuerId);
    }
    this.pushHud();
  }

  /** 倒地信标 3D 标记：古堡闪烁提灯残骸 / 医院闪烁红光手电筒（低面数+微光+光晕） */
  private buildBeacon(): { group: THREE.Group; core: THREE.Mesh; glow: THREE.Sprite; light: THREE.PointLight; phase: number } {
    const hosp = this.mapId === 'hospital';
    const group = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.7, metalness: 0.55 });
    let core: THREE.Mesh;
    if (hosp) {
      // 掉在地上的手电筒：筒身横躺 + 红色闪烁灯头
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.22, 10), dark);
      body.rotation.z = Math.PI / 2 - 0.18;
      body.position.y = 0.05;
      group.add(body);
      core = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.035, 0.05, 10),
        new THREE.MeshStandardMaterial({
          color: 0x330a0a, emissive: 0xff2a1e, emissiveIntensity: 2.2, roughness: 0.4,
        }),
      );
      core.rotation.z = Math.PI / 2 - 0.18;
      core.position.set(0.13, 0.07, 0);
      group.add(core);
    } else {
      // 提灯残骸：底座+笼架+微弱闪烁烛芯
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.04, 10), dark);
      base.position.y = 0.02;
      group.add(base);
      for (let i = 0; i < 4; i++) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.26, 5), dark);
        const a = (i / 4) * Math.PI * 2 + 0.4;
        bar.position.set(Math.cos(a) * 0.09, 0.17, Math.sin(a) * 0.09);
        bar.rotation.z = Math.cos(a) * 0.16; // 残骸歪斜
        group.add(bar);
      }
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.09, 10), dark);
      cap.position.set(0.02, 0.34, 0);
      cap.rotation.z = 0.22;
      group.add(cap);
      core = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 10, 8),
        new THREE.MeshStandardMaterial({
          color: 0x2a1a08, emissive: 0xffa63e, emissiveIntensity: 2.4, roughness: 0.5,
        }),
      );
      core.position.y = 0.15;
      core.scale.y = 1.5;
      group.add(core);
    }
    // 光晕 sprite（径向渐变）
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, hosp ? 'rgba(255,70,50,0.85)' : 'rgba(255,180,90,0.85)');
    grad.addColorStop(0.4, hosp ? 'rgba(255,40,30,0.32)' : 'rgba(255,150,60,0.3)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(0.85, 0.85, 1);
    glow.position.y = hosp ? 0.12 : 0.18;
    group.add(glow);
    const light = new THREE.PointLight(hosp ? 0xff3524 : 0xffa63e, 2.2, 4.5, 1.8);
    light.position.y = 0.3;
    group.add(light);
    return { group, core, glow, light, phase: Math.random() * 10 };
  }

  private syncBeacons() {
    for (const [id, b] of this.beacons) {
      if (!this.downed.has(id)) {
        this.disposeObject(b.group); // 含 Sprite 纹理，旧版漏释放
        this.beacons.delete(id);
      }
    }
    for (const d of this.downed.values()) {
      let b = this.beacons.get(d.id);
      if (!b) {
        b = this.buildBeacon();
        this.beacons.set(d.id, b);
        this.scene.add(b.group);
      }
      b.group.position.copy(d.pos);
    }
  }

  private updateBeacons(t: number) {
    for (const b of this.beacons.values()) {
      // 克制闪烁：双频叠加偶发压降，不频闪
      const n = Math.sin(t * 6.3 + b.phase) * 0.5 + Math.sin(t * 15.7 + b.phase * 2) * 0.3;
      const level = Math.sin(t * 1.9 + b.phase * 3) > 0.92 ? 0.25 : 0.72 + n * 0.28;
      const mat = b.core.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 2.3 * level;
      (b.glow.material as THREE.SpriteMaterial).opacity = 0.55 * level;
      const s = 0.8 + level * 0.22;
      b.glow.scale.set(s, s, 1);
      b.light.intensity = 2.4 * level;
    }
  }


  /** 探险者造型：彩色外套身体+头+背包+手电光锥（假光效）+头顶昵称牌 */
  private buildRemotePlayer(info: NetPlayerInfo): RemotePlayer {
    const color = PLAYER_COLORS[info.color] ?? 0x888888;
    const coat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.95 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9a183, roughness: 0.8 });
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.52, 4, 10), coat);
    torso.position.y = 1.02;
    torso.castShadow = true;
    body.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skin);
    head.position.y = 1.56;
    head.castShadow = true;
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
      limb.castShadow = true;
      pivot.add(limb);
      body.add(pivot);
      return pivot;
    };
    const armL = mkLimb(-0.3, 1.32, 0.44, 0.07, coat);
    const armR = mkLimb(0.3, 1.32, 0.44, 0.07, coat);
    armR.rotation.x = -1.15; // 右手举手电向前
    const legL = mkLimb(-0.12, 0.72, 0.52, 0.085, dark);
    const legR = mkLimb(0.12, 0.72, 0.52, 0.085, dark);

    // 手电筒小圆柱 + 半透明光锥（不加真实光源，控性能）
    const torch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.04, 0.16, 8),
      new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5, metalness: 0.6 }),
    );
    torch.rotation.x = Math.PI / 2;
    torch.position.set(0.3, 1.32, 0.52);
    body.add(torch);
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(1.15, 5.2, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffe2b0, transparent: true, opacity: 0.07,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    cone.rotation.x = -Math.PI / 2 - 0.06;
    cone.position.set(0.3, 1.3, 3.05);
    body.add(cone);

    // 头顶昵称牌
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(info.name.slice(0, 10), 128, 32);
    const tex = new THREE.CanvasTexture(canvas);
    const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false,
    }));
    nameSprite.scale.set(1.15, 0.29, 1);
    nameSprite.position.y = 2.02;
    group.add(nameSprite);

    group.visible = false; // 收到首个状态包再显示
    return {
      info, group, body, armL, armR, legL, legR, cone, nameSprite,
      pos: new THREE.Vector3(), target: new THREE.Vector3(),
      yaw: 0, targetYaw: 0, hidden: false, flash: true, sprint: false, noiseTier: 0, landNoise: false, landNoiseBig: false,
      crouch: false, crouchBlend: 0, downed: false, reviveHold: false,
      moving: false, animPhase: Math.random() * 6, hasState: false,
    };
  }

  private updateRemoteVisuals(dt: number) {
    const spectated = this.selfDowned ? this.spectateTarget() : null;
    for (const r of this.remotes.values()) {
      if (!r.hasState || this.phase === 'menu') { r.group.visible = false; continue; }
      r.group.visible = !r.hidden && r !== spectated; // 躲柜不可见；观战对象第一人称隐藏自身
      const k = Math.min(1, dt * 10);
      const prevX = r.pos.x, prevZ = r.pos.z;
      r.pos.lerp(r.target, k);
      if (!r.hidden) this.resolveCircle(r.pos, 0.34); // 插值切角不钻墙/家具
      r.yaw = angleLerp(r.yaw, r.targetYaw, k);
      const speed = dt > 0 ? Math.hypot(r.pos.x - prevX, r.pos.z - prevZ) / dt : 0;
      r.group.position.copy(r.pos);
      // 模型正面 +z，玩家 yaw 朝向 (-sin,-cos)，故 rotation.y = yaw + PI
      r.group.rotation.y = r.yaw + Math.PI;
      // 倒地姿态：整个人躺倒在地、手电熄灭、昵称牌压低
      if (r.downed) {
        r.body.rotation.x = lerp(r.body.rotation.x, 1.38, Math.min(1, dt * 6));
        r.body.position.y = lerp(r.body.position.y, 0.16, Math.min(1, dt * 6));
        r.body.scale.y = 1;
        r.nameSprite.position.y = 0.75;
        r.cone.visible = false;
        continue;
      }
      r.body.rotation.x = lerp(r.body.rotation.x, 0, Math.min(1, dt * 8));
      // 蹲下姿态：身体压低（纵向压缩+前倾）、双腿弯曲、昵称牌随之降低
      r.crouchBlend = lerp(r.crouchBlend, r.crouch && !r.hidden ? 1 : 0, Math.min(1, dt * 8));
      const cb = r.crouchBlend;
      r.body.scale.y = 1 - 0.3 * cb;
      r.body.rotation.x = lerp(r.body.rotation.x, 0.34 * cb, Math.min(1, dt * 8));
      r.nameSprite.position.y = 2.02 - 0.55 * cb;
      if (speed > 0.25 || r.moving) {
        r.animPhase += dt * (r.sprint ? 11 : r.crouch ? 6 : 8);
        const swing = Math.sin(r.animPhase) * (r.crouch ? 0.35 : 0.55);
        r.legL.rotation.x = swing - 0.85 * cb;
        r.legR.rotation.x = -swing - 0.85 * cb;
        r.armL.rotation.x = -swing * 0.8 - 0.3 * cb;
        r.body.position.y = Math.abs(Math.cos(r.animPhase)) * 0.05 * (1 - cb * 0.6);
      } else {
        r.legL.rotation.x = lerp(r.legL.rotation.x, -0.85 * cb, 0.18);
        r.legR.rotation.x = lerp(r.legR.rotation.x, -0.85 * cb, 0.18);
        r.armL.rotation.x = lerp(r.armL.rotation.x, -0.3 * cb, 0.18);
        r.body.position.y = Math.sin(this.elapsed * 1.8 + r.animPhase) * 0.012;
      }
      r.armR.rotation.x = -1.15; // 持手电姿态保持（光锥随身体压低）
      r.cone.visible = r.flash;
    }
  }

  /** 联机全队胜利（收到房主广播 / 房主本地触发后由 App 广播） */
  forceWin() {
    if (this.phase !== 'playing') return;
    this.audio.doorCreak();
    this.audio.winCine();
    this.winCineT = 0;
    this.winFrom.copy(this.player);
    this.winFromYaw = this.yaw;
    this.castle.doorChains.visible = true;
    this.setPhase('wincine');
  }

  /** 通关动画跳过（点击/Esc/空格，各自本地跳过不影响队友） */
  skipWinCine() {
    if (this.phase !== 'wincine') return;
    this.finishWinCine();
  }

  private finishWinCine() {
    this.winCineT = -1;
    this.castle.doorChains.visible = false;
    this.endTimer = 0.9;
    this.setPhase('win');
    this.audio.suspend();
  }

  /**
   * 通关动画（约 5.2s）：铁闸/锁链升起 -> 镜头缓推穿过出口 ->
   * 回望建筑，女鬼在门口停住消散，晨光微亮（古堡闪电一闪）-> 结算卡。
   */
  private updateWinCine(dt: number) {
    if (this.winCineT < 0) return;
    this.winCineT += dt;
    const t = this.winCineT;
    const door = this.mapId === 'school' && this.castle.puzzle
      ? this.castle.puzzle.gatePos : this.castle.doorPos;
    const smooth = (a: number, b: number) => {
      const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
      return u * u * (3 - 2 * u);
    };
    // 铁闸升起
    this.castle.doorChains.position.y = smooth(0, 1.1) * 2.6;
    // 镜头路径：当前位置 -> 出口 -> 出口外 7.5m（南向）
    const push = smooth(0.35, 2.7);
    const midX = door.x, midZ = door.z;
    const endX = door.x, endZ = door.z + 7.5;
    const seg = push < 0.5 ? push * 2 : (push - 0.5) * 2;
    if (push < 0.5) {
      this.player.x = this.winFrom.x + (midX - this.winFrom.x) * seg;
      this.player.z = this.winFrom.z + (midZ - this.winFrom.z) * seg;
    } else {
      this.player.x = midX + (endX - midX) * seg;
      this.player.z = midZ + (endZ - midZ) * seg;
    }
    this.player.y = 0;
    // 朝向：先朝出口（南，yaw=PI），穿过后回望建筑（北，yaw=0）
    const toExit = smooth(0.2, 1.0);
    let yaw = this.winFromYaw + (Math.PI - this.winFromYaw) * toExit;
    const lookBack = smooth(2.8, 3.9);
    yaw = yaw + (Math.PI * 2 - yaw) * lookBack;
    this.yaw = yaw;
    this.pitch = 0.06 * smooth(3.4, 4.4); // 微微仰望建筑
    // 女鬼在门口停住消散
    const g = this.ghosts[0];
    if (g) {
      g.pos.set(door.x, 0, door.z - 1.6);
      g.yaw = 0;
      g.state = 'patrol';
      g.speedNow = 0;
      const fade = 1 - smooth(3.3, 4.7);
      g.rig.setGhostOpacity(Math.max(0, fade) * 0.92);
      g.rig.group.visible = fade > 0.01;
    }
    // 晨光微亮
    this.renderer.toneMappingExposure = this.baseExposure + smooth(3.2, 5.0) * 0.34;
    this.hemi.intensity = this.theme.hemiIntensity + smooth(3.2, 5.0) * 0.22;
    if (this.mapId === 'castle' && t > 3.55 && t < 3.75) this.lightningLevel = 0.85;
    if (t >= 5.2) this.finishWinCine();
  }

  /** 被抓突脸：画面猛地调暗+手电熄灭，整张惨白脸扑满屏幕停留 1.3 秒，
   *  再切 Game Over。caughtSelf=false（队友被抓）只调暗+冲击音后切结算。 */
  forceGameOver(caughtSelf: boolean) {
    if (this.phase !== 'playing') return;
    this.audio.jumpscare();
    this.jumpscareT = 0;
    this.jumpscareGhost = null;
    if (caughtSelf) {
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const g = this.nearestGhost();
      this.jumpscareGhost = g;
      g.pos.set(this.player.x + fx * 0.95, this.player.y - 0.45, this.player.z + fz * 0.95); // 降到惨白脸对齐眼高
      g.yaw = Math.atan2(fx, fz);
      g.state = 'chase';
      // 发缝大开：整张惨白脸+黑眼窝+无瞳白眼+撕裂嘴张开，头歪到夸张角度
      g.rig.faceFull.visible = true;
      g.rig.facePeek.visible = false;
      g.rig.setGhostOpacity(1);
      g.headTilt = g.headTiltTarget = 0.38;
      g.crawlBlend = 0;
      this.danger = 1; // 镜头抖动拉满
      if (g.netTarget) { g.netTarget.pos.copy(g.pos); g.netTarget.yaw = g.yaw; }
    }
    this.setPhase('jumpscare');
  }

  /** 突脸每帧：脸从 0.9m 扑到 0.42m 占满屏幕、抽动停留，1.3 秒后切 Game Over */
  private updateJumpscare(dt: number) {
    this.jumpscareT += dt;
    const g = this.jumpscareGhost;
    if (g) {
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const lunge = Math.min(1, this.jumpscareT / 0.22);
      const ease = 1 - Math.pow(1 - lunge, 3);
      const dist = 0.95 - ease * 0.1; // 0.95m → 0.85m 贴脸（整脸入画）
      const twitch = Math.sin(this.jumpscareT * 37) > 0.86 ? 0.035 : 0; // 抽帧式横跳
      const sway = Math.sin(this.jumpscareT * 9) * 0.02;
      g.pos.set(
        this.player.x + fx * dist + rx * (sway + twitch),
        this.player.y - 0.45 + Math.sin(this.jumpscareT * 13) * 0.015,
        this.player.z + fz * dist + rz * (sway + twitch),
      );
      g.yaw = Math.atan2(fx, fz);
      g.headTilt = g.headTiltTarget = 0.38 + Math.sin(this.jumpscareT * 7) * 0.12;
      g.rig.faceFull.visible = true;
      g.rig.setGhostOpacity(1);
    }
    if (this.jumpscareT >= 1.3) {
      this.endTimer = 0.75;
      this.setPhase('gameover');
    }
  }

  /** 调试/测试用状态快照 */
  getDebugState() {
    return {
      phase: this.phase,
      winCineT: this.winCineT,
      role: this.netRole,
      mapId: this.mapId,
      scanned: { ...scannedStats, group: !!this.scannedGroup, placements: this.castle.scannedPlacements?.length ?? 0 },
      keys: this.keysCollected,
      notes: this.notesFound,
      player: [this.player.x, this.player.y, this.player.z],
      monster: (() => { const g = this.nearestGhost(); return [g.pos.x, g.pos.y, g.pos.z]; })(),
      monsterState: this.worstGhostState(),
      monsterAlert: Math.max(...this.ghosts.map((g) => g.alert)),
      ghosts: (this.ghostActive() ? this.ghosts : []).map((g) => ({
        pos: [g.pos.x, g.pos.y, g.pos.z], yaw: g.yaw, state: g.state, alert: g.alert,
        homeFloor: g.homeFloor, spawnRoom: g.spawnRoom,
      })),
      ghostSpawnSeed: this.ghostSpawnSeed,
      difficulty: this.difficulty,
      ghostCount: this.ghosts.length,
      exitGuide: this.exitGuideState(),
      switchProgress: this.switchProgress,
      switchUnlocked: this.switchUnlocked,
      alarm: this.alarmT > 0,
      escapedExit: this.escapedExit,
      escapedList: [...this.escapedMap.entries()].map(([id, exit]) => ({
        name: id === this.selfId ? '你' : (this.playerInfos.find((p) => p.id === id)?.name ?? '队友'),
        exit,
      })),
      keySpotsPerFloor: [0, 1, 2].map(
        (f) => this.castle.keySpots.filter((sp) => sp.floor === f).length,
      ),
      keyLayout: this.castle.keys.map((k) => k.room),
      puzzle: { ...this.puzzle },
      puzzleCodes: { ...this.codes },
      lockedDoors: this.castle.roomDoors.filter((d) => this.doorLocked(d.id)).map((d) => d.id),
      roomDoors: this.castle.roomDoors.map((d) => ({
        id: d.id, floor: d.floor, x: d.x, z: d.z,
        open: this.roomDoorState.get(d.id)?.open ?? false,
        anim: this.roomDoorState.get(d.id)?.anim ?? d.initialAnim,
      })),
      ghostSpawnCandidates: [0, 1, 2].map(
        (f) => this.castle.ghostSpawns.filter((c) => c.floor === f).length,
      ),
      noiseTier: this.noiseTier,
      noisePulse: this.noisePulse,
      crouched: this.crouched,
      crouchBlend: this.crouchBlend,
      eyeY: this.camera.position.y,
      scream: this.audio.getScreamState(),
      exposure: this.renderer.toneMappingExposure,
      jumpscareT: this.jumpscareT,
      landStun: this.landStun,
      landNoiseBig: this.landNoiseBig,
      hidden: !!this.hiddenIn,
      prompt: this.prompt,
      keyItems: this.castle.keys.map((k) => ({
        id: k.id, taken: k.taken, floor: k.floor, room: k.room, inWardrobe: k.inWardrobe ?? -1,
        pos: [k.pos.x, k.pos.y, k.pos.z],
      })),
      wardrobes: this.castle.wardrobes.map((w) => ({
        id: w.id, floor: w.floor, front: [w.front.x, w.front.y, w.front.z],
        open: this.wardrobeState.get(w.id)?.open ?? false,
        anim: this.wardrobeState.get(w.id)?.anim ?? 0,
      })),
      standables: this.castle.standables.length,
      colliders: this.castle.colliders.length,
      lamps: this.castle.candles.length,
      renderer: {
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        programs: this.renderer.info.programs?.length ?? 0,
        qualityStage: this.qualityStage,
      },
      downed: [...this.downed.values()].map((d) => ({
        id: d.id, name: d.name, pos: [d.pos.x, d.pos.y, d.pos.z],
        progress: d.progress, rescuerId: d.rescuerId,
      })),
      invuln: Object.fromEntries(this.invuln),
      selfDowned: this.selfDowned,
      reviveProgress: this.reviveSession?.progress ?? 0,
      beacons: this.beacons.size,
      remotes: [...this.remotes.values()].map((r) => ({
        id: r.info.id, name: r.info.name, hasState: r.hasState,
        pos: [r.pos.x, r.pos.y, r.pos.z], visible: r.group.visible,
        crouch: r.crouch, crouchBlend: r.crouchBlend,
      })),
    };
  }

  /** 小地图快照：玩家/房间/钥匙/躲藏柜/正门/队友/最近女鬼距离 */
  /** 楼层滞后：越过半层±0.35m才换层，楼梯上标签不乱跳 */
  private playerFloorIdx(): number {
    const raw = this.player.y / this.floorH;
    while (this.stableFloor < this.floorCount - 1 && raw > this.stableFloor + 0.5 + 0.09) this.stableFloor++;
    while (this.stableFloor > 0 && raw < this.stableFloor - 0.5 - 0.09) this.stableFloor--;
    this.currentFloorIdx = clamp(this.stableFloor, 0, this.floorCount - 1);
    return this.currentFloorIdx;
  }
  getMinimapData(): MinimapData {
    const floorOf = (y: number) => clamp(Math.round(y / this.floorH), 0, this.floorCount - 1);
    return {
      mapId: this.mapId,
      player: { x: this.player.x, z: this.player.z, yaw: this.yaw, floor: this.currentFloorIdx },
      rooms: this.castle.rooms,
      keys: this.castle.keys.map((k) => ({ x: k.pos.x, z: k.pos.z, floor: k.floor, taken: k.taken })), // 仅设置里输密码开启「地图显示钥匙」时才绘制
      wardrobes: this.castle.wardrobes.map((w) => ({ x: w.pos.x, z: w.pos.z, floor: w.floor })),
      door: this.mapId === 'school' && this.castle.puzzle
        ? { x: this.castle.puzzle.gatePos.x, z: this.castle.puzzle.gatePos.z }
        : { x: this.castle.doorPos.x, z: this.castle.doorPos.z },
      ghostDist: this.ghosts.length ? this.monsterDist() : 999,
      ghosts: this.ghosts.map((g) => ({
        x: g.pos.x, z: g.pos.z, yaw: g.yaw, floor: floorOf(g.pos.y), state: g.state,
      })),
      mates: [...this.remotes.values()]
        .filter((r) => r.hasState)
        .map((r) => {
          const d = this.downed.get(r.info.id);
          return {
            name: r.info.name, color: r.info.color,
            x: d ? d.pos.x : r.pos.x, z: d ? d.pos.z : r.pos.z,
            floor: floorOf(d ? d.pos.y : r.pos.y),
            downed: !!d, yaw: r.yaw, hidden: r.hidden && !d,
            reviveProgress: d?.progress ?? 0,
          };
        }),
    };
  }

  pause() {
    if (this.phase !== 'playing') return;
    this.setPhase('paused');
    this.audio.suspend();
  }

  resume() {
    if (this.phase !== 'paused') return;
    this.audio.resume();
    this.setPhase('playing');
  }

  setMoveInput(x: number, y: number) {
    this.joyInput.x = clamp(x, -1, 1);
    this.joyInput.y = clamp(y, -1, 1);
  }

  private lookSensitivity = 1;
  setLookSensitivity(v: number) { this.lookSensitivity = Math.max(0.5, Math.min(2, v)); }
  get lookSens() { return this.lookSensitivity; }

  addLook(dx: number, dy: number) {
    if (this.phase !== 'playing') return;
    if (this.selfDowned) {
      // 观战视角可环视（队友视角带偏移 / 死亡点自由看）
      this.spectateYaw -= dx * 0.0026 * this.lookSensitivity;
      this.spectatePitch = clamp(this.spectatePitch - dy * 0.0026 * this.lookSensitivity, -1.1, 1.1);
      return;
    }
    this.yaw -= dx * 0.0026 * this.lookSensitivity;
    this.pitch = clamp(this.pitch - dy * 0.0026 * this.lookSensitivity, -1.35, 1.35);
    if (this.hiddenIn) {
      // 躲藏时只能贴着门缝小范围转动
      let d = (this.yaw - this.hideBaseYaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      this.yaw = this.hideBaseYaw + clamp(d, -0.5, 0.5);
      this.pitch = clamp(this.pitch, -0.4, 0.4);
    }
  }

  /** 手电常亮：无限电量、无闪断、不可关闭（躲藏/倒地/突脸也不熄） */
  private flashOn(): boolean { return true; }

  /** 跳跃：初速 6.15、重力 -18，跳高约 1.05m（能上 1.0m 箱盖/柜台/病床）；空中/躲藏/阅读时不可跳。蹲着按跳跃自动站起再跳 */
  jump() {
    if (this.phase !== 'playing' || this.hiddenIn || !this.grounded || this.readingNote || this.selfDowned) return;
    if (this.crouched) { this.crouched = false; this.pushHud(); }
    this.vy = 6.15;
    this.grounded = false;
    this.jumpGroundY = this.player.y;
  }

  /**
   * 蹲下切换（手机按钮 / 电脑默认 Z 键）：眼高降到约 0.95m、移速变慢、
   * 脚步声大幅减小（女鬼听觉半径约 2.5m）、低家具能挡住女鬼视线。
   * 躲藏/阅读时不可蹲；奔跑或跳跃自动站起（见 movePlayer / jump）。
   */
  toggleCrouch() {
    // 空中不可蹲/站（姿态切换会让身体瞬间穿进家具/天花板）；低处站起需头顶净空
    if (this.phase !== 'playing' || this.hiddenIn || this.readingNote || this.selfDowned || !this.grounded) return;
    if (this.crouched && this.ceilingFeetLimit(this.player.x, this.player.z, this.player.y) < this.player.y - 0.02) return;
    this.crouched = !this.crouched;
    this.pushHud();
  }

  get isCrouched(): boolean { return this.crouched; }

  /** 柜门是否打开（动画过半视为已开，可见柜内钥匙） */
  wardrobeOpen(id: number): boolean {
    const st = this.wardrobeState.get(id);
    return !!st && st.open && st.anim > 0.45;
  }
  /** 应用柜门开关（本地/联机同步共用；动画在 loop 里推进） */
  applyWardrobeState(id: number, open: boolean) {
    const st = this.wardrobeState.get(id) ?? { open: false, anim: 0 };
    st.open = open;
    this.wardrobeState.set(id, st);
    this.audio.wardrobe(open);
    this.pushHud();
  }
  /** 本地开关柜门：联机时通知 App 同步全队 */
  toggleWardrobeDoor(id: number) {
    const open = !(this.wardrobeState.get(id)?.open ?? false);
    this.applyWardrobeState(id, open);
    if (this.netRole !== 'solo') this.cb.onNetWardrobe?.(id, open);
    const keyIn = this.castle.keys.find((k) => k.inWardrobe === id && !k.taken);
    if (open && keyIn) this.showMessage(`柜子深处有什么在反光……是${this.theme.itemName}！`);
  }
  private updateWardrobeAnim(dt: number) {
    for (const w of this.castle.wardrobes) {
      const st = this.wardrobeState.get(w.id);
      if (!st) continue;
      const target = st.open ? 1 : 0;
      if (st.anim !== target) {
        st.anim = clamp(st.anim + Math.sign(target - st.anim) * dt * 2.4, 0, 1);
      }
      const e = st.anim * st.anim * (3 - 2 * st.anim); // smoothstep
      w.doorL.rotation.y = -e * 1.85;
      w.doorR.rotation.y = e * 1.85;
    }
  }

  /** 房间门是否可通行（动画过三成） */
  roomDoorOpen(id: number): boolean {
    const st = this.roomDoorState.get(id);
    return !!st && st.anim > 0.3;
  }
  /** 应用房间门开关（本地/联机/女鬼推门共用） */
  applyRoomDoorState(id: number, open: boolean) {
    const door = this.castle.roomDoors[id];
    if (!door) return;
    if (open && this.doorLocked(id)) return; // 锁定门谁都推不开（含女鬼/联机误报）
    const st = this.roomDoorState.get(id) ?? { open: door.initialAnim > 0.3, anim: door.initialAnim };
    if (st.open !== open) {
      const dx = door.x - this.player.x, dz = door.z - this.player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 18) this.audio.woodCreak(clamp(dx / 12, -1, 1)); // 推门吱呀（远处听不见）
    }
    st.open = open;
    this.roomDoorState.set(id, st);
    this.pushHud();
  }
  toggleRoomDoor(id: number) {
    if (this.doorLocked(id)) {
      const pz = this.castle.puzzle;
      if (this.mapId === 'school' && pz) {
        if (pz.doorIdByCode['402'] === id && this.puzzle.chem && !this.puzzle.pry) {
          this.puzzleInteract('pry402'); return;
        }
        if (pz.doorIdByCode['501'] === id && !this.puzzle.principal) {
          this.puzzleInteract('lock501'); return;
        }
      }
      this.audio.lockedDoor();
      this.showMessage(this.doorLockReason(id));
      return;
    }
    const open = !(this.roomDoorState.get(id)?.open ?? false);
    this.applyRoomDoorState(id, open);
    if (this.netRole !== 'solo') this.cb.onNetRoomDoor?.(id, open);
  }
  /** 点一下门开关（Ma 12-27：不要交互开门）：射线打门扇/把手/挂锁，
   *  关着时门框附近也算；距离≤3.4m、同层、隔墙不算。锁门走原规则不绕过。 */
  tapDoor(ndcX: number, ndcY: number): boolean {
    if (this.phase !== 'playing' || this.readingNote || this.selfDowned || this.hiddenIn) return false;
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera).sub(origin).normalize();
    const ray = new THREE.Raycaster(origin, dir, 0, 3.4);
    let bestId = -1; let bestD = Infinity;
    for (const door of this.castle.roomDoors) {
      const dy = door.floor * this.floorH;
      if (Math.abs(dy - this.player.y) > 2.2) continue;
      if (Math.hypot(door.x - this.player.x, door.z - this.player.z) > 3.8) continue;
      const hits = ray.intersectObject(door.pivot, true);
      let d = hits.length ? hits[0].distance : Infinity;
      if (!hits.length && !this.roomDoorOpen(door.id)) {
        // 关着的门：门框/把手附近容错——射线与门洞平面交点在框内即算
        const n = new THREE.Vector3(door.nx, 0, door.nz);
        const denom = dir.dot(n);
        if (Math.abs(denom) > 0.15) {
          const t = (new THREE.Vector3(door.x, dy, door.z).sub(origin)).dot(n) / denom;
          if (t > 0 && t < 3.4) {
            const hit = origin.clone().addScaledVector(dir, t);
            const tx = -door.nz, tz = door.nx;
            const along = (hit.x - door.x) * tx + (hit.z - door.z) * tz;
            if (Math.abs(along) < door.width / 2 + 0.32 && hit.y > dy - 0.1 && hit.y < dy + (door.leafH ?? 2.2) + 0.35) d = t;
          }
        }
      }
      if (d < bestD) { bestD = d; bestId = door.id; }
    }
    if (bestId < 0) return false;
    const door = this.castle.roomDoors[bestId];
    // 隔墙点门不算（门洞本身忽略，其余墙体挡）
    if (!hasLineOfSight(this.castle.colliders, this.player.x, this.player.y, this.player.z,
      door.x, door.floor * this.floorH, door.z, { ignoreRoomDoors: true })) return false;
    this.toggleRoomDoor(bestId);
    return true;
  }
  private updateRoomDoorAnim(dt: number) {
    for (const door of this.castle.roomDoors) {
      const st = this.roomDoorState.get(door.id);
      if (!st) continue;
      const target = st.open ? 1 : 0;
      if (st.anim !== target) {
        st.anim = clamp(st.anim + Math.sign(target - st.anim) * dt * 1.9, 0, 1);
        syncRoomDoorCollider(door, st.anim);
        const e = st.anim * st.anim * (3 - 2 * st.anim);
        door.pivot.rotation.y = (door.pivot.userData.baseRy as number) + door.swing * e * DOOR_OPEN_ANGLE;
      } // 已停稳的门不每帧写 rotation（65扇×长时=矩阵更新浪费）
    }
    // 女鬼推门：巡逻/追击贴近关着的门自动推开（不卡门）；客人端由房主同步
    if (this.netRole !== 'guest' && this.phase === 'playing') {
      for (const g of this.ghosts) {
        for (const door of this.castle.roomDoors) {
          const st = this.roomDoorState.get(door.id);
          if (!st || st.open || this.doorLocked(door.id)) continue;
          if (Math.abs(g.pos.y - door.floor * this.floorH) > 1.6) continue;
          const gdx = g.pos.x - door.x, gdz = g.pos.z - door.z;
          if (gdx * gdx + gdz * gdz < 3.0625) {
            this.applyRoomDoorState(door.id, true);
            if (this.netRole === 'host') this.cb.onNetRoomDoor?.(door.id, true);
          }
        }
      }
    }
  }

  interact() {
    if (this.phase !== 'playing' || this.selfDowned) return;
    if (this.readingNote) {
      // 阅读中按 E / 点「收起」= 关闭纸条，恢复推进
      this.readingNote = null;
      this.pushHud();
      return;
    }
    if (this.hiddenIn) return; // 离开衣柜点一下屏幕（tapWardrobe）
    const target = this.currentInteractable(false);
    // 柜门开关：交互键开/关柜搜索；点按柜体才是躲藏，两者不冲突。
    // 柜内钥匙已露出时交互优先拾取（target=key），其余情况近柜先开关柜。
    const ward = this.currentInteractable(true);
    if (ward && ward.kind === 'wardrobe' && (!target || target.kind === 'door' || ward.d <= target.d + 0.25)) {
      if (this.castle.wardrobes[ward.id]?.kind === 'bed') { this.toggleHide(); return; }
      const wardOpen = this.wardrobeState.get(ward.id)?.open;
      const keyInWard = this.castle.keys.find((k) => k.inWardrobe === ward.id && !k.taken);
      if (wardOpen && keyInWard && this.wardrobeOpen(ward.id)) {
        // 提示承诺「拾取柜内钥匙」就必须真能拾（不被旁边门/纸条抢交互）
        if (this.netRole === 'solo') this.applyPickup('key', keyInWard.id, true);
        else this.cb.onNetPickup?.('key', keyInWard.id);
        return;
      }
      this.toggleWardrobeDoor(ward.id); // 柜关着先开柜（钥匙在柜内不能隔门拾取）
      return;
    }
    if (!target) return;
    if (target.kind === 'puzzle') {
      if (this.mapId === 'school') {
        const pt = this.castle.puzzle?.points[target.id];
        if (pt) this.puzzleInteract(pt.id);
      } else {
        const pt = this.questPoints()[target.id];
        if (pt) this.questInteract(pt.id);
      }
      return;
    }
    if (target.kind === 'switch') {
      if (this.switchUnlocked) this.showMessage('侧门已经解锁了——看方向指示去最近的侧门');
      else if (this.keysCollected < 7) this.showMessage(`合闸需要至少 7 ${this.theme.itemUnit}${this.theme.itemName}（现在 ${this.keysCollected}）`);
      else this.showMessage('长按交互键合闸读条（松手保留进度，可续传）');
      return;
    }
    if (target.kind === 'sideexit') {
      if (this.mapId === 'school') { this.puzzleInteract('sideDoor'); return; }
      if (!this.switchUnlocked) {
        this.audio.lockedDoor();
        this.showMessage(this.keysCollected >= 7
          ? '侧门被电锁锁死——先去合闸点长按合闸解锁'
          : `侧门锁死（集齐 7 ${this.theme.itemUnit}${this.theme.itemName}后合闸才能开）`);
        return;
      }
      if (this.netRole === 'solo') this.escapeVia(target.id);
      else this.cb.onNetSideExit?.(target.id);
      return;
    }
    if (target.kind === 'door') {
      if (this.mapId === 'school') {
        this.audio.lockedDoor();
        this.showMessage('南校门被焊死了，推不开——线索里说只能走侧门去操场');
        return;
      }
      if (this.netRole === 'solo') this.tryDoor();
      else this.cb.onNetDoor?.(); // 房主判定集齐与否并广播胜利/锁门提示
      return;
    }
    if (target.kind === 'wardrobe') return; // includeWardrobe=false 时不会出现，类型收窄
    if (this.netRole === 'solo') {
      this.applyPickup(target.kind, target.id, true);
    } else {
      // 联机：不直接拾取，交房主判定（防两人同时抢同一把钥匙重复计数）
      this.cb.onNetPickup?.(target.kind, target.id);
    }
  }

  /** 正门交互判定（单人/房主本地执行；联机胜利由 App 广播 forceWin） */
  tryDoor(): boolean {
    if (this.keysCollected < CASTLE.totalKeys) {
      this.audio.lockedDoor();
      const th = this.theme;
      this.showMessage(this.mapId === 'hospital'
        ? '急诊大门被铁栅栏锁死——撤离路线在后院：恢复电力、启动疏散程序后冲救护车铁门'
        : this.mapId === 'school'
          ? '校门铁闸被焊死了——只能走侧门去操场中央铁门'
          : '正门被封印锁死——净化四件真遗物解除封印，再冲外庭中央铁门');
      return false;
    }
    if (this.netRole === 'solo') {
      this.escapedExit = this.mainExitName();
      this.forceWin();
    } else {
      this.recordEscape(this.selfId, this.mainExitName());
    }
    return true;
  }

  sideExitName(id: number): string | null {
    return (this.castle.sideExits ?? []).find((e) => e.id === id)?.name ?? null;
  }

  mainExitName(): string {
    return this.mapId === 'hospital' ? '急诊正门' : this.mapId === 'school' ? '中庭南校门' : '南正门吊桥';
  }

  /** 单人侧门逃生 */
  escapeVia(id: number) {
    const se = (this.castle.sideExits ?? []).find((e) => e.id === id);
    if (!se || !this.switchUnlocked || this.phase !== 'playing') return;
    this.escapedExit = se.name;
    this.audio.doorCreak();
    this.forceWin();
  }

  /** 联机记录某人逃出（房主权威）：先逃者观战等待，全逃/全倒地结算 */
  recordEscape(who: string, exitName: string) {
    if (this.escapedMap.has(who)) return;
    this.escapedMap.set(who, exitName);
    if (who === this.selfId) {
      this.selfEscaped = true;
      this.escapedExit = exitName;
      this.showMessage(`你从${exitName}逃出去了——观战等待队友`);
    } else {
      const p = this.playerInfos.find((x) => x.id === who);
      this.showMessage(`${p?.name ?? '队友'} 从${exitName}逃出去了！`);
    }
    if (this.netRole === 'host') this.cb.onEscaped?.(who, exitName);
    this.checkTeamEnd();
    this.pushHud();
  }

  /** 客人收到房主广播的逃出事件 */
  applyEscaped(who: string, exitName: string) {
    if (this.escapedMap.has(who)) return;
    this.escapedMap.set(who, exitName);
    if (who === this.selfId) {
      this.selfEscaped = true;
      this.escapedExit = exitName;
      this.showMessage(`你从${exitName}逃出去了——观战等待队友`);
    }
    this.checkTeamEnd();
    this.pushHud();
  }

  private checkTeamEnd() {
    if (this.netRole === 'solo' || this.phase !== 'playing') return;
    const total = Math.max(1, this.playerInfos.length);
    const escaped = this.escapedMap.size;
    const downedAlive = [...this.downed.keys()].filter((id) => !this.escapedMap.has(id)).length;
    if (escaped >= total) {
      this.forceWin();
    } else if (escaped > 0 && escaped + downedAlive >= total) {
      // 有人逃出、其余全倒地：按逃生结算（结算卡列每人出口/倒地）
      this.forceWin();
    }
  }

  /** 合闸完成（房主/单人本地；客人靠广播 applySwitchUnlocked） */
  private completeSwitch(at: THREE.Vector3) {
    if (this.switchUnlocked) return;
    this.switchUnlocked = true;
    this.switchProgress = 1;
    this.alarmT = 30;
    this.alarmAt.copy(at);
    this.audio.alarm(this.mapId);
    this.showMessage(this.mapId === 'hospital'
      ? '备用电源启动！侧门解锁——广播警报响了，她被引过来了，快跑！'
      : this.mapId === 'school'
        ? '合闸成功！东西翼消防暗门解锁——警铃大作，她被引过来了，快跑！'
        : '机关转动！东西庭院水门解锁——钟声大作，她被引过来了，快跑！');
    for (const se of this.castle.sideExits ?? []) {
      se.lampMat.emissive.setHex(0x2aff5e);
    }
    for (const sp of this.castle.switchPoints ?? []) {
      sp.lampMat.emissive.setHex(0x2aff5e);
      sp.lampMat.emissiveIntensity = 1.4;
    }
    // 警报引怪：全部女鬼朝合闸点警觉（追击中的不打断）
    if (this.netRole !== 'guest') {
      for (const g of this.ghosts) {
        if (g.state === 'chase') continue;
        g.alert = Math.max(g.alert, 0.8);
        g.lastKnown.copy(at);
        g.searching = false;
        if (g.state === 'patrol') this.setMonsterState(g, 'alert');
        this.pathTo(g, at);
      }
    }
    if (this.netRole === 'host') this.cb.onSwitchUnlocked?.();
    this.pushHud();
  }

  /** 客人应用合闸解锁广播 */
  applySwitchUnlocked(progress = 1) {
    this.switchProgress = Math.max(this.switchProgress, progress);
    if (progress >= 1 && !this.switchUnlocked) {
      const at = (this.castle.switchPoints ?? [])[0]?.pos ?? this.player;
      this.completeSwitch(at.clone());
    }
    this.pushHud();
  }

  getSwitchSync(): { p: number; u: boolean } {
    return { p: +this.switchProgress.toFixed(3), u: this.switchUnlocked };
  }

  /** 合闸读条推进（单人/房主权威）：长按 6 秒，松手/离开/倒地中断但进度保留续传 */
  private updateSwitch(dt: number) {
    // 警报灯频闪 + 警报声轮播
    if (this.alarmT > 0) {
      const prev = this.alarmT;
      this.alarmT = Math.max(0, this.alarmT - dt);
      const flash = (Math.floor(this.elapsed * 2.4) % 2 === 0) ? 2.6 : 0.15;
      for (const mat of this.castle.alarmMats ?? []) mat.emissiveIntensity = flash;
      if (Math.floor(prev / 6) !== Math.floor(this.alarmT / 6) && this.alarmT > 0) {
        this.audio.alarm(this.mapId);
      }
      if (this.alarmT === 0) {
        for (const mat of this.castle.alarmMats ?? []) mat.emissiveIntensity = 0.06;
      }
    }
    if (this.mapId === 'school') return; // 学校无合闸侧门，警报灯闪烁已在上方处理
    if (this.switchUnlocked || this.phase !== 'playing') return;
    if (this.keysCollected < 7) return;
    if (this.netRole === 'guest') return; // 客人进度靠房主 state 同步
    const holders: { pos: THREE.Vector3; hold: boolean }[] = [];
    if (!this.selfDowned && !this.selfEscaped) {
      holders.push({ pos: this.player, hold: this.reviveHoldLocal });
    }
    for (const r of this.remotes.values()) {
      if (r.hasState && !this.downed.has(r.info.id) && !this.escapedMap.has(r.info.id)) {
        holders.push({ pos: r.target, hold: r.reviveHold });
      }
    }
    let at: THREE.Vector3 | null = null;
    for (const sp of this.castle.switchPoints ?? []) {
      for (const h of holders) {
        if (!h.hold) continue;
        const horiz = Math.hypot(sp.pos.x - h.pos.x, sp.pos.z - h.pos.z);
        if (horiz <= 2.3 && Math.abs(sp.pos.y - h.pos.y) < 2.2) at = sp.pos;
      }
    }
    if (!at) return; // 中断：进度保留
    this.switchProgress = Math.min(1, this.switchProgress + dt / 6);
    for (const sp of this.castle.switchPoints ?? []) {
      sp.lampMat.emissiveIntensity = 0.3 + this.switchProgress * 1.6;
    }
    if (this.switchProgress >= 1) this.completeSwitch(at.clone());
    this.pushHud();
  }

  /** HUD 出口指示状态机：<7 无指示；>=7 未合闸指最近合闸点；合闸后指最近侧门；10 把指最近可用出口 */
  private exitGuideState(): HudState['exitGuide'] {
    if (this.phase !== 'playing' || this.selfEscaped) return null;
    if (this.mapId === 'school') return null; // 解谜无任务箭头，只靠线索本
    const guide = (label: string, pos: THREE.Vector3) => {
      const dx = pos.x - this.player.x, dz = pos.z - this.player.z;
      const dist = Math.hypot(dx, dz);
      const targetYaw = Math.atan2(-dx, -dz);
      let angle = targetYaw - this.yaw;
      while (angle > Math.PI) angle -= Math.PI * 2;
      while (angle < -Math.PI) angle += Math.PI * 2;
      return { label, dist: Math.round(dist), angle };
    };
    const nearest = <T extends { name: string; pos: THREE.Vector3 }>(list: T[]): T | null => {
      let best: T | null = null; let bd = Infinity;
      for (const e of list) {
        const d = Math.hypot(e.pos.x - this.player.x, e.pos.z - this.player.z)
          + Math.abs(e.pos.y - this.player.y) * 2;
        if (d < bd) { bd = d; best = e; }
      }
      return best;
    };
    if (this.keysCollected >= CASTLE.totalKeys) {
      const side = this.switchUnlocked ? nearest(this.castle.sideExits ?? []) : null;
      const mainD = Math.hypot(this.castle.doorPos.x - this.player.x, this.castle.doorPos.z - this.player.z);
      if (side) {
        const sideD = Math.hypot(side.pos.x - this.player.x, side.pos.z - this.player.z);
        if (sideD < mainD) return guide(side.name, side.pos);
      }
      return guide(this.mainExitName(), this.castle.doorPos);
    }
    if (this.keysCollected >= 7) {
      if (this.switchUnlocked) {
        const side = nearest(this.castle.sideExits ?? []);
        return side ? guide(side.name, side.pos) : null;
      }
      const sp = nearest(this.castle.switchPoints ?? []);
      return sp ? guide(`合闸点 · ${sp.name}`, sp.pos) : null;
    }
    return null;
  }

  doorLockedFeedback(left: number) {
    this.audio.lockedDoor();
    void left;
    this.showMessage(this.mapId === 'hospital'
      ? '急诊大门被铁栅栏锁死——撤离路线在后院：恢复电力、启动疏散程序后冲救护车铁门'
      : this.mapId === 'school'
        ? '校门铁闸被焊死了——只能走侧门去操场中央铁门'
        : '正门被封印锁死——净化四件真遗物解除封印，再冲外庭中央铁门');
  }

  // ---------------- 古堡仪式 / 医院撤离 quest ----------------
  castleQ = emptyCastleQuest();
  hospQ = emptyHospitalQuest();
  houseQ = emptyHouseQuest();
  private houseEventT = 18;
  private houseCampT = 0; // 女儿卧室久留计时（不可无限挂机）
  private houseFigure: THREE.Group | null = null; // 假人影实体
  private questPropGroups = new Map<string, THREE.Group>();
  private altarFlames: THREE.Mesh[] = [];

  private questPoints(): QuestPoint[] {
    return this.mapId === 'castle' ? CASTLE_POINTS : this.mapId === 'hospital' ? HOSPITAL_POINTS : this.mapId === 'house' ? HOUSE_POINTS : [];
  }

  /** quest 道具模型（祭坛/遗物/医院道具，冷灰锈铁，无暖黄） */
  private buildQuestProps() {
    for (const g of this.questPropGroups.values()) this.disposeObject(g); // 每局重建道具，旧版只移除不释放=重开泄漏
    this.questPropGroups.clear();
    this.altarFlames = [];
    if (this.mapId === 'school') return;
    const stone = new THREE.MeshStandardMaterial({ color: 0x565e64, roughness: 0.95 });
    const rust = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.7, metalness: 0.55 });
    const mk = (id: string, x: number, y: number, z: number, build: (g: THREE.Group) => void) => {
      const g = new THREE.Group(); g.position.set(x, y, z); build(g);
      this.castle.group.add(g); this.questPropGroups.set(id, g);
    };
    if (this.mapId === 'castle') {
      mk('altar', 0, 0, -8, (g) => {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 0.5, 8), stone);
        base.position.y = 0.25; base.castShadow = true; g.add(base);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.45, 8), stone);
        top.position.y = 0.72; top.castShadow = true; g.add(top);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.4;
          const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.55, 8),
            new THREE.MeshBasicMaterial({ color: 0x3a7aff, transparent: true, opacity: 0.85 }));
          flame.position.set(Math.cos(a) * 0.75, 1.2, Math.sin(a) * 0.75);
          flame.visible = false; g.add(flame); this.altarFlames.push(flame);
        }
      });
      mk('stele', 0, 0, -10.5, (g) => {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 0.22), stone);
        slab.position.y = 0.95; slab.rotation.x = -0.08; slab.castShadow = true; g.add(slab);
      });
      mk('lighter', 1.6, 0.95, -8, (g) => {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.05), rust);
        g.add(body);
      });
      // 石棺暗格（大厅两侧躲藏视觉，躲藏走现有衣柜系统旁）
      for (const sx of [-6.5, 6.5]) {
        mk(`coffin${sx}`, sx, 0, -8, (g) => {
          const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.75, 2.4), stone);
          box.position.y = 0.38; box.castShadow = true; g.add(box);
          const lid = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.14, 2.5), stone);
          lid.position.set(0.35, 0.82, 0); lid.rotation.z = 0.1; g.add(lid);
        });
      }
      const layout = relicLayout(this.ghostSpawnSeed);
      for (const l of layout) {
        const spot = RELIC_SPOTS[l.spot];
        const relic = RELICS[l.relic];
        mk(spot.id, spot.x, spot.y, spot.z, (g) => {
          const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.17),
            new THREE.MeshStandardMaterial({ color: relic.color, roughness: 0.45, metalness: 0.6 }));
          body.castShadow = true; g.add(body);
          const glow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0x7ab8ff }));
          glow.position.y = 0.22; g.add(glow);
        });
      }
      mk('castleGate', 0, 0, 24.2, (g) => {
        for (const sx of [-1.7, 1.7]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), stone);
          post.position.set(sx, 1.6, 0); g.add(post);
        }
        for (let i = 0; i < 7; i++) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.9, 6), rust);
          bar.position.set(-1.4 + i * 0.47, 1.45, 0); g.add(bar);
        }
      });
    } else if (this.mapId === 'house') {
      mk('houseNote', 0, 4.85, -4.2, (g) => {
        const paper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.3),
          new THREE.MeshStandardMaterial({ color: 0xcac4b2, roughness: 0.9 }));
        g.add(paper);
      });
      mk('fuseItem', 0.4, 1.65, 0.28, (g) => { // B1 总电箱备用保险丝
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 8), rust);
        body.rotation.z = Math.PI / 2; g.add(body);
        const glow = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0x9fd4e8 }));
        glow.position.y = 0.12; g.add(glow);
      });
      // 假人影实体：黑色剪影（长裙+长发），幻觉 figure 时显形于走廊/玄关
      mk('houseFigure', 0, 4, -5.6, (g) => {
        const dark = new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 1 });
        const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.55, 10), dark);
        skirt.position.y = 0.78; g.add(skirt);
        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.26, 0.62, 8), dark);
        torso.position.y = 1.72; g.add(torso);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 10),
          new THREE.MeshStandardMaterial({ color: 0x9aa0a2, roughness: 0.9 }));
        head.position.y = 2.18; g.add(head);
        const hair = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.95, 0.1), dark);
        hair.position.set(0, 1.85, 0.14); g.add(hair);
        g.visible = false;
        this.houseFigure = g;
      });
    } else {
      const steel = new THREE.MeshStandardMaterial({ color: 0x4c565e, roughness: 0.55, metalness: 0.65 });
      const mkBox = (id: string, x: number, y: number, z: number, w: number, h: number, d: number, mat = steel) =>
        mk(id, x, y, z, (g) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
          m.position.y = h / 2; m.castShadow = true; g.add(m);
        });
      mkBox('guide', 0, 0, 0, 1.6, 1.05, 0.7);
      mkBox('toolbox', 2.5, 0.75, 1.5, 0.55, 0.3, 0.35,
        new THREE.MeshStandardMaterial({ color: 0x6a3a30, roughness: 0.6, metalness: 0.4 }));
      mkBox('battery', -24, 0.45, -11.5, 0.6, 0.45, 0.4);
      mkBox('generator', -19, 0, -11.5, 1.7, 1.25, 0.9);
      mkBox('badge', -13, 0.85, 3.5, 0.22, 0.05, 0.32,
        new THREE.MeshStandardMaterial({ color: 0xd8d4c4, roughness: 0.8 }));
      mkBox('chip', 20, 4.85, -11.5, 0.3, 0.08, 0.22,
        new THREE.MeshStandardMaterial({ color: 0x2a4a3a, roughness: 0.5 }));
      mkBox('console', 0, 4, 0, 1.8, 1.1, 0.8);
      mk('hospGate', 20, 0, 13.6, (g) => {
        for (let i = 0; i < 6; i++) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.42, 0.08), steel);
          slat.position.y = 0.25 + i * 0.45; g.add(slat);
        }
      });
    }
    this.applyQuestVisuals();
  }

  private applyQuestVisuals() {
    if (this.mapId === 'castle') {
      const q = this.castleQ;
      const lighter = this.questPropGroups.get('lighter');
      if (lighter) lighter.visible = !q.lighter;
      for (const spot of RELIC_SPOTS) {
        const g = this.questPropGroups.get(spot.id);
        const idx = RELIC_SPOTS.indexOf(spot);
        if (g) g.visible = !q.taken.includes(idx) && !q.purified.includes(idx);
      }
      this.altarFlames.forEach((fl, i) => { fl.visible = i < q.purified.length; });
      this.allGhosts.forEach((g, i) => {
        g.rig.group.visible = i < this.ghosts.length && this.ghostActive();
      });
    } else if (this.mapId === 'house') {
      const q = this.houseQ;
      const fuse = this.questPropGroups.get('fuseItem');
      if (fuse) fuse.visible = !q.fuse;
      // 窗扇升降（门窗状态同步）
      for (const w of this.castle.houseWindows ?? []) {
        w.sash.position.y = w.baseY + (q.windows.includes(w.id) ? 0.72 : 0);
      }
      // 假人影实体显形位置随事件轮换
      if (this.houseFigure) {
        const spots: [number, number, number][] = [[0, 4, -5.55], [6.8, 8, -0.85], [-2.9, 4, 5.5]];
        const [fx, fy, fz] = spots[q.events % spots.length];
        this.houseFigure.position.set(fx, fy, fz);
        this.houseFigure.visible = q.illusion === 'figure';
      }
      if (this.castle.houseAnomaly) {
        this.castle.houseAnomaly.visible = q.stage >= 2; // 02:00空间异变
        const sc = q.stage >= 4 ? 1.35 : 1; // 04:00血污扩散
        this.castle.houseAnomaly.scale.set(sc, 1, sc);
      }
      this.allGhosts.forEach((g, i) => {
        g.rig.group.visible = i < this.ghosts.length && this.ghostActive();
      });
    } else if (this.mapId === 'hospital') {
      const q = this.hospQ;
      const vis: Record<string, boolean> = {
        toolbox: !q.toolbox, battery: !q.battery, badge: !q.badge, chip: !q.chip,
      };
      for (const [id, v] of Object.entries(vis)) {
        const g = this.questPropGroups.get(id);
        if (g) g.visible = v;
      }
      this.allGhosts.forEach((g, i) => {
        g.rig.group.visible = i < this.ghosts.length && this.ghostActive();
      });
    }
  }

  private questPrompt(id: string): string {
    if (this.mapId === 'castle') {
      const q = this.castleQ;
      if (id === 'stele') return '阅读祭坛石碑（四件真遗物特征）';
      if (id === 'lighter') return q.lighter ? '仪式打火机已拿' : '拾取仪式打火机';
      if (id === 'altar') {
        if (q.purified.length >= 4) return '四件全净化——封印石门已开，冲外庭铁门';
        if (q.carrying < 0) return `石雕祭坛（已净化 ${q.purified.length}/4，先搬一件遗物来）`;
        if (!q.lighter) return '需要仪式打火机点火';
        return '长按交互点火净化（3 秒，她不会停）';
      }
      if (id === 'castleGate') {
        return q.purified.length >= 4
          ? `长按交互推开外庭中央铁门（${Math.round(q.gateProgress * 100)}%）`
          : '外庭中央铁门被封印锁死——先净化四件真遗物';
      }
      const idx = RELIC_SPOTS.findIndex((s) => s.id === id);
      const layout = relicLayout(this.ghostSpawnSeed);
      const relic = RELICS[layout.find((l) => l.spot === idx)?.relic ?? 0];
      return q.carrying >= 0 ? `手里已携一件——先搬回祭坛（${relic.name}）`
        : `拾取${relic.name}（${relic.feature}）`;
    }
    if (this.mapId === 'house') {
      const q = this.houseQ;
      if (id === 'houseNote') return '阅读守夜须知';
      if (id === 'exorcise') return q.exorcised ? '驱魔完成——撑到 06:00 冲前院铁门'
        : q.fuse ? '长按交互驱魔（5 秒，她不会停）' : '驱魔石雕祭坛没电——先去 B1 总电箱拿备用保险丝';
      if (id === 'houseGate') return q.stage >= 6 && q.exorcised
        ? `刷卡密码锁已开——长按交互推开前院铁门（${Math.round(q.gateProgress * 100)}%）`
        : '前院铁门刷卡密码锁死——撑到 06:00 并完成客厅驱魔';
      if (id === 'fakeDoor') return q.illusion === 'knock' ? '大门外有人敲门……开吗？（可能是假的）' : '玄关大门锁死了';
      if (id === 'monitor') return '查看 CCTV 监控（辨别真假幻觉）';
      if (id === 'radio') return '听收音机（杂音里分辨她的动静）';
      if (id === 'supply') return q.supply > 0 ? `用蜡烛符咒补给（剩 ${q.supply} 次，理智 +22）` : '蜡烛符咒盒空了';
      if (id === 'fuse') return q.fuse ? '备用保险丝已拿' : '拿备用保险丝（B1 总电箱）';
      if (id === 'daughter') return '安抚检查女儿（理智 +10，别久留）';
      if (id.startsWith('win')) {
        const wid = Number(id.slice(3));
        return q.windows.includes(wid) ? '交互关窗（冷风灌进来，理智在掉）' : '交互开窗';
      }
      return '';
    }
    const q = this.hospQ;
    switch (id) {
      case 'guide': return '阅读导诊台疏散指引';
      case 'toolbox': return q.toolbox ? '工具箱已拿' : '拿工具箱';
      case 'battery': return q.battery ? '备用电池已拿' : q.toolbox ? '拿备用电池' : '备用电池（先拿工具箱）';
      case 'generator': return q.power ? '发电机轰鸣中，基础电力已恢复'
        : q.battery ? '交互装电池拉闸恢复电力' : '发电机没电——需要备用电池';
      case 'badge': return q.badge ? '院长工牌已拿' : q.power ? '拿院长工牌' : '药房化验室断电锁着——先恢复电力';
      case 'chip': return q.chip ? '主控芯片已拿' : q.badge ? '拔电梯主控芯片（监护仪会长鸣）' : 'ICU 刷卡门——需要院长工牌';
      case 'console': return q.console_ ? '疏散程序已启动，后院逃生门解锁'
        : q.chip ? '交互插芯片启动疏散程序' : '护士站控制台——需要主控芯片';
      case 'hospGate': return q.console_
        ? `刷工牌长按卷帘门（${Math.round(q.gateProgress * 100)}%）`
        : '后院救护车铁门锁死——先启动疏散程序';
      default: return '';
    }
  }

  private questInteract(id: string) {
    if (this.netRole === 'guest') this.cb.onPuzzleAction?.(`quest:${id}`);
    else this.questAction(id, true);
  }

  questAction(id: string, byLocal = false): boolean {
    if (this.phase !== 'playing') return false;
    let changed = false;
    const read = (title: string, text: string) => { if (byLocal) this.readingNote = { title, text }; };
    const attract = (alert: number, toPlayer = true) => {
      if (this.netRole === 'guest') return;
      for (const g of this.ghosts) {
        g.alert = Math.max(g.alert, alert);
        g.lastKnown.copy(toPlayer ? this.player : new THREE.Vector3(0, 0, -8));
        g.searching = false;
        if (g.state === 'patrol') this.setMonsterState(g, 'alert');
        this.pathTo(g, g.lastKnown.clone());
      }
    };
    if (this.mapId === 'house') {
      const q = this.houseQ;
      if (id === 'houseNote') { read('守夜须知', '00:00 守到 06:00。敲门、人影、灯闪、窗自己开——多半是假的，去书房看 CCTV 能辨真假。\n真威胁有心跳和脚步声；对假象互动掉理智，厨房蜡烛符咒盒可补。\n女儿卧室时常安抚检查，别久留。B1 总电箱拿备用保险丝，客厅石雕祭坛驱魔，06:00 前院铁门刷卡密码锁开。'); changed = true; }
      else if (id === 'fakeDoor') {
        if (q.illusion === 'knock') {
          q.illusion = ''; q.sanity = Math.max(0, q.sanity - 12);
          this.showMessage('门外什么都没有——假敲门，理智 -12');
          changed = true;
        } else this.showMessage('大门锁死了，门外安静得不正常');
      } else if (id === 'monitor') {
        if (q.illusion) {
          const names: Record<string, string> = { knock: '敲门', figure: '人影', lamp: '灯闪', window: '窗户异常' };
          this.showMessage(`监控里什么都没有——刚才的${names[q.illusion] ?? '异常'}是假的，理智 +6`);
          q.illusion = ''; q.sanity = Math.min(100, q.sanity + 6);
        } else {
          const near = this.ghosts.some((g) => g.pos.distanceTo(this.player) < 9);
          this.showMessage(near ? '监控雪花里有个影子在动——她就在附近！' : '监控里各房间空无一人……暂时');
          q.sanity = Math.min(100, q.sanity + 3);
        }
        changed = true;
      } else if (id === 'radio') {
        const near = this.ghosts.some((g) => g.pos.distanceTo(this.player) < 11);
        this.audio.lockedDoor();
        this.showMessage(near ? '收音机杂音突然尖啸——她离得很近' : '只有电流杂音和远处钟声');
        if (!near) { q.sanity = Math.min(100, q.sanity + 4); changed = true; }
      } else if (id === 'supply' && q.supply > 0) {
        q.supply--; q.sanity = Math.min(100, q.sanity + 22);
        this.audio.pickup();
        this.showMessage(`点上蜡烛贴好符咒，理智 +22（补给剩 ${q.supply} 次）`);
        changed = true;
      } else if (id === 'fuse' && !q.fuse) {
        q.fuse = true; changed = true; this.audio.pickup();
        this.showMessage('拿到备用保险丝——回客厅石雕祭坛长按驱魔');
      } else if (id === 'daughter') {
        q.checked++; q.sanity = Math.min(100, q.sanity + 10);
        this.houseCampT = 0;
        this.showMessage(q.illusion === 'figure'
          ? '床边的人影散了——是幻觉。呼吸平稳，理智 +10'
          : '呼吸平稳，额头还是烫。理智 +10——别久留，她会找过来');
        if (q.illusion === 'figure') q.illusion = '';
        changed = true;
      } else if (id.startsWith('win')) {
        const wid = Number(id.slice(3));
        if (q.windows.includes(wid)) {
          q.windows = q.windows.filter((w) => w !== wid);
          this.showMessage('窗关上了，冷风停了');
          if (q.illusion === 'window') { q.illusion = ''; q.sanity = Math.min(100, q.sanity + 5); }
        } else {
          q.windows.push(wid);
          this.showMessage('窗推开了——夜风灌进来，理智在慢慢掉');
        }
        this.audio.wardrobe(q.windows.includes(wid));
        changed = true;
      } else if (id === 'exorcise' || id === 'houseGate') {
        this.showMessage(this.questPrompt(id));
      }
      if (changed) { this.applyQuestVisuals(); if (this.netRole === 'host') this.cb.onPuzzleSync?.(); this.pushHud(); }
      return changed;
    }
    if (this.mapId === 'castle') {
      const q = this.castleQ;
      if (id === 'stele') {
        if (!q.stele) { q.stele = true; changed = true; }
        const e = castleJournal(q, this.ghostSpawnSeed).find((x) => x.id === 'stele')!;
        read(e.title, e.text);
      } else if (id === 'lighter' && !q.lighter) {
        q.lighter = true; changed = true; this.audio.pickup();
        this.showMessage('拿到仪式打火机——对照石碑特征找真遗物');
      } else if (id.startsWith('relic')) {
        const idx = RELIC_SPOTS.findIndex((s) => s.id === id);
        if (idx >= 0 && q.carrying < 0 && !q.taken.includes(idx) && !q.purified.includes(idx)) {
          q.carrying = idx; q.taken.push(idx); changed = true;
          this.audio.pickup();
          const layout = relicLayout(this.ghostSpawnSeed);
          const relic = RELICS[layout.find((l) => l.spot === idx)?.relic ?? 0];
          if (!q.awake) {
            q.awake = true;
            this.showMessage(`拿起${relic.name}——她醒了！三翼巡逻，搬回祭坛点火`);
            attract(0.7);
          } else this.showMessage(`携${relic.name}——一次一件，搬回祭坛长按点火`);
        } else if (q.carrying >= 0) this.showMessage('手里已携一件——先搬回祭坛');
      } else if (id === 'altar' || id === 'castleGate') {
        this.showMessage(this.questPrompt(id));
      }
    } else if (this.mapId === 'hospital') {
      const q = this.hospQ;
      if (id === 'guide') {
        if (!q.guide) { q.guide = true; changed = true; }
        const e = hospitalJournal(q).find((x) => x.id === 'guide')!;
        read(e.title, e.text);
      } else if (id === 'toolbox' && !q.toolbox) {
        q.toolbox = true; changed = true; this.audio.pickup();
        this.showMessage('拿到工具箱——去 B1 太平间拿备用电池');
      } else if (id === 'battery' && !q.battery && q.toolbox) {
        q.battery = true; changed = true; this.audio.pickup();
        this.showMessage('拿到备用电池——装发电机拉闸');
      } else if (id === 'generator' && !q.power && q.battery) {
        q.power = true; changed = true;
        this.alarmT = Math.max(this.alarmT, 15);
        this.audio.alarm(this.mapId);
        this.showMessage('发电机轰鸣！基础电力恢复，药房/2F 解锁——她被惊动了');
        attract(0.8);
      } else if (id === 'badge' && !q.badge && q.power) {
        q.badge = true; changed = true; this.audio.pickup();
        this.showMessage('拿到院长工牌——刷卡上 2F ICU 取主控芯片');
      } else if (id === 'chip' && !q.chip && q.badge) {
        q.chip = true; changed = true;
        this.alarmT = Math.max(this.alarmT, 12);
        this.showMessage('拔下主控芯片——监护仪长鸣，她听见了！去护士站插芯片');
        attract(0.95);
      } else if (id === 'console' && !q.console_ && q.chip) {
        q.console_ = true; changed = true;
        this.alarmT = Math.max(this.alarmT, 45);
        this.audio.alarm(this.mapId);
        this.showMessage('疏散程序启动！冷红广播，她狂暴了——后院逃生门解锁，冲救护车铁门');
        attract(1);
      } else if (id === 'hospGate') {
        this.showMessage(this.questPrompt(id));
      } else {
        this.showMessage(this.questPrompt(id));
      }
    }
    if (changed) {
      this.applyQuestVisuals();
      if (this.netRole === 'host') this.cb.onPuzzleSync?.();
    }
    this.pushHud();
    return changed;
  }

  /** 长按推进：祭坛净化 3s / 铁门卷帘 4s（不暂停，松手保留） */
  private questHoldT = 0;
  private updateQuest(dt: number) {
    if (this.phase !== 'playing' || this.netRole === 'guest') return;
    const near = (x: number, y: number, z: number, r: number) =>
      Math.hypot(this.player.x - x, this.player.z - z) < r && Math.abs(this.player.y - y) < 2.2;
    const holders = [{ pos: this.player, hold: this.reviveHoldLocal },
      ...[...this.remotes.values()].filter((r) => r.hasState)
        .map((r) => ({ pos: r.target, hold: r.reviveHold }))];
    const anyHoldNear = (x: number, y: number, z: number, r: number) =>
      holders.some((h) => h.hold && Math.hypot(h.pos.x - x, h.pos.z - z) < r && Math.abs(h.pos.y - y) < 2.2);
    if (this.mapId === 'castle') {
      const q = this.castleQ;
      if (q.carrying >= 0 && q.lighter && anyHoldNear(0, 0, -8, 2.6)) {
        this.questHoldT += dt;
        if (this.questHoldT >= 3) {
          this.questHoldT = 0;
          const idx = q.carrying; q.carrying = -1;
          const layout = relicLayout(this.ghostSpawnSeed);
          const isTrue = layout.slice(0, 4).some((l) => l.spot === idx);
          if (isTrue) {
            q.purified.push(idx);
            this.audio.pickup();
            if (q.purified.length >= 4) {
              this.alarmT = Math.max(this.alarmT, 45);
              this.showMessage('四件全净化！封印石门开——她狂暴了，冲外庭中央铁门！');
            } else {
              this.showMessage(`净化成功（${q.purified.length}/4）——幽蓝火焰燃起，她嘶吼着冲回中轴，快躲石棺暗格`);
            }
            for (const g of this.ghosts) {
              g.alert = 1; g.lastKnown.set(0, 0, -8); g.searching = false;
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, new THREE.Vector3(0, 0, -8));
            }
          } else {
            // 假物焚毁（留在 taken 里不再出现，不计净化数）
            this.alarmT = Math.max(this.alarmT, 20);
            this.audio.alarm(this.mapId);
            this.showMessage('假物！红光警报——她被引向中轴了，快躲');
            for (const g of this.ghosts) {
              g.alert = 1; g.lastKnown.set(0, 0, -8); g.searching = false;
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, new THREE.Vector3(0, 0, -8));
            }
          }
          this.applyQuestVisuals();
          if (this.netRole === 'host') this.cb.onPuzzleSync?.();
          this.pushHud();
        }
      } else if (q.purified.length >= 4 && !q.gateOpen
        && anyHoldNear(0, 0, 23.5, 3)) {
        q.gateProgress = Math.min(1, q.gateProgress + dt / 4);
        if (q.gateProgress >= 1) {
          q.gateOpen = true;
          this.escapedExit = '外庭中央铁门';
          if (this.netRole === 'solo') this.forceWin();
          else this.recordEscape(this.selfId, '外庭中央铁门');
        }
        if (this.netRole === 'host') this.cb.onPuzzleSync?.();
        this.pushHud();
      } else this.questHoldT = 0;
    } else if (this.mapId === 'house') {
      const q = this.houseQ;
      if ((this.netRole as string) !== 'guest' && q.stage < 6) {
        q.stageT += dt;
        if (q.stageT >= 45) {
          q.stageT = 0; q.stage++;
          this.showMessage(q.stage >= 6 ? '06:00——天亮了' : `${['00:00','01:00','02:00','03:00','04:00','05:00','06:00'][q.stage]}`);
          this.applyQuestVisuals();
          this.audio.houseAlarmHit(); this.audio.houseKnock(true, this.panTo(new THREE.Vector3(0, 4, -6.25)), this.player.distanceTo(new THREE.Vector3(0, 4, -6.25)), new THREE.Vector3(0, 5.1, -6.4), true);
          if (this.netRole === 'host') this.cb.onPuzzleSync?.();
          this.pushHud();
        }
        // 真假幻觉事件:假敲门/假人影/灯闪,阶段越高越频繁
        this.houseEventT -= dt;
        if (this.houseEventT <= 0) {
          this.houseEventT = Math.max(9, 26 - q.stage * 4) + Math.random() * 10;
          q.events++;
          const kind = ['knock', 'figure', 'lamp', 'window'][q.events % 4];
          q.illusion = kind;
          if (kind === 'knock') { this.audio.houseKnock(false, this.panTo(new THREE.Vector3(0, 4, -6.25)), this.player.distanceTo(new THREE.Vector3(0, 4, -6.25)), new THREE.Vector3(0, 5.1, -6.4), true); this.showMessage('笃、笃、笃——玄关大门外有人敲门（真假难辨）'); }
          else if (kind === 'figure') { this.audio.houseWhisper(this.panTo(new THREE.Vector3(0, 4, -5.6)), 5, new THREE.Vector3(0, 5.6, -5.6)); this.audio.houseFootsteps(this.panTo(new THREE.Vector3(0, 4, -5.6)), 7, false, new THREE.Vector3(0, 4.1, -5.6)); this.showMessage('那边站着一个人影……别眨眼（去书房监控辨真假）'); }
          else if (kind === 'window') {
            const wid = q.events % 3;
            if (!q.windows.includes(wid)) q.windows.push(wid);
            this.audio.houseCreak((Math.random() - 0.5) * 1.4, 6); this.showMessage('楼上/楼下传来窗户自己滑开的声音，冷风灌进来');
          }
          else { this.candleDim = Math.max(this.candleDim, 0.55); this.audio.houseCreak(0, 4); this.showMessage('吊灯毫无征兆地闪了几下'); }
          this.applyQuestVisuals();
          if (this.netRole === 'host') this.cb.onPuzzleSync?.();
          this.pushHud();
        }
        if (q.windows.length) q.sanity = Math.max(0, q.sanity - dt * 0.55 * q.windows.length);
        const inDaughter = this.player.y > 6 && this.player.x < -3.2 && this.player.z < -1.75;
        if (inDaughter) {
          this.houseCampT += dt;
          if (this.houseCampT > 45) { // 不可无限安全挂机：久留掉理智并引她过来
            q.sanity = Math.max(0, q.sanity - dt * 1.6);
            if (this.houseCampT > 60) {
              this.houseCampT = 30;
              this.showMessage('她在门外停住了——女儿房不能久留，快走');
              for (const g of this.ghosts) { g.alert = Math.max(g.alert, 0.85); g.lastKnown.copy(this.player); if (g.state === 'patrol') this.setMonsterState(g, 'alert'); this.pathTo(g, this.player.clone()); }
            }
          }
        } else this.houseCampT = Math.max(0, this.houseCampT - dt * 2);
        if (q.sanity <= 0) { q.sanity = 35; this.audio.houseWhisper(0, 2, this.earPos(Math.random() < 0.5 ? -1 : 1)); this.audio.houseAlarmHit(); this.showMessage('理智崩溃——她贴着耳边笑了一声，理智恢复少许'); for (const g of this.ghosts) { g.alert = 1; g.lastKnown.copy(this.player); if (g.state === 'patrol') this.setMonsterState(g, 'alert'); this.pathTo(g, this.player.clone()); } }
      }
      if (!q.exorcised && q.fuse && anyHoldNear(-5.2, 4, -4.9, 2.6)) {
        this.questHoldT += dt;
        if (this.questHoldT >= 5) {
          this.questHoldT = 0; q.exorcised = true;
          this.showMessage('驱魔完成！石雕祭坛冷火燃起——撑到 06:00 冲前院铁门，她狂暴了');
          this.alarmT = Math.max(this.alarmT, 40); this.audio.houseAlarmHit();
          if (this.netRole === 'host') this.cb.onPuzzleSync?.();
          this.pushHud();
        }
      } else if (q.stage >= 6 && q.exorcised && !q.gateOpen && anyHoldNear(0, 4, -20.5, 3.2)) {
        q.gateProgress = Math.min(1, q.gateProgress + dt / 4);
        if (q.gateProgress >= 1) {
          q.gateOpen = true;
          this.escapedExit = '前院铁门';
          if (this.netRole === 'solo') this.forceWin();
          else this.recordEscape(this.selfId, '前院铁门');
        }
        if (this.netRole === 'host') this.cb.onPuzzleSync?.();
        this.pushHud();
      } else this.questHoldT = 0;
    } else if (this.mapId === 'hospital') {
      const q = this.hospQ;
      if (q.console_ && !q.gateOpen && anyHoldNear(20, 0, 12.8, 3)) {
        q.gateProgress = Math.min(1, q.gateProgress + dt / 4);
        if (q.gateProgress >= 1) {
          q.gateOpen = true;
          this.escapedExit = '后院救护车铁门';
          if (this.netRole === 'solo') this.forceWin();
          else this.recordEscape(this.selfId, '后院救护车铁门');
        }
        if (this.netRole === 'host') this.cb.onPuzzleSync?.();
        this.pushHud();
      }
    }
  }

  // ---------------- 学校 11 步解谜 ----------------
  /** 门是否锁定（学校解谜递进；古堡/医院永不锁） */
  doorLocked(id: number): boolean {
    if (this.mapId !== 'school' || !this.castle.puzzle) return false;
    const pz = this.castle.puzzle;
    const f = this.puzzle;
    // 反查表缓存：女鬼推门每帧逐门判定，旧版每门 Object.entries 分配数组=GC抖动
    if (!this.doorCodeCache || this.doorCodeCache.pz !== pz) {
      const byDoor = new Map<number, string>();
      for (const code in pz.doorIdByCode) byDoor.set(pz.doorIdByCode[code], code);
      const stair = new Map<number, number>();
      for (const sd of pz.stairDoorIds) stair.set(sd.id, sd.floor);
      this.doorCodeCache = { pz, byDoor, stair };
    }
    const code = this.doorCodeCache.byDoor.get(id);
    if (code !== undefined) {
      if (code === '101') return !f.duty;
      if (code === '102') return !f.uv;
      if (code === '104') return !f.fuse;
      if (code === '204' || code === '207') return !f.power;
      if (code === '305') return !f.safe204;
      if (code === '402') return !f.pry;
      if (code === '501') return !f.principal;
      return false; // 108/无关教室不上锁
    }
    const sf = this.doorCodeCache.stair.get(id);
    if (sf !== undefined) {
      // Ma 12-27定规则:104合闸后每一层都可以去,2-5F楼梯门全解锁自由上下
      return !f.power;
    }
    return false;
  }

  private doorLockReason(id: number): string {
    const pz = this.castle.puzzle;
    if (!pz) return '锁着';
    for (const [code, doorId] of Object.entries(pz.doorIdByCode)) {
      if (doorId !== id) continue;
      if (code === '101') return '101 储物间挂着锁——先看值班记录';
      if (code === '102') return '102 档案室锁着——需要 UV 紫光灯';
      if (code === '104') return '104 配电房断电门禁——先拿到保险丝';
      if (code === '204' || code === '207') return '2F 门禁断电锁死——先去 104 合闸';
      if (code === '305') return '305 实验室刷卡门——需要 3F 门禁卡（204 保险箱）';
      if (code === '402') return this.puzzle.chem ? '402 被木板钉死——交互用撬棍破门（响声会引她）' : this.puzzle.chemOpen ? '402 被木板钉死——撬棍还在 305 危化品柜里没拾取' : '402 广播室被木板钉死——需要撬棍（305 危化品柜）';
      if (code === '501') return '501 校长室锁具——交互门旁密码锁（密码在 402 录音日志）';
      return `${code} 挂着锁，推不开`;
    }
    const sd = pz.stairDoorIds.find((x) => x.id === id);
    if (sd) return '楼梯门禁断电锁死——先去 104 合闸，合闸后每一层都可以去';
    return '锁着，推不开';
  }

  private drawUvDigits() {
    const pz = this.castle.puzzle;
    if (!pz) return;
    const ctx = pz.uvDigitsCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(190,150,255,0.95)';
    ctx.font = 'bold 150px sans-serif';
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(150,90,255,0.9)';
    ctx.shadowBlur = 26;
    ctx.fillText(this.codes.fuse.slice(0, 2), 256, 150);
    ctx.font = '34px sans-serif';
    ctx.fillText('前 两 位', 256, 215);
    if (pz.uvDigitsMat.map) pz.uvDigitsMat.map.needsUpdate = true;
    if (pz.uvChemCanvas && pz.uvChemMat) {
      const c2 = pz.uvChemCanvas.getContext('2d');
      if (c2) {
        c2.clearRect(0, 0, 512, 256);
        c2.fillStyle = 'rgba(190,150,255,0.95)';
        c2.font = 'bold 130px sans-serif'; c2.textAlign = 'center';
        c2.shadowColor = 'rgba(150,90,255,0.9)'; c2.shadowBlur = 26;
        c2.fillText(this.codes.chem, 256, 150);
        c2.font = '34px sans-serif';
        c2.fillText('危 化 品 编 号', 256, 215);
        if (pz.uvChemMat.map) pz.uvChemMat.map.needsUpdate = true;
      }
    }
  }

  /** 解谜视觉状态：挂锁显隐、道具显隐、侧门/铁门碰撞与门扇、应急灯 */
  private applyPuzzleVisuals() {
    const pz = this.castle.puzzle;
    if (!pz || this.mapId !== 'school') return;
    const f = this.puzzle;
    for (const d of this.castle.roomDoors) {
      if (d.lockMesh) d.lockMesh.visible = this.doorLocked(d.id);
    }
    this.allGhosts.forEach((g, i) => {
      g.rig.group.visible = i < this.ghosts.length && this.ghostActive();
    });
    if (pz.propGroups.uvLamp) pz.propGroups.uvLamp.visible = !f.uv;
    if (pz.propGroups.chemDoor) pz.propGroups.chemDoor.rotation.y = (f.chemOpen || f.chem) ? -1.85 : 0;
    if (pz.propGroups.crowbar) pz.propGroups.crowbar.visible = !f.chem;
    if (pz.propGroups.key4f) pz.propGroups.key4f.visible = !f.chem;
    const ensureCollider = (col: CastleData['colliders'][number], present: boolean) => {
      const idx = this.castle.colliders.indexOf(col);
      if (present && idx < 0) this.castle.colliders.push(col);
      if (!present && idx >= 0) this.castle.colliders.splice(idx, 1);
    };
    pz.sideDoorColliders.forEach((col) => ensureCollider(col, !f.sideOpen));
    pz.sideDoorLeaves.forEach((leaf) => { leaf.rotation.y = f.sideOpen ? -1.85 : 0; });
    for (const se of this.castle.sideExits ?? []) {
      se.lampMat.emissive.setHex(f.tape ? 0x2aff5e : 0xff2a1e);
    }
    ensureCollider(pz.gateCollider, !f.gateOpen);
    pz.gateLeaf.rotation.y = f.gateOpen ? -1.9 : 0;
    for (const mat of pz.gateLampMats) {
      mat.emissive.setHex(f.gateOpen ? 0x2aff5e : f.sideOpen ? 0xff2015 : 0x8a5a1e);
      mat.emissiveIntensity = f.sideOpen && !f.gateOpen ? 2.2 : 0.7;
    }
    if (f.power && this.alarmT <= 0) {
      for (const mat of this.castle.alarmMats ?? []) mat.emissiveIntensity = 0.75; // 应急灯常亮
    }
    if (f.power && !this.ghostWasActive) {
      this.ghostWasActive = true;
      if (this.netRole !== 'guest') {
        for (const g of this.ghosts) {
          g.homeFloor = 0;
          g.alert = Math.max(g.alert, 0.5);
          g.lastKnown.set(25, 0, -14); // 警报引向 1F 配电房方向
          this.setMonsterState(g, 'alert');
          this.pathTo(g, g.lastKnown);
        }
      }
    }
    if (!f.power) this.ghostWasActive = false;
  }

  toggleCandle() {
    if (this.mapId !== 'house') return;
    this.candleMode = !this.candleMode;
    this.showMessage(this.candleMode ? '举起红蜡烛——光圈小，别让它灭' : '切回手电');
    this.pushHud();
  }
  toggleUv() {
    if (this.mapId !== 'school' || !this.puzzle.uv) return;
    this.uvOn = !this.uvOn;
    this.flashlight.color.setHex(this.uvOn ? 0x8a5aff : this.theme.flashColor);
    this.showMessage(this.uvOn ? 'UV 紫光模式——照墙面看隐藏字迹' : '切回普通手电');
    this.pushHud();
  }

  private puzzlePrompt(id: string): string {
    const f = this.puzzle;
    switch (id) {
      case 'dutyRecord': return f.duty ? '再看一遍值班记录' : '阅读值班记录（她不会停）';
      case 'uvLamp': return '拿取 UV 紫光灯';
      case 'diary': return f.diary ? '再翻残缺日记' : '翻看残缺日记（她不会停）';
      case 'uvWall': return f.uvSeen ? '墙面荧光数字已记进线索本'
        : this.uvOn ? '交互记录墙面荧光数字' : '墙面好像有字迹——切 UV 紫光照照';
      case 'fuseBox': return f.fuse ? '铁皮箱空了' : '交互输入铁皮箱密码（输码时她不会停）';
      case 'powerPanel': return f.power ? '配电柜已合闸，应急灯亮着'
        : f.fuse ? '交互装上保险丝并合闸' : '配电柜缺一根保险丝';
      case 'medicalRecord': return f.medical ? '再看病历单' : '翻找病历单（她不会停）';
      case 'safe': return f.safe204 ? '保险箱空了' : '交互输入保险箱密码（输码时她不会停）';
      case 'uvWall305': return f.chemSeen ? '隐藏编号已记进线索本'
        : this.uvOn ? '交互记录隐藏编号' : '柜门好像有编号——切 UV 紫光照照';
      case 'chemCabinet': return f.chem ? '危化品柜空了——撬棍已拾取，去 402 撬门'
        : f.chemOpen ? '交互拾取撬棍和 4F 钥匙'
        : !f.chemSeen ? (this.uvOn ? '交互记录柜门隐藏编号' : '柜门好像有编号——切 UV 紫光照照')
        : '交互输入危化品柜编号密码';
      case 'pry402': return f.pry ? '402 广播室已撬开'
        : f.chem ? '交互用撬棍破门（响声会引她）' : f.chemOpen ? '402 门被木板钉死——撬棍还在 305 柜里，先去拾取' : '402 门被木板钉死——需要撬棍（305 危化品柜）';
      case 'broadcastLog': return f.broadcast ? '再听录音日志' : '播放录音日志（她不会停）';
      case 'lock501': return f.principal ? '501 已解锁' : '交互输入 5F 锁具密码';
      case 'secret501': return f.tape ? '暗格空了' : '打开校长室暗格';
      case 'gate': return f.gateOpen ? '铁门开了——冲出去！'
        : !f.tape ? '操场中央铁门——刷卡器红灯，需要解锁卡'
          : !f.gateCodeOk ? '交互刷卡并输入真相密码（她不会停）'
            : `长按交互推开铁门（${Math.round(f.gateProgress * 100)}%，松手保留进度）`;
      default: return '';
    }
  }

  /** 本地交互入口：开密码盘本地处理，其余动作房主判定（客人转发） */
  private puzzleInteract(id: string) {
    const f = this.puzzle;
    if (id === 'fuseBox' && !f.fuse) { this.puzzlePad = 'fuse'; this.pushHud(); return; }
    if (id === 'safe' && !f.safe204) { this.puzzlePad = 'safe'; this.pushHud(); return; }
    if (id === 'chemCabinet' && f.chemOpen && !f.chem) {
      if (this.netRole === 'guest') this.cb.onPuzzleAction?.('chemPickup');
      else this.puzzleAction('chemPickup', undefined, true);
      return;
    }
    if (id === 'chemCabinet' && !f.chem) {
      if (!f.chemSeen && this.uvOn) {
        if (this.netRole === 'guest') this.cb.onPuzzleAction?.('uvWall305');
        else this.puzzleAction('uvWall305', undefined, true);
        return;
      }
      if (!f.chemSeen) { this.showMessage('先切 UV 紫光照柜门看隐藏编号'); return; }
      this.puzzlePad = 'chem'; this.pushHud(); return;
    }
    if (id === 'lock501' && !f.principal) { this.puzzlePad = 'lock501'; this.pushHud(); return; }
    if (id === 'gate' && f.tape && !f.gateCodeOk && !f.gateOpen) {
      this.puzzlePad = 'gate'; this.pushHud(); return;
    }
    if ((id === 'uvWall' || id === 'uvWall305') && !this.uvOn) {
      this.showMessage(f.uv ? '先点「UV」切紫光模式再照墙' : '需要 UV 紫光灯');
      return;
    }
    if (this.netRole === 'guest') this.cb.onPuzzleAction?.(id);
    else this.puzzleAction(id, undefined, true);
  }

  /** 密码盘提交（App 调用）：客人转发房主，本地先关盘 */
  submitPuzzleCode(code: string) {
    const pad = this.puzzlePad;
    this.puzzlePad = '';
    this.pushHud();
    if (!pad) return;
    if (this.netRole === 'guest') this.cb.onPuzzleAction?.(`code:${pad}`, code);
    else this.puzzleAction(`code:${pad}`, code, true);
  }
  closePuzzlePad() { this.puzzlePad = ''; this.pushHud(); }

  /**
   * 解谜动作判定（单人/房主权威）。返回是否改变状态（房主据此广播）。
   * byLocal=false 时线索文本不弹给房主，只同步 flags，队友在自己线索本看。
   */
  puzzleAction(action: string, code?: string, byLocal = false): boolean {
    if (action.startsWith('quest:')) return this.questAction(action.slice(6), byLocal);
    if (this.mapId !== 'school' || this.phase !== 'playing') return false;
    const f = this.puzzle;
    const read = (title: string, text: string) => {
      if (byLocal) this.readingNote = { title, text };
    };
    let changed = false;
    switch (action) {
      case 'dutyRecord': {
        const e = journalEntries({ ...f, duty: true }, this.codes)[0];
        read(e.title, e.text);
        if (!f.duty) {
          f.duty = true; changed = true;
          this.showMessage('值班记录记进线索本——101 储物间的锁开了');
        }
        break;
      }
      case 'uvLamp':
        if (!f.uv) {
          f.uv = true; changed = true;
          this.audio.pickup();
          this.showMessage('拿到 UV 紫光灯——102 档案室解锁，点「UV」切紫光');
        }
        break;
      case 'diary': {
        if (!f.diary) { f.diary = true; changed = true; }
        const e = journalEntries(f, this.codes).find((x) => x.id === 'diary')!;
        read(e.title, e.text);
        break;
      }
      case 'uvWall':
        if (f.uv && !f.uvSeen) {
          f.uvSeen = true; changed = true;
          this.showMessage(`紫光下浮出数字「${this.codes.fuse.slice(0, 2)}」——记进线索本`);
        }
        break;
      case 'code:fuse':
        if (!f.fuse && code === this.codes.fuse) {
          f.fuse = true; changed = true;
          this.audio.pickup();
          this.showMessage('铁皮箱开了，拿到保险丝——104 配电房解锁');
        } else if (!f.fuse) {
          this.audio.lockedDoor();
          this.showMessage('密码不对——线索在日记和墙面荧光数字里');
        }
        break;
      case 'powerPanel':
        if (!f.power && f.fuse) {
          f.power = true; changed = true;
          this.alarmT = 25;
          this.alarmAt.set(25, 0, -18);
          this.audio.alarm(this.mapId);
          this.showMessage('合闸！应急灯全亮，2-5F 楼梯全解锁、每一层都可以去——警报把她引向 1F 了，快躲或快跑！');
          if (this.netRole !== 'guest') {
            for (const g of this.ghosts) {
              if (g.state === 'chase') continue;
              g.homeFloor = 0;
              g.alert = Math.max(g.alert, 0.85);
              g.lastKnown.set(20, 0, -10);
              g.searching = false;
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, new THREE.Vector3(20, 0, -10));
            }
          }
        } else if (!f.power) {
          this.showMessage('配电柜缺一根保险丝');
        }
        break;
      case 'medicalRecord': {
        if (!f.medical) { f.medical = true; changed = true; }
        const e = journalEntries(f, this.codes).find((x) => x.id === 'medical')!;
        read(e.title, e.text);
        break;
      }
      case 'code:safe':
        if (!f.safe204 && code === this.codes.date) {
          f.safe204 = true; changed = true;
          this.audio.pickup();
          const e = journalEntries(f, this.codes).find((x) => x.id === 'safe204')!;
          read(e.title, e.text);
          this.showMessage('保险箱开了：3F 门禁卡+残缺校报——刷卡上 3F 去 305 实验室');
        } else if (!f.safe204) {
          this.audio.lockedDoor();
          this.showMessage('密码不对——去 207 校医室翻病历单');
        }
        break;
      case 'uvWall305':
        if (f.uv && !f.chemSeen) {
          f.chemSeen = true; changed = true;
          this.showMessage(`紫光下浮出编号「${this.codes.chem}」——记进线索本`);
        }
        break;
      case 'code:chem':
        if (!f.chemOpen && !f.chem && code === this.codes.chem) {
          f.chemOpen = true; changed = true;
          this.audio.pickup();
          this.showMessage('柜门开了——里面是撬棍和 4F 钥匙，交互拾取');
        } else if (!f.chemOpen && !f.chem) {
          this.audio.lockedDoor();
          this.showMessage('编号不对——切 UV 照 305 柜门看隐藏编号');
        }
        break;
      case 'chemPickup':
        if (f.chemOpen && !f.chem) {
          f.chem = true; changed = true;
          this.audio.pickup();
          this.showMessage('拿到撬棍和 4F 钥匙——上 4F 撬 402 广播室');
        }
        break;
      case 'pry402':
        if (!f.pry && f.chem) {
          f.pry = true; changed = true;
          const door402 = this.castle.puzzle?.doorIdByCode['402'];
          if (door402 !== undefined) {
            this.applyRoomDoorState(door402, true);
            if (this.netRole === 'host') this.cb.onNetRoomDoor?.(door402, true);
          }
          this.alarmT = Math.max(this.alarmT, 12);
          this.alarmAt.copy(this.player);
          this.showMessage('撬棍破开 402 木板门——响声引她了，快进去听录音日志');
          if (this.netRole !== 'guest') {
            for (const g of this.ghosts) {
              g.alert = Math.max(g.alert, 0.8);
              g.lastKnown.copy(this.player);
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, this.player.clone());
            }
          }
        } else if (!f.pry) this.showMessage('门被木板钉死——需要撬棍（305 危化品柜）');
        break;
      case 'broadcastLog': {
        if (!f.broadcast) { f.broadcast = true; changed = true; }
        const e = journalEntries(f, this.codes).find((x) => x.id === 'broadcast')!;
        read(e.title, e.text);
        break;
      }
      case 'code:lock501':
        if (!f.principal && code === this.codes.lock5) {
          f.principal = true; changed = true;
          const door501 = this.castle.puzzle?.doorIdByCode['501'];
          if (door501 !== undefined) {
            this.applyRoomDoorState(door501, true); // 解锁即开门,别让玩家对着已解锁门再猜交互
            if (this.netRole === 'host') this.cb.onNetRoomDoor?.(door501, true);
          }
          this.showMessage('501 校长室解锁——暗格在里面');
        } else if (!f.principal) {
          this.audio.lockedDoor();
          this.showMessage('锁具密码不对——去 402 广播室听录音日志');
        }
        break;
      case 'secret501':
        if (!f.tape && f.principal) {
          f.tape = true; changed = true;
          this.audio.pickup();
          this.alarmT = Math.max(this.alarmT, 20);
          const e = journalEntries(f, this.codes).find((x) => x.id === 'tape')!;
          read(e.title, e.text);
          this.showMessage('真相录音带+操场解锁卡——顶楼熄灯，她逼近了，逃回 1F！');
          if (this.netRole !== 'guest') {
            for (const g of this.ghosts) {
              g.alert = 1;
              g.lastKnown.copy(this.player);
              g.searching = false;
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, this.player.clone());
            }
          }
        }
        break;
      case 'sideDoor':
        if (!f.sideOpen && f.tape) {
          f.sideOpen = true; changed = true;
          this.alarmT = 60;
          this.alarmAt.copy(this.player);
          this.audio.alarm(this.mapId);
          this.showMessage('侧门推开——全校警报！她狂暴了，冲操场中央铁门！');
          if (this.netRole !== 'guest') {
            for (const g of this.ghosts) {
              g.homeFloor = 0;
              g.alert = 1;
              g.lastKnown.copy(this.player);
              g.searching = false;
              if (g.state === 'patrol') this.setMonsterState(g, 'alert');
              this.pathTo(g, this.player.clone());
            }
          }
        } else if (!f.sideOpen) {
          this.audio.lockedDoor();
          this.showMessage('侧门锁着——需要操场解锁卡（501 校长室暗格）');
        }
        break;
      case 'code:gate':
        if (!f.gateCodeOk && f.tape && code === this.codes.truth) {
          f.gateCodeOk = true; changed = true;
          this.showMessage('刷卡+真相密码正确——长按交互推开铁门（4 秒，她不会停）');
        } else if (!f.gateCodeOk) {
          this.audio.lockedDoor();
          this.showMessage('真相密码不对——录音带里有拼法，看线索本');
        }
        break;
      default:
        return false;
    }
    if (changed) {
      this.applyPuzzleVisuals();
      if (this.netRole === 'host') this.cb.onPuzzleSync?.();
    }
    this.pushHud();
    return changed;
  }

  getPuzzleSync(): PuzzleFlags {
    return { ...this.puzzle, qcastle: this.castleQ, qhosp: this.hospQ, qhouse: this.houseQ } as PuzzleFlags;
  }

  /** 客人应用房主解谜状态广播（线索本/门锁/道具全员一致） */
  applyPuzzleSync(flags: PuzzleFlags) {
    const ext = flags as PuzzleFlags & { qcastle?: ReturnType<typeof emptyCastleQuest>; qhosp?: ReturnType<typeof emptyHospitalQuest>; qhouse?: ReturnType<typeof emptyHouseQuest> };
    if (ext.qcastle) this.castleQ = { ...emptyCastleQuest(), ...ext.qcastle };
    if (ext.qhosp) this.hospQ = { ...emptyHospitalQuest(), ...ext.qhosp };
    if (ext.qhouse) this.houseQ = { ...emptyHouseQuest(), ...ext.qhouse };
    if (this.mapId !== 'school') { this.applyQuestVisuals(); this.pushHud(); return; }
    const prev = this.puzzle;
    this.puzzle = { ...flags };
    if (flags.sideOpen && !prev.sideOpen) {
      this.alarmT = Math.max(this.alarmT, 30);
      this.showMessage('侧门推开了——全校警报，她狂暴了，冲操场中央铁门！');
    }
    if (flags.power && !prev.power) this.showMessage('合闸了！应急灯亮，2-5F 楼梯全解锁');
    if (flags.gateOpen && !prev.gateOpen) this.showMessage('操场中央铁门开了——冲出去！');
    if (flags.principal && !prev.principal) {
      const d501 = this.castle.puzzle?.doorIdByCode['501'];
      if (d501 !== undefined) this.applyRoomDoorState(d501, true);
    }
    if (flags.pry && !prev.pry) {
      const d402 = this.castle.puzzle?.doorIdByCode['402'];
      if (d402 !== undefined) this.applyRoomDoorState(d402, true);
    }
    this.applyPuzzleVisuals();
    this.pushHud();
  }

  /** 解谜每帧：UV 荧光显现、铁门长按进度（房主/单人）、冲出铁门判定 */
  private updatePuzzle(dt: number) {
    if (this.mapId !== 'school' || !this.castle.puzzle || this.phase !== 'playing') return;
    const pz = this.castle.puzzle;
    const f = this.puzzle;
    // UV 荧光数字：紫光模式+靠近 102 北墙才显现
    const dWall = Math.hypot(this.player.x + 10, this.player.z + 18.7);
    const targetOpacity = this.uvOn && f.uv && dWall < 7 && this.player.y < 2 ? 0.95 : 0;
    pz.uvDigitsMat.opacity += (targetOpacity - pz.uvDigitsMat.opacity) * Math.min(1, dt * 6);
    if (pz.uvChemMat) {
      const dChem = Math.hypot(this.player.x + 28.2, this.player.z + 3.7);
      const tChem = this.uvOn && f.uv && dChem < 7 && Math.abs(this.player.y - 8) < 2 ? 0.95 : 0;
      pz.uvChemMat.opacity += (tChem - pz.uvChemMat.opacity) * Math.min(1, dt * 6);
    }
    // 铁门长按开门（4 秒，松手/离开保留进度，队友可接力）
    if (f.gateCodeOk && !f.gateOpen && this.netRole !== 'guest') {
      const holders: { pos: THREE.Vector3; hold: boolean }[] = [];
      if (!this.selfDowned && !this.selfEscaped) {
        holders.push({ pos: this.player, hold: this.reviveHoldLocal });
      }
      for (const r of this.remotes.values()) {
        if (r.hasState && !this.downed.has(r.info.id) && !this.escapedMap.has(r.info.id)) {
          holders.push({ pos: r.target, hold: r.reviveHold });
        }
      }
      const holding = holders.some((h) => h.hold
        && Math.hypot(h.pos.x - pz.gatePos.x, h.pos.z - (pz.gatePos.z - 1)) < 3
        && Math.abs(h.pos.y) < 2);
      if (holding) {
        f.gateProgress = Math.min(1, f.gateProgress + dt / 4);
        if (f.gateProgress >= 1) {
          f.gateOpen = true;
          this.alarmT = Math.max(this.alarmT, 20);
          this.showMessage('铁门推开了——冲出去！');
          this.applyPuzzleVisuals();
          if (this.netRole === 'host') this.cb.onPuzzleSync?.();
        }
        this.pushHud();
      }
    }
    // 冲出中央铁门 = 撤离成功
    if (f.gateOpen && !this.selfEscaped && !this.selfDowned
      && this.player.z > pz.gatePos.z + 0.9 && Math.abs(this.player.x) < 2.4) {
      this.escapedExit = '操场中央铁门';
      if (this.netRole === 'solo') this.forceWin();
      else if (this.netRole === 'host') this.recordEscape(this.selfId, '操场中央铁门');
      else this.cb.onPuzzleAction?.('escapedGate');
      this.selfEscaped = true;
    }
  }

  /**
   * 应用一次拾取（共享进度）：钥匙/纸条计数全队同步，物品在所有人画面消失；
   * 纸条只弹拾取者自己。已拾取则忽略（幂等）。
   * 返回是否真正应用（房主据此决定是否广播）。
   */
  applyPickup(kind: PickupKind, id: number, byLocal: boolean, byName = '', pickerId = ''): boolean {
    if (kind === 'key') {
      const key = this.castle.keys[id];
      if (!key || key.taken) return false;
      key.taken = true;
      key.group.visible = false;
      this.keysCollected++;
      this.audio.pickup();
      if (this.keysCollected >= CASTLE.totalKeys) {
        this.castle.doorChains.visible = false;
        this.showMessage(this.mapId === 'hospital'
          ? '10 张门禁卡集齐了！快回 1F 急诊大门刷卡！'
          : this.mapId === 'school'
            ? '10 把钥匙集齐了！快回中庭南校门铁闸！'
            : '10 把钥匙集齐了！快回 1F 正门！');
      } else if (byLocal) {
        this.showMessage(`拿到${this.theme.itemName}（${this.keysCollected}/${CASTLE.totalKeys}）——它好像听见了……`);
      } else {
        this.showMessage(`${byName || '队友'} 拿到了${this.theme.itemName}（${this.keysCollected}/${CASTLE.totalKeys}）`);
      }
      // 拿钥匙的声响引来怪物警觉（只有房主/单人跑 AI；位置取拾取者）
      if (this.netRole !== 'guest') {
        const picker = pickerId ? this.remotes.get(pickerId) : undefined;
        const at = byLocal ? this.player : picker?.target;
        if (at) {
          const g = this.ghosts.reduce((a, b) => (a.pos.distanceTo(at) <= b.pos.distanceTo(at) ? a : b));
          g.alert = Math.max(g.alert, 0.45);
          g.lastKnown.copy(at);
          g.searching = false;
          if (g.state === 'patrol') this.setMonsterState(g, 'alert');
        }
      }
    } else if (kind === 'note') {
      const note = this.castle.notes[id];
      if (!note || note.taken) return false;
      note.taken = true;
      note.group.visible = false;
      this.notesFound++;
      if (byLocal) {
        this.audio.notePickup();
        this.readingNote = { title: note.title, text: note.text };
      } else {
        this.showMessage(`${byName || '队友'} 找到了一份${this.theme.noteName}（${this.notesFound}/8）`);
      }
    }
    this.pushHud();
    return true;
  }


  /**
   * 进柜目击判定（公平规则，Ma 2026-12-23）：
   * 只有近距离亲眼看见（同层、≤12m、无遮挡、正对视线内）才锁定柜子，
   * 锁定 20 秒内赶到柜前挠门警告 2 秒，超时放弃；
   * 远距离/余光/隔墙追击只搜查该区域，不锁定、绝不隔柜抓人；
   * 没被看见躲藏绝对不抓。返回是否被任一女鬼锁定。
   */
  private evaluateHideSighting(pos: THREE.Vector3, w: Wardrobe, targetId: string): boolean {
    const locks = targetId === this.selfId
      ? this.sawLocks
      : (this.remoteSawLocks.get(targetId) ?? this.remoteSawLocks.set(targetId, new Map()).get(targetId)!);
    locks.clear();
    let locked = false;
    for (const g of this.ghosts) {
      const dist = g.pos.distanceTo(pos);
      const sameFloor = Math.abs(g.pos.y - pos.y) < 2.2;
      const los = sameFloor && hasLineOfSight(
        this.castle.colliders, g.pos.x, g.pos.y, g.pos.z, pos.x, pos.y, pos.z);
      const fx = -Math.sin(g.yaw), fz = -Math.cos(g.yaw);
      const facingDot = dist > 0.01
        ? fx * ((pos.x - g.pos.x) / dist) + fz * ((pos.z - g.pos.z) / dist) : 1;
      if (los && dist <= 12 && (facingDot > 0.15 || dist < 3.4)) {
        locks.set(g, this.elapsed + 20); // 赶到太晚（20 秒）放弃锁定
        g.lastKnown.copy(w.front);
        g.alert = Math.max(g.alert, 0.85);
        g.loseTimer = 0;
        locked = true;
      } else if ((los && dist <= 20) || (g.state !== 'patrol' && dist <= 14 && sameFloor)) {
        // 远处瞥见/余光/隔墙追到附近：只搜查柜子周边区域，不锁定
        const ang = Math.random() * Math.PI * 2;
        g.lastKnown.set(w.front.x + Math.cos(ang) * 3, w.front.y, w.front.z + Math.sin(ang) * 3);
        g.alert = Math.max(g.alert, 0.5);
        g.loseTimer = 0;
        if (g.state === 'patrol') this.setMonsterState(g, 'alert');
        g.searching = false;
        this.pathTo(g, g.lastKnown);
      }
    }
    if (targetId === this.selfId) this.sawEnterWardrobe = locked;
    return locked;
  }

  /** 挠门警告期间冲出柜子：女鬼扑空硬直 + 玩家短暂免伤加速，清锁定 */
  private scratchEscape(targetId: string): boolean {
    let escaped = false;
    for (const g of this.ghosts) {
      if (g.scratchT > 0 && g.scratchTargetId === targetId) {
        g.scratchT = 0;
        g.scratchTargetId = '';
        g.stunT = Math.max(g.stunT, 1.4); // 扑空硬直
        g.alert = Math.min(g.alert, 0.55);
        if (g.state === 'chase') this.setMonsterState(g, 'alert');
        escaped = true;
      }
    }
    if (escaped) {
      this.invuln.set(targetId, Math.max(this.invulnLeft(targetId), 1.5));
      if (targetId === this.selfId) this.sawLocks.clear();
      else this.remoteSawLocks.delete(targetId);
    }
    return escaped;
  }

  private clearHideLocks() {
    this.sawLocks.clear();
    this.remoteSawLocks.clear();
    this.sawEnterWardrobe = false;
    for (const g of this.allGhosts) { g.scratchT = 0; g.scratchTargetId = ''; }
  }

  /**
   * 点按躲藏（Ma 2026-12-23：删躲藏键/按钮，改点衣柜）：
   * 躲藏中点屏幕任意处出来；未躲藏时射线点中衣柜本体且在可躲藏
   * 距离内（柜门前 1.95m、同层、无墙遮挡）才躲进去，距离外点柜不进。
   * ndc 为归一化设备坐标（-1..1），桌面点击传 (0,0) 准星处。
   */
  tapWardrobe(ndcX: number, ndcY: number): boolean {
    if (this.phase !== 'playing' || this.readingNote || this.selfDowned) return false;
    if (this.hiddenIn) { this.toggleHide(); return true; }
    if (!this.grounded) return false; // 空中点柜不钻（防瞬移穿模）
    // 点按射线 vs 衣柜包围盒（不用网格 raycast：静态合并/剔除后网格不可靠）
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3(ndcX, ndcY, 0.5)
      .unproject(this.camera).sub(origin).normalize();
    for (const w of this.castle.wardrobes) {
      const dFront = Math.hypot(w.front.x - this.player.x, w.front.z - this.player.z);
      if (dFront > 1.95 || Math.abs(w.pos.y - this.player.y) > 2.2) continue;
      const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
      const fl = Math.hypot(fx, fz) || 1;
      const ux = fx / fl, uz = fz / fl; // 柜门朝向
      const sx = -uz, sz = ux; // 柜体横向
      const scale = fl / 1.15; // 古堡放大倍数（医院 1）
      const hw = 0.85 * scale, hd = 0.48 * scale, hh = this.floorH * 0.68;
      // 射线变换到柜体本地坐标（横向/朝向/高度）做 slab 相交
      const ox = origin.x - w.pos.x, oz = origin.z - w.pos.z;
      const lo = [ox * sx + oz * sz, ox * ux + oz * uz, origin.y - w.pos.y];
      const ld = [dir.x * sx + dir.z * sz, dir.x * ux + dir.z * uz, dir.y];
      const half = [hw, hd, hh];
      let tMin = 0, tMax = Infinity, hit = true;
      for (let i = 0; i < 3; i++) {
        const loI = i === 2 ? 0 : -half[i];
        const hiI = half[i];
        if (Math.abs(ld[i]) < 1e-8) {
          if (lo[i] < loI || lo[i] > hiI) { hit = false; break; }
        } else {
          let t1 = (loI - lo[i]) / ld[i], t2 = (hiI - lo[i]) / ld[i];
          if (t1 > t2) [t1, t2] = [t2, t1];
          tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
          if (tMin > tMax) { hit = false; break; }
        }
      }
      if (!hit) continue;
      // 隔墙点柜不进：玩家到柜门前须通视（目标点朝玩家偏移 0.5m，
      // 个别柜 front 点压在墙柱碰撞盒里，直连 front 会误判隔墙）
      const toPx = this.player.x - w.front.x, toPz = this.player.z - w.front.z;
      const toPl = Math.hypot(toPx, toPz) || 1;
      if (!hasLineOfSight(
        this.castle.colliders,
        this.player.x, this.player.y, this.player.z,
        w.front.x + (toPx / toPl) * 0.5, w.pos.y, w.front.z + (toPz / toPl) * 0.5,
      )) continue;
      // 点中的就是这只柜：直接按该柜躲藏（不走最近柜判定，避免点 A 进 B）
      this.crouched = false;
      this.evaluateHideSighting(this.player, w, this.selfId);
      this.hiddenIn = w;
      if (this.wardrobeState.get(w.id)?.open) this.toggleWardrobeDoor(w.id); // 躲入自动关门才算躲藏
      this.player.set(w.pos.x, w.pos.y, w.pos.z);
      this.vy = 0;
      this.grounded = true;
      this.yaw = Math.atan2(-fx, -fz);
      this.hideBaseYaw = this.yaw;
      this.pitch = 0;
      this.hideWardrobeFront(w);
      this.audio.wardrobe(false);
      this.showMessage(this.sawEnterWardrobe
        ? '它看见你躲进来了！挠门时点屏幕冲出去！'
        : w.kind === 'bed'
          ? '屏住呼吸……贴着地板看她的脚'
          : this.mapId === 'hospital'
            ? '屏住呼吸……透过百叶缝观察'
            : '屏住呼吸……透过门缝观察');
      this.pushHud();
      return true;
    }
    return false;
  }

  /** 躲藏切换：躲进最近的衣柜 / 离开衣柜（点按衣柜触发，见 tapWardrobe） */
  toggleHide() {
    if (this.phase !== 'playing' || this.readingNote || this.selfDowned) return;
    if (!this.hiddenIn && !this.grounded) return; // 空中不能钻柜（会瞬移穿模）
    if (this.hiddenIn) {
      const w = this.hiddenIn;
      const escaped = this.scratchEscape(this.selfId);
      this.hiddenIn = null;
      this.sawLocks.clear();
      this.sawEnterWardrobe = false;
      this.restoreWardrobeFront();
      this.player.copy(this.safeWardrobeExit(w));
      this.player.y = w.pos.y;
      this.vy = 0;
      this.grounded = true;
      this.audio.wardrobe(true);
      this.showMessage(escaped ? '冲出来了！她扑空了——快跑！' : w.kind === 'bed' ? '你悄悄钻出床底/暗角' : `你悄悄钻出${this.theme.hideName}`);
      this.pushHud();
      return;
    }
    const target = this.currentInteractable(true);
    if (!target || target.kind !== 'wardrobe') return;
    this.crouched = false; // 躲进柜子取消蹲下，出柜恢复站立
    const w = this.castle.wardrobes[target.id];
    this.evaluateHideSighting(this.player, w, this.selfId);
    this.hiddenIn = w;
    if (this.wardrobeState.get(w.id)?.open) this.toggleWardrobeDoor(w.id);
    this.player.set(w.pos.x, w.pos.y, w.pos.z);
    this.vy = 0;
    this.grounded = true;
    // 面朝柜门外（门缝视角）
    const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
    this.yaw = Math.atan2(-fx, -fz);
    this.hideBaseYaw = this.yaw;
    this.pitch = 0;
    // 3D 柜门在镜头正前方约 0.4m 会挡住缝外画面：隐藏柜门正面件，CSS 木门板替代
    this.hideWardrobeFront(w);
    this.audio.wardrobe(false);
    this.showMessage(this.sawEnterWardrobe
      ? '它看见你躲进来了！挠门时点屏幕冲出去！'
      : this.mapId === 'hospital'
        ? '屏住呼吸……透过百叶缝观察'
        : '屏住呼吸……透过门缝观察');
    this.pushHud();
  }

  /**
   * 出柜落点：front 点可能压在墙柱/家具碰撞盒里（巡检实测多柜 pen>0.2），
   * 直接传送进去会穿模再被推出。在 front 周围螺旋搜索最近的无碰撞站立点。
   */
  private safeWardrobeExit(w: { front: THREE.Vector3; pos: THREE.Vector3 }): THREE.Vector3 {
    const R = 0.3;
    const clear = (x: number, z: number) => {
      for (const c of this.castle.colliders) {
        if (c.maxY <= w.pos.y + 0.38 || c.minY >= w.pos.y + 1.68) continue;
        const sh = c.blocksSight ? 0.015 : 0.05;
        const cx = Math.max(c.minX + sh, Math.min(x, c.maxX - sh));
        const cz = Math.max(c.minZ + sh, Math.min(z, c.maxZ - sh));
        if (Math.hypot(x - cx, z - cz) < R - 0.02) return false;
      }
      return true;
    };
    if (clear(w.front.x, w.front.z)) return w.front.clone();
    // 优先沿柜门朝向外移，再环形搜索
    const fx = w.front.x - w.pos.x, fz = w.front.z - w.pos.z;
    const fl = Math.hypot(fx, fz) || 1;
    for (let r = 0.25; r <= 1.6; r += 0.25) {
      const ox = w.front.x + (fx / fl) * r, oz = w.front.z + (fz / fl) * r;
      if (clear(ox, oz)) return new THREE.Vector3(ox, w.pos.y, oz);
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const x = w.front.x + Math.cos(ang) * r, z = w.front.z + Math.sin(ang) * r;
        if (clear(x, z)) return new THREE.Vector3(x, w.pos.y, z);
      }
    }
    return w.front.clone();
  }

  /** 隐藏衣柜正面件（双门 + 门板 + 把手，本地 z>0.3），缝外走廊/怪物正常可见 */
  private hideWardrobeFront(w: Wardrobe) {
    this.restoreWardrobeFront();
    const parent = w.doorL.parent;
    const parts = new Set<THREE.Object3D>([w.doorL, w.doorR]);
    if (parent) {
      for (const child of parent.children) {
        if (child.position.z > 0.3) parts.add(child);
      }
    }
    for (const p of parts) {
      if (p.visible) {
        p.visible = false;
        this.hiddenFrontParts.push(p);
      }
    }
  }

  private restoreWardrobeFront() {
    for (const p of this.hiddenFrontParts) p.visible = true;
    this.hiddenFrontParts = [];
  }

  // ---------------- 内部 ----------------
  private setPhase(p: GamePhase) {
    this.phase = p;
    if (p !== 'playing') this.audio.stopScream(); // 被抓/胜利/暂停/菜单：持续尖叫停下
    this.cb.onPhase(p);
    this.pushHud();
  }

  private showMessage(msg: string) {
    this.message = msg;
    this.messageTimer = 4.2;
    this.pushHud();
  }

  private resetWorld(ghostSpawnSeed = this.makeGhostSpawnSeed()) {
    // 联机出生点横向错开，避免队友叠在一起（单人 spawnIndex=0 原位置不变）
    // 联机出生错开但都在吊桥净宽内（旧 ±2.8 直行撞护城河栏/门楼塔，像无形墙）
    const spawnOffsets: [number, number][] = [[0, 0], [-1.05, 0], [1.05, 0], [0, 0.95]];
    const [spawnX, spawnDz] = spawnOffsets[this.spawnIndex] ?? [0, 0];
    // 新古堡出生在城堡外前庭（0,0,22.6），面朝北仰视城堡，过吊桥从半升铁栅下进正门大厅
    // 医院出生在 1F 正门大厅（0,0,11.5），面朝北向大厅/走廊，急诊大门在身后南墙
    if (this.mapId === 'house') this.player.set(spawnX * 0.4, 4, -4.35 + spawnDz * 0.4); // 旧宅玄关守夜,面朝屋内(南)
    else this.player.set(spawnX + (this.mapId === 'school' ? -2.6 : 0), 0, this.mapId === 'castle' ? CASTLE_NEW.spawn.z + spawnDz
      : this.mapId === 'school' ? 7.6 + spawnDz : 11.5 + spawnDz); // 学校出生错开升旗台,第一眼看中庭立面纵深
    // 出生楼层立刻对齐(学校/古堡/医院1F=0,旧宅玄关=1),HUD与小地图同源不先显2F
    this.stableFloor = clamp(Math.round(this.player.y / this.floorH), 0, this.floorCount - 1);
    this.currentFloorIdx = this.stableFloor;
    this.yaw = this.mapId === 'school' ? -0.16 : this.mapId === 'house' ? 1.9 : 0; // 旧宅出生面朝屋内(南),第一眼看客厅纵深不对墙 // 学校微斜构图;其余面朝北进门
    this.pitch = 0;
    this.keysCollected = 0;
    this.puzzle = emptyPuzzle();
    this.castleQ = emptyCastleQuest();
    this.hospQ = emptyHospitalQuest();
    this.houseQ = emptyHouseQuest();
    this.houseEventT = 18;
    this.questHoldT = 0;
    this.uvOn = false;
    this.candleMode = this.mapId === 'house';
    this.puzzlePad = '';
    this.codes = puzzleCodes(ghostSpawnSeed);
    this.drawUvDigits();
    this.applyPuzzleVisuals();
    this.buildQuestProps();
    if (this.mapId !== 'school') {
      // 新流替代捡钥匙：旧钥匙隐藏不拾取
      for (const k of this.castle.keys) { k.taken = true; k.group.visible = false; }
    }
    this.switchProgress = 0;
    this.switchUnlocked = false;
    this.alarmT = 0;
    this.escapedExit = '';
    this.escapedMap.clear();
    this.selfEscaped = false;
    for (const se of this.castle.sideExits ?? []) se.lampMat.emissive.setHex(0xff2a1e);
    for (const sp of this.castle.switchPoints ?? []) {
      sp.lampMat.emissive.setHex(0xffa51e);
      sp.lampMat.emissiveIntensity = 0.25;
    }
    for (const mat of this.castle.alarmMats ?? []) mat.emissiveIntensity = 0.06;
    this.elapsed = 0;
    this.hiddenIn = null;
    this.clearHideLocks();
    this.keysDown.clear();
    this.restoreWardrobeFront();
    this.crouched = false;
    this.crouchBlend = 0;
    this.stamina = 1;
    this.danger = 0;
    this.endTimer = -1;
    this.jumpscareT = 0;
    this.jumpscareGhost = null;
    for (const g of this.ghosts) g.rig.faceFull.visible = false;
    this.renderer.toneMappingExposure = this.baseExposure;
    this.vy = 0;
    this.grounded = true;
    this.jumpGroundY = 0;
    this.landDip = 0;
    this.pressure = 0;
    this.notesFound = 0;
    this.readingNote = null;
    this.candleDim = 0;
    this.clearDownedState();
    this.eventTimer = 25 + Math.random() * 25;
    this.resetFakeGhosts(); // 拐角假女鬼点位按当前地图重置（本地触发）
    this.applyKeyLayout(ghostSpawnSeed); // 每局钥匙位置随机（联机房主种子全队一致）
    for (const n of this.castle.notes) {
      n.taken = false;
      n.group.visible = true;
    }
    for (const p of this.portraits) p.rotation.z = 0; // 画像歪斜复位
    this.wardrobeState.clear();
    for (const w of this.castle.wardrobes) { w.doorL.rotation.y = 0; w.doorR.rotation.y = 0; }
    this.roomDoorState.clear();
    for (const door of this.castle.roomDoors) {
      if (this.mapId === 'school' && this.doorLocked(door.id)) { // 解谜锁定门初始全关挂锁；无关门走随机开合
        this.roomDoorState.set(door.id, { open: false, anim: 0 });
        syncRoomDoorCollider(door, 0);
        door.pivot.rotation.y = door.pivot.userData.baseRy as number;
        continue;
      }
      this.roomDoorState.set(door.id, { open: door.initialAnim > 0.3, anim: door.initialAnim });
      syncRoomDoorCollider(door, door.initialAnim);
      const e = door.initialAnim * door.initialAnim * (3 - 2 * door.initialAnim);
      door.pivot.rotation.y = (door.pivot.userData.baseRy as number) + door.swing * e * DOOR_OPEN_ANGLE;
    }
    this.allGhosts.forEach((g, i) => { g.rig.group.visible = i < this.ghosts.length; });
    this.castle.doorChains.visible = true;
    // 1 个女鬼每局随机出生：随机一层，房间/位置/朝向每局不同（种子可同步联机全队）；
    // 巡逻层 = 出生层，听声/追击越层、搜寻结束回出生层巡逻
    this.ghostSpawnSeed = ghostSpawnSeed >>> 0;
    const spawns = this.pickGhostSpawns(this.ghostSpawnSeed);
    this.lastGhostSpawnKey = spawns
      .map((p) => `${p.floor}:${p.room}@${p.x.toFixed(1)},${p.z.toFixed(1)}`)
      .sort()
      .join('|');
    this.ghosts.forEach((g, i) => {
      const s = spawns[i];
      g.pos.set(s.x, s.y, s.z);
      g.yaw = s.yaw;
      g.homeFloor = s.floor;
      g.spawnRoom = s.room;
      g.state = 'patrol';
      g.alert = 0;
      g.path = [];
      g.pathIdx = 0;
      g.waitTimer = 2 + i;
      g.searchLeft = 0;
      g.searching = false;
      g.speedNow = 0;
      g.staring = false;
      g.netTarget = null;
      g.anchorPos.copy(g.pos); g.anchorT = 0; g.directBlockedT = 0;
      g.detour = []; g.stuckT = 0; g.progressT = 0; g.progressBest = Infinity; g.stallT = 0;
      this.pickPatrolTarget(g);
    });
    console.info(
      `[CastleEscape] 女鬼出生 seed=${this.ghostSpawnSeed} `
      + spawns.map((s) => `${s.floor + 1}F ${s.room}(${s.x.toFixed(1)},${s.z.toFixed(1)})`).join(' / '),
    );
    this.updateCulling();
  }

  private nearestGhost(): Ghost {
    return this.ghosts.reduce((a, b) => (a.pos.distanceTo(this.player) <= b.pos.distanceTo(this.player) ? a : b));
  }
  private worstGhostState(): MonsterState {
    if (this.ghosts.some((g) => g.state === 'chase')) return 'chase';
    if (this.ghosts.some((g) => g.state === 'alert')) return 'alert';
    return 'patrol';
  }
  private monsterDist(): number {
    return this.nearestGhost().pos.distanceTo(this.player);
  }

  private currentInteractable(includeWardrobe: boolean): { kind: 'key' | 'note' | 'wardrobe' | 'door' | 'switch' | 'sideexit' | 'puzzle'; id: number; d: number } | null {
    type Kind = 'key' | 'note' | 'wardrobe' | 'door' | 'switch' | 'sideexit' | 'puzzle';
    let best: { kind: Kind; id: number; d: number } | null = null;
    const consider = (kind: Kind, id: number, pos: THREE.Vector3, range: number) =>
      considerXYZ(kind, id, pos.x, pos.y, pos.z, range);
    // 坐标版：每帧提示扫描 65 扇门+解谜点，旧版每门 new Vector3 造成 GC 抖动
    const considerXYZ = (kind: Kind, id: number, x: number, y: number, z: number, range: number) => {
      const dx = x - this.player.x, dz = z - this.player.z;
      const d = Math.hypot(dx, dz);
      if (d < range && Math.abs(y - this.player.y) < 2.2 && (!best || d < best.d)) best = { kind, id, d };
    };
    // 躲藏键（includeWardrobe=true）只认衣柜：纸条/钥匙就摆在柜门前时
    // 不能把躲藏判定抢走（古堡 2F 主卧衣柜曾因此躲不进去）
    if (includeWardrobe) {
      for (const w of this.castle.wardrobes) consider('wardrobe', w.id, w.front, 1.85);
      return best;
    }
    for (const k of this.castle.keys) {
      if (k.taken) continue;
      if (k.inWardrobe !== undefined) {
        if (!this.wardrobeOpen(k.inWardrobe)) continue; // 柜门关着摸不到
        // 柜内钥匙按柜门前站立点判定（与衣柜提示同半径 1.85）：
        // 钥匙在柜内深处（离柜前点约 1.07m），若按钥匙坐标 2.0m 判定，
        // 玩家在提示出现处按交互会因够不到钥匙而误关柜门（Ma 3F ⑩捡不了）
        consider('key', k.id, this.castle.wardrobes[k.inWardrobe].front, 1.85);
      } else {
        consider('key', k.id, k.pos, 2.0);
      }
    }
    for (const n of this.castle.notes) if (!n.taken) consider('note', n.id, n.pos, 1.9);
    // 普通门改点一下门开关（tapDoor），不再占用交互按钮/提示
    // 解谜点（501锁具/402撬门等贴门点）优先于房门本身
    const questPts = this.mapId === 'school' ? null : this.questPoints();
    const puzzleCount = this.mapId === 'school'
      ? (this.castle.puzzle?.points.length ?? 0) : (questPts?.length ?? 0);
    for (let i = 0; i < puzzleCount; i++) {
      if (this.mapId === 'school') {
        const pid = this.castle.puzzle!.points[i].id;
        if ((pid === 'lock501' && this.puzzle.principal) || (pid === 'pry402' && this.puzzle.pry)) continue;
      }
      const px = this.mapId === 'school' ? this.castle.puzzle!.points[i].pos.x : questPts![i].x;
      const py = this.mapId === 'school' ? this.castle.puzzle!.points[i].pos.y : questPts![i].y;
      const pz = this.mapId === 'school' ? this.castle.puzzle!.points[i].pos.z : questPts![i].z;
      const d = Math.hypot(px - this.player.x, pz - this.player.z);
      if (d < 2.3 && Math.abs(py - this.player.y) < 2.2
        && (!best || d < best.d + 0.5)) {
        best = { kind: 'puzzle', id: i, d };
      }
    }
    consider('door', 0, this.castle.doorPos, 2.5);
    if (this.mapId === 'school' && this.castle.puzzle) {
      this.castle.puzzle.points.forEach((pt, i) => {
        if (pt.id === 'uvLamp' && this.puzzle.uv) return;
        if (pt.id === 'lock501' && this.puzzle.principal) return; // 已解锁:交互归还房门开关
        if (pt.id === 'pry402' && this.puzzle.pry) return;
        consider('puzzle', i, pt.pos, pt.id === 'gate' ? 2.8 : 2.3);
      });
      for (const se of this.castle.sideExits ?? []) consider('sideexit', se.id, se.pos, 2.3);
    } else {
      this.questPoints().forEach((pt, i) => {
        considerXYZ('puzzle', i, pt.x, pt.y, pt.z, 2.5);
      });
    }
    return best;
  }

  private updatePrompt() {
    if (this.selfDowned) {
      this.prompt = '';
      this.promptAction = '';
      return;
    }
    const reviveNear = this.reviveTargetNear();
    if (reviveNear) {
      this.prompt = `长按复活 ${reviveNear.name}（4.5 秒，松手中断）`;
      this.promptAction = 'interact';
      return;
    }
    if (this.readingNote) {
      this.prompt = '';
      this.promptAction = '';
      return;
    }
    if (this.hiddenIn) {
      this.prompt = this.hiddenIn.kind === 'bed' ? '点一下屏幕钻出床底/暗角' : `点一下屏幕离开${this.theme.hideName}`;
      this.promptAction = '';
      return;
    }
    const th = this.theme;
    const ward = this.currentInteractable(true);
    const other = this.currentInteractable(false);
    // 古堡正门外引导（半升铁栅下直接走入，不用蹲/不用交互）
    if (this.mapId === 'castle' && this.player.z > 14.2 && this.player.y < 2 && !ward && (!other || other.kind === 'door')) {
      this.prompt = this.keysCollected >= CASTLE.totalKeys
        ? '铁栅已升起——穿过正门逃出去！'
        : '穿过吊桥，从半升铁栅下走进正门（不用蹲）';
      this.promptAction = '';
      return;
    }
    if (ward && ward.kind === 'wardrobe' && (!other || other.kind === 'door' || ward.d <= other.d + 0.25)) {
      if (this.castle.wardrobes[ward.id]?.kind === 'bed') {
        this.promptAction = 'interact';
        this.prompt = '点按床底/暗角躲藏';
        return;
      }
      const open = this.wardrobeState.get(ward.id)?.open ?? false;
      const keyIn = this.castle.keys.find((k) => k.inWardrobe === ward.id && !k.taken);
      this.promptAction = 'interact';
      this.prompt = open && keyIn && this.wardrobeOpen(ward.id)
        ? `交互拾取柜内${th.itemName} · 点按柜体躲藏`
        : open
          ? `交互关上${th.hideName} · 点按柜体躲藏（关门才算躲好）`
          : `交互打开${th.hideName}搜索 · 点按柜体躲藏`;
      return;
    }
    const t = other;
    if (!t) { this.prompt = ''; this.promptAction = ''; return; }
    this.promptAction = 'interact';
    if (t.kind === 'puzzle') {
      if (this.mapId === 'school') {
        const pt = this.castle.puzzle?.points[t.id];
        this.prompt = pt ? this.puzzlePrompt(pt.id) : '';
      } else {
        const pt = this.questPoints()[t.id];
        this.prompt = pt ? this.questPrompt(pt.id) : '';
      }
    }
    else if (t.kind === 'key') this.prompt = `拾取${th.itemName}（${this.keysCollected}/${CASTLE.totalKeys}）`;
    else if (t.kind === 'note') this.prompt = `阅读${th.noteName}`;
    else if (t.kind === 'switch') {
      const sp = (this.castle.switchPoints ?? []).find((e) => e.id === t.id);
      this.prompt = this.switchUnlocked
        ? '侧门已解锁——看方向指示去最近的侧门'
        : this.keysCollected >= 7
          ? `长按交互合闸 · ${sp?.name ?? ''}（${Math.round(this.switchProgress * 100)}%，松手保留进度）`
          : `合闸点 · ${sp?.name ?? ''}（集齐 7 ${th.itemUnit}${th.itemName}后可合闸）`;
    } else if (t.kind === 'sideexit') {
      const se = (this.castle.sideExits ?? []).find((e) => e.id === t.id);
      this.prompt = this.mapId === 'school'
        ? (this.puzzle.sideOpen ? '操场侧门已开——冲出去！'
          : this.puzzle.tape ? '交互推开操场侧门（警报会响，她会狂暴）'
            : '通往操场的侧门锁着——需要大门解锁卡')
        : this.switchUnlocked
        ? `交互推开${se?.name ?? '侧门'}，逃出去！`
        : `${se?.name ?? '侧门'}锁死（${this.keysCollected >= 7 ? '先去合闸点合闸' : `集齐 7 ${th.itemUnit}${th.itemName}后合闸解锁`}）`;
    }
    else if (this.mapId === 'school') {
      this.prompt = '南校门焊死了——只能走侧门去操场';
    } else if (this.mapId === 'hospital') {
      this.prompt = '急诊大门锁死——撤离走后院救护车铁门';
    } else {
      this.prompt = '正门封印锁死——净化四件真遗物后冲外庭中央铁门';
    }
  }

  private cachedJournal(): JournalEntry[] {
    const key = this.mapId === 'school'
      ? `s|${JSON.stringify(this.puzzle)}|${this.codes.fuse}|${this.codes.truth}`
      : this.mapId === 'castle'
        ? `c|${JSON.stringify(this.castleQ)}|${this.ghostSpawnSeed}`
        : `h|${JSON.stringify(this.hospQ)}`;
    if (key !== this.hudJournalKey) {
      this.hudJournalKey = key;
      this.hudJournal = this.mapId === 'school'
        ? journalEntries(this.puzzle, this.codes)
        : this.mapId === 'castle'
          ? castleJournal(this.castleQ, this.ghostSpawnSeed)
          : this.mapId === 'house' ? houseJournal(this.houseQ) : hospitalJournal(this.hospQ);
    }
    return this.hudJournal;
  }

  private pushHud() {
    this.cb.onHud({
      mapId: this.mapId,
      keys: this.keysCollected,
      floor: this.currentFloorIdx + 1,
      prompt: this.prompt,
      promptAction: this.promptAction,
      danger: this.danger,
      hidden: !!this.hiddenIn,
      flashlight: true, // 手电常亮
      candle: this.candleMode,
      monsterState: this.worstGhostState(),
      message: this.message,
      elapsed: this.elapsed,
      pressure: this.pressure,
      noteTitle: this.readingNote?.title ?? '',
      noteText: this.readingNote?.text ?? '',
      notesFound: this.notesFound,
      floorKeysFound: this.castle.keys.filter(
        (k) => k.floor === clamp(Math.round(this.player.y / this.floorH), 0, this.floorCount - 1) && k.taken,
      ).length,
      floorKeysTotal: this.castle.keys.filter(
        (k) => k.floor === clamp(Math.round(this.player.y / this.floorH), 0, this.floorCount - 1),
      ).length,
      noise: this.hiddenIn ? 0 : Math.max(
        this.crouched && this.noiseTier > 0
          ? 0.15 // 蹲行脚步声很小，声响条只亮一格
          : [0, 0.3, 0.55, 1][this.noiseTier] ?? 0,
        this.noisePulse > 0 ? 0.9 : 0,
      ),
      crouched: this.crouched && !this.hiddenIn,
      downedSelf: this.selfDowned,
      spectateLabel: this.selfDowned
        ? (this.spectateTarget()?.info.name ?? '死亡点周围')
        : '',
      nearestMateDist: (() => {
        const mates = this.aliveMates();
        if (!mates.length) return -1;
        return Math.round(Math.min(...mates.map((r) => r.pos.distanceTo(this.player))) * 10) / 10;
      })(),
      canRevive: !!this.reviveTargetNear(),
      reviveTargetName: this.reviveTargetNear()?.name ?? '',
      reviveProgress: (() => {
        for (const d of this.downed.values()) {
          if (d.progress > 0 && (d.id === this.selfId || d.rescuerId === this.selfId)) return d.progress;
        }
        return 0;
      })(),
      invuln: Math.round(this.invulnLeft(this.selfId) * 10) / 10,
      rescueMarkers: [...this.downed.values()]
        .filter((d) => d.id !== this.selfId)
        .map((d) => {
          const dx = d.pos.x - this.player.x, dz = d.pos.z - this.player.z;
          let rel = Math.atan2(-dx, -dz) - this.yaw;
          while (rel > Math.PI) rel -= Math.PI * 2;
          while (rel < -Math.PI) rel += Math.PI * 2;
          return {
            name: d.name,
            floor: clamp(Math.round(d.pos.y / this.floorH) + 1, 1, this.floorCount),
            dist: Math.round(Math.hypot(dx, dz) * 10) / 10,
            angle: Math.round((-rel * 180) / Math.PI), // 0 正前方，+ 右
          };
        }),
      difficulty: this.difficulty,
      ghostCount: this.ghosts.length,
      exitGuide: this.exitGuideState(),
      switchProgress: this.switchProgress,
      switchUnlocked: this.switchUnlocked,
      alarm: this.alarmT > 0,
      escapedExit: this.escapedExit,
      escapedList: [...this.escapedMap.entries()].map(([id, exit]) => ({
        name: id === this.selfId ? '你' : (this.playerInfos.find((p) => p.id === id)?.name ?? '队友'),
        exit,
      })),
      puzzle: this.mapId !== 'school' ? {
        objective: this.mapId === 'castle' ? castleObjective(this.castleQ) : this.mapId === 'house' ? houseObjective(this.houseQ) : hospitalObjective(this.hospQ),
        journal: this.cachedJournal(),
        hasUv: false,
        uvOn: false,
        items: this.mapId === 'castle'
          ? [...(this.castleQ.lighter ? ['仪式打火机'] : []),
             ...(this.castleQ.carrying >= 0 ? ['携遗物'] : [])]
          : [...(this.hospQ.toolbox && !this.hospQ.power ? ['工具箱'] : []),
             ...(this.hospQ.battery && !this.hospQ.power ? ['备用电池'] : []),
             ...(this.hospQ.badge ? ['院长工牌'] : []),
             ...(this.hospQ.chip && !this.hospQ.console_ ? ['主控芯片'] : [])],
        pad: '' as const,
        gateProgress: this.mapId === 'castle' ? this.castleQ.gateProgress : this.mapId === 'house' ? this.houseQ.gateProgress : this.hospQ.gateProgress,
        gateOpen: this.mapId === 'castle' ? this.castleQ.gateOpen : this.mapId === 'house' ? this.houseQ.gateOpen : this.hospQ.gateOpen,
        enraged: this.mapId === 'castle' ? this.castleQ.purified.length >= 4 : this.mapId === 'house' ? this.houseQ.exorcised : this.hospQ.console_,
      } : {
        objective: puzzleObjective(this.puzzle),
        journal: this.cachedJournal(),
        hasUv: this.puzzle.uv,
        uvOn: this.uvOn,
        items: [
          ...(this.puzzle.uv ? ['UV 紫光灯'] : []),
          ...(this.puzzle.fuse && !this.puzzle.power ? ['保险丝'] : []),
          ...(this.puzzle.tape ? ['真相录音带', '大门解锁卡'] : []),
        ],
        pad: this.puzzlePad,
        gateProgress: this.puzzle.gateProgress,
        gateOpen: this.puzzle.gateOpen,
        enraged: this.puzzle.sideOpen && !this.puzzle.gateOpen,
      },
    });
  }

  // ---- 碰撞：圆 vs AABB，轴分离移动 ----
  /** 身体高度：站立 1.72m / 蹲下 1.12m（空中自动站立） */
  private bodyHeight(): number { return this.crouched && this.grounded ? 1.12 : 1.72; }

  /**
   * 玩家胶囊水平碰撞。地面：小台阶(≤0.38)自动跨、低家具(≤0.92)自动迈上；
   * 空中：与地面同规则但不给跨步/迈上容差——脚底低于家具顶面就被侧面挡住，
   * 身体全高(脚底→头顶)参与判定，门框/楼梯底/吊柜在头高处同样挡人。
   * （旧版空中也跳过低家具+只看脚高，是跳跃穿模主因。）
   */
  private collides(x: number, z: number, feetY: number, airborne = false): boolean {
    const r = CASTLE.playerR;
    const height = this.bodyHeight();
    for (const c of this.castle.colliders) {
      // 台阶实体容差 0.45：医院窄梯第二级高 0.4，容差 0.38 时梯脚被挡死（圆半径先够到第二级）
      if (c.maxY <= feetY + (c.tag === 'stairbody' && !airborne ? 0.45 : airborne ? 0.03 : 0.38)) continue;
      if (c.minY >= feetY + height - 0.02) continue; // 完全在头顶之上
      if (airborne && c.tag === 'rail' && feetY > this.jumpGroundY + 0.5) continue; // 跳起收腿翻栏杆
      if (!airborne && !c.blocksSight && c.tag !== 'rail' && c.maxY <= feetY + 0.92) continue; // 地面自动迈上低家具
      const [cx, cz] = colliderClosest(c, x, z);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /** 胶囊最大穿透深度（已嵌入时允许朝减小穿透方向滑出，不粘死在口袋里） */
  private penetration(x: number, z: number, feetY: number, airborne = false): number {
    const r = CASTLE.playerR;
    const height = this.bodyHeight();
    let pen = 0;
    for (const c of this.castle.colliders) {
      if (c.maxY <= feetY + (c.tag === 'stairbody' && !airborne ? 0.45 : airborne ? 0.03 : 0.38)) continue;
      if (c.minY >= feetY + height - 0.02) continue;
      if (airborne && c.tag === 'rail' && feetY > this.jumpGroundY + 0.5) continue;
      if (!airborne && !c.blocksSight && c.tag !== 'rail' && c.maxY <= feetY + 0.92) continue;
      const [cx, cz] = colliderClosest(c, x, z);
      const d = Math.hypot(x - cx, z - cz);
      if (d < r) pen = Math.max(pen, r - d);
    }
    return pen;
  }

  /** 头顶碰撞：上升时脚底最高能到哪（门框/楼梯斜底/吊柜下沿），无遮挡返回 Infinity */
  private ceilingFeetLimit(x: number, z: number, feetY: number): number {
    const r = CASTLE.playerR * 0.85;
    const height = this.bodyHeight();
    let limit = Infinity;
    for (const c of this.castle.colliders) {
      if (c.minY <= feetY + 0.9 || c.minY > feetY + height + 1.3) continue;
      const [cx, cz] = colliderClosest(c, x, z);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) limit = Math.min(limit, c.minY - height);
    }
    return limit;
  }

  /** 空中/落地后把胶囊从碰撞体里水平推出（防边缘半身嵌入），多轮迭代 */
  private resolvePlayerAir() {
    const r = CASTLE.playerR;
    const height = this.bodyHeight();
    for (let pass = 0; pass < 4; pass++) {
      let any = false;
      for (const c of this.castle.colliders) {
        if (c.tag === 'stairbody') continue; // 台阶实体不推出（梯脚会被第二级台阶推回，医院窄梯实测）
        if (c.maxY <= this.player.y + 0.03 || c.minY >= this.player.y + height - 0.02) continue;
        if (!this.grounded && c.tag === 'rail' && this.player.y > this.jumpGroundY + 0.5) continue; // 翻栏杆中不推出
        // 站在家具顶面上时支撑家具不推出（顶面与碰撞顶差 ≤0.3 的床/沙发等）
        if (this.grounded && c.maxY <= this.player.y + 0.32) continue;
        const [cx, cz] = colliderClosest(c, this.player.x, this.player.z);
        let dx = this.player.x - cx, dz = this.player.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        any = true;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          this.player.x = cx + (dx / d) * r;
          this.player.z = cz + (dz / d) * r;
        } else {
          const sh = 0.015;
          const left = this.player.x - (c.minX + sh), right = (c.maxX - sh) - this.player.x;
          const near = this.player.z - (c.minZ + sh), far = (c.maxZ - sh) - this.player.z;
          const m = Math.min(left, right, near, far);
          if (m === left) this.player.x = c.minX + sh - r;
          else if (m === right) this.player.x = c.maxX - sh + r;
          else if (m === near) this.player.z = c.minZ + sh - r;
          else this.player.z = c.maxZ - sh + r;
        }
      }
      if (!any) break;
    }
    // 口袋振荡兜底：多轮推出仍嵌入（箱堆/墙角夹缝）时，在近处扫描无碰撞点落脚；
    // 目的地与中点都须无碰撞，防止扫描穿墙
    const airborne = !this.grounded;
    if (this.collides(this.player.x, this.player.z, this.player.y, airborne)) {
      outer: for (const d of [0.15, 0.3, 0.45, 0.6, 0.8]) {
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2;
          const tx = this.player.x + Math.cos(a) * d;
          const tz = this.player.z + Math.sin(a) * d;
          const midX = (this.player.x + tx) / 2, midZ = (this.player.z + tz) / 2;
          const midInBox = this.castle.colliders.some((c) =>
            c.maxY > this.player.y + 0.03 && c.minY < this.player.y + height - 0.02
            && midX > c.minX && midX < c.maxX && midZ > c.minZ && midZ < c.maxZ);
          if (!this.collides(tx, tz, this.player.y, airborne) && !midInBox) {
            this.player.x = tx;
            this.player.z = tz;
            break outer;
          }
        }
      }
    }
  }

  /** 女鬼/远端玩家圆碰撞（防长发裙摆/模型穿墙穿家具）：与玩家同规则按脚高过滤 */
  /** 点到锁定门门扇线段距离过近 = 挡（女鬼/寻路节点不得贴进锁门门框） */
  private lockedDoorNear(x: number, z: number, feetY: number, r: number): boolean {
    if (this.mapId !== 'school') return false;
    for (const d of this.castle.roomDoors) {
      if (!this.doorLocked(d.id)) continue;
      if (Math.abs(feetY - d.floor * this.floorH) > 2) continue;
      const tx = -d.nz, tz = d.nx, hw = d.width / 2;
      const ax = d.x - tx * hw, az = d.z - tz * hw;
      const bx = d.x + tx * hw, bz = d.z + tz * hw;
      const abx = bx - ax, abz = bz - az;
      const t = clamp(((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz || 1), 0, 1);
      const dx = x - (ax + abx * t), dz = z - (az + abz * t);
      if (dx * dx + dz * dz < (r + 0.12) * (r + 0.12)) return true;
    }
    return false;
  }

  /** 线段是否穿过锁定门（寻路边禁用，巡逻/追击绕行或停门外） */
  private crossesLockedDoor(ax: number, az: number, ay: number, bx: number, bz: number): boolean {
    if (this.mapId !== 'school') return false;
    const seg = (p1x: number, p1z: number, p2x: number, p2z: number,
      p3x: number, p3z: number, p4x: number, p4z: number) => {
      const d = (p2x - p1x) * (p4z - p3z) - (p2z - p1z) * (p4x - p3x);
      if (Math.abs(d) < 1e-9) return false;
      const t = ((p3x - p1x) * (p4z - p3z) - (p3z - p1z) * (p4x - p3x)) / d;
      const u = ((p3x - p1x) * (p2z - p1z) - (p3z - p1z) * (p2x - p1x)) / d;
      return t > 0.02 && t < 0.98 && u >= 0 && u <= 1;
    };
    for (const d of this.castle.roomDoors) {
      if (!this.doorLocked(d.id)) continue;
      if (Math.abs(ay - d.floor * this.floorH) > 2) continue;
      const tx = -d.nz, tz = d.nx, hw = d.width / 2 + 0.1;
      if (seg(ax, az, bx, bz, d.x - tx * hw, d.z - tz * hw, d.x + tx * hw, d.z + tz * hw)) return true;
    }
    return false;
  }

  private circleCollides(x: number, z: number, feetY: number, r: number, minTop = 0.25): boolean {
    if (this.lockedDoorNear(x, z, feetY, r)) return true;
    for (const c of this.castle.colliders) {
      if (c.tag === 'stairbody') continue; // 女鬼浮上楼梯，台阶实体不挡（防卡梯）
      if (c.maxY < feetY + minTop || c.minY > feetY + 1.9) continue;
      const [cx, cz] = colliderClosest(c, x, z);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /** 把圆从碰撞体里推出（远端玩家插值切角时贴墙滑行，不钻进墙） */
  private resolveCircle(pos: THREE.Vector3, r: number) {
    // 多轮迭代：桌椅之间口袋位推出一个不能又陷进另一个
    for (let pass = 0; pass < 4; pass++) {
    for (const c of this.castle.colliders) {
      if (c.tag === 'stairbody') continue; // 台阶实体不推出（女鬼/远端玩家在梯上）
      if (c.maxY < pos.y + 0.25 || c.minY > pos.y + 1.9) continue;
      const [cx, cz] = colliderClosest(c, pos.x, pos.z);
      let dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x = cx + (dx / d) * r;
        pos.z = cz + (dz / d) * r;
      } else {
        const sh = 0.015;
        const left = pos.x - (c.minX + sh), right = (c.maxX - sh) - pos.x;
        const near = pos.z - (c.minZ + sh), far = (c.maxZ - sh) - pos.z;
        const m = Math.min(left, right, near, far);
        if (m === left) pos.x = c.minX + sh - r;
        else if (m === right) pos.x = c.maxX - sh + r;
        else if (m === near) pos.z = c.minZ + sh - r;
        else pos.z = c.maxZ - sh + r;
      }
    }
    }
  }

  /**
   * 攀爬辅助：空中贴近可站立家具边缘且顶面可达时登上顶面。
   * 条件：顶面在当前脚高 -0.05..+0.55m、顶面不高于起跳面 1.6m、
   * 玩家中心距顶面矩形 ≤0.52m、移动方向朝向家具中心。
   * 登上时把玩家向顶面内侧带 0.3m 站稳。返回是否成功。
   */
  private tryMantle(): boolean {
    const feetY = this.player.y;
    for (const st of this.castle.standables) {
      if (st.topY < feetY - 0.05 || st.topY > feetY + 0.24) continue; // 脚已接近顶面才扒，防半身穿进家具被吸上去
      if (st.topY > this.jumpGroundY + 1.6) continue;
      const dx = this.player.x - st.cx, dz = this.player.z - st.cz;
      if (dx * dx + dz * dz > 9) continue;
      // 世界→家具本地坐标（与 groundCandidates 同变换）
      const lx = dx * st.cos - dz * st.sin;
      const lz = dx * st.sin + dz * st.cos;
      const ex = Math.max(0, Math.abs(lx) - st.hw);
      const ez = Math.max(0, Math.abs(lz) - st.hd);
      const edgeDist = Math.hypot(ex, ez);
      if (edgeDist > 0.45) continue;
      // 朝向家具中心移动（或已在顶面上方）
      const toCx = st.cx - this.player.x, toCz = st.cz - this.player.z;
      const toLen = Math.hypot(toCx, toCz);
      if (toLen > 0.25) {
        const dot = (this.lastMoveDir.x * toCx + this.lastMoveDir.z * toCz) / toLen;
        if (dot < 0.25) continue;
      }
      // 登上：落到顶面并向内侧带一点站稳（不穿墙：目标点先验碰撞）
      const inX = toLen > 0.01 ? (toCx / toLen) * Math.min(0.34, toLen) : 0;
      const inZ = toLen > 0.01 ? (toCz / toLen) * Math.min(0.34, toLen) : 0;
      const tx = this.player.x + inX, tz = this.player.z + inZ;
      if (!this.collides(tx, tz, st.topY, true)) {
        this.player.x = tx;
        this.player.z = tz;
      } else if (this.collides(this.player.x, this.player.z, st.topY, true)) {
        continue; // 落点与内侧都嵌入：不扒，正常落回地面
      }
      this.player.y = st.topY;
      this.vy = 0;
      this.grounded = true;
      this.landDip = Math.max(this.landDip, 0.05);
      this.audio.landThud();
      return true;
    }
    return false;
  }

  private land(ground: number) {
    const fallSpeed = -this.vy;
    const fallHeight = this.jumpGroundY - ground;
    this.player.y = ground;
    this.vy = 0;
    this.grounded = true;
    this.audio.landThud();
    if (fallHeight >= 2.2) {
      // 翻栏杆跳下整层：巨响（女鬼听觉半径约 14m）+ 镜头大沉 + 僵直 0.4 秒
      this.landDip = 0.24;
      this.noisePulse = 1.1;
      this.landNoiseHard = true;
      this.landNoiseBig = true;
      this.landStun = 0.4;
      this.audio.landThud();
    } else {
      this.landDip = clamp(0.05 + fallSpeed * 0.011, 0.06, 0.15);
      this.landNoiseBig = false;
      // 落地声脉冲：跳跃落地最大声（听觉半径 10.5m），走下家具小落差声响减半
      if (fallSpeed > 2.4) {
        this.noisePulse = 0.65;
        this.landNoiseHard = true;
      } else if (fallSpeed > 1.2) {
        this.noisePulse = 0.45;
        this.landNoiseHard = false;
      }
    }
  }

  private movePlayer(dt: number) {
    if (this.selfDowned || this.selfEscaped) {
      (this as { _sprinting?: boolean })._sprinting = false;
      this.noiseTier = 0; // 倒地者不能移动/不出声引鬼
      this.noisePulse = 0;
      return;
    }
    if (this.hiddenIn) {
      (this as { _sprinting?: boolean })._sprinting = false;
      this.noiseTier = 0; // 躲柜里静止不出声
      return;
    }
    if (this.landStun > 0) {
      // 高处落地僵直：0.4 秒不能移动（视角可转），代价换逃命捷径
      this.landStun = Math.max(0, this.landStun - dt);
      this.noiseTier = 0;
      if (this.noisePulse > 0) this.noisePulse = Math.max(0, this.noisePulse - dt);
      return;
    }
    let ix = this.joyInput.x;
    let iy = this.joyInput.y;
    // 移动走键位配置；方向键保留为备用（设置里注明）
    if (this.keysDown.has(this.keybinds.forward) || this.keysDown.has('ArrowUp')) iy += 1;
    if (this.keysDown.has(this.keybinds.back) || this.keysDown.has('ArrowDown')) iy -= 1;
    if (this.keysDown.has(this.keybinds.left) || this.keysDown.has('ArrowLeft')) ix -= 1;
    if (this.keysDown.has(this.keybinds.right) || this.keysDown.has('ArrowRight')) ix += 1;
    const mag = Math.hypot(ix, iy);
    const moving = mag >= 0.05;
    // 卡死3秒穿过:有移动输入却3秒没离开0.35m -> 沿移动方向穿过堵点落到空位
    if (moving && this.grounded) {
      if (Math.hypot(this.player.x - this.playerStuckAnchor.x, this.player.z - this.playerStuckAnchor.z) > 0.35) {
        this.playerStuckAnchor = { x: this.player.x, z: this.player.z };
        this.playerStuckT = 0;
      } else {
        this.playerStuckT += dt;
        if (this.playerStuckT >= 3) {
          this.playerStuckT = 0;
          const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
          const rx = -fz, rz = fx;
          const mx = fx * (iy / Math.max(1, mag)) + rx * (ix / Math.max(1, mag));
          const mz = fz * (iy / Math.max(1, mag)) + rz * (ix / Math.max(1, mag));
          for (const d of [1.2, 1.6, 2.0, 2.4, 0.8]) {
            const tx = this.player.x + mx * d, tz = this.player.z + mz * d;
            if (!this.collides(tx, tz, this.player.y)) {
              this.player.x = tx; this.player.z = tz;
              this.playerStuckAnchor = { x: tx, z: tz };
              break;
            }
          }
        }
      }
    } else {
      this.playerStuckT = 0;
      this.playerStuckAnchor = { x: this.player.x, z: this.player.z };
    }
    let sprinting = false;

    if (moving) {
      const nx = ix / Math.max(1, mag), ny = iy / Math.max(1, mag);
      const sneaking = this.keysDown.has(this.keybinds.sneak);
      // 奔跑意图：Shift 键，或摇杆推满（键盘 WASD 的 mag=1 不算奔跑，
      // 否则电脑端一走路就奔跑、蹲下也会被误判自动站起）
      const joyMag = Math.hypot(this.joyInput.x, this.joyInput.y);
      const sprintInput = this.keysDown.has(this.keybinds.sprint) || joyMag > 0.92;
      // 蹲着不能奔跑：有奔跑意图（Shift / 摇杆推满）自动站起再跑
      if (this.crouched && sprintInput && !sneaking
        && this.ceilingFeetLimit(this.player.x, this.player.z, this.player.y) >= this.player.y - 0.02) {
        this.crouched = false;
        this.pushHud();
      }
      const wantSprint = !sneaking && !this.crouched && sprintInput;
      sprinting = wantSprint && this.stamina > 0.05;
      if (sprinting) this.stamina = Math.max(0, this.stamina - dt / 4.5);
      else this.stamina = Math.min(1, this.stamina + dt / 6);

      const boost = (this.invulnLeft(this.selfId) > 0 ? 1.35 : 1) * (this.mapId === 'castle' ? 1.18 : 1); // 古堡放大跑图速度略提 // 复活后 3 秒加速
      const speed = (this.crouched
        ? Math.min(sneaking ? 1.25 : 1.6, 1.9 * Math.min(1, mag)) // 蹲行慢速（约慢走）
        : sneaking
          ? Math.min(1.7, 3.8 * Math.min(1, mag)) // 静步慢走无声
          : (sprinting ? 5.35 : 3.8) * Math.min(1, mag)) * boost;
      // 脚步声分级（女鬼听觉）：静步 0 / 蹲行或轻推慢走 1（蹲行半径另算 2.5m）
      // / 正常走 2 / 奔跑 3；空中无声
      this.noiseTier = !this.grounded || sneaking ? 0
        : this.crouched ? 1
          : sprinting ? 3 : speed < 2.1 ? 1 : 2;
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      // 前方向 (-sin, -cos)，右方向 (cos, -sin)；奔跑跳保持水平速度
      let vx = (-sin * ny + cos * nx) * speed;
      let vz = (-cos * ny - sin * nx) * speed;
      // 陡梯手感：上坡略慢（前方地面明显更高时 ×0.85），下坡不加速不滑
      if (this.grounded && speed > 0.1) {
        const ahead = groundHeightAt(
          this.player.x + (vx / speed) * 0.55,
          this.player.z + (vz / speed) * 0.55,
          this.player.y + 0.6, { furniture: false },
        );
        if (ahead > this.player.y + 0.12) { vx *= 0.85; vz *= 0.85; }
      }

      if (speed > 0.1) {
        const inv = 1 / Math.max(0.001, Math.hypot(vx, vz));
        this.lastMoveDir.x = vx * inv;
        this.lastMoveDir.z = vz * inv;
      }
      const steps = Math.max(1, Math.ceil((speed * dt) / 0.12));
      const sdt = dt / steps;
      // 若已陷进碰撞体（落地/被挤进家具角口袋），先推出；仍陷住则向周围
      // 扫描第一个可站位置滑出（优先移动方向），绝不粘死卡脚
      if (this.grounded && this.collides(this.player.x, this.player.z, this.player.y)) {
        this.resolveCircle(this.player, CASTLE.playerR);
        if (this.collides(this.player.x, this.player.z, this.player.y)) {
          const baseA = Math.atan2(vz, vx);
          outer: for (const d of [0.25, 0.45, 0.7, 1.0]) {
            for (let k = 0; k < 16; k++) {
              const a = baseA + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
              const tx = this.player.x + Math.cos(a) * d;
              const tz = this.player.z + Math.sin(a) * d;
              if (!this.collides(tx, tz, this.player.y)) {
                this.player.x = tx; this.player.z = tz;
                break outer;
              }
            }
          }
        }
      }
      for (let i = 0; i < steps; i++) {
        // 水平碰撞按实际脚底高度：跳到家具顶面以上可进入其平面范围落上去，
        // 地面时仍被家具侧面挡住；墙/衣柜/书架等高件始终挡
        const feetRef = this.player.y;
        const airborne = !this.grounded;
        const startX = this.player.x, startZ = this.player.z;
        const curPen = this.penetration(this.player.x, this.player.z, feetRef, airborne);
        const canMove = (nx: number, nz: number) => !this.collides(nx, nz, feetRef, airborne)
          || (curPen > 0.01 && this.penetration(nx, nz, feetRef, airborne) < curPen - 0.004);
        const tryX = this.player.x + vx * sdt;
        if (canMove(tryX, this.player.z)) this.player.x = tryX;
        const tryZ = this.player.z + vz * sdt;
        if (canMove(this.player.x, tryZ)) this.player.z = tryZ;
        // 凸角脱困：斜贴家具/墙角时轴分离两向都被挡会粘住，
        // 改试把速度旋转 ±35°/±60° 沿角滑过去（仍朝目标方向分量为正）
        const moved = Math.hypot(this.player.x - startX, this.player.z - startZ);
        const want = Math.hypot(vx, vz) * sdt;
        if (want > 0.001 && moved < want * 0.3) {
          for (const deg of [35, -35, 60, -60, 85, -85, 90, -90, 120, -120]) { // 含绕栏杆端头角的切向/回退滑行
            const a = (deg * Math.PI) / 180;
            const ca = Math.cos(a), sa = Math.sin(a);
            const sx2 = (vx * ca - vz * sa) * sdt;
            const sz2 = (vx * sa + vz * ca) * sdt;
            if (canMove(startX + sx2, startZ + sz2)) {
              this.player.x = startX + sx2;
              this.player.z = startZ + sz2;
              break;
            }
          }
          // 仍无进展（家具口袋边缘）：向移动方向半圆扫描可站位置滑出，
          // 中点也须可站，防止穿墙瞬移
          if (!airborne && Math.hypot(this.player.x - startX, this.player.z - startZ) < want * 0.1) { // 空中禁止扫描瞬移脱困（穿墙）
            const baseA = Math.atan2(vz, vx);
            outer2: for (const d of [0.35, 0.55, 0.85]) {
              for (let k = 0; k < 13; k++) {
                const a = baseA + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
                const tx = startX + Math.cos(a) * d;
                const tz = startZ + Math.sin(a) * d;
                if (!this.collides(tx, tz, feetRef)
                  && !this.collides((startX + tx) / 2, (startZ + tz) / 2, feetRef)) {
                  this.player.x = tx; this.player.z = tz;
                  break outer2;
                }
              }
            }
          }
        }
        // 外墙内面钳制到碰撞半径内侧防相机切进墙（新古堡 68×48 含外前庭 / 医院 68×28）
        if (this.mapId === 'hospital') {
          this.player.x = clamp(this.player.x, -HOSPITAL.halfW + 0.61, HOSPITAL.halfW - 0.61);
          this.player.z = clamp(this.player.z, -HOSPITAL.halfD + 0.61, HOSPITAL.halfD - 0.61);
        } else if (this.mapId === 'house') {
          this.player.x = clamp(this.player.x, -7.39, 7.39);
          this.player.z = clamp(this.player.z, -20.64, 5.64);
        } else if (this.mapId === 'school') {
          // 学校含操场 z[-19,56]，铁门外撤离区到 58.5（旧代码误用古堡钳制把人拉回 z=23.39）
          this.player.x = clamp(this.player.x, -29.39, 29.39);
          this.player.z = clamp(this.player.z, -18.39, 58.5);
        } else {
          this.player.x = clamp(this.player.x, -CASTLE_NEW.halfW + 0.61, CASTLE_NEW.halfW - 0.61);
          this.player.z = clamp(this.player.z, -CASTLE_NEW.halfD + 0.61, CASTLE_NEW.halfD - 0.61);
        }
        if (this.grounded) {
          // 地面跟随（楼梯坡面/家具顶面 lerp）；容差 1.0 走动自动迈上低家具跨过，不卡在桌椅口袋
          const ground = groundHeightAt(this.player.x, this.player.z, this.player.y, { tolerance: 1.0 });
          if (ground < this.player.y - 0.45) {
            // 走下家具边缘/平台边缘：自然坠落到地面
            this.grounded = false;
            this.vy = 0;
            this.jumpGroundY = this.player.y;
          } else if (ground > this.player.y) {
            // 上楼/迈上家具：高度限速跟随（≤3.2m/s），逐级平滑上升，
            // 不再因容差选中上层楼板而瞬移上楼（Ma 真机东南塔梯瞬移根因）
            this.player.y = Math.min(ground, this.player.y + 3.2 * sdt);
          } else {
            this.player.y = lerp(this.player.y, ground, Math.min(1, sdt * 14));
            if (Math.abs(this.player.y - ground) < 0.02) this.player.y = ground;
          }
          // 自动迈上低家具后推出仍高于脚底的相邻碰撞体（椅子旁桌体等），不半身嵌入
          this.resolvePlayerAir();
        }
      }

      if (this.grounded) {
        // 走路晃动 + 脚步声（空中不播）；蹲行步频慢、脚步声小
        this.bobPhase += dt * (sprinting ? 11.5 : this.crouched ? 6.2 : 8.6);
        this.stepAcc += speed * dt;
        if (this.stepAcc > (sprinting ? 2.9 : this.crouched ? 1.7 : 2.3)) {
          this.stepAcc = 0;
          this.audio.playerStep(sprinting,
            this.crouched ? 0.3
              : this.keysDown.has(this.keybinds.sneak) ? 0.25
                : this.noiseTier === 1 ? 0.55 : 1);
        }
      }
    } else {
      this.noiseTier = 0; // 站着不动完全安全
      this.stamina = Math.min(1, this.stamina + dt / 6);
      if (this.grounded) {
        const ground = groundHeightAt(this.player.x, this.player.z, this.player.y, { tolerance: 1.0 });
        if (ground > this.player.y) this.player.y = Math.min(ground, this.player.y + 3.2 * dt);
        else {
          this.player.y = lerp(this.player.y, ground, Math.min(1, dt * 14));
          if (Math.abs(this.player.y - ground) < 0.02) this.player.y = ground;
        }
        this.resolvePlayerAir();
      }
    }

    // 垂直物理：抛物线积分，落回地面/楼梯坡面/家具顶面。
    // 子步进（≤1/120s）+ 扫掠落地：手机掉帧 dt 大时一帧下落可达 0.4m，
    // 单步采样会穿过台阶顶面隧道掉层；子步内逐段判定跨过地面即落。
    if (!this.grounded) {
      const sub = Math.max(1, Math.ceil(dt / (1 / 120)));
      const sdt2 = dt / sub;
      for (let si = 0; si < sub && !this.grounded; si++) {
      const prevY = this.player.y;
      this.vy -= 18 * sdt2;
      this.player.y += this.vy * sdt2;
      if (this.vy > 0) {
        // 头顶碰撞：撞门框/楼梯底/吊柜下沿立刻止升，不穿头
        const ceil = this.ceilingFeetLimit(this.player.x, this.player.z, prevY);
        if (this.player.y > ceil) { this.player.y = Math.max(prevY, ceil); this.vy = 0; }
      }
      // 攀爬辅助（扒上去）：跳跃中贴近家具边缘、顶面在脚下 0.55m 内且
      // 朝家具移动时，自动顺势登上顶面——解决 1.0m 箱盖/1.1m 柜台
      // 侧面碰撞把人挡在半空跳不上去的问题。衣柜/更衣柜顶未注册
      // 可站立，不会被扒上；顶面高过起跳面 1.6m 的也不触发。
      if (this.vy < 2.6 && this.tryMantle()) {
        // 已登上顶面
      } else if (this.vy <= 2.6) { // 上升末段脚已低于坡面也判定落地，防冲坡穿台阶
        // 落地采样以坠落前高度为参考+小容差：真跳到的顶面才落，
        // 跳不到的高度不会把玩家吸上去；楼梯上跳落回坡面不穿层。
        // 脚下五点采样（中心+四向 0.22m）：站在台阶边缘跳起落下时
        // 中心点滑出梯段边也不会漏掉脚下台阶整层掉下去。
        // 容差 0.65：楼梯上跳向平台时脚高可能略低于平台顶面就已越过边缘，
        // 容差太小会把平台排除、只剩 1F 地面而穿层掉下去（Ma 报楼梯跳穿模根因）。
        // 上限钳制 jumpGroundY+1.18：跳不到的家具顶面仍不会被吸上去。
        const landGround = (gx: number, gz: number) => {
          const g = groundHeightAt(gx, gz, prevY, { tolerance: 1.05 });
          return g > this.jumpGroundY + 1.18
            ? groundHeightAt(gx, gz, prevY, { tolerance: 0.12 }) : g;
        };
        let ground = landGround(this.player.x, this.player.z);
        for (const [ox, oz] of [[0.22, 0], [-0.22, 0], [0, 0.22], [0, -0.22]] as const) {
          const g2 = landGround(this.player.x + ox, this.player.z + oz);
          // 五点采样只补台阶边缘（与中心地面差 ≤0.45），不把人吸到旁边家具顶上半身嵌入
          if (g2 > ground && g2 <= ground + 0.45) ground = g2;
        }
        // 扫掠落地：脚高跨过顶面才落；向上吸附容差收紧（上升冲坡 0.65 / 下落 0.3），
        // 不再脚低于顶面 1m 还被吸上去穿过家具侧面
        const snapAllow = this.vy > 0 ? 0.65 : 0.3;
        if (this.player.y <= ground && prevY >= ground - snapAllow) this.land(ground);
      }
      if (!this.grounded && this.player.y < 0) this.land(0); // 安全兜底
      this.resolvePlayerAir(); // 每子步推出嵌入（家具边缘/墙角/栏杆落地）
      }
    }

    if (this.noisePulse > 0) this.noisePulse = Math.max(0, this.noisePulse - dt);
    (this as { _sprinting?: boolean })._sprinting = sprinting && this.grounded && moving;
  }

  private get sprinting(): boolean {
    return !!(this as { _sprinting?: boolean })._sprinting;
  }

  /** 压迫感 / 随机环境事件（阅读纸条时不推进）；手电无限电量 */
  /** 四图拐角假女鬼触发点：[trigger, spawn]（trigger=玩家转过拐角的位置，spawn=盲区现身位） */
  private fakeGhostTable(): [number, number, number, number, number, number][] {
    switch (this.mapId) {
      case 'school': return [
        [-21.5, 0, -6.5, -21.5, 0, -9.8],   // 1F 西走廊转北走廊拐角
        [21.5, 4, 8, 21.5, 4, 11],          // 2F 东走廊南端楼梯口
        [24, 8, -9.75, 27.5, 8, -9.75],     // 3F 北走廊东端
        [0, 12, -9.8, 0, 12, -13.5],        // 4F 北中央楼梯口
        [-24, 16, -9.75, -27.5, 16, -9.75], // 5F 北走廊西端
      ];
      case 'castle': return [
        [-24.5, 0, 8.25, -27.5, 0, 8.25],   // 1F 西南塔梯门口盲区
        [24.5, 0, -16.25, 27.5, 0, -16.25], // 1F 东北塔梯门口盲区
        [0, 5.4, -13.2, 0, 5.4, -16.8],     // 2F 中央大楼梯口
        [-18.8, 5.4, 4.8, -18.8, 5.4, 1.6], // 2F 西庭院连廊拐角
        [24.5, 10.8, 8.25, 27.5, 10.8, 8.25], // 3F 东南塔梯门口盲区
      ];
      case 'hospital': return [
        [-25, 0, 8, -27.3, 0, 8],           // 1F 南走廊西端（西南梯口）
        [-25, 0, -8, -27.3, 0, -8],         // 1F 北走廊西端（西北梯口）
        [-13, 4, -3.5, -16.2, 4, -3.5],     // 2F 医护更衣室门口盲区
        [25, 4, -8, 27.3, 4, -8],           // 2F 北走廊东端（东北梯口）
        [25, 8, 8, 27.3, 8, 8],             // 3F 南走廊东端（东南梯口）
      ];
      case 'house': return [
        [-2.9, 4, 2.6, -2.9, 4, 5.4],       // 1F 后门走廊深处
        [-2.9, 4, 4.8, -5.2, 4, 5.2],       // 1F 书房门口盲区
        [0.6, 8, -4.6, 2.65, 8, -5.65],     // 2F 楼梯顶平台转角
        [-4.8, 8, -0.85, -7.3, 8, -0.85],   // 2F 走廊西端
        [2.5, 0, 3.2, 6.8, 0, 0.8],         // B1 地下室深处
      ];
    }
  }

  private resetFakeGhosts() {
    this.fakeGhostPts = this.fakeGhostTable().map(([tx, ty, tz, sx, sy, sz]) => ({
      trigger: [tx, ty, tz] as [number, number, number],
      spawn: [sx, sy, sz] as [number, number, number],
      cooldownLeft: 0, attemptCd: 0, fired: 0,
    }));
    this.fakeGhostT = -1;
    this.fakeGhostGlobalCd = 0;
    this.fakeGhostCount = 0;
    if (this.silhouette) {
      this.silhouette.group.visible = false;
      this.silhouette.faceFull.visible = false;
    }
    this.silhouetteT = 0;
  }

  /** 假女鬼能否触发（真鬼附近/躲柜/读线索/倒地/通关动画/开局12秒内一律不吓） */
  private fakeGhostBlocked(): boolean {
    if (this.phase !== 'playing' || this.hiddenIn || this.selfDowned || this.readingNote) return true;
    if (this.winCineT >= 0 || this.elapsed < 12 || this.fakeGhostT >= 0) return true;
    if (this.ghosts.length && this.monsterDist() < 10) return true; // 真女鬼在附近不叠吓
    if (this.ghosts.some((g) => g.state === 'chase' && g.pos.distanceTo(this.player) < 16)) return true;
    return false;
  }

  private fireFakeGhost(idx: number): boolean {
    const pt = this.fakeGhostPts[idx];
    if (!pt || !this.silhouette || pt.cooldownLeft > 0 || this.fakeGhostBlocked()) return false;
    const [sx, sy, sz] = pt.spawn;
    const rig = this.silhouette;
    this.fakeGhostFrom.set(sx, sy + 0.14, sz);
    // 向玩家扑近 0.45m（不贴到镜头里、不穿墙：扑近量小于现身距离下限）
    const dx = this.player.x - sx, dz = this.player.z - sz;
    const dl = Math.hypot(dx, dz) || 1;
    this.fakeGhostTo.set(sx + (dx / dl) * 0.45, sy + 0.14, sz + (dz / dl) * 0.45);
    rig.group.position.copy(this.fakeGhostFrom);
    rig.group.rotation.set(0, Math.atan2(dx, dz), 0); // 正面朝玩家
    rig.head.rotation.set(0.02, 0, 0.5); // 歪头正脸
    rig.armR.rotation.set(-1.55, 0, 0.16); // 双臂前伸扑脸
    rig.armL.rotation.set(-1.35, 0, -0.5);
    rig.body.rotation.x = 0.32;
    rig.facePeek.visible = false;
    rig.faceFull.visible = true; // 整张惨白脸（发缝大开）
    rig.mouth.scale.y = 1.7;
    rig.eyeLight.intensity = 2.6;
    rig.setGhostOpacity(1);
    rig.group.visible = true;
    this.fakeGhostT = 0;
    pt.cooldownLeft = 75 + Math.random() * 60; // 每点长冷却 75~135 秒
    pt.fired++;
    this.fakeGhostCount++;
    this.fakeGhostGlobalCd = 35; // 全局冷却防连环轰炸
    this.audio.fakeGhostSting();
    return true;
  }

  private updateFakeGhost(dt: number) {
    if (this.fakeGhostGlobalCd > 0) this.fakeGhostGlobalCd -= dt;
    for (const pt of this.fakeGhostPts) {
      if (pt.cooldownLeft > 0) pt.cooldownLeft -= dt;
      if (pt.attemptCd > 0) pt.attemptCd -= dt;
    }
    // 突脸进行中：扑近+抽动，0.55秒后开始消散，0.85秒全消
    if (this.fakeGhostT >= 0 && this.silhouette) {
      this.fakeGhostT += dt;
      const t = this.fakeGhostT;
      const rig = this.silhouette;
      const lunge = Math.min(1, t / 0.16);
      rig.group.position.lerpVectors(this.fakeGhostFrom, this.fakeGhostTo, lunge * lunge);
      if (Math.sin(t * 41) > 0.88) rig.group.position.x += 0.03; // 抽帧横跳
      rig.head.rotation.z = 0.5 + Math.sin(t * 13) * 0.14;
      const fade = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.3);
      rig.setGhostOpacity(fade);
      rig.eyeLight.intensity = 2.6 * fade;
      if (t >= 0.85) {
        this.fakeGhostT = -1;
        rig.group.visible = false;
        rig.faceFull.visible = false;
        rig.facePeek.visible = true;
      }
      return;
    }
    if (this.fakeGhostBlocked() || this.fakeGhostGlobalCd > 0) return;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    for (let i = 0; i < this.fakeGhostPts.length; i++) {
      const pt = this.fakeGhostPts[i];
      if (pt.cooldownLeft > 0 || pt.attemptCd > 0) continue;
      const [tx, ty, tz] = pt.trigger;
      if (Math.abs(this.player.y - ty) > 1.6) continue;
      if (Math.hypot(this.player.x - tx, this.player.z - tz) > 2.3) continue; // 转过拐角进入触发区
      const [sx, sy, sz] = pt.spawn;
      const dx = sx - this.player.x, dz = sz - this.player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.1 || dist > 3.6) continue; // 近距离突脸，不远闪不贴脸穿模
      if ((fx * dx + fz * dz) / (dist || 1) < 0.5) continue; // 朝向它才吓（背对不吓）
      if (!hasLineOfSight(this.castle.colliders, this.player.x, this.player.y, this.player.z, sx, sy, sz)) continue;
      // 随机概率：不是每次过拐角都吓；没吓中也进尝试冷却，不站着反复掷
      pt.attemptCd = 18 + Math.random() * 20;
      if (Math.random() < 0.5) this.fireFakeGhost(i);
      break;
    }
  }

  /** 测试/审计用：假女鬼点位与状态（force 绕过概率与开局等待，但尊重每点冷却） */
  fakeGhostDebug() {
    return {
      map: this.mapId, active: this.fakeGhostT >= 0, count: this.fakeGhostCount,
      globalCd: +this.fakeGhostGlobalCd.toFixed(1),
      points: this.fakeGhostPts.map((p) => ({
        trigger: p.trigger, spawn: p.spawn,
        cooldownLeft: +p.cooldownLeft.toFixed(1), fired: p.fired,
      })),
    };
  }
  forceFakeGhost(idx: number): boolean {
    const saved = this.elapsed;
    if (this.elapsed < 12) this.elapsed = 12; // 测试绕过开局等待；冷却/躲柜/真鬼附近仍尊重
    const ok = this.fireFakeGhost(idx);
    this.elapsed = saved;
    return ok;
  }

  private updateSurvival(dt: number) {
    // 压迫感：躲藏中 / 黑暗远离烛光上升，亮光或烛光附近下降（Amnesia 式表现，不致死）
    const nearCandle = this.castle.candles.some(
      (c) => c.pos.distanceToSquared(this.player) < 12.25, // 约 3.5m
    );
    if (this.hiddenIn) {
      this.pressure = clamp(this.pressure + dt * 0.045, 0, 1);
    } else if (!this.flashOn() && !nearCandle) {
      this.pressure = clamp(this.pressure + dt * 0.035, 0, 1);
    } else {
      this.pressure = clamp(this.pressure - dt * 0.09, 0, 1);
      if (this.mapId === 'house') { // 理智下降：镜头晃动+边缘暗化失焦（pressure 驱动暗角/呼吸晃）
        const low = clamp((55 - this.houseQ.sanity) / 55, 0, 1);
        this.pressure = Math.max(this.pressure, low * 0.85);
      }
    }
    // 随机环境事件：25-50s 一次，不造成伤害
    this.eventTimer -= dt;
    if (this.eventTimer <= 0) {
      this.eventTimer = 25 + Math.random() * 25;
      this.randomEvent();
    }
    if (this.candleDim > 0) this.candleDim = Math.max(0, this.candleDim - dt);
  }

  private randomEvent() {
    const roll = Math.random();
    if (roll < 0.13 && this.silhouette && this.silhouetteT <= 0 && this.fakeGhostT < 0) {
      // 远处女鬼剪影一闪而过（非实体、不抓人、1.4 秒消失）
      const cands = this.castle.waypoints.filter((w) => {
        const d = Math.hypot(w.x - this.player.x, w.z - this.player.z);
        return d > 11 && d < 19 && Math.abs(w.y - this.player.y) < 0.6
          && hasLineOfSight(this.castle.colliders, this.player.x, this.player.y, this.player.z, w.x, w.y, w.z);
      });
      if (cands.length) {
        const w = cands[(Math.random() * cands.length) | 0];
        this.silhouette.group.position.set(w.x, w.y + 0.14, w.z);
        this.silhouette.group.rotation.y = Math.atan2(this.player.x - w.x, this.player.z - w.z);
        this.silhouette.head.rotation.z = 0.55;
        this.silhouette.setGhostOpacity(0.8);
        this.silhouette.group.visible = true;
        this.silhouetteT = 1.4;
        this.audio.ghostCroak(this.panTo(new THREE.Vector3(w.x, w.y, w.z)), 0.035);
        return;
      }
      this.audio.whisper((Math.random() - 0.5) * 1.4);
    } else if (roll < 0.3) {
      if (this.mapId === 'school' && roll < 0.22) {
        this.audio.distantBell((Math.random() - 0.5) * 1.2); // 午夜远处铃声
      } else {
        this.audio.distantDoor((Math.random() - 0.5) * 1.6); // 远处门吱呀
      }
    } else if (roll < 0.45) {
      // 画像歪斜：只选当前可见（未被楼层剔除）且不太远的
      const wp = new THREE.Vector3();
      const visible = this.portraits.filter((p) => {
        let o: THREE.Object3D | null = p;
        while (o) {
          if (!o.visible) return false;
          o = o.parent;
        }
        p.getWorldPosition(wp);
        return wp.distanceTo(this.player) < 20;
      });
      if (visible.length === 0) {
        this.audio.whisper((Math.random() - 0.5) * 1.4);
        return;
      }
      const p = visible[(Math.random() * visible.length) | 0];
      const dir = Math.random() < 0.5 ? -1 : 1;
      p.rotation.z = clamp(p.rotation.z + dir * (0.14 + Math.random() * 0.18), -0.5, 0.5);
      p.getWorldPosition(wp);
      this.audio.portraitFall(this.panTo(wp));
    } else if (roll < 0.62) {
      this.candleDim = 0.6; // 烛火齐灭一瞬
    } else if (roll < 0.78) {
      this.audio.woodCreak((Math.random() - 0.5) * 1.5); // 老木结构吱呀
    } else if (roll < 0.9) {
      this.audio.drip((Math.random() - 0.5) * 1.5); // 远处滴水
    } else {
      this.audio.whisper((Math.random() - 0.5) * 1.4); // 低语
    }
  }

  // ---- 怪物 AI ----
  /**
   * 最近航点：优先与出发点通视（无墙/高家具遮挡）的节点。
   * 旧版纯距离选点会选到墙另一侧/家具里的节点，女鬼朝够不着的点直行卡在中间。
   */
  private nearestNode(pos: THREE.Vector3, clearFrom?: THREE.Vector3): number {
    let best = 0, bestD = Infinity;
    this.castle.waypoints.forEach((w, i) => {
      let d = Math.hypot(w.x - pos.x, w.z - pos.z) + Math.abs(w.y - pos.y) * 2.2;
      if (clearFrom && Math.abs(w.y - clearFrom.y) < 2.2
        && !hasLineOfSight(this.castle.colliders, clearFrom.x, clearFrom.y, clearFrom.z, w.x, w.y, w.z, { bodyBlock: true })) {
        d += 7; // 隔墙节点重罚，宁可绕远走通视节点
      }
      if (this.circleCollides(w.x, w.z, w.y, 0.3)) d += 5; // 节点埋在家具里也避开
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  /** Dijkstra：按距离选路，埋在家具/墙里的节点重罚绕开（庭院喷泉中心等） */
  private findPath(from: number, to: number): number[] {
    if (from === to) return [to];
    const nodes = this.castle.waypoints;
    const dist = new Map<number, number>([[from, 0]]);
    const prev = new Map<number, number>();
    const open = new Map<number, number>([[from, 0]]);
    const blockedCache = new Map<number, boolean>();
    const isBlocked = (i: number) => {
      let v = blockedCache.get(i);
      if (v === undefined) {
        const w = nodes[i];
        v = this.circleCollides(w.x, w.z, w.y, 0.3);
        blockedCache.set(i, v);
      }
      return v;
    };
    while (open.size > 0) {
      let cur = -1, best = Infinity;
      for (const [k, v] of open) if (v < best) { best = v; cur = k; }
      open.delete(cur);
      if (cur === to) break;
      const a = nodes[cur];
      for (const next of this.castle.edges.get(cur) ?? []) {
        const b = nodes[next];
        if (this.crossesLockedDoor(a.x, a.z, a.y, b.x, b.z)) continue; // 锁门不通，绕行/停门外
        const w = Math.hypot(b.x - a.x, b.z - a.z) + Math.abs(b.y - a.y) * 2
          + (next !== to && isBlocked(next) ? 9 : 0);
        const nd = best + w;
        if (nd < (dist.get(next) ?? Infinity)) {
          dist.set(next, nd);
          prev.set(next, cur);
          open.set(next, nd);
        }
      }
    }
    if (!prev.has(to)) return [];
    const path: number[] = [];
    let cur = to;
    while (cur !== from) {
      path.unshift(cur);
      cur = prev.get(cur)!;
    }
    return path;
  }

  private setMonsterState(g: Ghost, s: MonsterState) {
    if (g.state === s) return;
    const pan = this.panTo(g.pos);
    // 警觉/追击瞬间头猛地歪到夸张角度（身体后转，贞子式关节扭曲）
    if (s !== 'patrol') g.headTiltTarget = (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.3);
    if (s === 'chase') this.audio.chaseScream(pan);
    else if (s === 'alert' && g.state === 'patrol') this.audio.alertGrowl(pan);
    g.state = s;
    g.repathTimer = 0;
    if (s === 'alert') {
      // 到达最后已知位置后徘徊搜寻 2-3 个航点再放弃
      g.searchLeft = 2 + (Math.random() < 0.5 ? 1 : 0);
      g.searching = false;
    }
  }

  private pickPatrolTarget(g: Ghost) {
    // 跨楼层巡逻（Ma 2026-12-27 报「上了楼女鬼一直在1楼」）：旧版选点被
    // homeFloor 锁死在本层，学校合闸 homeFloor=0 后永远只巡 1F。
    // 现在巡逻覆盖全部可达楼层（锁门边在 findPath 里禁用，未解锁楼层自然去不了），
    // 并偏向玩家所在楼层：玩家在几楼，她大概率巡到几楼（走楼梯航点链上楼）。
    const nodes = this.castle.waypoints;
    const from = this.nearestNode(g.pos, g.pos);
    g.homeFloor = clamp(Math.round(g.pos.y / this.floorH), 0, this.floorCount - 1);
    const playerFloorY = Math.round(this.player.y / this.floorH) * this.floorH;
    let fallback: number[] = [];
    let anyFloor: number[] = [];
    // 玩家楼层节点池（精确本层，不含楼梯半层节点）：Ma 12-27 真机「楼上她不来」——
    // 旧版 65% 偏向+抽中远端/半层节点+巡逻只在到达才重选，玩家上楼后她还在楼下
    // 走旧目标几分钟。现在 85% 抽玩家层，且在候选里挑路径最短的（就近楼梯上楼）。
    const playerFloorNodes: number[] = [];
    nodes.forEach((w, i) => { if (Math.abs(w.y - playerFloorY) < 0.6) playerFloorNodes.push(i); });
    let bestPlayerFloor: number[] = [];
    let bestScore = Infinity;
    for (let tries = 0; tries < 48; tries++) {
      const fromPlayerFloor = playerFloorNodes.length > 0 && Math.random() < 0.85;
      const cand = fromPlayerFloor
        ? playerFloorNodes[(Math.random() * playerFloorNodes.length) | 0]
        : (Math.random() * nodes.length) | 0;
      const w = nodes[cand];
      const path = this.findPath(from, cand);
      if (path.length === 0) continue; // 不可达（含未解锁楼层）不选
      if (fallback.length === 0) fallback = path;
      const dFromMonster = Math.hypot(w.x - g.pos.x, w.z - g.pos.z) + Math.abs(w.y - g.pos.y);
      const dFromPlayer = Math.hypot(w.x - this.player.x, w.z - this.player.z) + Math.abs(w.y - this.player.y);
      if (dFromMonster <= 9 || dFromPlayer <= 6) continue;
      if (anyFloor.length === 0) anyFloor = path;
      if (fromPlayerFloor) {
        // 路径节点数近似路程；离玩家太远的目标也罚（巡到玩家活动区，不是同层另一头）
        const score = path.length * 2.2 + Math.max(0, dFromPlayer - 18) * 0.5 + Math.random() * 6;
        if (score < bestScore) { bestScore = score; bestPlayerFloor = path; }
        if (bestPlayerFloor.length > 0 && tries >= 20) break; // 抽够候选就走，别把时间花在选点
      }
    }
    g.path = bestPlayerFloor.length > 0 ? bestPlayerFloor
      : anyFloor.length > 0 ? anyFloor : fallback;
    g.pathIdx = 0;
    g.detour = [];
    g.patrolRetargetT = 10 + Math.random() * 5;
  }

  private pathTo(g: Ghost, pos: THREE.Vector3) {
    // 起点选与女鬼通视的节点、终点选与目标通视的节点（目标在家具上/柜后时落到最近可达点）
    g.path = this.findPath(this.nearestNode(g.pos, g.pos), this.nearestNode(pos, pos));
    g.pathIdx = 0;
    g.detour = [];
  }

  /** 局部网格 A*：女鬼陷进家具口袋时绕到目标航点（0.35m 网格，半径约 5.6m） */
  private localDetour(g: Ghost, target: THREE.Vector3): THREE.Vector3[] {
    const cell = 0.35, R = 16;
    const ox = g.pos.x, oz = g.pos.z, oy = g.pos.y;
    const key = (i: number, j: number) => (i + R) * (2 * R + 1) + (j + R);
    const walkable = (i: number, j: number) =>
      !this.circleCollides(ox + i * cell, oz + j * cell, oy, 0.24);
    const ti = Math.round((target.x - ox) / cell), tj = Math.round((target.z - oz) / cell);
    let goalI = Math.max(-R, Math.min(R, ti)), goalJ = Math.max(-R, Math.min(R, tj));
    if (!walkable(goalI, goalJ)) {
      // 目标格被家具占：找最近可走格
      let bd = Infinity;
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
        if (!walkable(i, j)) continue;
        const d = Math.hypot(i - ti, j - tj);
        if (d < bd) { bd = d; goalI = i; goalJ = j; }
      }
    }
    const open = new Map<number, number>();
    const came = new Map<number, number>();
    const gScore = new Map<number, number>([[key(0, 0), 0]]);
    open.set(key(0, 0), Math.hypot(goalI, goalJ));
    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]] as const;
    let found = -1;
    let bestCell = key(0, 0), bestH = Math.hypot(goalI, goalJ);
    while (open.size > 0) {
      let cur = -1, best = Infinity;
      for (const [k, v] of open) if (v < best) { best = v; cur = k; }
      open.delete(cur);
      const ci = Math.floor(cur / (2 * R + 1)) - R, cj = (cur % (2 * R + 1)) - R;
      const h = Math.hypot(goalI - ci, goalJ - cj);
      if (h < bestH) { bestH = h; bestCell = cur; }
      if (ci === goalI && cj === goalJ) { found = cur; break; }
      for (const [di, dj] of dirs) {
        const ni = ci + di, nj = cj + dj;
        if (Math.abs(ni) > R || Math.abs(nj) > R) continue;
        if (!walkable(ni, nj)) continue;
        const nk = key(ni, nj);
        const ng = (gScore.get(cur) ?? Infinity) + Math.hypot(di, dj);
        if (ng < (gScore.get(nk) ?? Infinity)) {
          gScore.set(nk, ng);
          came.set(nk, cur);
          open.set(nk, ng + Math.hypot(goalI - ni, goalJ - nj));
        }
      }
    }
    // 目标在网格外/被墙封死：返回最接近目标的部分路径，先逃出口袋再重新绕行
    if (found < 0) {
      if (bestCell === key(0, 0)) return [];
      found = bestCell;
    }
    const cells: [number, number][] = [];
    let cur = found;
    while (cur !== key(0, 0)) {
      cells.push([Math.floor(cur / (2 * R + 1)) - R, (cur % (2 * R + 1)) - R]);
      cur = came.get(cur)!;
      if (cur === undefined) return [];
    }
    cells.reverse();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < cells.length; i++) {
      pts.push(new THREE.Vector3(ox + cells[i][0] * cell, oy, oz + cells[i][1] * cell));
    }
    pts.push(new THREE.Vector3(ox + goalI * cell, oy, oz + goalJ * cell));
    return pts;
  }

  /** 在最后已知位置附近挑一个搜寻航点（同层、8m 内、离怪物够远、路径可达） */
  private pickSearchPoint(g: Ghost): boolean {
    const nodes = this.castle.waypoints;
    const cands: { i: number; score: number }[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const w = nodes[i];
      if (Math.abs(w.y - g.lastKnown.y) > 2.5) continue;
      const dKnown = Math.hypot(w.x - g.lastKnown.x, w.z - g.lastKnown.z);
      const dMon = Math.hypot(w.x - g.pos.x, w.z - g.pos.z);
      if (dKnown > 8 || dMon < 2.6) continue;
      cands.push({ i, score: dKnown + Math.random() * 5 });
    }
    cands.sort((a, b) => a.score - b.score);
    for (const c of cands.slice(0, 10)) {
      const path = this.findPath(this.nearestNode(g.pos, g.pos), c.i);
      if (path.length > 0) { g.path = path; g.pathIdx = 0; g.detour = []; return true; }
    }
    return false;
  }

  /** 耳边声源：玩家左右耳外0.35m，HRTF左右差明显 */
  private earPos(side: number): THREE.Vector3 {
    return new THREE.Vector3(
      this.player.x + Math.cos(this.yaw) * 0.35 * side,
      this.player.y + 1.62,
      this.player.z - Math.sin(this.yaw) * 0.35 * side);
  }
  private panTo(pos: THREE.Vector3): number {
    const dx = pos.x - this.player.x;
    const dz = pos.z - this.player.z;
    const len = Math.hypot(dx, dz) || 1;
    // 右向量 (cosYaw, -sinYaw)
    return clamp((dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw)) / len, -1, 1);
  }

  private monsterPan(): number {
    return this.panTo(this.nearestGhost().pos);
  }

  /** 学校合闸前女鬼藏匿不活动（1F 无怪）；合闸后激活 */
  ghostActive(): boolean {
    if (this.mapId === 'school') return this.puzzle.power;
    if (this.mapId === 'castle') return this.castleQ.awake;
    if (this.mapId === 'house') return this.houseQ.stage >= 1 || this.houseQ.exorcised;
    return this.hospQ.power;
  }

  private updateGhost(g: Ghost, dt: number) {
    if (!this.ghostActive()) { g.speedNow = 0; g.alert = 0; return; }
    // 感知目标：单人只有自己；联机房主感知所有玩家（自己+队友同步状态）
    // 锁定过期清理：赶到太晚放弃柜子，转搜查离开
    for (const [gg, until] of this.sawLocks) {
      if (this.elapsed > until) {
        this.sawLocks.delete(gg);
        if (gg.scratchTargetId === this.selfId) { gg.scratchT = 0; gg.scratchTargetId = ''; }
      }
    }
    this.sawEnterWardrobe = this.sawLocks.size > 0;
    for (const [rid, m] of this.remoteSawLocks) {
      for (const [gg, until] of m) {
        if (this.elapsed > until) {
          m.delete(gg);
          if (gg.scratchTargetId === rid) { gg.scratchT = 0; gg.scratchTargetId = ''; }
        }
      }
      if (m.size === 0) this.remoteSawLocks.delete(rid);
    }
    interface Target {
      id: string; pos: THREE.Vector3; hidden: boolean; saw: boolean;
      hideFront: THREE.Vector3 | null;
      lit: boolean; sprint: boolean; noiseTier: number; landNoise: boolean; landNoiseBig: boolean;
      crouch: boolean;
    }
    const targets: Target[] = (this.selfDowned || this.selfEscaped) ? [] : [{
      id: this.selfId, pos: this.player, hidden: !!this.hiddenIn,
      saw: this.sawLocks.has(g), hideFront: this.hiddenIn?.front ?? null,
      lit: this.flashOn(), sprint: this.sprinting,
      noiseTier: this.noiseTier, landNoise: this.noisePulse > 0 && this.landNoiseHard, landNoiseBig: this.landNoiseBig,
      crouch: this.crouched && !this.hiddenIn,
    }];
    if (this.netRole === 'host') {
      for (const r of this.remotes.values()) {
        if (!r.hasState || this.downed.has(r.info.id) || this.escapedMap.has(r.info.id)) continue; // 不追倒地/已逃出者
        targets.push({
          id: r.info.id, pos: r.target, hidden: r.hidden,
          saw: this.remoteSawLocks.get(r.info.id)?.has(g) ?? false,
          hideFront: r.hidden
            ? this.castle.wardrobes.reduce((best, cand) =>
              cand.pos.distanceTo(r.target) < best.pos.distanceTo(r.target) ? cand : best).front
            : null,
          lit: !r.hidden, sprint: r.sprint, // 远端手电常亮
          noiseTier: r.noiseTier, landNoise: r.landNoise, landNoiseBig: r.landNoiseBig,
          crouch: r.crouch && !r.hidden,
        });
      }
    }
    const fx = -Math.sin(g.yaw), fz = -Math.cos(g.yaw);
    let visibleTarget: Target | null = null;
    let visibleDist = Infinity;
    let visibleRate = 0;
    let heardTarget: Target | null = null;
    let heardDist = Infinity;
    let heardFloorDiff = 0;
    let heardRadius = 0;
    for (const tg of targets) {
      const dist = g.pos.distanceTo(tg.pos);
      // 蹲下更难被看见：视觉距离缩短，低家具（柜台/病床/桌子）能挡住视线，
      // 近身感知半径也缩小；当面蹲下已被锁定追击时不瞬间脱锁（靠躲柜/拉开距离）
      const sightRange = tg.crouch
        ? (tg.lit ? 11 : 8.5)
        : (tg.lit ? 17 : 12.5);
      const los = hasLineOfSight(
        this.castle.colliders,
        g.pos.x, g.pos.y, g.pos.z,
        tg.pos.x, tg.pos.y, tg.pos.z,
        tg.crouch ? { coverHeight: 0.72 } : undefined,
      );
      const facingDot = fx * ((tg.pos.x - g.pos.x) / (dist || 1))
        + fz * ((tg.pos.z - g.pos.z) / (dist || 1));
      let visible = false;
      if (!tg.hidden) {
        visible = los && dist < sightRange
          && (facingDot > 0.15 || dist < (tg.crouch ? 2.2 : 3.4));
      } else if (tg.saw) {
        visible = true; // 已锁定柜子：知道人在里面，赶去柜前挠门
      } else {
        visible = false; // 没被看见躲藏：贴到柜前也绝不锁定/不抓，只搜查离开
      }
      if (visible && dist < visibleDist) {
        visibleTarget = tg;
        visibleDist = dist;
        visibleRate = tg.hidden
          ? 2
          : (1.75 - dist / sightRange) * (tg.lit ? 1.2 : 1) * (tg.crouch ? 0.65 : 1);
      }
      // 脚步声听觉（1 只女鬼，半径不变）：蹲行 3m / 慢走 6.5m /
      // 正常走 8.5m / 奔跑 15.5m / 跳跃落地 11.5m / 坠落巨响 15m；隔墙衰减 ×0.65
      if (!tg.hidden && (tg.noiseTier > 0 || tg.landNoise)) {
        let radius = tg.landNoise ? (tg.landNoiseBig ? 15 : 11.5)
          : tg.crouch ? 3
            : [0, 6.5, 8.5, 15.5][tg.noiseTier];
        if (!los) radius *= 0.65; // 隔墙/隔家具闷声
        const floorDiff = Math.abs(g.pos.y - tg.pos.y) / this.floorH;
        if (floorDiff >= 0.75) radius *= 0.42; // 隔一层：奔跑也只剩约 6.7m
        if (floorDiff >= 1.75) radius *= 0.3; // 隔两层基本听不见
        const horiz = Math.hypot(tg.pos.x - g.pos.x, tg.pos.z - g.pos.z);
        if (horiz < radius && horiz < heardDist) {
          heardTarget = tg;
          heardDist = horiz;
          heardFloorDiff = floorDiff;
          heardRadius = radius;
        }
      }
    }
    const visible = !!visibleTarget;
    if (visibleTarget) {
      g.alert = clamp(g.alert + visibleRate * dt, 0, 1);
      g.lastKnown.copy(visibleTarget.hidden && visibleTarget.hideFront
        ? visibleTarget.hideFront : visibleTarget.pos);
      g.loseTimer = 0;
      g.searching = false;
    } else if (heardTarget) {
      // 听见脚步立刻警觉并朝声源飘来；连续脚步持续更新声源位置
      const closeness = 1 - heardDist / Math.max(1, heardRadius);
      g.alert = clamp(Math.max(g.alert, 0.46) + (0.25 + closeness * 0.75) * dt, 0, 1);
      g.lastKnown.copy(heardTarget.pos);
      if (heardFloorDiff >= 0.75) {
        // 隔层只听个大概：声源位置带偏移，她会先飘去楼梯附近搜寻
        g.lastKnown.x += Math.sin(this.elapsed * 0.7) * 3.2;
        g.lastKnown.z += Math.cos(this.elapsed * 0.53) * 3.2;
      }
      g.searching = false;
      g.loseTimer = 0;
      if (g.state === 'alert') g.repathTimer = Math.min(g.repathTimer, 0.35);
    } else {
      if (g.state !== 'chase') {
        // 警觉赶路中不衰减（Ma 12-27：听见楼上动静上楼半路放弃回楼下）：
        // 路径没走完就保持警觉，到了搜寻区找不到人才衰减
        const enRoute = g.state === 'alert' && g.pathIdx < g.path.length;
        if (enRoute) g.alert = Math.max(g.alert, 0.42);
        else {
          const decay = g.state === 'alert' ? 0.03 : 0.16;
          g.alert = clamp(g.alert - decay * dt, 0, 1);
        }
      }
      g.loseTimer += dt;
    }
    // 巡逻跟层：玩家换楼层（楼梯间动静）或定期检查时，若巡逻目标不在玩家层就重选，
    // 不再等走完楼下旧目标才想起上楼（Ma 12-27 真机根因之一）
    {
      const playerFloorY = Math.round(this.player.y / this.floorH) * this.floorH;
      const floorChanged = Math.abs(playerFloorY - g.lastPlayerFloorY) > 0.6;
      g.lastPlayerFloorY = playerFloorY;
      if (g.state === 'patrol' && this.netRole !== 'guest') {
        g.patrolRetargetT -= dt;
        const endNode = g.path.length > 0 ? this.castle.waypoints[g.path[g.path.length - 1]] : null;
        const targetOffFloor = !endNode || Math.abs(endNode.y - playerFloorY) > 0.6;
        if ((floorChanged && targetOffFloor) || (g.patrolRetargetT <= 0 && targetOffFloor)) {
          this.pickPatrolTarget(g);
        } else if (g.patrolRetargetT <= 0) {
          g.patrolRetargetT = 10 + Math.random() * 5;
        }
      }
    }
    const allHidden = targets.every((tg) => tg.hidden && !tg.saw);

    if (g.alert >= 1 && g.state !== 'chase') {
      this.setMonsterState(g, 'chase');
      this.showMessage('女鬼发现你了——跑！');
    } else if (g.state === 'chase') {
      const loseAfter = allHidden ? 2.2 : 4.5;
      if (!visible && g.loseTimer > loseAfter) {
        g.alert = 0.55;
        this.setMonsterState(g, 'alert'); // 转入搜寻（setMonsterState 内置搜寻点数）
        this.pathTo(g, g.lastKnown);
      }
    } else if (g.alert >= 0.35 && g.state === 'patrol') {
      this.setMonsterState(g, 'alert');
      this.pathTo(g, g.lastKnown);
    } else if (g.state === 'alert' && g.alert < 0.12) {
      this.setMonsterState(g, 'patrol');
      this.pickPatrolTarget(g);
    }

    // 扑空硬直：冲出柜子后女鬼愣住 1.4 秒，不移动不抓人
    if (g.stunT > 0) {
      g.stunT = Math.max(0, g.stunT - dt);
      g.speedNow = 0;
      g.alert = clamp(g.alert - 0.2 * dt, 0, 1);
      return;
    }

    // 移动（难度曲线放缓：10 把钥匙，每把巡逻 +2.5%、警觉 +2%、追击 +1.2%）
    const k = this.keysCollected;
    // 贴脸前最后 2.2m 扑击加速（双臂抓向镜头），其余速度不变
    const pouncing = g.state === 'chase' && visibleTarget && !visibleTarget.hidden
      && visibleDist < 2.2;
    const scaleMul = (this.mapId === 'castle'
        // 实玩验证调平：原 1.1+0.08/件+终局0.22 追击叠扑击过快，低难度净化1件就堵死祭坛
        ? 1.0 + this.castleQ.purified.length * 0.05 + (this.castleQ.purified.length >= 4 ? 0.15 : 0)
        : this.mapId === 'hospital' && this.hospQ.console_ ? 1.22 : 1)
      * (this.mapId === 'school' && this.puzzle.sideOpen && !this.puzzle.gateOpen ? 1.22 : 1);
    // 巡逻远距离/异层加速赶路（同层近玩家保持慢速公平）：60m 长楼 1.6m/s
    // 跨层巡到玩家层要几分钟，真机感觉就是「她不来」（Ma 12-27）
    const patrolCatchUp = Math.abs(g.pos.y - this.player.y) >= this.floorH * 0.75
      || g.pos.distanceTo(this.player) > 28;
    const speed = (g.state === 'chase'
      ? 3.5 * (1 + Math.min(0.1, 0.01 * k)) * (pouncing ? 1.38 : 1)
      : g.state === 'alert'
        ? 2.3 * (1 + Math.min(0.12, 0.015 * k))
        : (patrolCatchUp ? 2.2 : 1.6) * (1 + Math.min(0.15, 0.02 * k))) * scaleMul;
    const effSpeed = g.floatT > 0 ? speed * 1.5 : speed;
    let moveTarget: THREE.Vector3 | null = null;
    let directChase = false;
    g.directBlockedT = Math.max(0, g.directBlockedT - dt);
    g.floatT = Math.max(0, g.floatT - dt);
    if (g.state === 'chase' && visibleTarget && !visibleTarget.hidden
      && Math.abs(g.pos.y - visibleTarget.pos.y) < 2 && g.directBlockedT <= 0) {
      moveTarget = visibleTarget.pos; // 直扑看得见的最近玩家（受阻冷却期改走绕行/航点）
      directChase = true;
    } else {
      g.repathTimer -= dt;
      if ((g.state === 'chase' || g.state === 'alert') && !g.searching && g.repathTimer <= 0) {
        g.repathTimer = g.state === 'chase' ? 0.55 : 1.4;
        const goal = g.lastKnown;
        const goalNode = this.nearestNode(goal, goal);
        // 当前路径终点已在目标附近就别重算（Ma 2026-12-27 女鬼上不了楼根因之四）：
        // 追击/警觉每 0.55/1.4s 重算会把最近航点选回身后楼梯节点，路径反复重置，
        // 她在中央楼梯折返平台上下打转永远上不去；巡逻不重算所以能跨层。
        const endNode = g.path.length > 0 ? this.castle.waypoints[g.path[g.path.length - 1]] : null;
        const pathStillGood = endNode !== null && g.pathIdx < g.path.length
          && Math.hypot(endNode.x - goal.x, endNode.z - goal.z) + Math.abs(endNode.y - goal.y) < 7;
        if (!pathStillGood && (g.path.length === 0 || g.pathIdx >= g.path.length || g.path[g.path.length - 1] !== goalNode)) {
          // 已到最后已知位置附近还找不到人：转搜寻，不原地反复重算同一条路卡在中间
          if (g.state === 'chase' && !visibleTarget
            && Math.hypot(g.pos.x - goal.x, g.pos.z - goal.z) < 1.6
            && Math.abs(g.pos.y - goal.y) < 1.6) {
            g.alert = Math.min(g.alert, 0.6);
            this.setMonsterState(g, 'alert');
          } else this.pathTo(g, goal);
        }
      }
      if (g.detour.length > 0) {
        moveTarget = g.detour[0];
        if (Math.hypot(moveTarget.x - g.pos.x, moveTarget.z - g.pos.z) < 0.22) {
          g.detour.shift();
          moveTarget = g.detour[0] ?? null;
        }
      } else if (g.pathIdx < g.path.length) {
        const node = this.castle.waypoints[g.path[g.pathIdx]];
        moveTarget = new THREE.Vector3(node.x, node.y, node.z);
        const dNode = Math.hypot(node.x - g.pos.x, node.z - g.pos.z);
        const nodeBlocked = this.circleCollides(node.x, node.z, node.y, 0.3);
        // 水平已到节点但高度差大（节点在正上方/正下方楼层）也跳过，
        // 否则 moveTarget 距离≈0 不触发任何脱困，女鬼在楼板下永久卡住
        if ((dNode < 0.55 && Math.abs(node.y - g.pos.y) < 1.2)
          || dNode < 0.28
          || ((dNode < 1.6 && g.stuckT > 0.6) || (nodeBlocked && dNode < 1.8))
            && Math.abs(node.y - g.pos.y) < 1.2) {
          g.pathIdx++;
          g.stallT = 0; g.progressBest = Infinity; g.progressT = 0;
          moveTarget = null;
        }
      } else if (g.state === 'patrol') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          g.staring = false;
          g.waitTimer = 0.4 + Math.random() * 1.0;
          this.pickPatrolTarget(g);
        }
      } else if (g.state === 'alert') {
        // 只在当前路径走完后选下一个搜寻点（旧版每帧重选，女鬼在中间左右打转卡住）；
        // 搜寻点用完后继续在附近游走衰减，不原地站着张望
        if (this.pickSearchPoint(g)) {
          if (g.searchLeft > 0) g.searchLeft--;
          else g.alert = clamp(g.alert - 0.14 * dt, 0, 1);
          g.searching = true;
        } else {
          g.searching = false;
          g.alert = clamp(g.alert - 0.25 * dt, 0, 1);
          this.pickPatrolTarget(g);
        }
      } else if (g.state === 'chase') {
        // 路径耗尽但还没到目标（楼梯半坡/节点在楼下）：直奔最后已知位置，
        // 不反复重算同一条单节点路原地卡住
        if (g.pos.distanceTo(g.lastKnown) > 1.2) moveTarget = g.lastKnown;
        else this.pathTo(g, g.lastKnown);
      }
      // 巡逻偶尔突然停住盯玩家（≤1.8 秒，不瞬移、不抓人）
      if (g.state === 'patrol' && this.netRole !== 'guest') {
        g.stareT -= dt;
        const dPlayer = g.pos.distanceTo(this.player);
        if (g.stareT <= 0) {
          g.stareT = 13 + Math.random() * 12;
          if (dPlayer > 5 && dPlayer < 19 && Math.abs(g.pos.y - this.player.y) < 2.5
            && g.pathIdx < g.path.length) { // 只在巡逻途中停住盯，不与到达等待叠加成久站
            g.staring = true;
            g.waitTimer = Math.max(g.waitTimer, 1.8);
            g.path = [];
            g.pathIdx = 0;
            moveTarget = null;
          }
        }
        if (g.staring) {
          const toYaw = Math.atan2(-(this.player.x - g.pos.x), -(this.player.z - g.pos.z));
          g.yaw = angleLerp(g.yaw, toYaw, Math.min(1, dt * 6));
          if (g.waitTimer <= 0) g.staring = false;
        }
      }
    }

    // 锁定柜子：赶到柜前先挠门警告约 2 秒，玩家可冲出逃跑；
    // 不冲出才被拉出。未锁定（没被看见/远处瞥见）永远走不到这一步。
    const lockedTg = targets.find((tg) => tg.hidden && tg.saw && tg.hideFront);
    if (lockedTg?.hideFront) {
      const horizF = Math.hypot(lockedTg.hideFront.x - g.pos.x, lockedTg.hideFront.z - g.pos.z);
      if (horizF < 1.05 && Math.abs(lockedTg.hideFront.y - g.pos.y) < 1.9) {
        if (g.scratchTargetId !== lockedTg.id) {
          g.scratchTargetId = lockedTg.id;
          g.scratchT = 2;
          this.audio.ghostScratch(this.panTo(g.pos), 0.95, true);
          if (lockedTg.id === this.selfId) {
            this.showMessage('她在挠柜门！点屏幕冲出去！');
          }
        }
        moveTarget = null; // 站定挠门，不穿柜
        const faceYaw = Math.atan2(-(lockedTg.hideFront.x - g.pos.x), -(lockedTg.hideFront.z - g.pos.z));
        g.yaw = angleLerp(g.yaw, faceYaw, Math.min(1, dt * 7));
        const prevScratch = g.scratchT;
        g.scratchT -= dt;
        if (prevScratch > 1 && g.scratchT <= 1) {
          this.audio.ghostScratch(this.panTo(g.pos), 1, true);
        }
        if (g.scratchT <= 0 && this.phase === 'playing' && this.invulnLeft(lockedTg.id) <= 0) {
          g.scratchT = 0;
          g.scratchTargetId = '';
          if (lockedTg.id === this.selfId) { this.sawLocks.delete(g); this.sawEnterWardrobe = this.sawLocks.size > 0; }
          else this.remoteSawLocks.get(lockedTg.id)?.delete(g);
          if (this.netRole === 'solo') this.forceGameOver(true);
          else this.downPlayer(lockedTg.id, g);
          return;
        }
      } else if (g.scratchTargetId === lockedTg.id) {
        g.scratchT = 0; // 被引开/离开柜前：警告取消，重新赶到再挠
        g.scratchTargetId = '';
      }
    } else if (g.scratchT > 0) {
      g.scratchT = 0;
      g.scratchTargetId = '';
    }

    g.speedNow = 0;
    // 已陷进家具/墙角时先推出，避免所有候选步都判碰撞原地卡死
    if (this.circleCollides(g.pos.x, g.pos.z, g.pos.y, 0.27)) if (g.floatT <= 0) this.resolveCircle(g.pos, 0.27); // 浮升越家具时不推出
    if (moveTarget) {
      const dx = moveTarget.x - g.pos.x;
      const dz = moveTarget.z - g.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.05) {
        const step = Math.min(d, effSpeed * dt);
        const ux = dx / d, uz = dz / d;
        // 防穿模绕行：直行被墙/家具挡住时轴分离滑行，再不行切向绕开；
        // 长发/裙摆半径约 0.38m，不再钻进墙体和家具
        const rot = (ang: number): [number, number] => {
          const c = Math.cos(ang), s = Math.sin(ang);
          return [g.pos.x + (ux * c - uz * s) * step, g.pos.z + (ux * s + uz * c) * step];
        };
        // 候选方向全圆采样，按「落点离目标距离 + 偏角惩罚」评分：
        // 旧版取第一个能走的方向，常选到背离目标的步子在家具间来回蹭
        const angles = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35,
          1.8, -1.8, 2.25, -2.25, 2.7, -2.7, Math.PI];
        let moved = false;
        const tiers: [number, number][] = (g.stallT > 2.4 || g.floatT > 0)
          ? [[0.3, 1.35]] : [[0.38, 0.25], [0.27, 0.25], [0.17, 0.25]]; // 浮升越过餐桌等低家具
        for (const [r, minTop] of tiers) {
          let bestScore = Infinity, bestX = 0, bestZ = 0;
          for (const ang of angles) {
            const [nx, nz] = rot(ang);
            if (this.circleCollides(nx, nz, g.pos.y, r, minTop)) continue;
            const score = Math.hypot(moveTarget.x - nx, moveTarget.z - nz) + Math.abs(ang) * step * 0.8;
            if (score < bestScore) { bestScore = score; bestX = nx; bestZ = nz; }
          }
          // 只接受真正接近目标的步子；无接近步就判受阻走脱困，不来回蹭。
          // 已受阻 >0.5s 时放宽：任一无碰撞步先逃出口袋，再由锚点脱困纠偏
          if (bestScore < d - 0.01 || (g.stuckT > 0.5 && bestScore < Infinity)) {
            g.pos.x = bestX;
            g.pos.z = bestZ;
            moved = true;
            break;
          }
        }
        if (moved) {
          g.speedNow = effSpeed;
          g.stuckT = 0;
        }
        // 无进展检测：家具口袋里来回蹭也算卡住，触发局部网格绕行
        {
          const dGoal = Math.hypot(moveTarget.x - g.pos.x, moveTarget.z - g.pos.z);
          if (dGoal < g.progressBest - 0.15) { g.progressBest = dGoal; g.progressT = 0; }
          else {
            g.progressT += dt;
            g.stallT += dt;
            if (g.progressT > 1.4) {
              g.progressT = 0; g.progressBest = Infinity;
              if (g.detour.length > 0) g.detour.shift(); // 绕行点也够不着就跳过
              else {
                g.detour = this.localDetour(g, moveTarget);
                if (g.detour.length === 0 && g.pathIdx < g.path.length) g.pathIdx++;
              }
            }
          }
        }
        if (!moved) {
          g.stuckT += dt;
          if (g.stuckT > 0.9) {
            g.stuckT = 0;
            g.recoveries++;
            if (directChase) {
              // 直扑被家具/柜台挡住：冷却直扑，改局部绕行（绕到最近可达点贴脸）或航点寻路
              g.directBlockedT = 2.5;
              g.floatT = Math.max(g.floatT, 2); // 目标在喷泉/桌上：浮升越过低家具贴脸
              g.detour = this.localDetour(g, moveTarget);
              if (g.detour.length === 0) this.pathTo(g, g.lastKnown);
            } else if (g.detour.length === 0 && (g.detour = this.localDetour(g, moveTarget)).length > 0) {
              // 先局部绕行绕过挡路家具/墙角（旧版直接重算同一条路，绕行被清掉反复卡）
            } else if (g.state === 'patrol') this.pickPatrolTarget(g);
            else if (g.state === 'alert') { g.searchLeft = Math.max(0, g.searchLeft - 1); g.searching = this.pickSearchPoint(g); }
            else this.pathTo(g, g.lastKnown);
          }
        }
        // 位移锚点卡住检测：有目标却 2.4 秒没离开 0.6m 范围 = 卡住，强制脱困
        // （来回蹭/原地抽动都算；等待/盯人时 moveTarget 为空不触发）
        g.anchorT += dt;
        if (g.pos.distanceTo(g.anchorPos) > 0.6) {
          g.anchorPos.copy(g.pos);
          g.anchorT = 0;
          g.stuckEscapeT = 0;
        } else if (g.anchorT > 1.2 && d > 0.9) {
          g.anchorT = 0;
          g.anchorPos.copy(g.pos);
          g.recoveries++;
          // 连续卡死脱困（Ma 12-27 模拟实证：西楼梯口门槛口袋里脱困循环 240 秒
          // 原地不动）：累计卡死 >6 秒且玩家看不见/离得远时，飘移到最近航点重新规划；
          // 玩家正看着时不瞬移，继续绕行脱困保公平
          g.stuckEscapeT += 1.2;
          if (g.stuckEscapeT >= 3) { // Ma定规则:卡住3秒直接穿过去脱困
            const dPlayer = g.pos.distanceTo(this.player);
            const seen = dPlayer < 14 && hasLineOfSight(this.castle.colliders,
              this.player.x, this.player.y, this.player.z, g.pos.x, g.pos.y, g.pos.z);
            if (!seen) {
              const home = this.castle.waypoints[this.nearestNode(g.pos, g.pos)];
              g.pos.set(home.x, home.y, home.z);
              g.detour = []; g.path = []; g.pathIdx = 0;
              g.stuckEscapeT = 0; g.stallT = 0; g.progressBest = Infinity;
              if (g.state === 'patrol') this.pickPatrolTarget(g);
              else this.pathTo(g, g.lastKnown);
            } else {
              g.stuckEscapeT = 1.8; // 被看着也只再等一轮,满3秒穿门让路
            }
          }
          g.floatT = Math.max(g.floatT, 2.5);
          if (directChase) {
            g.directBlockedT = 2.5;
            g.floatT = Math.max(g.floatT, 2);
            g.detour = this.localDetour(g, moveTarget);
            if (g.detour.length === 0) this.pathTo(g, g.lastKnown);
          } else if (g.detour.length > 0) {
            // 绕行也走不动：放弃当前路径，先回最近通视航点再重新规划
            g.detour = [];
            const home = this.castle.waypoints[this.nearestNode(g.pos, g.pos)];
            g.path = this.findPath(this.nearestNode(g.pos, g.pos),
              this.nearestNode(new THREE.Vector3(home.x, home.y, home.z), g.pos));
            g.pathIdx = 0;
            if (g.state === 'patrol') this.pickPatrolTarget(g);
            else if (g.state === 'alert') { g.searching = this.pickSearchPoint(g); }
            else this.pathTo(g, g.lastKnown);
          } else {
            g.detour = this.localDetour(g, moveTarget);
            if (g.detour.length === 0) {
              if (g.state === 'patrol') this.pickPatrolTarget(g);
              else if (g.state === 'alert') { g.searching = this.pickSearchPoint(g); }
              else this.pathTo(g, g.lastKnown);
            }
          }
          g.progressT = 0; g.progressBest = Infinity; g.stallT = 0;
        }
        const targetYaw = Math.atan2(-dx, -dz);
        g.yaw = angleLerp(g.yaw, targetYaw, Math.min(1, dt * (g.state === 'chase' ? 7 : 3.5)));
      }
      // 楼梯航点高度跟随（Ma 2026-12-27 女鬼上不了楼根因之二）：折返梯井中央
      // 地面采样=井道坠落 0，她切角跨井/跨跑时高度被地面采样强拉回下层、最近
      // 航点又指回下层，在中央楼梯无限上下打转。目标航点与当前高度差明显且
      // 距离近时，只按航点高度飘移（她本就是飘的），跳过地面采样。
      if (moveTarget && Math.abs(moveTarget.y - g.pos.y) > 0.05
        && Math.hypot(moveTarget.x - g.pos.x, moveTarget.z - g.pos.z) < 4.6) {
        g.pos.y = lerp(g.pos.y, moveTarget.y, Math.min(1, dt * 4));
      } else {
        // 高度跟随楼梯坡面（怪物不采样家具顶面，不爬桌子）
        const ground = groundHeightAt(g.pos.x, g.pos.z, g.pos.y + 0.4, { furniture: false });
        // 脚下是梯井/深坑但目标航点在本层：飘住不坠（跨跑入口平台切角防掉层）
        if (!(moveTarget && ground < g.pos.y - 1.0 && moveTarget.y > ground + 1.0)) {
          g.pos.y = lerp(g.pos.y, ground, Math.min(1, dt * 8));
        }
      }
    }

    // 贴脸才抓：女鬼必须冲到玩家面前 0.72m 内且无遮挡（隔墙/隔家具不抓）。
    // 躲柜玩家不在此判定：未锁定绝不抓，锁定也要走完柜前挠门警告（见上）。
    for (const tg of targets) {
      const horiz = Math.hypot(tg.pos.x - g.pos.x, tg.pos.z - g.pos.z);
      // 蹲在柜台/病床后隔着家具不抓；无遮挡贴脸 0.72m 照样抓
      const clearPath = horiz < 1.1 && hasLineOfSight(
        this.castle.colliders,
        g.pos.x, g.pos.y, g.pos.z,
        tg.pos.x, tg.pos.y, tg.pos.z,
        { ...(tg.crouch ? { coverHeight: 0.72 } : {}), ignoreRoomDoors: true },
      );
      // Ma 12-27:到女鬼脸上她都抓不到(门扇碰撞挡LOS+半径太小) -> 贴脸0.95m必抓
      const caught = Math.abs(tg.pos.y - g.pos.y) < 1.9 && clearPath
        && !tg.hidden && horiz < 0.95;
      if (caught && this.phase === 'playing' && this.invulnLeft(tg.id) <= 0) {
        if (this.netRole === 'solo') {
          this.forceGameOver(true); // 单人被抓仍直接突脸 Game Over
        } else {
          this.downPlayer(tg.id, g); // 联机原地倒地等救援，全员倒地才全队失败
        }
        break;
      }
    }
  }

  private ghostDistTo(g: Ghost, pos: THREE.Vector3): number {
    return Math.hypot(pos.x - g.pos.x, pos.z - g.pos.z) + Math.abs(pos.y - g.pos.y);
  }

  // ---- 视觉更新 ----
  private updateVisuals(dt: number, t: number) {
    // 钥匙/纸条平放在家具表面，不再旋转浮动
    // 烛火摇曳（随机事件烛火齐灭时整体压暗）
    const dimFactor = this.candleDim > 0
      ? 0.1 + 0.9 * Math.abs(this.candleDim - 0.3) / 0.3
      : 1;
    const distNow = this.monsterDist();
    for (const c of this.castle.candles) {
      if (c.kind === 'tube') {
        // 日光灯电流闪烁：平时偶发轻微压降，怪物 <8m 时闪烁加剧（不频闪伤眼）
        const mat = c.flame.material as THREE.MeshStandardMaterial;
        const buzz = Math.sin(t * 31 + c.phase * 7) * Math.sin(t * 7.3 + c.phase);
        let level = 1 + buzz * 0.07;
        const dropoutP = distNow < 8 ? 0.05 + 0.1 * (1 - distNow / 8) : 0.008;
        if (Math.sin(t * 2.1 + c.phase * 13) > 1 - dropoutP * 2) level *= 0.35;
        if (distNow < 8) level *= 0.82 + Math.sin(t * 43 + c.phase * 5) * 0.18;
        mat.emissiveIntensity = 1.55 * level * dimFactor;
        (c.glow.material as THREE.SpriteMaterial).opacity = 0.46 * level * dimFactor;
        continue;
      }
      const n = Math.sin(t * 11 + c.phase) * 0.5 + Math.sin(t * 23 + c.phase * 2) * 0.3;
      c.flame.scale.set(
        0.62 + n * 0.14,
        (1.75 + n * 0.4) * (0.35 + 0.65 * dimFactor),
        0.62 + n * 0.14,
      );
      c.flame.position.x = Math.sin(t * 7 + c.phase) * 0.012;
      (c.glow.material as THREE.SpriteMaterial).opacity = (0.42 + n * 0.12) * dimFactor * (this.mapId === 'castle' ? 0.3 : 1); // 古堡极暗轮:烛火光晕再收小
    }
    // 门禁卡微弱反光脉动（小面积高光，不悬浮不旋转）
    for (const k of this.castle.keys) {
      if (k.glint && !k.taken) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + k.id * 1.7);
        k.glint.emissiveIntensity = k.inWardrobe !== undefined
          ? 0.75 + 0.45 * pulse // 柜内微光：开门一眼能发现
          : 0.1 + 0.17 * pulse; // 家具面本体微光：走近才发现，无穿墙标记
      }
    }
    // 医院病人胸口极轻微呼吸起伏（像还在呼吸，幅度克制）
    if (this.castle.breathers) {
      this.castle.breathers.forEach((br, i) => {
        const s = 1 + Math.sin(t * 1.15 + i * 2.1) * 0.045;
        br.scale.y = 0.17 * s;
      });
    }
    // 烛光池：只亮最近 6 盏
    this.candleTimer -= dt;
    if (this.candleTimer <= 0) {
      this.candleTimer = 0.3;
      if (this.candleSorted.length !== this.castle.candles.length) {
        this.candleSorted = [...this.castle.candles];
      }
      const sortedAll = this.candleSorted
        .sort((a, b) => a.pos.distanceToSquared(this.camera.position) - b.pos.distanceToSquared(this.camera.position));
      // 贪心挑选且彼此拉开距离，避免 6 盏全挤在吊灯上
      const sorted: typeof sortedAll = [];
      for (const c of sortedAll) {
        if (sorted.length >= this.candleLights.length) break;
        if (sorted.every((s) => s.pos.distanceToSquared(c.pos) > 10.24)) sorted.push(c);
      }
      for (const c of sortedAll) {
        if (sorted.length >= this.candleLights.length) break;
        if (!sorted.includes(c)) sorted.push(c);
      }
      this.candleLights.forEach((light, i) => {
        const c = sorted[i];
        if (c) {
          light.position.copy(c.pos);
          light.userData.phase = c.phase;
          light.userData.kind = c.kind;
        }
      });
    }
    for (const light of this.candleLights) {
      const phase = (light.userData.phase as number) ?? 0;
      if (light.userData.kind === 'tube') {
        // 日光灯点光：冷白较稳，怪物贴近时电压不稳
        let level = 1 + Math.sin(t * 27 + phase * 7) * 0.05;
        // 坏死灯管只剩微光（按相位确定性分配）：医院约四成；学校约两成，
        // 另有一成电压不稳频闪——光池明暗交替才有纵深（十四樓式）
        const dead = ((phase * 12.9898) % 1 + 1) % 1;
        if (this.mapId === 'school') { // 昏暗轮:约三成半坏死微光、一成半频闪,灯间大段黑暗
          if (dead < 0.35) level *= 0.08;
          else if (dead < 0.5) level *= 0.45 + 0.55 * Math.abs(Math.sin(t * 23 + phase * 31));
        } else if (dead < 0.4) level *= 0.1;
        if (distNow < 8) level *= 0.8 + Math.sin(t * 39 + phase * 5) * 0.2;
        light.intensity = this.theme.lampIntensity * level * dimFactor;
      } else {
        const flick = this.mapId === 'castle' ? 0.25 : 1; // 古堡烛光池压低后摇曳幅度同步收小,不忽明忽亮回亮
        light.intensity = (this.theme.lampIntensity
          + (Math.sin(t * 12 + phase) * 1.1 + Math.sin(t * 29 + phase * 3) * 0.7) * flick) * dimFactor;
      }
    }
    // 灰尘漂移：尘埃团跟随玩家（手电光束里可见），缓慢旋转+沉浮
    this.castle.dust.position.set(
      this.player.x + Math.sin(t * 0.07) * 0.6,
      this.player.y + Math.sin(t * 0.11) * 0.18,
      this.player.z + Math.cos(t * 0.05) * 0.6,
    );
    this.castle.dust.rotation.y = t * 0.01;
    // 学校下雨:雨丝下落循环;雨声室外响/室内闷;低画质档关雨声保帧率
    if (this.castle.rain) {
      const rp = this.castle.rain.geometry.attributes.position as THREE.BufferAttribute;
      const speeds = this.castle.rain.userData.speeds as Float32Array;
      const top = this.castle.rain.userData.top as number;
      const arr = rp.array as Float32Array;
      for (let i = 0; i < speeds.length; i++) {
        arr[i * 3 + 1] -= speeds[i] * dt;
        arr[i * 3] += dt * 1.1; // 斜雨
        if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] += top;
      }
      rp.needsUpdate = true;
      const px = this.player.x, pz = this.player.z;
      const outdoor = this.player.y < 2 && (
        (px > -20 && px < 20 && pz > -8 && pz < 15)
        || (pz >= 15 && pz < 56) || pz < -19 || Math.abs(px) > 30);
      this.audio.setRain(this.qualityStage >= 4 ? 0 : outdoor ? 1 : 0.28);
    } else {
      this.audio.setRain(0);
    }

    // 女鬼动画：漂浮起伏/歪头抽动/长发裙摆摆动/追击前倾双臂前伸
    for (const g of this.ghosts) {
      const moving = g.speedNow > 0.1;
      const distGhost0 = g.pos.distanceTo(this.player);
      // 爬行姿态（伽椰子式）：警觉搜寻时偶尔四肢着地、追击贴近末段压低爬行
      const wantCrawl = (g.state === 'chase' && distGhost0 < 6.5)
        || (g.state === 'alert' && g.searching);
      g.crawlBlend = lerp(g.crawlBlend, wantCrawl ? 1 : 0, Math.min(1, dt * 2.6));
      const crawl = g.crawlBlend;
      // 半透明闪烁（零式）：巡逻/警觉时隐时现，追击实体化
      if (this.phase === 'playing') {
        const flick = g.state === 'chase'
          ? 1
          : 0.86 + 0.14 * Math.sin(t * 2.3 + g.animPhase * 3)
            - (Math.sin(t * 7.7 + g.animPhase * 9) > 0.93 ? 0.34 : 0);
        g.rig.setGhostOpacity(Math.max(0.45, Math.min(1, flick)));
      }
      // 顿挫抽动：移动带抽帧式微跳，头部偶尔突然歪到夸张角度再回正
      g.twitchT -= dt;
      if (g.twitchT <= 0) {
        g.twitchT = 0.7 + Math.random() * 2.4;
        if (Math.random() < 0.55) {
          g.headTiltTarget = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.4);
        }
      }
      const isJumpGhost = this.phase === 'jumpscare' && g === this.jumpscareGhost;
      const judder = !isJumpGhost && moving && Math.sin(t * 23 + g.animPhase * 7) > 0.86 ? 0.045 : 0;
      g.animPhase += dt * (moving ? (g.state === 'chase' ? 6.4 : 3.4) : 1.4);
      const bob = isJumpGhost ? 0 : Math.sin(t * 1.7) * 0.075 + Math.sin(g.animPhase) * 0.03;
      g.rig.group.position.set(
        g.pos.x, g.pos.y + 0.16 + bob - crawl * 0.62 + judder, g.pos.z,
      );
      g.rig.group.rotation.y = g.yaw + Math.PI; // 模型正面 +z
      g.rig.group.rotation.z = Math.sin(t * 0.8) * 0.02; // 漂浮微晃
      // 手臂不对称扑击（参考图）：右臂向前伸爪、左臂向后张开；巡逻略直立仍驼背
      const sway = Math.sin(g.animPhase) * (g.state === 'chase' ? 0.08 : 0.13);
      const tremble = g.state === 'chase' ? Math.sin(t * 23) * 0.035 : 0;
      const armFwd = g.state === 'chase' ? -1.48 : g.state === 'alert' ? -0.95 : -0.42; // 伸爪臂
      const armBack = g.state === 'chase' ? 0.62 : g.state === 'alert' ? 0.38 : 0.16; // 后张臂
      // 爬行时双臂交替向前抓挠地面
      const crawlArm = -1.85;
      const crawlSwing = Math.sin(g.animPhase * 1.6) * 0.5 * crawl;
      g.rig.armR.rotation.x = lerp(g.rig.armR.rotation.x,
        lerp(armFwd + sway + tremble, crawlArm - crawlSwing, crawl), Math.min(1, dt * 5));
      g.rig.armL.rotation.x = lerp(g.rig.armL.rotation.x,
        lerp(armBack - sway, crawlArm + crawlSwing, crawl), Math.min(1, dt * 5));
      g.rig.armL.rotation.z = lerp(g.rig.armL.rotation.z,
        g.state === 'chase' ? -0.58 : -0.34, Math.min(1, dt * 5)); // 左臂向外张开
      g.rig.armR.rotation.z = lerp(g.rig.armR.rotation.z,
        g.state === 'chase' ? 0.16 : 0.1, Math.min(1, dt * 5));
      // 头：常态歪斜，偶尔抽动突变歪向另一边；警觉/追击猛地转向玩家
      if (Math.random() < dt * 0.35) {
        g.headTiltTarget = (Math.random() < 0.5 ? -1 : 1) * (0.24 + Math.random() * 0.3);
      }
      g.headTilt = lerp(g.headTilt, g.headTiltTarget, Math.min(1, dt * 14));
      g.rig.head.rotation.z = g.headTilt + Math.sin(t * 1.1) * 0.04;
      g.rig.head.rotation.x = isJumpGhost ? 0.02
        : lerp(g.state === 'chase' ? 0.13 : 0.1, -0.55, crawl); // 微低头，中分发缝半露脸可见；爬行时头反扭朝上；突脸正脸对镜头
      if (g.state !== 'patrol') {
        const toPlayer = Math.atan2(-(this.player.x - g.pos.x), -(this.player.z - g.pos.z));
        let rel = toPlayer - g.yaw;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        g.rig.head.rotation.y = lerp(
          g.rig.head.rotation.y, clamp(rel, -0.85, 0.85), Math.min(1, dt * 9),
        );
      } else {
        g.rig.head.rotation.y = lerp(g.rig.head.rotation.y, Math.sin(t * 0.45) * 0.4, Math.min(1, dt * 2));
      }
      // 长发飘动：移动时向后飘，追击更甚；裙摆摆动
      g.rig.cloak.rotation.x = lerp(
        g.rig.cloak.rotation.x,
        (moving ? 0.05 : 0.02) + (g.state === 'chase' ? 0.1 : 0) + Math.sin(t * 1.9) * 0.045,
        Math.min(1, dt * 3.5),
      );
      g.rig.cloak.rotation.z = Math.sin(t * 1.3) * 0.06;
      g.rig.robe.rotation.y = Math.sin(g.animPhase * 0.7) * 0.07;
      g.rig.robe.rotation.z = Math.sin(t * 1.5) * 0.025;
      // 前倾：追击压迫，贴脸 2.2m 内扑击前倾更狠
      const distGhost = g.pos.distanceTo(this.player);
      const lean = isJumpGhost ? 0.08 : lerp(
        g.state === 'chase'
          ? (distGhost < 2.2 ? 0.62 : 0.44)
          : g.state === 'alert' ? 0.26 : 0.15, // 巡逻略直立但仍驼背前倾
        1.02, crawl, // 爬行身体压低几乎贴地飘行
      );
      g.rig.body.rotation.x = lerp(g.rig.body.rotation.x, lean, Math.min(1, dt * 4.5));
      // 中分发缝半露脸常显（参考图）；嘴：巡逻半闭、警觉张开、追击尖叫张大
      g.rig.facePeek.visible = !isJumpGhost;
      const mouthOpen = g.state === 'chase' ? 1.65 : g.state === 'alert' ? 1.2 : 0.72;
      g.rig.mouth.scale.y = lerp(g.rig.mouth.scale.y,
        mouthOpen * (g.state === 'chase' ? 1 + Math.sin(t * 17) * 0.14 : 1), Math.min(1, dt * 8));
      g.rig.faceFull.visible = isJumpGhost;
      g.rig.eyeLight.intensity = isJumpGhost ? 2.6
        : g.state === 'chase' ? 1.7 : g.state === 'alert' ? 0.9 : 0.35;
    }


  }

  private updateCameraAndFlashlight(dt: number, t: number) {
    if (this.phase === 'menu') {
      this.menuTime += dt;
      const a = Math.sin(this.menuTime * 0.07) * 0.5;
      this.camera.position.set(Math.sin(a) * 6.5, 2.1 + Math.sin(this.menuTime * 0.13) * 0.25, 13.8);
      this.camera.lookAt(0, 1.7, -6);
      this.flashlight.intensity = 0;
      return;
    }
    // 突脸/结算调暗：曝光骤降、环境光压到 1/4，暗角由 App 层收拢
    const darkPhase = this.phase === 'jumpscare' || this.phase === 'gameover';
    const exposureTarget = this.phase === 'jumpscare' ? 0.55
      : this.phase === 'gameover' ? 0.72 : this.baseExposure;
    this.renderer.toneMappingExposure +=
      (exposureTarget - this.renderer.toneMappingExposure) * Math.min(1, dt * 14);
    // 躲藏时手电熄灭，微提环境光让门缝外走廊/怪物可辨（眼睛适应黑暗）
    const hemiTarget = (this.theme.hemiIntensity + (this.hiddenIn ? 0.27 : 0)) * (darkPhase ? 0.25 : 1);
    this.hemi.intensity += (hemiTarget - this.hemi.intensity) * Math.min(1, dt * 6);
    const moving = this.joyInput.x !== 0 || this.joyInput.y !== 0 ||
      [this.keybinds.forward, this.keybinds.back, this.keybinds.left, this.keybinds.right,
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((k) => this.keysDown.has(k));
    // 蹲下视角平滑升降：站立眼高 1.62m → 蹲下约 0.95m（手电随相机降低）
    this.crouchBlend = lerp(
      this.crouchBlend,
      this.crouched && !this.hiddenIn ? 1 : 0,
      Math.min(1, dt * 7.5),
    );
    if (Math.abs(this.crouchBlend - (this.crouched && !this.hiddenIn ? 1 : 0)) < 0.002) {
      this.crouchBlend = this.crouched && !this.hiddenIn ? 1 : 0;
    }
    if ((this.selfDowned || this.selfEscaped) && this.phase === 'playing') {
      // 倒地/已逃出观战：存活队友第一人称（可环视偏移）或死亡点周围视角
      const mate = this.spectateTarget();
      this.camera.rotation.order = 'YXZ';
      if (mate) {
        this.camera.position.set(mate.pos.x, mate.pos.y + EYE, mate.pos.z);
        this.camera.rotation.y = mate.yaw + this.spectateYaw;
        this.camera.rotation.x = this.spectatePitch;
      } else {
        const d = this.downed.get(this.selfId);
        const base = d?.pos ?? this.player;
        this.camera.position.set(base.x, base.y + 1.05, base.z);
        this.camera.rotation.y = this.spectateYaw;
        this.camera.rotation.x = this.spectatePitch;
      }
      this.camera.rotation.z = Math.sin(t * 1.2) * 0.006;
      // 手电跟随观战视角（队友手电亮则亮，死亡点视角熄灭）
      const cy = this.camera.rotation.y, cp = this.camera.rotation.x;
      const fwd2 = this.tmpFwd.set(
        -Math.sin(cy) * Math.cos(cp), Math.sin(cp), -Math.cos(cy) * Math.cos(cp),
      );
      this.flashlight.position.copy(this.camera.position);
      this.flashTarget.position.copy(this.camera.position).addScaledVector(fwd2, 11);
      this.flashlight.intensity = 92; // 观战手电常亮（decay=2 校准）
      return;
    }
    const bobAmp = 1 - this.crouchBlend * 0.55; // 蹲行晃动更小
    const bobY = moving && !this.hiddenIn && this.grounded ? Math.sin(this.bobPhase * 2) * 0.035 * bobAmp : 0;
    const bobX = moving && !this.hiddenIn && this.grounded ? Math.cos(this.bobPhase) * 0.02 * bobAmp : 0;
    const eyeTarget = this.hiddenIn?.kind === 'bed' ? this.player.y + 0.38 : this.player.y + lerp(EYE, 0.95, this.crouchBlend) + bobY - this.landDip;
    if (this.camY < 0 || !this.grounded || this.hiddenIn) this.camY = eyeTarget;
    else this.camY = lerp(this.camY, eyeTarget, Math.min(1, dt * 16));
    if (Math.abs(this.camY - eyeTarget) < 0.004) this.camY = eyeTarget;
    const eyeY = this.camY;
    this.camera.position.set(
      this.player.x + Math.cos(this.yaw) * bobX,
      eyeY,
      this.player.z - Math.sin(this.yaw) * bobX,
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    // 怪物贴近时画面轻微颤抖 + 压迫感呼吸晃动（roll）
    this.camera.rotation.z =
      (this.danger > 0.55 ? Math.sin(t * 31) * 0.004 * this.danger : 0) +
      Math.sin(t * 1.5) * 0.014 * this.pressure +
      (this.phase === 'jumpscare' ? Math.sin(t * 43) * 0.02 + Math.sin(t * 29) * 0.012 : 0); // 突脸剧烈抖动
    if (this.phase === 'jumpscare') {
      this.camera.rotation.x += Math.sin(t * 39) * 0.014;
      this.camera.rotation.y += Math.sin(t * 47) * 0.014;
    }

    // 手电筒常亮：手持偏移 + 走路晃动，亮度恒定（无闪断/无靠近闪烁）
    const swayX = moving ? Math.sin(this.bobPhase) * 0.05 : Math.sin(t * 1.1) * 0.012;
    const swayY = moving ? Math.abs(Math.cos(this.bobPhase)) * 0.045 : Math.cos(t * 0.9) * 0.01;
    const right = this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const fwd = this.tmpFwd.set(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    this.flashlight.position.copy(this.camera.position)
      .addScaledVector(right, 0.22);
    this.flashlight.position.y -= 0.18;
    this.flashTarget.position.copy(this.camera.position)
      .addScaledVector(fwd, 11)
      .addScaledVector(right, swayX * 6);
    this.flashTarget.position.y += swayY * 5 - 0.35;
    const useCandle = this.mapId === 'house' && this.candleMode && !this.hiddenIn;
    this.flashlight.intensity = useCandle ? 0 : 90;
    if (this.candleLight && this.candleRig) {
      const flick = 0.82 + Math.sin(t * 11.3) * 0.08 + Math.sin(t * 23.7 + 1.7) * 0.06
        + Math.sin(t * 5.1) * 0.04 - (moving ? 0.07 : 0);
      this.candleLight.intensity = useCandle ? 5.2 * flick : 0; // 真蜡烛约1坎德拉量级:近墙暖黄光池,远处坠黑,不染满屏橙
      this.candleLight.position.copy(this.camera.position)
        .addScaledVector(right, 0.38).addScaledVector(fwd, 0.48);
      this.candleLight.position.y -= 0.38 + swayY * 0.4;
      this.candleRig.visible = useCandle;
      this.candleRig.scale.setScalar(0.5);
      this.candleRig.position.copy(this.candleLight.position);
      this.candleRig.position.y -= 0.03;
      this.candleRig.rotation.z = Math.sin(t * 7.3) * 0.045 + (moving ? Math.sin(this.bobPhase) * 0.05 : 0);
      if (this.candleFlame) {
        this.candleFlame.scale.set(0.75 * flick, 1.9 * (0.9 + flick * 0.18), 0.75 * flick);
        this.candleFlame.rotation.z = Math.sin(t * 13.1) * 0.16;
      }
    }
    // 体积光锥跟随手电/蜡烛（最高档最强，高档弱一档，中低档关）
    if (this.volCone && this.volMat) {
      const stage = this.qualityStage;
      this.volCone.visible = stage <= 1 && this.phase === 'playing' && !this.hiddenIn;
      if (this.volCone.visible) {
        const src = useCandle && this.candleLight ? this.candleLight.position : this.flashlight.position;
        const len = useCandle ? 3.2 : 9;
        this.volCone.scale.set(useCandle ? 0.32 : 1, len / 9, useCandle ? 0.32 : 1);
        this.volCone.position.copy(src).addScaledVector(fwd, len / 2);
        this.volCone.quaternion.setFromUnitVectors(
          this.tmpUp, this.tmpRight.copy(fwd).negate());
        (this.volMat.uniforms.uColor.value as THREE.Color)
          .set(useCandle ? 0xffc38a : 0xbfd4e8);
        this.volMat.uniforms.uStrength.value =
          (this.qualityMode === 'max' && stage === 0 ? 0.22 : 0.11) * (useCandle ? 0.8 : 1);
      }
    }
  }

  /** 闪电（古堡+学校）：双闪烁包络驱动天空光/月光/窗户玻璃自发光，闪后 0.5~2 秒雷声 */
  triggerLightning() {
    if ((this.mapId !== 'castle' && this.mapId !== 'school') || this.lightningT >= 0) return;
    this.lightningT = 0;
    const delay = 500 + Math.random() * 1500;
    window.setTimeout(() => {
      this.audio.thunder(this.phase === 'paused' || !!this.hiddenIn);
    }, delay);
  }
  get lightning() { return this.lightningLevel; }

  private updateLightning(dt: number) {
    if (this.mapId !== 'castle' && this.mapId !== 'school') { this.lightningLevel = 0; return; }
    if (this.lightningT < 0) {
      this.lightningNext -= dt;
      if (this.lightningNext <= 0) {
        this.lightningNext = 18 + Math.random() * 27;
        this.triggerLightning();
      }
    }
    let level = 0;
    if (this.lightningT >= 0) {
      this.lightningT += dt;
      const t = this.lightningT;
      // 双闪：主闪 0~0.12s 骤亮衰减，间隔后副闪 0.22~0.45s，再余辉
      if (t < 0.12) level = Math.sin((t / 0.12) * Math.PI * 0.5);
      else if (t < 0.22) level = 0.25 * (1 - (t - 0.12) / 0.1);
      else if (t < 0.45) level = 0.85 * Math.sin(((t - 0.22) / 0.23) * Math.PI);
      else if (t < 0.9) level = 0.18 * (1 - (t - 0.45) / 0.45);
      else { this.lightningT = -1; level = 0; }
    }
    this.lightningLevel = level;
    const th = this.theme;
    this.hemi.intensity = th.hemiIntensity + level * 1.5;
    this.moon.intensity = (this.mapId === 'castle' ? 0.015 : this.mapId === 'school' ? 0.07 : 0.16) + level * 2.4; // 古堡/学校昏暗轮:月光底压暗,闪电骤亮保留
    this.moon.color.setHex(level > 0.05 ? 0xdfeaff : 0x54687e);
    const bg = this.scene.background as THREE.Color;
    bg.setHex(th.fogColor).lerp(this.tmpLightningSky, level * 0.75); // 天空骤亮
    const glass = this.castle.windowGlass;
    if (glass) { // 全部窗户玻璃同步骤亮闪白（室内看窗明显闪一下）
      glass.emissiveIntensity = (this.mapId === 'castle' ? 0.03 : 0.26) + level * 3.5; // 古堡窗光压暗;闪电窗户照样骤亮
      glass.emissive.setHex(0x87a2c0).lerp(this.tmpLightningGlass, level);
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    // 帧率上限节流（30/60/90）：未到间隔跳过本帧，clock 不读 dt 自动累积；
    // 120 不节流，rAF 跟随屏幕刷新率，高刷设备可到 120
    if (this.fpsCap < 120) {
      const now = performance.now();
      if (this.lastFrameT && now - this.lastFrameT < 1000 / this.fpsCap - 1) return;
      this.lastFrameT = now;
    }
    { // 真实帧计数：只数真正渲染的帧（节流跳过的帧不算），250ms短窗口
      this.renderCount++;
      const nowMs = performance.now();
      if (this.lastRenderT) {
        const ms = nowMs - this.lastRenderT;
        this.frameMsReal = Math.min(999, ms); // 最近一帧真实帧时，卡顿立刻反映不平滑
      }
      this.lastRenderT = nowMs;
      this.fpsStamps.push(nowMs);
      while (this.fpsStamps.length && nowMs - this.fpsStamps[0] > 500) this.fpsStamps.shift();
      const span = this.fpsStamps.length > 1 ? nowMs - this.fpsStamps[0] : 0;
      this.fpsReal = span > 0 ? Math.round((this.fpsStamps.length - 1) * 1000 / span)
        : this.frameMsReal > 0 ? Math.max(1, Math.round(1000 / this.frameMsReal)) : 0; // 重卡时按帧时倒数，不显示--
    }
    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.05, rawDt);
    const t = this.clock.elapsedTime;
    // 自适应画质：高档 90 帧平均 >20ms 降档、<10ms 升回（含主页阶段，主页也渲染3D场景）。
    // 最高档带内存保护：平均帧时 >34ms（约<30fps）强制降档防 WKWebView 被系统杀闪退，不升回。
    if ((this.qualityMode === 'high' || this.qualityMode === 'max') && rawDt > 0 && rawDt < 0.25) {
      this.frameMsAcc += rawDt * 1000;
      if (++this.frameCount >= 60) {
        const avg = this.frameMsAcc / this.frameCount;
        const maxCap = this.prMaxCap();
        let stage = this.qualityStage;
        if (this.qualityMode === 'max') { if (avg > 34 && stage < 6) stage++; }
        else if (avg > 26 && stage < 6) stage = Math.min(6, stage + 2);
        else if (avg > 17.5 && stage < 6) stage++;
        else if (avg < 8 && stage > 0) stage--;
        if (stage !== this.qualityStage) {
          this.qualityStage = stage;
          this.applyQuality(maxCap);
        }
        this.frameMsAcc = 0;
        this.frameCount = 0;
      }
    }

    if (this.phase === 'playing') {
      // 单人读纸条暂停全世界；联机/学校解谜读线索不暂停（女鬼实时巡逻）
      if (!this.readingNote || this.netRole !== 'solo' || this.mapId === 'school') {
        this.elapsed += dt;
        this.movePlayer(dt);
        if (this.netRole === 'guest') {
          for (const g of this.ghosts) {
            if (g.netTarget) {
              g.pos.lerp(g.netTarget.pos, Math.min(1, dt * 10));
              g.yaw = angleLerp(g.yaw, g.netTarget.yaw, Math.min(1, dt * 10));
            }
          }
        } else {
          for (const g of this.ghosts) this.updateGhost(g, dt);
        }
        this.updateRevive(dt);
        this.updateSwitch(dt);
        this.updatePuzzle(dt);
        this.updateQuest(dt);
        this.updateSurvival(dt);
        this.updateFakeGhost(dt); // 拐角假女鬼突脸（本地触发，不抓人不挡路）
      }
      const dist = this.monsterDist();
      this.danger = clamp(1 - dist / 15, 0, 1);
      this.danger = this.danger * this.danger * (3 - 2 * this.danger);
      {
        const near = this.nearestGhost();
        // 直视女鬼理智下降（失忆症式）：视线对准且近时静电/心跳叠加，逼移开视线
        let stare = 0;
        if (dist < 13 && !this.hiddenIn) {
          const fx2 = -Math.sin(this.yaw) * Math.cos(this.pitch);
          const fz2 = -Math.cos(this.yaw) * Math.cos(this.pitch);
          const dx = near.pos.x - this.player.x, dz = near.pos.z - this.player.z;
          const dl = Math.hypot(dx, dz) || 1;
          const dot = (fx2 * dx + fz2 * dz) / dl;
          if (dot > 0.9 && hasLineOfSight(
            this.castle.colliders,
            this.player.x, this.player.y, this.player.z,
            near.pos.x, near.pos.y, near.pos.z,
          )) {
            stare = Math.min(1, (dot - 0.9) / 0.1) * (1 - dist / 13);
            this.pressure = clamp(this.pressure + dt * 0.12 * stare, 0, 1);
          }
        }
        // 隔墙闷响判定：与最近女鬼之间无视线 = 隔墙；躲柜内另走柜门闷响+刮柜门
        const occluded = dist < 16 && !hasLineOfSight(
          this.castle.colliders,
          this.player.x, this.player.y, this.player.z,
          near.pos.x, near.pos.y, near.pos.z,
        );
        this.audio.update(
          dist, this.panTo(near.pos), near.state === 'chase', near.speedNow > 0.1, dt,
          this.pressure, this.keysCollected, stare, occluded, !!this.hiddenIn,
        );
        this.audio.setListener(this.player, this.yaw, this.pitch);
        if (this.mapId === 'house') this.audio.houseUpdate(
          this.houseQ.stage, this.houseQ.sanity, !!this.hiddenIn,
          this.alarmT > 0 || this.houseQ.exorcised, dt, dist, this.panTo(near.pos),
          { player: this.player, yaw: this.yaw, ghost: near.pos, ghostOccluded: occluded });
        // 单只女鬼时此叠加循环自然无对象（保留兼容多鬼结构）
        this.extraSobTimer -= dt;
        if (this.extraSobTimer <= 0) {
          this.extraSobTimer = 2.5 + Math.random() * 2;
          for (const g of this.ghosts) {
            if (g === near) continue;
            const d = g.pos.distanceTo(this.player);
            if (d < 8) {
              this.audio.ghostScreamBurst(
                this.panTo(g.pos), 0.03 + 0.07 * (1 - d / 8),
              );
            } else if (d < 13) {
              this.audio.ghostSob(this.panTo(g.pos), 0.25 + 0.5 * (1 - d / 13));
            }
          }
        }
      }
      if (this.silhouetteT > 0 && this.fakeGhostT < 0) {
        this.silhouetteT -= dt;
        if (this.silhouette) {
          this.silhouette.setGhostOpacity(Math.max(0, Math.min(0.8, this.silhouetteT)));
          if (this.silhouetteT <= 0) this.silhouette.group.visible = false;
        }
      }
      this.landDip *= Math.exp(-dt * 6.5);
      if (this.landDip < 0.001) this.landDip = 0;
      this.updatePrompt();
      if (this.messageTimer > 0) {
        this.messageTimer -= dt;
        if (this.messageTimer <= 0) this.message = '';
      }
      const prevFloor = this.currentFloorIdx;
      this.playerFloorIdx();
      if (this.currentFloorIdx !== prevFloor) this.pushHud(); // 换层立刻同步HUD与小地图
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.hudTimer = 0.1;
        this.pushHud();
      }
    } else if (this.phase === 'menu') {
      // 菜单背景：怪物在大厅深处静立
      this.ghosts[0].pos.set(0, 0, -5.5);
      this.ghosts[0].yaw = Math.PI;
      this.ghosts[0].speedNow = 0;
    } else if (this.phase === 'jumpscare') {
      this.updateJumpscare(dt);
    } else if (this.phase === 'wincine') {
      this.updateWinCine(dt);
    } else if ((this.phase === 'gameover' || this.phase === 'win') && this.endTimer > 0) {
      this.endTimer -= dt;
    }

    // 楼层可见性剔除：每 0.3s 按玩家楼层刷新
    this.cullTimer -= dt;
    if (this.cullTimer <= 0) {
      this.cullTimer = 0.3;
      this.updateCulling();
    }

    this.updateLightning(dt);
    this.updateWardrobeAnim(dt);
    this.updateRoomDoorAnim(dt);
    this.updateCameraAndFlashlight(dt, t);
    this.updateRemoteVisuals(dt);
    this.updateVisuals(dt, t);
    this.updateBeacons(t);
    this.renderFrame(t);
  };
}
