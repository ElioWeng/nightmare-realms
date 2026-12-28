import { useEffect, useRef, useState, useCallback } from 'react';
import { Game, type GamePhase, type HudState, type PickupKind } from './game/engine';
import {
  NetSession, normalizeRoomCode, formatRoomCode, PLAYER_COLOR_CSS,
  type NetMessage, type NetPlayerInfo, type NetPlayerState,
} from './game/net';
import {
  DEFAULT_KEYBINDS, KEY_ACTIONS, keyLabel, loadKeybinds, normalizeCode, saveKeybinds,
  type KeyAction, type Keybinds,
} from './game/keybinds';
import { BUILD_VERSION, MAPS, isMapId, isDifficulty, DIFFICULTY_LABEL, DIFFICULTY_GHOSTS, type MapId, type Difficulty } from './game/config';
import { MenuAmbience } from './game/audio';
import IntroSplash, { playIntroCardSpring } from './IntroSplash';
import InstallButton from './InstallPrompt';
import { Minimap, FullMap } from './Minimap';
import { loadLang, saveLang, applyLang, type Lang } from './i18n';
import { LobbyScene } from './LobbyScene';
import type { MinimapData } from './game/engine';

const initialHud: HudState = {
  mapId: 'castle',
  keys: 0, floor: 1, prompt: '', promptAction: '', danger: 0, hidden: false,
  flashlight: true, candle: false, monsterState: 'patrol', message: '', elapsed: 0,
  pressure: 0, noteTitle: '', noteText: '', notesFound: 0, floorKeysFound: 0, floorKeysTotal: 0, noise: 0,
  crouched: false,
  downedSelf: false, spectateLabel: '', nearestMateDist: -1,
  canRevive: false, reviveTargetName: '', reviveProgress: 0, invuln: 0, rescueMarkers: [],
  difficulty: 'low', ghostCount: 1,
  exitGuide: null, switchProgress: 0, switchUnlocked: false, alarm: false,
  escapedExit: '', escapedList: [], puzzle: null,
};

function KeyIcon({ active, hospital = false }: { active: boolean; hospital?: boolean }) {
  if (hospital) {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
        className={active ? 'text-emerald-300 drop-shadow-[0_0_6px_rgba(110,231,183,0.9)]' : 'text-white/25'}>
        <rect x="2.5" y="5.5" width="19" height="13" rx="2" stroke="currentColor" strokeWidth="2" />
        <path d="M2.5 9.5h19M6 15h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M17.5 13v4M15.5 15h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
      className={active ? 'text-amber-300 drop-shadow-[0_0_6px_rgba(251,191,36,0.9)]' : 'text-white/25'}>
      <circle cx="8" cy="8" r="4.5" stroke="currentColor" strokeWidth="2.2" />
      <path d="M11.2 11.2 L20 20 M16.5 16.5 L19.5 13.5 M13.8 13.8 L16.3 11.3"
        stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** 「地图显示钥匙」开启密码的 SHA-256 哈希（固定密码，源码不存明文；关闭不用密码） */
const MAP_KEYS_PW_HASH = '92d19eefad098de0199b61ac3e631b4b25bec0be7bd7a2f4ab8f0a64996038ee';
/** 「地图显示女鬼」开启密码的 SHA-256 哈希（与钥匙开关不同密码，源码不存明文） */
const MAP_GHOST_PW_HASH = 'c406501ff338965ec5b4dd9bd3a04299ee0068eabd895b6401de3ce1c2eacc41';
async function verifyMapPassword(target: 'keys' | 'ghost', input: string): Promise<boolean> {
  try {
    const salt = target === 'keys' ? 'nightmare-mapkeys' : 'nightmare-mapghost';
    const buf = await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(`${salt}:${input}`));
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return hex === (target === 'keys' ? MAP_KEYS_PW_HASH : MAP_GHOST_PW_HASH);
  } catch { return false; }
}

/** 开场动画开关（设置里可关，localStorage nightmare-intro-off=1 表示关闭） */
function readIntroOff(): boolean {
  try { return localStorage.getItem('nightmare-intro-off') === '1'; } catch { return false; }
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [phase, setPhase] = useState<GamePhase>('menu');
  const [hud, setHud] = useState<HudState>(initialHud);
  const phaseRef = useRef<GamePhase>('menu');
  const [isTouch] = useState(
    () => typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window),
  );
  const joyPointer = useRef<number | null>(null);
  const joyCenter = useRef({ x: 0, y: 0 });
  const joyKnobRef = useRef<HTMLDivElement>(null);
  const joyCleanup = useRef<(() => void) | null>(null);
  const lookPointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const lookCleanup = useRef<(() => void) | null>(null);
  // 基础设置
  const [bindings, setBindings] = useState<Keybinds>(() => loadKeybinds());
  const bindingsRef = useRef(bindings);
  const [showSettings, setShowSettings] = useState(false);
  const [lookSens, setLookSens] = useState(() => {
    try {
      const v = parseFloat(localStorage.getItem('nightmare-look-sens') || '1');
      return Number.isFinite(v) ? Math.max(0.5, Math.min(2, v)) : 1;
    } catch { return 1; }
  });
  const applyLookSens = useCallback((v: number) => {
    const val = Math.max(0.5, Math.min(2, v));
    setLookSens(val);
    lookSensRef.current = val;
    try { localStorage.setItem('nightmare-look-sens', String(val)); } catch { /* ignore */ }
    gameRef.current?.setLookSensitivity(val);
  }, []);
  // 地图显示钥匙：默认关（钥匙每局随机藏，地图不标位置）；开启须输固定密码，
  // 关闭不用密码；开启状态仅本次会话，刷新恢复默认关。
  const [showMapKeys, setShowMapKeys] = useState(false);
  // 地图显示女鬼：默认关，开启须输其固定密码（与钥匙开关不同），关闭不用密码，
  // 仅本次会话有效（刷新恢复默认关）；联机各端自己开关，不同步。
  const [showMapGhosts, setShowMapGhosts] = useState(false);
  // 左上角帧率显示：默认开，基础设置可关（存 localStorage）；平滑平均、每 0.5 秒更新
  const [showFps, setShowFps] = useState<boolean>(() => {
    try { return localStorage.getItem('nightmare-fps-off') !== '1'; } catch { return true; }
  });
  const [fps, setFps] = useState(0); // 真实渲染帧率，未测到显示--不造假60
  const [frameMs, setFrameMs] = useState(0);
  const toggleFps = useCallback(() => {
    setShowFps((prev) => {
      const next = !prev;
      try {
        if (next) localStorage.removeItem('nightmare-fps-off');
        else localStorage.setItem('nightmare-fps-off', '1');
      } catch { /* ignore */ }
      return next;
    });
  }, []);
  useEffect(() => {
    if (!showFps) return;
    // 读引擎真实渲染帧计数（250ms短窗口）：卡顿立刻掉数；
    // 旧版数界面自身rAF，游戏卡死也显示60（Ma真机指出）
    // 用引擎累计渲染帧数差/时间差算真实 FPS:与引擎内部窗口无关,
    // 进游戏首个窗口(250ms)就出真实数字,卡顿立刻掉,不会冻在--/999
    let prevCount = -1; let prevT = 0;
    const id = window.setInterval(() => {
      const g = gameRef.current;
      if (!g) { prevCount = -1; setFps(0); setFrameMs(0); return; }
      const now = performance.now();
      if (prevCount >= 0 && now > prevT) {
        const dc = g.renderCount - prevCount;
        const dtMs = now - prevT;
        setFps(dc > 0 ? Math.max(1, Math.round((dc * 1000) / dtMs)) : 0);
        setFrameMs(dc > 0 ? Math.min(999, Math.max(1, Math.round(dtMs / dc))) : Math.min(999, Math.round(dtMs)));
      }
      prevCount = g.renderCount; prevT = now;
    }, 250);
    return () => window.clearInterval(id);
  }, [showFps]);
  // 画质档位低/中/高/最高 + 帧率上限30/60/90/120，即时生效保存。
  // 软件版默认高（自适应防 WKWebView 内存闪退）+120；最高档保留但带内存保护自动降档。
  const isNativeApp = (() => {
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
      return !!cap?.isNativePlatform?.() || window.location.protocol === 'capacitor:' || window.location.protocol === 'file:'; // file: = 极简WebView壳(ALink)，必须走lite低配路径，否则全画质+HalfFloat后处理黑屏
    } catch { return false; }
  })();
  // 安卓原生（含 ALink 等虚拟安卓层）默认中档：关后处理、降 WebGL 负载防白屏；用户改过则尊重存档
  const isAndroidNative = isNativeApp && /Android/i.test(navigator.userAgent);
  const [quality, setQuality] = useState<'low' | 'mid' | 'high' | 'max'>(() => {
    try {
      const v = localStorage.getItem(isAndroidNative ? 'nightmare-quality4-android' : 'nightmare-quality3')
        || (isNativeApp ? null : localStorage.getItem('nightmare-quality2'));
      if (v === 'low' || v === 'mid' || v === 'high' || v === 'max') return v;
      if (v === 'balanced') return 'high';
      if (v === 'smooth') return 'low';
    } catch { /* ignore */ }
    return isAndroidNative ? 'low' : 'high'; // lite 启动路径
  });
  const qualityRef = useRef(quality);
  const applyQuality = useCallback((q: 'low' | 'mid' | 'high' | 'max') => {
    qualityRef.current = q;
    setQuality(q);
    try { localStorage.setItem(isAndroidNative ? 'nightmare-quality4-android' : 'nightmare-quality3', q); } catch { /* ignore */ }
    gameRef.current?.setQualityMode(q);
  }, []);
  const [fpsCap, setFpsCap] = useState<number>(() => {
    try {
      const v = parseInt(localStorage.getItem('nightmare-fps-cap') || (isAndroidNative ? '60' : '120'), 10);
      return [30, 60, 90, 120].includes(v) ? v : (isAndroidNative ? 60 : 120);
    } catch { return 120; }
  });
  const fpsCapRef = useRef(fpsCap);
  const applyFpsCap = useCallback((cap: number) => {
    fpsCapRef.current = cap;
    setFpsCap(cap);
    try { localStorage.setItem('nightmare-fps-cap', String(cap)); } catch { /* ignore */ }
    gameRef.current?.setFpsCap(cap);
  }, []);
  const [pwTarget, setPwTarget] = useState<'keys' | 'ghost'>('keys');
  const [pwOpen, setPwOpen] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [pwError, setPwError] = useState('');
  const toggleMapKeys = useCallback(() => {
    if (showMapKeys) { setShowMapKeys(false); return; } // 关掉不用密码
    setPwTarget('keys'); setPwInput(''); setPwError(''); setPwOpen(true);
  }, [showMapKeys]);
  const toggleMapGhosts = useCallback(() => {
    if (showMapGhosts) { setShowMapGhosts(false); return; } // 关掉不用密码
    setPwTarget('ghost'); setPwInput(''); setPwError(''); setPwOpen(true);
  }, [showMapGhosts]);
  const submitMapPassword = useCallback(async () => {
    if (await verifyMapPassword(pwTarget, pwInput)) {
      if (pwTarget === 'keys') setShowMapKeys(true); else setShowMapGhosts(true);
      setPwOpen(false); setPwInput(''); setPwError('');
    } else {
      setPwError('密码不对，未开启'); setPwInput('');
    }
  }, [pwInput, pwTarget]);
  const [mpPauseOpen, setMpPauseOpen] = useState(false); // 联机暂停菜单（不暂停全队）
  const [mapOpen, setMapOpen] = useState(false); // 全屏大图（单人打开时暂停，联机不暂停）
  const mapOpenRef = useRef(false);
  const [confirmExit, setConfirmExit] = useState(false); // 退出二次确认
  const [listening, setListening] = useState<KeyAction | null>(null);
  const [conflict, setConflict] = useState<{ action: KeyAction; code: string; other: KeyAction } | null>(null);
  // 联机
  const [nickname, setNickname] = useState(() => {
    try {
      return localStorage.getItem('castle-nickname')
        || `探险者${Math.floor(1000 + Math.random() * 9000)}`;
    } catch { return '探险者'; }
  });
  const [mpScreen, setMpScreen] = useState<'none' | 'join' | 'lobby'>(() => {
    try {
      return new URLSearchParams(window.location.search).get('room') ? 'join' : 'none';
    } catch { return 'none'; }
  });
  const [joinCode, setJoinCode] = useState(() => {
    try {
      return normalizeRoomCode(new URLSearchParams(window.location.search).get('room') ?? '');
    } catch { return ''; }
  });
  const legacyRoomLink = (() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('room') ?? '';
      return raw !== '' && !/^\d{6}$/.test(raw); // 旧字母房间码链接已失效
    } catch { return false; }
  })();
  const [mapId, setMapId] = useState<MapId>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('map');
      if (isMapId(q)) return q;
      const saved = localStorage.getItem('castle-map');
      if (isMapId(saved)) return saved;
    } catch { /* ignore */ }
    return 'castle';
  });
  const mapIdRef = useRef(mapId);
  const [difficulty, setDifficulty] = useState<Difficulty>(() => {
    try {
      const saved = localStorage.getItem('nightmare-difficulty');
      if (isDifficulty(saved)) return saved;
    } catch { /* ignore */ }
    return 'low';
  });
  const [lang, setLang] = useState<Lang>(() => loadLang());
  useEffect(() => { applyLang(lang); saveLang(lang); }, [lang]);
  const difficultyRef = useRef(difficulty);
  const lookSensRef = useRef(lookSens);
  // 开场动画：boot=冷启动完整版（打开页面/主屏幕 standalone），game=开始游戏地图版，
  // null=不播（对局退回主页/重开不重复播）。设置可关（nightmare-intro-off）。
  const [introOff, setIntroOff] = useState<boolean>(() => readIntroOff());
  const introOffRef = useRef(introOff);
  const [introPhase, setIntroPhase] = useState<'boot' | 'game' | null>(
    () => (readIntroOff() ? null : 'boot'),
  );
  const introPhaseRef = useRef(introPhase);
  useEffect(() => { introPhaseRef.current = introPhase; }, [introPhase]);
  const [introMap, setIntroMap] = useState<MapId>(mapId);
  // 冷启动期间主页核心卡片预偏移 translateY(16px)，淡出最后阶段弹簧回弹
  const [cardsPending, setCardsPending] = useState<boolean>(() => !readIntroOff());
  const toggleIntro = useCallback(() => {
    setIntroOff((prev) => {
      const next = !prev;
      introOffRef.current = next;
      try {
        if (next) localStorage.setItem('nightmare-intro-off', '1');
        else localStorage.removeItem('nightmare-intro-off');
      } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth,
  );
  useEffect(() => {
    const onR = () => setIsPortrait(window.innerHeight > window.innerWidth);
    window.addEventListener('resize', onR);
    window.addEventListener('orientationchange', onR);
    return () => {
      window.removeEventListener('resize', onR);
      window.removeEventListener('orientationchange', onR);
    };
  }, []);
  // 主页面氛围声：首次点按后开始（自动播放限制），静音选择记 localStorage
  const menuAudioRef = useRef<MenuAmbience | null>(null);
  const [menuMuted, setMenuMuted] = useState(() => {
    try { return localStorage.getItem('nightmare-menu-muted') === '1'; } catch { return false; }
  });
  const menuMutedRef = useRef(menuMuted);
  const [menuSoundAttempted, setMenuSoundAttempted] = useState(false);
  const [menuCtxState, setMenuCtxState] = useState('none'); // 真实 ctx 状态，UI 不许假装已开启
  const menuBtnDownStateRef = useRef('none'); // 按下瞬间状态，防 resume 迟到把开启点成静音
  const menuRunningSinceRef = useRef(0); // ctx 进入 running 的时刻，刚恢复 2 秒内点按不静音
  useEffect(() => {
    if (menuCtxState === 'running' && !menuRunningSinceRef.current) {
      menuRunningSinceRef.current = Date.now();
    } else if (menuCtxState !== 'running') {
      menuRunningSinceRef.current = 0;
    }
  }, [menuCtxState]);
  const [menuFlash, setMenuFlash] = useState(0); // 主页面古堡闪电微闪
  const [roomCode, setRoomCode] = useState('');
  const [players, setPlayers] = useState<NetPlayerInfo[]>([]);
  const [mpBusy, setMpBusy] = useState(false);
  const [mpStatus, setMpStatus] = useState(''); // 连接分步状态（信令/找房/打洞/已连接）
  const [manualMode, setManualMode] = useState<'none' | 'host' | 'guest'>('none');
  const [manualOffer, setManualOffer] = useState('');
  const [manualAnswer, setManualAnswer] = useState('');
  const manualAcceptRef = useRef<((code: string) => Promise<void>) | null>(null);
  const [mpError, setMpError] = useState(() => (
    legacyRoomLink ? '旧版字母房间码链接已失效，请让房主发新的 6 位数字房间码' : ''
  ));
  const [mpToast, setMpToast] = useState('');
  const [inMp, setInMp] = useState(false);
  const [mateFloors, setMateFloors] = useState<{ name: string; color: number; floor: number }[]>([]);
  const [journalOpen, setJournalOpen] = useState(false);
  const [padInput, setPadInput] = useState('');
  const sessionRef = useRef<NetSession | null>(null);
  const playersRef = useRef<NetPlayerInfo[]>([]);
  const remoteStatesRef = useRef<Record<string, NetPlayerState>>({});
  const mpStartedRef = useRef(false);
  const hudRef = useRef(initialHud);
  const toastTimer = useRef<number>(0);
  const mpLogicRef = useRef<{
    onNetPickup: (kind: PickupKind, id: number) => void;
    onNetDoor: () => void;
    onNetWardrobe: (id: number, open: boolean) => void;
    onNetRoomDoor: (id: number, open: boolean) => void;
    onDowned: (who: string) => void;
    onRevived: (who: string, rescuer: string) => void;
    onAllDown: (who: string) => void;
    onNetSideExit: (id: number) => void;
    onSwitchUnlocked: () => void;
    onEscaped: (who: string, exitName: string) => void;
    onPuzzleAction: (action: string, code?: string) => void;
    onPuzzleSync: () => void;
  } | null>(null);

  useEffect(() => { phaseRef.current = phase; }, [phase]);

  const getMenuAudio = useCallback(() => {
    if (!menuAudioRef.current) {
      const audio = new MenuAmbience();
      audio.setMuted(menuMutedRef.current); // 同步 localStorage 静音（旧版漏同步）
      audio.onStateChange = (s) => setMenuCtxState(s);
      menuAudioRef.current = audio;
      (window as unknown as { __menuAudio?: MenuAmbience }).__menuAudio = audio;
    }
    return menuAudioRef.current;
  }, []);

  // 主页面氛围声：首次点按/触摸后开始；进游戏淡出停掉，回主菜单/大厅恢复；选图切换氛围
  useEffect(() => {
    if (phase !== 'menu') {
      menuAudioRef.current?.fadeOutAndStop();
      return;
    }
    const audio = getMenuAudio();
    audio.onLightning = () => { // 双闪：亮-暗-亮
      setMenuFlash(1);
      window.setTimeout(() => setMenuFlash(0.15), 130);
      window.setTimeout(() => setMenuFlash(0.8), 240);
      window.setTimeout(() => setMenuFlash(0), 480);
    };
    audio.setTheme(mapId);
    // 回主菜单：ctx 还 running 就续播；已被挂起则等下一次点按（无手势 resume 不可靠且会与按钮竞态）
    if (audio.started && !menuMutedRef.current && audio.ctxState === 'running') audio.start(mapId);
    const onFirstTap = () => {
      if (menuMutedRef.current) return;
      audio.start(mapIdRef.current); // 多手势反复触发，WKWebView resume 失败时下一次手势重试
      setMenuSoundAttempted(true);
    };
    const events = ['pointerdown', 'pointerup', 'touchend', 'click'] as const;
    for (const ev of events) window.addEventListener(ev, onFirstTap);
    // 轮询真实 ctx 状态兜底（statechange 在 WKWebView 可能不发）
    const poll = window.setInterval(() => setMenuCtxState(audio.ctxState), 500);
    setMenuCtxState(audio.ctxState);
    return () => {
      for (const ev of events) window.removeEventListener(ev, onFirstTap);
      window.clearInterval(poll);
    };
  }, [phase, mapId, getMenuAudio]);

  /** 大按钮：未启动/被挂起时点按=开启（旧版点喇叭反而静音）；真在播时点按=静音 */
  const toggleMenuMusic = useCallback(() => {
    const audio = getMenuAudio();
    setMenuSoundAttempted(true);
    if (menuMutedRef.current) {
      menuMutedRef.current = false;
      setMenuMuted(false);
      try { localStorage.setItem('nightmare-menu-muted', '0'); } catch { /* ignore */ }
      audio.setMuted(false);
      gameRef.current?.setAudioMuted(false);
      audio.start(mapIdRef.current);
    } else if (audio.ctxState !== 'running' || menuBtnDownStateRef.current !== 'running'
      || Date.now() - menuRunningSinceRef.current < 2000) {
      audio.start(mapIdRef.current); // 刚恢复/还没真响：这次点按是开启/重试，不是静音
    } else {
      menuMutedRef.current = true;
      setMenuMuted(true);
      try { localStorage.setItem('nightmare-menu-muted', '1'); } catch { /* ignore */ }
      audio.setMuted(true);
      gameRef.current?.setAudioMuted(true);
    }
  }, [getMenuAudio]);
  useEffect(() => { hudRef.current = hud; }, [hud]);
  useEffect(() => { playersRef.current = players; }, [players]);
  useEffect(() => { mapIdRef.current = mapId; }, [mapId]);

  /** 选图（单人自由选；已建房/已加入后锁定，加入者以房主地图为准） */
  const selectMap = useCallback((id: MapId) => {
    if (sessionRef.current) return;
    setMapId(id);
    mapIdRef.current = id;
    try { localStorage.setItem('castle-map', id); } catch { /* ignore */ }
    gameRef.current?.setMap(id);
  }, []);

  /** 应用房主同步的地图（加入者自动加载同一张图） */
  const applyHostMap = useCallback((id: MapId) => {
    if (!isMapId(id)) return;
    setMapId(id);
    mapIdRef.current = id;
    gameRef.current?.setMap(id);
  }, []);

  /** 大厅选地图：房主可切换并广播，客人锁定同步；邀请链接取 session.mapId 自动带新图 */
  const selectLobbyMap = useCallback((id: MapId) => {
    const session = sessionRef.current;
    if (!session?.isHost || session.mapId === id) return;
    session.mapId = id;
    setMapId(id);
    mapIdRef.current = id;
    try { localStorage.setItem('castle-map', id); } catch { /* ignore */ }
    gameRef.current?.setMap(id);
    session.broadcast({ t: 'map', mapId: id });
  }, []);

  /** 选难度：单人/房主可改（房主广播大厅）；客人锁定以房主为准 */
  const selectDifficulty = useCallback((d: Difficulty) => {
    const session = sessionRef.current;
    if (session && !session.isHost) return;
    setDifficulty(d);
    difficultyRef.current = d;
    try { localStorage.setItem('nightmare-difficulty', d); } catch { /* ignore */ }
    gameRef.current?.setDifficulty(d);
    if (session?.isHost) {
      session.difficulty = d;
      session.broadcast({ t: 'difficulty', difficulty: d });
    }
  }, []);
  const applyHostDifficulty = useCallback((d: Difficulty) => {
    if (!isDifficulty(d)) return;
    setDifficulty(d);
    difficultyRef.current = d;
    gameRef.current?.setDifficulty(d);
  }, []);

  const showToast = useCallback((msg: string) => {
    setMpToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setMpToast(''), 4200);
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    let game: Game | null = null;
    let timer = 0;
    const init = () => {
      if (!containerRef.current) return;
      try {
        game = new Game(containerRef.current, {
      onHud: setHud,
      onNetPickup: (kind, id) => mpLogicRef.current?.onNetPickup(kind, id),
      onNetDoor: () => mpLogicRef.current?.onNetDoor(),
      onNetWardrobe: (id, open) => mpLogicRef.current?.onNetWardrobe(id, open),
      onNetRoomDoor: (id, open) => mpLogicRef.current?.onNetRoomDoor(id, open),
      onDowned: (who) => mpLogicRef.current?.onDowned(who),
      onRevived: (who, rescuer) => mpLogicRef.current?.onRevived(who, rescuer),
      onAllDown: (who) => mpLogicRef.current?.onAllDown(who),
      onNetSideExit: (id) => mpLogicRef.current?.onNetSideExit(id),
      onSwitchUnlocked: () => mpLogicRef.current?.onSwitchUnlocked(),
      onEscaped: (who, exitName) => mpLogicRef.current?.onEscaped(who, exitName),
      onPuzzleAction: (action, code) => mpLogicRef.current?.onPuzzleAction(action, code),
      onPuzzleSync: () => mpLogicRef.current?.onPuzzleSync(),
      onPhase: (p) => {
        setPhase(p);
        if ((p === 'jumpscare' || p === 'gameover' || p === 'win') && document.pointerLockElement) {
          document.exitPointerLock();
        }
      },
    }, mapIdRef.current);
        game.setKeybinds(bindingsRef.current);
        game.setDifficulty(difficultyRef.current);
        game.setLookSensitivity(lookSensRef.current);
        game.setQualityMode(qualityRef.current);
        game.setFpsCap(fpsCapRef.current);
        gameRef.current = game;
        (window as unknown as { __game?: Game }).__game = game;
      } catch (err) {
        // WebGL 不可用兜底：菜单仍可看，给明确提示而非白屏
        setMpToast('3D 启动失败：此设备 WebView 不支持 WebGL，请更新 WebView 或用网页版/真安卓');
        console.error(err);
      }
    };
    // lite：安卓原生延迟 3D 初始化，先让菜单 UI 上屏
    if (isAndroidNative) timer = window.setTimeout(init, 400); else init();
    return () => {
      window.clearTimeout(timer);
      game?.dispose();
      gameRef.current = null;
    };
  }, []);

  // 电脑端：Pointer Lock 视角 + Esc 暂停
  useEffect(() => {
    if (isTouch) return;
    const onMove = (e: MouseEvent) => {
      // 开场动画期间遮罩下游戏已开始，但不许盲转视角（跳过/播完才可操作）
      if (introPhaseRef.current) return;
      if (document.pointerLockElement && phaseRef.current === 'playing') {
        const mx = Math.max(-120, Math.min(120, e.movementX));
        const my = Math.max(-120, Math.min(120, e.movementY));
        gameRef.current?.addLook(mx * 1.55, my * 1.55);
      }
    };
    const onLockChange = () => {
      // 联机中不暂停（怪物/队友不会等你），点画面重新锁定鼠标即可
      if (!document.pointerLockElement && phaseRef.current === 'playing' && !sessionRef.current) {
        gameRef.current?.pause();
      }
    };
    window.addEventListener('mousemove', onMove);
    document.addEventListener('pointerlockchange', onLockChange);
    return () => {
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('pointerlockchange', onLockChange);
    };
  }, [isTouch]);

  const lockPointer = useCallback(() => {
    if (isTouch) return;
    const el = containerRef.current;
    if (el && !document.pointerLockElement) {
      const p = el.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch(() => { /* 浏览器可能要求间隔，点画面可重试 */ });
    }
  }, [isTouch]);

  /** 播地图版开场动画（遮罩）：游戏已在下层开始/预渲染出生点，动画期挂起键盘输入，
   *  跳过或播完即恢复操作。联机全员各自播、各自跳过，不阻塞同步。 */
  const beginGameIntro = useCallback((map: MapId) => {
    if (introOffRef.current) return;
    setIntroMap(map);
    setIntroPhase('game');
    introPhaseRef.current = 'game';
    gameRef.current?.setInputSuspended(true);
  }, []);

  const handleIntroReveal = useCallback(() => {
    // 冷启动淡出最后阶段：主页核心卡片 translateY(16px) 弹簧回弹入场
    if (introPhaseRef.current === 'boot') {
      playIntroCardSpring();
      setCardsPending(false);
    }
  }, []);

  const handleIntroDone = useCallback(() => {
    const wasGame = introPhaseRef.current === 'game';
    introPhaseRef.current = null;
    setIntroPhase(null);
    setCardsPending(false);
    if (wasGame) gameRef.current?.setInputSuspended(false);
  }, []);

  /** 真正开始（无动画）：重开走这条，不重复播开场 */
  const startGameRaw = useCallback(() => {
    if (!sessionRef.current) gameRef.current?.setNetRole('solo');
    gameRef.current?.start();
    if (isTouch) {
      containerRef.current?.requestFullscreen?.().catch(() => { /* iOS 不支持则全屏靠浏览器 UI */ });
    } else {
      lockPointer();
    }
  }, [isTouch, lockPointer]);

  /** 开始游戏：先真正 start 预渲染出生点（保住全屏/指针锁定手势），
   *  再盖地图版开场遮罩无缝淡出透出出生点；跳过即操作。 */
  const startGame = useCallback(() => {
    startGameRaw();
    beginGameIntro(mapIdRef.current);
  }, [startGameRaw, beginGameIntro]);

  // 地图版动画期间若已脱离对局（被抓结算/房主断开退回主页等），立即撤遮罩恢复输入
  useEffect(() => {
    if (introPhase === 'game' && phase !== 'playing' && phase !== 'paused') {
      introPhaseRef.current = null;
      setIntroPhase(null);
      gameRef.current?.setInputSuspended(false);
    }
  }, [phase, introPhase]);

  const resumeGame = useCallback(() => {
    gameRef.current?.resume();
    lockPointer();
  }, [lockPointer]);

  // ---------------- 联机逻辑（房主权威） ----------------
  const enterMpGame = useCallback((ghostSpawnSeed?: number, withIntro = false) => {
    const session = sessionRef.current;
    const game = gameRef.current;
    if (!session || !game) return;
    applyHostMap(session.mapId); // 与房主地图保持一致（加入者不能中途换图）
    applyHostDifficulty(session.difficulty);
    const list = playersRef.current;
    const spawnIndex = Math.max(0, list.findIndex((p) => p.id === session.myId));
    game.setNetRole(session.isHost ? 'host' : 'guest');
    game.setNetIdentity(session.myId, list);
    game.setRemotePlayers(list.filter((p) => p.id !== session.myId));
    mpStartedRef.current = true;
    setInMp(true);
    setMpScreen('none');
    game.start(spawnIndex, ghostSpawnSeed); // 房主种子：全队女鬼同组出生点
    if (isTouch) {
      containerRef.current?.requestFullscreen?.().catch(() => { /* iOS 不支持 */ });
    } else {
      lockPointer();
    }
    // 联机开始播地图版开场（各自播各自跳过）；重开 withIntro=false 不播
    if (withIntro) beginGameIntro(session.mapId);
  }, [isTouch, lockPointer, applyHostMap, applyHostDifficulty, beginGameIntro]);

  const cleanupMp = useCallback((backToMenu: boolean) => {
    sessionRef.current?.close();
    sessionRef.current = null;
    mpStartedRef.current = false;
    remoteStatesRef.current = {};
    setPlayers([]);
    setRoomCode('');
    setInMp(false);
    setMpScreen('none');
    setMpPauseOpen(false);
    setConfirmExit(false);
    gameRef.current?.setNetRole('solo');
    if (backToMenu) gameRef.current?.backToMenu();
  }, []);

  const handleNetMessage = useCallback((msg: NetMessage, fromId: string) => {
    const session = sessionRef.current;
    const game = gameRef.current;
    if (!session || !game) return;
    if (session.isHost) {
      if (msg.t === 'me') {
        remoteStatesRef.current[fromId] = msg.s;
        game.applyRemoteStates({ [fromId]: msg.s });
      } else if (msg.t === 'pickup') {
        const picker = playersRef.current.find((p) => p.id === fromId);
        const kind = msg.kind as PickupKind;
        if (game.applyPickup(kind, msg.id, false, picker?.name ?? '队友', fromId)) {
          session.broadcast({ t: 'picked', kind, id: msg.id, by: fromId, byName: picker?.name ?? '队友' });
        }
      } else if (msg.t === 'wardrobe') {
        game.applyWardrobeState(msg.id, msg.open);
        session.broadcast({ t: 'wardrobe', id: msg.id, open: msg.open });
      } else if (msg.t === 'roomdoor') {
        game.applyRoomDoorState(msg.id, msg.open);
        session.broadcast({ t: 'roomdoor', id: msg.id, open: msg.open });
      } else if (msg.t === 'door') {
        if (hudRef.current.keys >= 10) {
          game.recordEscape(fromId, game.mainExitName());
        } else {
          session.sendTo(fromId, { t: 'doorLocked', left: 10 - hudRef.current.keys });
        }
      } else if (msg.t === 'sideexit') {
        const se = game.sideExitName(msg.id);
        if (se && hudRef.current.switchUnlocked) game.recordEscape(fromId, se);
      } else if (msg.t === 'puzzle') {
        if (msg.action === 'escapedGate') game.recordEscape(fromId, '操场中央铁门');
        else game.puzzleAction(msg.action, msg.code, false);
      }
      return;
    }
    // 加入者
    switch (msg.t) {
      case 'start':
      case 'restart':
        if (isMapId(msg.mapId)) session.mapId = msg.mapId;
        if (isDifficulty(msg.difficulty)) session.difficulty = msg.difficulty;
        // 开始播地图版开场（遮罩，不阻塞同步）；重开不播
        enterMpGame(typeof msg.seed === 'number' ? msg.seed : undefined, msg.t === 'start');
        break;
      case 'difficulty':
        if (isDifficulty(msg.difficulty)) {
          session.difficulty = msg.difficulty;
          applyHostDifficulty(msg.difficulty);
        }
        break;
      case 'map':
        if (isMapId(msg.mapId)) {
          session.mapId = msg.mapId;
          applyHostMap(msg.mapId);
        }
        break;
      case 'wardrobe':
        game.applyWardrobeState(msg.id, msg.open);
        break;
      case 'roomdoor':
        game.applyRoomDoorState(msg.id, msg.open);
        break;
      case 'state': {
        remoteStatesRef.current = msg.p;
        const others = { ...msg.p };
        delete others[session.myId];
        game.applyRemoteStates(others);
        game.applyMonsterNetState(msg.m);
        game.applyDownedSync(msg.d, msg.inv);
        if (msg.sw) game.applySwitchUnlocked(msg.sw.u ? 1 : msg.sw.p);
        if (msg.pz) game.applyPuzzleSync(msg.pz as never);
        break;
      }
      case 'picked':
        game.applyPickup(msg.kind as PickupKind, msg.id, msg.by === session.myId, msg.byName, msg.by);
        break;
      case 'doorLocked':
        game.doorLockedFeedback(msg.left);
        break;
      case 'win':
        game.forceWin();
        break;
      case 'escaped':
        game.applyEscaped(msg.who, msg.exit);
        break;
      case 'switchUnlocked':
        game.applySwitchUnlocked(1);
        break;
      case 'puzzleState':
        game.applyPuzzleSync(msg.flags as never);
        break;
      case 'downed':
        showToast(msg.who === session.myId
          ? '你倒地了——等待队友救援'
          : `${msg.whoName} 倒地了——去救他！看小地图闪烁标记`);
        break;
      case 'revived':
        showToast(msg.who === session.myId
          ? '你被救起来了——3 秒加速+免伤，快跑！'
          : `${msg.whoName} 被 ${msg.byName} 救起来了`);
        break;
      case 'gameover':
        showToast('全员倒地——全队失败');
        game.forceGameOver(msg.caught === session.myId);
        break;
      case 'toast':
        showToast(msg.msg);
        break;
      default:
        break;
    }
  }, [enterMpGame, showToast, applyHostDifficulty, applyHostMap]);

  const netEvents = useCallback(() => ({
    onPlayers: (list: NetPlayerInfo[]) => {
      setPlayers(list);
      playersRef.current = list;
      const sess = sessionRef.current;
      if (sess && !sess.isHost) { applyHostMap(sess.mapId); applyHostDifficulty(sess.difficulty); }
      const session = sessionRef.current;
      if (session && mpStartedRef.current) {
        gameRef.current?.setNetIdentity(session.myId, list);
        gameRef.current?.setRemotePlayers(list.filter((p) => p.id !== session.myId));
      }
    },
    onMessage: handleNetMessage,
    onPeerLeft: (id: string, name: string) => {
      gameRef.current?.removeRemotePlayer(id); // 倒地信标一并移除
      showToast(`${name} 已断开连接，游戏继续`);
    },
    onHostGone: () => {
      showToast('房主已断开，联机结束');
      cleanupMp(true);
    },
    onError: (msg: string) => showToast(msg),
    onStatus: (text: string) => setMpStatus(text),
  }), [handleNetMessage, showToast, cleanupMp, applyHostMap]);

  const saveNickname = useCallback((name: string) => {
    const clean = name.trim().slice(0, 12) || '探险者';
    setNickname(clean);
    try { localStorage.setItem('castle-nickname', clean); } catch { /* ignore */ }
    return clean;
  }, []);

  const createRoom = useCallback(async () => {
    if (mpBusy) return;
    setMpBusy(true);
    setMpError('');
    setMpStatus('正在创建房间…');
    try {
      const name = saveNickname(nickname);
      const session = await NetSession.create(name, netEvents(), mapIdRef.current, difficultyRef.current);
      sessionRef.current = session;
      setRoomCode(session.code);
      setPlayers(session.players);
      playersRef.current = session.players;
      setMpScreen('lobby');
    } catch (e) {
      setMpError(e instanceof Error ? e.message : '创建房间失败，请重试');
    } finally {
      setMpBusy(false);
    }
  }, [mpBusy, nickname, netEvents, saveNickname]);

  const joinRoom = useCallback(async () => {
    if (mpBusy) return;
    const code = normalizeRoomCode(joinCode);
    if (code.length !== 6) {
      setMpError('请输入 6 位数字房间码');
      return;
    }
    setMpBusy(true);
    setMpError('');
    setMpStatus('正在加入房间…');
    try {
      const name = saveNickname(nickname);
      const session = await NetSession.join(code, name, netEvents());
      sessionRef.current = session;
      applyHostMap(session.mapId); // 自动加载房主所选地图
      applyHostDifficulty(session.difficulty);
      setRoomCode(session.code);
      setPlayers(session.players);
      playersRef.current = session.players;
      setMpScreen('lobby');
    } catch (e) {
      setMpError(e instanceof Error ? e.message : '加入失败，请重试');
    } finally {
      setMpBusy(false);
    }
  }, [mpBusy, joinCode, nickname, netEvents, saveNickname, applyHostMap]);

  const hostStart = useCallback(() => {
    const session = sessionRef.current;
    if (!session?.isHost) return;
    applyHostMap(session.mapId);
    const seed = gameRef.current?.makeGhostSpawnSeed(); // 本局女鬼随机出生种子
    session.broadcast({ t: 'start', mapId: session.mapId, seed, difficulty: session.difficulty });
    session.stopSignaling(); // 开局后停信令轮询省额度，游戏数据走 P2P
    enterMpGame(seed, true); // 房主同样播地图版开场，可各自跳过
  }, [enterMpGame, applyHostMap]);

  /** 手动邀请码（信令全挂兜底）：房主生成邀请码→朋友回码→房主粘贴连接 */
  const startManualHost = useCallback(async () => {
    if (mpBusy) return;
    setMpBusy(true);
    setMpError('');
    try {
      const name = saveNickname(nickname);
      const { session, offerCode, acceptAnswer } = await NetSession.createManual(
        name, netEvents(), mapIdRef.current, difficultyRef.current);
      sessionRef.current = session;
      manualAcceptRef.current = acceptAnswer;
      setManualOffer(offerCode);
      setManualMode('host');
      setRoomCode('手动');
      setPlayers(session.players);
      playersRef.current = session.players;
    } catch (e) {
      setMpError(e instanceof Error ? e.message : '生成邀请码失败，请重试');
    } finally {
      setMpBusy(false);
    }
  }, [mpBusy, nickname, netEvents, saveNickname]);

  const confirmManualHost = useCallback(async () => {
    if (!manualAcceptRef.current || !manualAnswer.trim()) return;
    setMpBusy(true);
    setMpError('');
    try {
      await manualAcceptRef.current(manualAnswer.trim());
      setManualMode('none');
      setMpScreen('lobby');
    } catch (e) {
      setMpError(e instanceof Error ? e.message : '手动连接失败，请重试');
    } finally {
      setMpBusy(false);
    }
  }, [manualAnswer]);

  const startManualGuest = useCallback(async () => {
    if (mpBusy || !manualOffer.trim()) return;
    setMpBusy(true);
    setMpError('');
    try {
      const name = saveNickname(nickname);
      const { session, answerCode } = await NetSession.joinManual(
        manualOffer.trim(), name, netEvents());
      sessionRef.current = session;
      setManualAnswer(answerCode);
      setManualMode('guest');
      setRoomCode('手动');
      void session.manualReady?.then(() => {
        applyHostMap(session.mapId);
        setPlayers(session.players);
        playersRef.current = session.players;
        setManualMode('none');
        setMpScreen('lobby');
      }).catch((e: Error) => setMpError(e.message));
    } catch (e) {
      setMpError(e instanceof Error ? e.message : '邀请码无效，请核对后重试');
    } finally {
      setMpBusy(false);
    }
  }, [mpBusy, manualOffer, nickname, netEvents, saveNickname, applyHostMap]);

  const copyText = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label}已复制`);
    } catch {
      showToast('复制失败，请长按文本手动复制');
    }
  }, [showToast]);

  const autoJoinTried = useRef(false);
  useEffect(() => {
    if (autoJoinTried.current) return;
    autoJoinTried.current = true;
    try {
      const raw = new URLSearchParams(window.location.search).get('room') ?? '';
      const savedName = localStorage.getItem('castle-nickname');
      if (/^\d{6}$/.test(raw) && savedName) {
        void joinRoom(); // 点邀请链接+已有昵称：自动填码并直接加入
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveRoom = useCallback(() => {
    cleanupMp(true);
    showToast('已退出联机');
  }, [cleanupMp, showToast]);

  /** 打开暂停/设置菜单：单人真正暂停（女鬼不动），联机只开菜单不暂停全队 */
  const openPauseMenu = useCallback(() => {
    setConfirmExit(false);
    if (sessionRef.current) {
      setMpPauseOpen(true);
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      gameRef.current?.pause(); // 先暂停再退出锁定，lockchange 不重复触发
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }, []);

  // ---- 小地图 / 全屏大图 ----
  const getMinimapData = useCallback((): MinimapData | null => (
    gameRef.current?.getMinimapData() ?? null
  ), []);

  /** 点小地图放大：单人暂停游戏，联机不暂停全队（菜单注明） */
  const openMap = useCallback(() => {
    if (phaseRef.current !== 'playing' || mapOpenRef.current) return;
    mapOpenRef.current = true;
    setMapOpen(true);
    if (document.pointerLockElement) document.exitPointerLock();
    if (!sessionRef.current) gameRef.current?.pause();
  }, []);

  const closeMap = useCallback(() => {
    if (!mapOpenRef.current) return;
    mapOpenRef.current = false;
    setMapOpen(false);
    if (sessionRef.current) {
      lockPointer();
    } else if (phaseRef.current === 'paused') {
      resumeGame();
    }
  }, [lockPointer, resumeGame]);

  // 倒地观战切换：Tab / Q 键轮换队友与死亡点视角
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Tab' && e.code !== 'KeyQ') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (hudRef.current.downedSelf && phaseRef.current === 'playing') {
        e.preventDefault();
        gameRef.current?.cycleSpectate();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Esc 暂停/继续（单人；联机开/关菜单不暂停全队）
  useEffect(() => {
    if (isTouch) return;
    const onKey = (e: KeyboardEvent) => {
      if (introPhaseRef.current) return; // 开场动画中 Esc 是跳过（IntroSplash 处理），不开暂停
      if ((e.code !== 'Escape' && e.code !== 'Space') || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (phaseRef.current === 'wincine') { gameRef.current?.skipWinCine(); return; }
      if (e.code !== 'Escape') return;
      if (journalOpen) { setJournalOpen(false); return; }
      if (hudRef.current.puzzle?.pad) { gameRef.current?.closePuzzlePad(); setPadInput(''); return; }
      if (hudRef.current.noteText) { gameRef.current?.interact(); return; }
      if (mapOpenRef.current) { closeMap(); return; }
      if (phaseRef.current === 'playing') openPauseMenu();
      else if (phaseRef.current === 'paused' || mpPauseOpen) closePauseMenu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTouch, mpPauseOpen, journalOpen]);

  // 电脑 M 键开关地图
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (introPhaseRef.current) return; // 开场动画中不开关大图
      if (e.code !== 'KeyM' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (mapOpenRef.current) closeMap();
      else openMap();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openMap, closeMap]);

  const closePauseMenu = useCallback(() => {
    setConfirmExit(false);
    if (sessionRef.current) {
      setMpPauseOpen(false);
      lockPointer();
    } else {
      resumeGame();
    }
  }, [lockPointer, resumeGame]);

  /** 退出到主菜单：单人干净结束本局；联机=离开房间（房主退出整局结束并通知客人） */
  const exitToMenu = useCallback(() => {
    setConfirmExit(false);
    setMpPauseOpen(false);
    mapOpenRef.current = false;
    setMapOpen(false);
    setShowSettings(false);
    if (document.pointerLockElement) document.exitPointerLock();
    gameRef.current?.setInputSuspended(false);
    if (sessionRef.current) {
      leaveRoom(); // close 触发队友 onPeerLeft / 客人 onHostGone 通知
    } else {
      gameRef.current?.backToMenu();
      showToast('已退出本局');
    }
  }, [leaveRoom, showToast]);

  const copyRoomCode = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(roomCode); // 纯 6 位数字，不带空格
      showToast(`房间码 ${formatRoomCode(roomCode)} 已复制`);
    } catch {
      showToast(`房间码：${roomCode}`);
    }
  }, [roomCode, showToast]);

  const copyInvite = useCallback(async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${roomCode}&map=${sessionRef.current?.mapId ?? mapIdRef.current}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('邀请链接已复制，发给朋友点开就能加入');
    } catch {
      showToast(`邀请链接：${url}`);
    }
  }, [roomCode, showToast]);

  /** 重开：联机只有房主能重开（全队同步重置），单人直接重开 */
  const restartGame = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      startGameRaw(); // 重开不播开场动画
      return;
    }
    if (!session.isHost) {
      showToast('等待房主重开…');
      return;
    }
    applyHostMap(session.mapId);
    const seed = gameRef.current?.makeGhostSpawnSeed(); // 重开换一组女鬼出生点
    session.broadcast({ t: 'restart', mapId: session.mapId, seed, difficulty: session.difficulty });
    enterMpGame(seed);
  }, [startGameRaw, enterMpGame, showToast, applyHostMap]);

  // 引擎回调（拾取/正门/被抓）走 ref，避免游戏实例重建
  useEffect(() => {
    mpLogicRef.current = {
      onNetPickup: (kind, id) => {
        const session = sessionRef.current;
        const game = gameRef.current;
        if (!session || !game) return;
        if (session.isHost) {
          if (game.applyPickup(kind, id, true)) {
            const me = playersRef.current.find((p) => p.id === 'host');
            session.broadcast({ t: 'picked', kind, id, by: 'host', byName: me?.name ?? '房主' });
          }
        } else {
          session.send({ t: 'pickup', kind, id });
        }
      },
      onNetDoor: () => {
        const session = sessionRef.current;
        const game = gameRef.current;
        if (!session || !game) return;
        if (session.isHost) {
          game.tryDoor();
        } else {
          session.send({ t: 'door' });
        }
      },
      onNetWardrobe: (id, open) => {
        const session = sessionRef.current;
        if (!session) return;
        if (session.isHost) session.broadcast({ t: 'wardrobe', id, open });
        else session.send({ t: 'wardrobe', id, open });
      },
      onNetRoomDoor: (id, open) => {
        const session = sessionRef.current;
        if (!session) return;
        if (session.isHost) session.broadcast({ t: 'roomdoor', id, open });
        else session.send({ t: 'roomdoor', id, open });
      },
      onNetSideExit: (id) => {
        const session = sessionRef.current;
        const game = gameRef.current;
        if (!session || !game) return;
        if (session.isHost) {
          const se = game.sideExitName(id);
          if (se && hudRef.current.switchUnlocked) game.recordEscape('host', se);
        } else {
          session.send({ t: 'sideexit', id });
        }
      },
      onSwitchUnlocked: () => {
        const session = sessionRef.current;
        if (session?.isHost) session.broadcast({ t: 'switchUnlocked' });
      },
      onEscaped: (who, exitName) => {
        const session = sessionRef.current;
        if (!session?.isHost) return;
        const p = playersRef.current.find((x) => x.id === who);
        session.broadcast({ t: 'escaped', who, exit: exitName });
        showToast(who === 'host' ? `你从${exitName}逃出去了` : `${p?.name ?? '队友'} 从${exitName}逃出去了`);
        // 全员逃出/其余全倒地时 engine 已 forceWin，广播全队结算
        if (phaseRef.current === 'wincine' || phaseRef.current === 'win') {
          session.broadcast({ t: 'win' });
        }
      },
      onPuzzleAction: (action, code) => {
        const session = sessionRef.current;
        if (!session) return;
        if (!session.isHost) session.send({ t: 'puzzle', action, code });
      },
      onPuzzleSync: () => {
        const session = sessionRef.current;
        const game = gameRef.current;
        if (!session?.isHost || !game) return;
        session.broadcast({ t: 'puzzleState', flags: game.getPuzzleSync() as never });
      },
      onDowned: (who) => {
        const session = sessionRef.current;
        if (!session?.isHost) return;
        const p = playersRef.current.find((x) => x.id === who);
        session.broadcast({ t: 'downed', who, whoName: p?.name ?? '队友' });
        showToast(who === 'host' ? '你倒地了——等待队友救援' : `${p?.name ?? '队友'} 倒地了——去救他！`);
      },
      onRevived: (who, rescuer) => {
        const session = sessionRef.current;
        if (!session?.isHost) return;
        const p = playersRef.current.find((x) => x.id === who);
        const by = playersRef.current.find((x) => x.id === rescuer);
        session.broadcast({ t: 'revived', who, whoName: p?.name ?? '队友', byName: by?.name ?? '队友' });
      },
      onAllDown: (who) => {
        const session = sessionRef.current;
        if (!session?.isHost) return;
        const p = playersRef.current.find((x) => x.id === who);
        session.broadcast({ t: 'gameover', caught: who, caughtName: p?.name ?? '队友' });
        showToast('全员倒地——全队失败');
      },
    };
  }, [showToast]);

  // 状态同步：加入者 12Hz 上报自己；房主 12Hz 广播全员+怪物
  useEffect(() => {
    const timer = window.setInterval(() => {
      const session = sessionRef.current;
      const game = gameRef.current;
      if (!session || !game || !mpStartedRef.current || phaseRef.current !== 'playing') return;
      if (session.isHost) {
        session.broadcast({
          t: 'state',
          p: { host: game.getLocalNetState(), ...remoteStatesRef.current },
          m: game.getMonsterNetState(),
          d: game.getDownedSync(),
          inv: game.getInvulnSync(),
          sw: game.getSwitchSync(),
          pz: game.getPuzzleSync() as never,
        });
      } else {
        session.send({ t: 'me', s: game.getLocalNetState() });
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, []);

  // HUD 队友楼层指示（2Hz 刷新，避免高频重渲染）
  useEffect(() => {
    if (!inMp) { setMateFloors([]); return; }
    const timer = window.setInterval(() => {
      const session = sessionRef.current;
      if (!session) return;
      const floors = playersRef.current
        .filter((p) => p.id !== session.myId)
        .map((p) => {
          const s = remoteStatesRef.current[p.id];
          return { name: p.name, color: p.color, floor: s ? Math.round(s[1] / 4) + 1 : 1 };
        });
      setMateFloors(floors);
    }, 500);
    return () => window.clearInterval(timer);
  }, [inMp]);

  // 调试句柄（自动化双端测试用）
  useEffect(() => {
    (window as unknown as { __mp?: unknown }).__mp = {
      code: roomCode, players, screen: mpScreen, inMp, mapId,
      myId: sessionRef.current?.myId ?? '', isHost: sessionRef.current?.isHost ?? false,
    };
  }, [roomCode, players, mpScreen, inMp, mapId]);

  // ---- 基础设置 ----
  const applyBindings = useCallback((next: Keybinds) => {
    bindingsRef.current = next;
    setBindings(next);
    saveKeybinds(next);
    gameRef.current?.setKeybinds(next);
  }, []);

  const openSettings = useCallback(() => {
    setListening(null);
    setConflict(null);
    setShowSettings(true);
    gameRef.current?.setInputSuspended(true); // 面板打开期间游戏键盘输入挂起
  }, []);

  const closeSettings = useCallback(() => {
    setListening(null);
    setConflict(null);
    setShowSettings(false);
    gameRef.current?.setInputSuspended(false);
  }, []);

  // 改键监听：捕获阶段拦截，Esc 取消，冲突则等用户选交换/取消
  useEffect(() => {
    if (!listening) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListening(null);
        return;
      }
      const code = normalizeCode(e.code);
      const cur = bindingsRef.current;
      if (cur[listening] === code) {
        setListening(null);
        return;
      }
      const other = KEY_ACTIONS.find(({ action }) => action !== listening && cur[action] === code)?.action;
      setListening(null);
      if (other) {
        setConflict({ action: listening, code, other });
      } else {
        applyBindings({ ...cur, [listening]: code });
      }
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [listening, applyBindings]);

  const swapConflict = useCallback(() => {
    if (!conflict) return;
    const cur = bindingsRef.current;
    applyBindings({
      ...cur,
      [conflict.action]: conflict.code,
      [conflict.other]: cur[conflict.action],
    });
    setConflict(null);
  }, [conflict, applyBindings]);

  const actionLabel = (a: KeyAction) => KEY_ACTIONS.find((x) => x.action === a)?.label ?? a;

  // ---- 移动端虚拟摇杆（防断触：Pointer Capture + window 兜底监听） ----
  // 断触根因排查：旧版只靠元素上的 React pointermove，手指滑出摇杆圈/
  // 快速滑动时 iOS 可能丢事件或触发 pointercancel/lostpointercapture 直接归零；
  // 且摇杆位置走 React state 高频重渲染。现改为：
  // 1) setPointerCapture 锁定手指 + window 级 pointermove/up/cancel 兜底，
  //    滑出圈外继续跟踪（方向取角度、力度封顶），lostpointercapture 不再归零；
  // 2) 按 pointerId 分开管理，摇杆/视角/按钮多点互不抢，第二根手指落在
  //    摇杆上不会顶掉第一根；
  // 3) 摇杆头直接改 DOM transform，不走 React state；
  // 4) 固定摇杆扩大触摸区（168px 热区包 128px 视觉圈），落点在圈内偏移
  //    处作浮动中心，手指落下不跳方向；死区 10%、回中平滑过渡。
  const joyApply = useCallback((clientX: number, clientY: number) => {
    const radius = 46;
    let dx = clientX - joyCenter.current.x;
    let dy = clientY - joyCenter.current.y;
    const len = Math.hypot(dx, dy);
    if (len > radius) { dx = (dx / len) * radius; dy = (dy / len) * radius; }
    const knob = joyKnobRef.current;
    if (knob) {
      knob.style.transition = 'none';
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    const mag = Math.min(1, len / radius);
    const scaled = mag < 0.1 ? 0 : (mag - 0.1) / 0.9; // 死区
    const ux = len > 0.001 ? dx / Math.min(len, radius) : 0;
    const uy = len > 0.001 ? dy / Math.min(len, radius) : 0;
    gameRef.current?.setMoveInput(ux * scaled, -uy * scaled);
  }, []);

  const clearJoy = useCallback(() => {
    joyCleanup.current?.();
    joyCleanup.current = null;
    joyPointer.current = null;
    const knob = joyKnobRef.current;
    if (knob) {
      knob.style.transition = 'transform 0.12s ease-out';
      knob.style.transform = 'translate(0px, 0px)';
    }
    gameRef.current?.setMoveInput(0, 0);
  }, []);

  const joyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (joyPointer.current !== null) return; // 已有手指在摇杆上，第二根不顶掉
    const rect = e.currentTarget.getBoundingClientRect();
    const baseCx = rect.left + rect.width / 2;
    const baseCy = rect.top + rect.height / 2;
    // 浮动中心：落点偏移钳制在圈内 34px，落下不跳方向、推满行程足够
    let ox = e.clientX - baseCx;
    let oy = e.clientY - baseCy;
    const olen = Math.hypot(ox, oy);
    if (olen > 34) { ox = (ox / olen) * 34; oy = (oy / olen) * 34; }
    joyCenter.current = { x: baseCx + ox, y: baseCy + oy };
    joyPointer.current = e.pointerId;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* window 兜底仍在 */ }
    const id = e.pointerId;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      ev.preventDefault();
      joyApply(ev.clientX, ev.clientY);
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      clearJoy(); // pointerup / pointercancel 都干净归零，可立即重新触摸
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    joyCleanup.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    joyApply(e.clientX, e.clientY);
  };

  // ---- 移动端右侧滑动视角（同防断触：capture + window 兜底） ----
  const clearLook = useCallback(() => {
    lookCleanup.current?.();
    lookCleanup.current = null;
    lookPointer.current = null;
  }, []);

  const lookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (lookPointer.current) return;
    lookPointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    const tapStart = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* window 兜底仍在 */ }
    const id = e.pointerId;
    const onMove = (ev: PointerEvent) => {
      const lp = lookPointer.current;
      if (!lp || lp.id !== id || ev.pointerId !== id) return;
      ev.preventDefault();
      tapStart.moved = Math.max(tapStart.moved,
        Math.hypot(ev.clientX - tapStart.x, ev.clientY - tapStart.y));
      const pts = typeof ev.getCoalescedEvents === 'function' && ev.getCoalescedEvents().length
        ? ev.getCoalescedEvents() : [ev];
      for (const pt of pts) {
        gameRef.current?.addLook((pt.clientX - lp.x) * 2.6, (pt.clientY - lp.y) * 2.6);
        lp.x = pt.clientX;
        lp.y = pt.clientY;
      }
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      // 点按判定：位移 <12px 且时长 <500ms（滑动转视角不触发进出衣柜）
      if (ev.type === 'pointerup' && tapStart.moved < 12
        && performance.now() - tapStart.t < 500) {
        const ndcX = (ev.clientX / window.innerWidth) * 2 - 1;
        const ndcY = -(ev.clientY / window.innerHeight) * 2 + 1;
        if (!gameRef.current?.tapDoor(ndcX, ndcY)) gameRef.current?.tapWardrobe(ndcX, ndcY);
      }
      clearLook();
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    lookCleanup.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  };

  // iOS Safari 双指缩放/边缘手势干扰：游戏进行中拦截 gesturestart
  useEffect(() => {
    if (!isTouch) return;
    const onGesture = (e: Event) => {
      if (phaseRef.current === 'playing') e.preventDefault();
    };
    const onTouchMove = (e: TouchEvent) => {
      if (phaseRef.current !== 'playing') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('.panel-scroll')) return; // 设置/线索本等长面板内允许滑动
      e.preventDefault();
    };
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('gesturestart', onGesture);
    document.addEventListener('gesturechange', onGesture);
    return () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('gesturestart', onGesture);
      document.removeEventListener('gesturechange', onGesture);
    };
  }, [isTouch]);

  // 阶段切换（被抓突脸/Game Over/胜利/暂停）时触摸控件卸载，
  // 若手指还按着，pointerup 永远收不到，lookPointer 残留会让重开后
  // 滑动视角被 lookDown 的防重入挡死（Ma 报「死了一次重新开屏幕划不动」）。
  // 阶段一变就清掉全部触摸指针状态，重开与首局一致。
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'paused' && mapOpenRef.current) {
      mapOpenRef.current = false;
      setMapOpen(false); // 被抓/胜利/回菜单时大图自动关，不残留遮挡结算
    }
    if (phase !== 'playing') {
      clearLook();
      clearJoy();
    }
  }, [phase, clearJoy, clearLook]);

  const danger = hud.danger;
  const inGame = phase === 'playing' || phase === 'paused';
  const theme = MAPS[mapId];
  const hosp = mapId === 'hospital';
  const school = mapId === 'school';
  const mapLocked = mpScreen === 'lobby' || inMp;
  const amHost = players.some((p) => p.host && p.id === sessionRef.current?.myId);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-black font-serif text-white">
      {/* 主页面音乐大按钮（右上角，联机大厅也在主页面 phase 内；状态按真实 ctx 显示） */}
      {phase === 'menu' && (
        <button
          data-menu-music-btn
          data-ctx-state={menuCtxState}
          // 拦截手势冒泡：否则 window 的点按开启先启动音乐、click 再把它静音（真机无声根因）
          onPointerDown={(e) => { e.stopPropagation(); menuBtnDownStateRef.current = getMenuAudio().ctxState; }}
          onPointerUp={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          onClick={(e) => { e.currentTarget.blur(); toggleMenuMusic(); }}
          aria-label="主页面音乐开关"
          className={`glass absolute right-4 ${mpScreen === 'lobby' ? 'top-24' : 'top-4'} z-[60] flex h-12 items-center gap-2 rounded-full px-5 text-sm tracking-[0.15em] text-red-100/95 active:scale-[0.96]`}
        >
          {menuMuted || menuCtxState !== 'running' ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 5 6 9H3v6h3l5 4z" />
              <path d="m16 9 5 6M21 9l-5 6" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 5 6 9H3v6h3l5 4z" />
              <path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8" />
            </svg>
          )}
          <span>
            {menuMuted
              ? '点击开启音乐'
              : menuCtxState === 'running'
                ? '音乐已开启 · 点按静音'
                : menuSoundAttempted
                  ? '点按重试开启音乐'
                  : '点击开启音乐'}
          </span>
        </button>
      )}
      {/* 主页面古堡闪电微闪（与远雷配合） */}
      {phase === 'menu' && mapId === 'castle' && menuFlash > 0 && (
        <div className="pointer-events-none absolute inset-0 z-[5] bg-[#cfe0f4] transition-opacity duration-100"
          style={{ opacity: menuFlash * 0.28 }} />
      )}
      {/* 基础暗角 + 怪物靠近暗红晕影 */}
      <div className="base-vignette pointer-events-none absolute inset-0 z-10" />
      <div
        className="danger-vignette pointer-events-none absolute inset-0 z-10 transition-opacity duration-200"
        style={{ opacity: danger }}
      />
      {/* 压迫感暗角：躲藏/黑暗时加深 */}
      <div
        className="pressure-vignette pointer-events-none absolute inset-0 z-10 transition-opacity duration-300"
        style={{ opacity: hud.pressure }}
      />
      {/* 躲藏视角：古堡双开木门门缝 / 医院铁皮更衣柜横向百叶缝；HUD/按钮在其上保持可点 */}
      {hud.hidden && inGame && (hosp ? (
        <div className="locker-louver pointer-events-none absolute inset-0 z-10">
          <div className="locker-side locker-side-l" />
          <div className="locker-center">
            <div className="locker-slats" />
            <div className="locker-seam" />
          </div>
          <div className="locker-side locker-side-r" />
          <div className="locker-beam locker-beam-t" />
          <div className="locker-beam locker-beam-b" />
        </div>
      ) : (
        <div className="wardrobe-slit pointer-events-none absolute inset-0 z-10">
          <div className="wardrobe-door wardrobe-door-l"><span className="wardrobe-knob" /></div>
          <div className="wardrobe-gap" />
          <div className="wardrobe-door wardrobe-door-r"><span className="wardrobe-knob" /></div>
          <div className="wardrobe-beam wardrobe-beam-t" />
          <div className="wardrobe-beam wardrobe-beam-b" />
        </div>
      ))}

      {/* 复活免伤 3 秒：屏幕边缘微光提示 */}
      {hud.invuln > 0 && inGame && (
        <div className="pointer-events-none absolute inset-0 z-[16]"
          style={{ boxShadow: 'inset 0 0 90px rgba(74,222,128,0.4), inset 0 0 22px rgba(74,222,128,0.35)' }} />
      )}
      {/* 倒地观战：画面压暗泛红 */}
      {hud.downedSelf && inGame && (
        <div className="pointer-events-none absolute inset-0 z-[16]"
          style={{ background: 'radial-gradient(ellipse at center, rgba(60,0,0,0.12) 40%, rgba(40,0,0,0.55) 100%)' }} />
      )}

      {/* 暗角+胶片噪点由引擎后处理 shader 单 pass 完成（画质降档时自动关） */}

      {mpToast && (
        <div className="pointer-events-none absolute left-1/2 top-[7%] z-[60] w-max max-w-[92vw] -translate-x-1/2">
          <div className="glass fade-up rounded-full px-5 py-2.5 text-center text-sm tracking-wide text-amber-50">
            {mpToast}
          </div>
        </div>
      )}

      {/* 准星 */}
      {phase === 'playing' && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2">
          <div className={`h-1.5 w-1.5 rounded-full ${hud.prompt ? 'bg-amber-300' : 'bg-white/60'}`} />
        </div>
      )}

      {/* 左上角帧率小胶囊（主页+游戏内；游戏内在钥匙计数行下方，不遮挡） */}
      {showFps && (phase === 'menu' || inGame) && (
        <div
          data-fps="1"
          aria-label={`帧率 ${fps} FPS`}
          className="glass-soft pointer-events-none absolute left-3 z-30 whitespace-nowrap rounded-full px-2.5 py-1 font-sans text-[11px] font-bold tabular-nums text-white/75"
          style={{ top: inGame ? 'calc(env(safe-area-inset-top) + 56px)' : 'calc(env(safe-area-inset-top) + 12px)' }}
        >
          <span className={fps >= 50 ? 'text-emerald-300' : fps >= 30 ? 'text-amber-300' : 'text-red-300'}>{fps > 0 ? fps : '--'}</span> FPS{frameMs > 0 ? <span className="text-white/50"> · {frameMs}ms</span> : null}
        </div>
      )}

      {/* HUD */}
      {inGame && (
        <>
          {/* 手机窄屏：胶囊不换行不竖排、收紧间距，给右上小地图留位（巡检 390 宽实拍曾叠字） */}
          <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100vw-158px)] flex-wrap items-center gap-1.5 pt-[env(safe-area-inset-top)] sm:max-w-none sm:gap-3">
            {hud.puzzle ? (
              <div className="glass-soft flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 sm:px-3">
                <span className="text-sm text-indigo-100/95">{hud.puzzle.objective}</span>
                {hud.puzzle.items.length > 0 && (
                  <span className="text-[11px] text-white/60">{hud.puzzle.items.join(' · ')}</span>
                )}
              </div>
            ) : (
            <div className="glass-soft flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 sm:px-3">
              <KeyIcon active={hud.keys > 0} hospital={hosp} />
              <span className="text-sm text-amber-100/90">{theme.itemName} {hud.keys}/10</span>
              <span className="text-[11px] text-white/55">本层{hud.floorKeysFound}/{hud.floorKeysTotal}</span>
            </div>
            )}
            <div className="glass-soft shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm tracking-widest sm:px-3">
              {mapId === 'house' ? ['B1', '1F', '2F'][hud.floor - 1] ?? `${hud.floor}F` : `${hud.floor}F`}
            </div>
            <div className="glass-soft shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm tabular-nums text-white/80 sm:px-3">
              {formatTime(hud.elapsed)}
            </div>
            {/* 纸条计数 */}
            <div className="glass-soft flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm text-white/80 sm:px-3" aria-label={`已找到的${theme.noteName}`}>
              <svg width="15" height="17" viewBox="0 0 24 28" fill="none" stroke="currentColor" strokeWidth="2" className="text-amber-100/80">
                <path d="M5 2h11l4 4v20H5z" strokeLinejoin="round" />
                <path d="M16 2v4h4M8.5 11h7M8.5 15.5h7M8.5 20h4.5" strokeLinecap="round" />
              </svg>
              <span className="tabular-nums">{hud.notesFound}/8</span>
            </div>
            {/* 脚步声响指示：女鬼听声而来，条越满越容易被听见 */}
            <div className="glass-soft flex items-center gap-1.5 rounded-full px-3 py-1.5" aria-label="脚步声响">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                className={hud.noise > 0.8 ? 'text-red-400' : hud.noise > 0.4 ? 'text-amber-300' : 'text-white/50'}>
                <path d="M4 10v4h3l5 4V6l-5 4H4z" strokeLinejoin="round" />
                <path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" strokeLinecap="round"
                  opacity={hud.noise > 0.05 ? 1 : 0.25} />
              </svg>
              <span className="flex items-end gap-[2px]" aria-hidden>
                {[0.3, 0.55, 0.8, 1].map((th, i) => (
                  <span key={i} className="w-[3px] rounded-sm"
                    style={{
                      height: 4 + i * 3,
                      background: hud.noise >= th
                        ? (hud.noise > 0.8 ? '#f87171' : '#fcd34d')
                        : 'rgba(255,255,255,0.22)',
                    }} />
                ))}
              </span>
            </div>
            {hud.crouched && (
              <div className="glass-soft flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs tracking-widest text-amber-200 ring-1 ring-amber-300/40" aria-label="蹲下状态">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="15" cy="5" r="2.4" />
                  <path d="M14 8l-4 3 2 4-3 6M10 11l5 1 2 4M12 15l4 1 1 5" />
                </svg>
                蹲下
              </div>
            )}
            {hud.invuln > 0 && (
              <div className="glass-soft rounded-full px-3 py-1.5 text-xs tracking-widest text-emerald-200 ring-1 ring-emerald-300/50" aria-label="免伤加速">
                免伤加速 {hud.invuln.toFixed(1)}s
              </div>
            )}
            {inMp && (
              <div className="glass-soft flex items-center gap-2 rounded-full px-3 py-1.5 text-xs text-white/80">
                <span className="tracking-widest text-amber-200/90">房间 {roomCode}</span>
                {mateFloors.map((m, i) => (
                  <span key={`${m.name}-${i}`} className="flex items-center gap-1" title={m.name}>
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: PLAYER_COLOR_CSS[m.color] }} />
                    {m.floor}F
                  </span>
                ))}
                <button onClick={(e) => { e.currentTarget.blur(); leaveRoom(); }}
                  className="pointer-events-auto rounded-full bg-white/10 px-2 py-0.5 text-white/70 ring-1 ring-white/20">
                  退出
                </button>
              </div>
            )}
          </div>

          {/* 右上角：小地图在上，女鬼警告牌 + 暂停键在下，互不重叠 */}
          <div className="pointer-events-none absolute right-3 top-3 z-30 flex flex-col items-end gap-2 pt-[env(safe-area-inset-top)]">
            {phase === 'playing' && !mapOpen && (
              <Minimap getData={getMinimapData} onOpen={openMap} showKeys={showMapKeys} showGhosts={showMapGhosts} />
            )}
            <div className="flex items-center gap-2">
              {hud.monsterState !== 'patrol' && (
                <div className={`rounded-full px-3 py-1.5 text-sm tracking-widest ${
                  hud.monsterState === 'chase'
                    ? 'bg-red-950/70 text-red-300 ring-1 ring-red-500/60'
                    : 'bg-amber-950/60 text-amber-200 ring-1 ring-amber-500/40'
                }`}>
                  {hud.monsterState === 'chase' ? '女鬼在追你' : '女鬼听见你了'}
                </div>
              )}
              {/* 暂停/设置入口 */}
              {phase === 'playing' && !mpPauseOpen && !mapOpen && (
                <button
                  aria-label="暂停菜单"
                  onClick={(e) => { e.currentTarget.blur(); openPauseMenu(); }}
                  className="glass-soft pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full text-white/85 active:scale-95"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="5" y="4" width="5" height="16" rx="1.2" />
                    <rect x="14" y="4" width="5" height="16" rx="1.2" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {isPortrait && phase === 'playing' && (
            <div className="pointer-events-none absolute left-1/2 top-[9%] z-20 -translate-x-1/2">
              <div className="glass-soft whitespace-nowrap rounded-full px-4 py-1.5 text-xs tracking-[0.2em] text-white/75">
                竖屏可玩 · 横屏视野更佳
              </div>
            </div>
          )}
          {hud.message && (
            <div className="pointer-events-none absolute left-1/2 top-[22%] z-20 w-max max-w-[92vw] -translate-x-1/2 sm:top-[13%]">
              <div className="glass-soft fade-up rounded-2xl px-5 py-2.5 text-center text-[15px] tracking-wide text-red-50">
                {hud.message}
              </div>
            </div>
          )}

          {/* 倒地队友隔墙救援指示：方向箭头 + 楼层 + 距离 */}
          {phase === 'playing' && hud.rescueMarkers.length > 0 && (
            <div className="pointer-events-none absolute left-1/2 top-[19%] z-20 flex -translate-x-1/2 flex-col items-center gap-1.5">
              {hud.rescueMarkers.map((m, i) => (
                <div key={`${m.name}-${i}`}
                  className="glass flex animate-pulse items-center gap-2 rounded-full py-1.5 pl-2.5 pr-4 text-sm text-red-100 ring-1 ring-red-400/60">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"
                    className="text-red-400" style={{ transform: `rotate(${m.angle}deg)` }}>
                    <path d="M12 2 L19 20 L12 15.5 L5 20 Z" />
                  </svg>
                  <span className="font-sans font-black text-red-400">✚</span>
                  <span>救援 {m.name} · {m.floor}F · {m.dist}m</span>
                </div>
              ))}
            </div>
          )}

          {/* 复活读条（施救者/被救者都显示） */}
          {phase === 'playing' && hud.reviveProgress > 0 && (
            <div className="pointer-events-none absolute bottom-[30%] left-1/2 z-30 w-[min(340px,78vw)] -translate-x-1/2">
              <p className="mb-1.5 text-center text-sm tracking-[0.25em] text-emerald-100">
                {hud.downedSelf ? '队友正在救你…' : `正在复活 ${hud.reviveTargetName}…别松手`}
              </p>
              <div className="h-3 overflow-hidden rounded-full bg-black/60 ring-1 ring-emerald-300/50">
                <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-[width] duration-100"
                  style={{ width: `${Math.round(hud.reviveProgress * 100)}%` }} />
              </div>
            </div>
          )}

          {/* 倒地观战条 */}
          {phase === 'playing' && hud.downedSelf && (
            <div className="absolute bottom-[6%] left-1/2 z-30 flex w-max max-w-[94vw] -translate-x-1/2 flex-col items-center gap-2">
              <div className="glass rounded-2xl px-5 py-2.5 text-center ring-1 ring-red-400/50">
                <p className="text-[15px] tracking-[0.2em] text-red-100">等待队友救援</p>
                <p className="mt-0.5 text-xs text-white/65">
                  观战：{hud.spectateLabel}
                  {hud.nearestMateDist >= 0 ? ` · 最近队友 ${hud.nearestMateDist}m` : ' · 没有存活队友'}
                  {!isTouch && ' · Tab/Q 切换视角'}
                </p>
              </div>
              {isTouch && (
                <button
                  aria-label="切换观战视角"
                  className="glass-soft touch-none rounded-full px-6 py-2.5 text-sm tracking-[0.25em] text-white/90 active:scale-95"
                  onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.cycleSpectate(); }}
                >
                  切换视角
                </button>
              )}
            </div>
          )}

          {phase === 'playing' && hud.alarm && (
            <div className="pointer-events-none absolute left-1/2 top-[13%] z-20 -translate-x-1/2">
              <div className="glass pulse-red rounded-full px-5 py-1.5 text-sm tracking-[0.3em] text-red-200 ring-1 ring-red-400/60">
                警报响了——她被引过来了
              </div>
            </div>
          )}
          {phase === 'playing' && hud.exitGuide && (
            <div className="pointer-events-none absolute left-1/2 top-[19%] z-20 -translate-x-1/2">
              <div className="glass flex items-center gap-2 rounded-full py-1.5 pl-3 pr-4 text-sm text-emerald-100 ring-1 ring-emerald-300/50">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                  style={{ transform: `rotate(${(-hud.exitGuide.angle * 180) / Math.PI}deg)` }}>
                  <path d="M12 20V5M6 10l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{hud.exitGuide.label} · {hud.exitGuide.dist}m</span>
              </div>
            </div>
          )}
          {phase === 'playing' && hud.switchProgress > 0 && !hud.switchUnlocked && (
            <div className="pointer-events-none absolute bottom-[31%] left-1/2 z-20 w-56 -translate-x-1/2">
              <div className="glass rounded-full px-4 py-2 text-center text-xs tracking-[0.25em] text-amber-100">
                合闸 {Math.round(hud.switchProgress * 100)}%
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full rounded-full bg-amber-300" style={{ width: `${hud.switchProgress * 100}%` }} />
                </div>
              </div>
            </div>
          )}

          {phase === 'playing' && hud.puzzle && hud.puzzle.gateProgress > 0 && !hud.puzzle.gateOpen && (
            <div className="pointer-events-none absolute bottom-[31%] left-1/2 z-20 w-56 -translate-x-1/2">
              <div className="glass rounded-full px-4 py-2 text-center text-xs tracking-[0.25em] text-red-100">
                推开铁门 {Math.round(hud.puzzle.gateProgress * 100)}%
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full rounded-full bg-red-400" style={{ width: `${hud.puzzle.gateProgress * 100}%` }} />
                </div>
              </div>
            </div>
          )}

          {hud.prompt && phase === 'playing' && !hud.canRevive && (
            <div className="pointer-events-none absolute bottom-[24%] left-1/2 z-20 -translate-x-1/2 sm:bottom-[18%]">
              <div className="glass flex items-center gap-2.5 rounded-full py-2 pl-2.5 pr-5 text-[15px]">
                {!isTouch && hud.promptAction && (
                  <span className="rounded-md bg-white/15 px-2 py-0.5 font-sans text-xs font-bold ring-1 ring-white/30">{keyLabel(bindings[hud.promptAction])}</span>
                )}
                <span>{hud.prompt}</span>
              </div>
            </div>
          )}

          {!isTouch && phase === 'playing' && (
            <div className="absolute bottom-3 left-3 z-20 text-xs leading-5 text-white/45">
              {keyLabel(bindings.forward)}{keyLabel(bindings.left)}{keyLabel(bindings.back)}{keyLabel(bindings.right)} 移动 · {keyLabel(bindings.sprint)} 奔跑 · {keyLabel(bindings.sneak)} 静步 · {keyLabel(bindings.crouch)} 蹲下 · {keyLabel(bindings.jump)} 跳跃 · {keyLabel(bindings.interact)} 交互 · 点衣柜躲藏 · M 地图 · Esc 暂停
              <br />女鬼听脚步声而来：奔跑和跳跃落地会被听见，蹲下脚步更轻、躲在柜台病床后她看不见；躲进{theme.hideName}别出声{inMp ? `；队友倒地靠近长按 ${keyLabel(bindings.interact)} 4.5 秒复活` : ''}
            </div>
          )}
        </>
      )}

      {/* 移动端控件 */}
      {isTouch && phase === 'playing' && (
        <>
          <div
            className="absolute inset-0 z-[15] touch-none"
            onPointerDown={lookDown}
            onContextMenu={(e) => e.preventDefault()}
          />
          {!hud.hidden && !hud.downedSelf && (
            <div
              data-joystick="1"
              className="absolute left-9 z-30 flex h-[168px] w-[168px] touch-none items-center justify-center"
              style={{ bottom: 'calc(9% - 20px)' }}
              onPointerDown={joyDown}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="glass-soft pointer-events-none flex h-[128px] w-[128px] items-center justify-center rounded-full">
              <div
                ref={joyKnobRef}
                className="glass flex h-[58px] w-[58px] items-center justify-center rounded-full text-white/70"
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 3v18M3 12h18M12 3l-3 3m3-3 3 3M12 21l-3-3m3 3 3-3M3 12l3-3M3 12l3 3M21 12l-3-3m3 3-3 3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              </div>
            </div>
          )}
          {hud.canRevive && !hud.downedSelf && (
            <button
              aria-label="长按复活队友"
              className="glass pulse-red absolute bottom-[26%] right-4 z-30 flex h-24 w-24 touch-none flex-col items-center justify-center rounded-full text-emerald-100 ring-2 ring-emerald-300/70"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.setReviveHold(true); }}
              onPointerUp={(e) => { e.preventDefault(); gameRef.current?.setReviveHold(false); }}
              onPointerCancel={() => gameRef.current?.setReviveHold(false)}
              onPointerLeave={() => gameRef.current?.setReviveHold(false)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="font-sans text-3xl font-black leading-none text-emerald-300">✚</span>
              <span className="mt-1 text-xs tracking-widest">长按复活</span>
            </button>
          )}
          {!hud.downedSelf && (
          <div className="absolute bottom-[7%] right-3 z-30 flex items-end gap-2 pb-[env(safe-area-inset-bottom)]">
            <button
              aria-label="蹲下或站起"
              aria-pressed={hud.crouched}
              className={`glass-soft flex h-14 w-14 touch-none flex-col items-center justify-center rounded-full text-[11px] ${hud.crouched ? 'text-amber-200 ring-2 ring-amber-300/70' : 'text-white/85'}`}
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.toggleCrouch(); }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="16.5" cy="5" r="2.3" />
                <path d="M15 7.5L10 11M11.5 9.8L15 13l3-1M10 11l4.5 2L13.5 19M10 11l-2.5 4L4 18.5" />
                <path d="M3 21.5h18" opacity="0.55" />
              </svg>
              {hud.crouched ? '站起' : '蹲下'}
            </button>
            <button
              aria-label="跳跃"
              className="glass-soft flex h-16 w-16 touch-none flex-col items-center justify-center rounded-full text-xs text-white/90"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.jump(); }}
            >
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="13" cy="3.8" r="2.3" />
                <path d="M12.5 6.5L11 11M12 8L6.5 5M12.3 8L17.5 5.5M11 11L7.5 13.5l1.5 4M11 11l4 2.5-1.5 4" />
                <path d="M4 21.5h16" opacity="0.55" />
              </svg>
              跳跃
            </button>
            <button
              aria-label="交互拾取"
              className={`glass flex h-20 w-20 touch-none flex-col items-center justify-center rounded-full text-sm ${hud.prompt ? 'text-amber-200 pulse-red' : 'text-white/70'}`}
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.setReviveHold(true); gameRef.current?.interact(); }}
              onPointerUp={(e) => { e.preventDefault(); gameRef.current?.setReviveHold(false); }}
              onPointerCancel={() => gameRef.current?.setReviveHold(false)}
              onPointerLeave={() => gameRef.current?.setReviveHold(false)}
            >
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M7 11V6a1.5 1.5 0 0 1 3 0v4V4.5a1.5 1.5 0 0 1 3 0V10V5a1.5 1.5 0 0 1 3 0v6V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-4l-1.6-3.2A1.6 1.6 0 0 1 6.2 12L7 13" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              交互
            </button>
          </div>
          )}
        </>
      )}

      {/* 电脑端点击画面重新锁定鼠标 */}
      {!isTouch && phase === 'playing' && (
        <div className="absolute inset-0 z-[5]" onClick={() => {
          if (document.pointerLockElement) { if (!gameRef.current?.tapDoor(0, 0)) gameRef.current?.tapWardrobe(0, 0); }
          else lockPointer();
        }} />
      )}

      {/* 纸条阅读层：阅读时怪物/计时暂停；电脑按交互键、手机点「收起」关闭 */}
      {phase === 'playing' && hud.noteText && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/45 p-5"
          onPointerDown={(e) => { if (e.target === e.currentTarget) gameRef.current?.interact(); }}>
          <div className="glass fade-up relative w-full max-w-[440px] rounded-[26px] p-7">
            <button aria-label="关闭" data-close-x="1" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.interact(); }}
              className="glass-soft absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-lg text-white/90 active:scale-95">✕</button>
            <p className="text-[11px] tracking-[0.45em] text-amber-200/70">{hud.puzzle ? '线索 · 已记进线索本' : `${theme.noteName} ${hud.notesFound}/8`}</p>
            <h3 className="mt-2 text-2xl font-bold tracking-wide text-amber-50">{hud.noteTitle}</h3>
            <p className="mt-4 whitespace-pre-line text-[15px] leading-8 text-white/85">{hud.noteText}</p>
            <button
              onClick={(e) => { e.currentTarget.blur(); gameRef.current?.interact(); }}
              className="glass-soft mt-6 w-full rounded-full py-3 text-[15px] tracking-[0.3em] text-white/90 active:scale-[0.98]"
            >
              收起
            </button>
            <p className="mt-3 text-center text-xs text-white/40">
              {hud.puzzle ? '读的时候她不会停——听见心跳就赶紧收起躲柜子'
                : isTouch ? '点「收起」继续——读的时候它不会动' : `按 ${keyLabel(bindings.interact)} 收起——读的时候它不会动`}
            </p>
          </div>
        </div>
      )}

      {/* 学校解谜：线索本 + UV 切换按钮（随时打开，游戏不暂停） */}
      {phase === 'playing' && hud.puzzle && (
        <div className="absolute bottom-[24%] left-3 z-30 flex flex-col gap-2 sm:bottom-[18%]">
          <button
            aria-label="开关线索本"
            data-journal-btn="1"
            className="glass-soft flex h-14 w-14 flex-col items-center justify-center rounded-full text-[11px] text-indigo-100 active:scale-95"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setJournalOpen((v) => !v); }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5zM5 3v18M9 8h6M9 12h6" strokeLinecap="round" />
            </svg>
            线索本
          </button>
          {hud.puzzle.hasUv && (
            <button
              aria-label="切换 UV 紫光灯"
              aria-pressed={hud.puzzle.uvOn}
              data-uv-btn="1"
              className={`glass-soft flex h-14 w-14 flex-col items-center justify-center rounded-full text-[11px] active:scale-95 ${hud.puzzle.uvOn ? 'text-violet-200 ring-2 ring-violet-400/80' : 'text-white/85'}`}
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.toggleUv(); }}
            >
              <span className="font-sans text-base font-black leading-none">UV</span>
              {hud.puzzle.uvOn ? '紫光开' : '紫光'}
            </button>
          )}
        </div>
      )}

      {phase === 'playing' && mapId === 'house' && (
        <button aria-label="切换蜡烛手电" data-candle-btn="1"
          className={`glass-soft absolute bottom-[24%] left-3 z-30 flex h-14 w-14 flex-col items-center justify-center rounded-full text-[11px] active:scale-95 sm:bottom-[18%] ${hud.candle ? 'text-amber-200 ring-2 ring-amber-400/80' : 'text-white/85'}`}
          onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.toggleCandle(); }}>
          <span className="font-sans text-base font-black leading-none">{hud.candle ? '烛' : '电'}</span>
          {hud.candle ? '蜡烛' : '手电'}
        </button>
      )}
      {/* 线索本界面：只收录已发现线索，无任务箭头/穿墙高亮；打开时游戏不暂停 */}
      {phase === 'playing' && hud.puzzle && journalOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/45 p-5" data-journal="1"
          onPointerDown={(e) => { if (e.target === e.currentTarget) setJournalOpen(false); }}>
          <div className="glass fade-up relative max-h-[86vh] w-full max-w-[460px] panel-scroll rounded-[26px] p-6">
            <button aria-label="关闭" data-close-x="1" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setJournalOpen(false); }}
              className="glass-soft absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-lg text-white/90 active:scale-95">✕</button>
            <p className="text-[11px] tracking-[0.45em] text-indigo-200/70">线索本 · {hud.puzzle.objective}</p>
            {hud.puzzle.journal.length === 0 && (
              <p className="mt-4 text-[15px] leading-8 text-white/70">还没有线索。先去 108 门卫室看看。</p>
            )}
            {hud.puzzle.journal.map((e) => (
              <div key={e.id} className="mt-4 border-t border-white/10 pt-3">
                <h4 className="text-[15px] font-bold text-indigo-50">{e.title}</h4>
                <p className="mt-1 whitespace-pre-line text-sm leading-7 text-white/80">{e.text}</p>
              </div>
            ))}
            <button
              onClick={(e) => { e.currentTarget.blur(); setJournalOpen(false); }}
              className="glass-soft mt-6 w-full rounded-full py-3 text-[15px] tracking-[0.3em] text-white/90 active:scale-[0.98]"
            >
              合上（她不会停）
            </button>
          </div>
        </div>
      )}

      {/* 密码盘：输码时游戏不暂停，女鬼实时巡逻 */}
      {phase === 'playing' && hud.puzzle && hud.puzzle.pad && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/40 p-5" data-puzzle-pad={hud.puzzle.pad}
          onPointerDown={(e) => { if (e.target === e.currentTarget) { gameRef.current?.closePuzzlePad(); setPadInput(''); } }}>
          <div className="glass fade-up relative w-full max-w-[320px] rounded-[26px] p-6 text-center">
            <button aria-label="关闭" data-close-x="1" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); gameRef.current?.closePuzzlePad(); setPadInput(''); }}
              className="glass-soft absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-lg text-white/90 active:scale-95">✕</button>
            <p className="text-[11px] tracking-[0.4em] text-amber-200/70">
              {hud.puzzle.pad === 'fuse' ? '铁皮箱密码' : hud.puzzle.pad === 'safe' ? '保险箱密码' : hud.puzzle.pad === 'chem' ? '危化品柜编号' : hud.puzzle.pad === 'lock501' ? '501 锁具密码' : '刷卡 · 真相密码'}
            </p>
            <div className="mt-3 flex justify-center gap-2" aria-label="已输入密码">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="flex h-12 w-11 items-center justify-center rounded-xl bg-black/50 font-sans text-2xl font-black text-amber-100 ring-1 ring-white/20">
                  {padInput[i] ?? '·'}
                </span>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '清', '0', '退'].map((k) => (
                <button
                  key={k}
                  aria-label={`密码键 ${k}`}
                  className="glass-soft rounded-2xl py-3 font-sans text-lg font-bold text-white/90 active:scale-95"
                  onPointerDown={(e) => {
                    e.preventDefault(); e.stopPropagation();
                    if (k === '清') setPadInput('');
                    else if (k === '退') setPadInput((v) => v.slice(0, -1));
                    else setPadInput((v) => (v.length < 4 ? v + k : v));
                  }}
                >
                  {k}
                </button>
              ))}
            </div>
            <button
              aria-label="确认密码"
              disabled={padInput.length !== 4}
              className="mt-4 w-full rounded-full bg-amber-400/85 py-3 text-[15px] font-bold tracking-[0.3em] text-black disabled:opacity-35"
              onPointerDown={(e) => {
                e.preventDefault(); e.stopPropagation();
                gameRef.current?.submitPuzzleCode(padInput);
                setPadInput('');
              }}
            >
              确认
            </button>
            <button
              className="glass-soft mt-2 w-full rounded-full py-2.5 text-sm tracking-[0.3em] text-white/80"
              onPointerDown={(e) => {
                e.preventDefault(); e.stopPropagation();
                gameRef.current?.closePuzzlePad();
                setPadInput('');
              }}
            >
              先躲起来
            </button>
            <p className="mt-3 text-xs text-red-200/70">输码时她不会停——听见心跳就关掉躲柜子</p>
          </div>
        </div>
      )}

      {/* 首页 */}
      {phase === 'menu' && (
        <div className={`absolute inset-0 z-40 flex panel-scroll bg-gradient-to-b from-black/55 via-transparent to-black/75 p-4 ${cardsPending ? 'intro-cards-pending' : ''}`}>
          <div className="fade-up m-auto w-full max-w-[560px] py-4 text-center">
            <p className="mb-3 text-[11px] tracking-[0.55em] text-red-300/70">{theme.name} · {theme.subtitle}</p>
            <h1
              className="title-flicker bg-gradient-to-b from-red-50 via-red-100 to-red-500/85 bg-clip-text font-serif font-black leading-[1.04] tracking-[0.14em] text-transparent drop-shadow-[0_0_28px_rgba(180,20,30,0.45)]"
              style={{ fontSize: 'clamp(38px, 10.5vw, 64px)' }}
            >
              NIGHTMARE
              <span className="block">REALMS</span>
            </h1>
            <p className="mt-3 flex items-center justify-center gap-3 text-lg tracking-[0.85em] text-red-200/90">
              <span className="h-px w-10 bg-gradient-to-r from-transparent to-red-400/60" />
              <span className="pl-[0.85em]">梦魇领域</span>
              <span className="h-px w-10 bg-gradient-to-l from-transparent to-red-400/60" />
            </p>
            <p className="mx-auto mt-4 max-w-[440px] text-[15px] leading-7 text-white/75">
              {school ? (
                <>你站在午夜废弃学校的中庭升旗台下，南校门焊死了。整栋楼层层上锁，只能<span className="text-indigo-300"> 一节节找线索解锁</span>：值班记录、UV 紫光灯、密码箱、配电房、保险箱，最后冲过操场中央铁门——但 {DIFFICULTY_GHOSTS[difficulty]} 只女鬼正在走廊里飘荡，解谜时她不会停。</>
              ) : hosp ? (
                <>你被锁在停电的废弃医院里。先看导诊台疏散指引，去 B1 恢复电力，取
                <span className="text-emerald-300"> 院长工牌与主控芯片</span>启动疏散程序，最后冲后院救护车铁门——
                但 {DIFFICULTY_GHOSTS[difficulty]} 只女鬼正在走廊里飘荡，她听脚步声而来。听见抽泣和心跳，就说明近了。</>
              ) : (
                <>你站在护城河外的前庭，仰头是三层山字型中世纪古堡。读祭坛石碑辨认
                <span className="text-amber-300"> 四件真遗物</span>，逐件搬回中轴祭坛点火净化，封印解除后冲外庭中央铁门——但 {DIFFICULTY_GHOSTS[difficulty]} 只女鬼正在城堡里飘荡，她听脚步声而来。
                听见抽泣和心跳，就说明近了。</>
              )}
            </p>
            {/* 地图选择卡片 */}
            <div className="intro-card mx-auto mt-6 grid max-w-[560px] grid-cols-2 gap-2.5" role="radiogroup" aria-label="选择地图">
              {(Object.values(MAPS)).map((mp) => {
                const selected = mapId === mp.id;
                return (
                  <button
                    key={mp.id}
                    role="radio"
                    aria-checked={selected}
                    disabled={mapLocked}
                    onClick={(e) => { e.currentTarget.blur(); selectMap(mp.id); }}
                    className={`glass rounded-3xl p-4 text-left transition-all active:scale-[0.98] disabled:opacity-60 ${
                      selected
                        ? mp.id === 'hospital'
                          ? 'bg-emerald-400/10 ring-2 ring-emerald-300 shadow-[0_0_28px_rgba(52,211,153,0.45)]'
                          : mp.id === 'school'
                            ? 'bg-indigo-400/10 ring-2 ring-indigo-300 shadow-[0_0_28px_rgba(129,140,248,0.45)]'
                            : 'bg-amber-400/10 ring-2 ring-amber-300 shadow-[0_0_28px_rgba(251,191,36,0.45)]'
                        : 'opacity-70 ring-1 ring-white/15'
                    }`}
                  >
                    <span className="flex items-center justify-between">
                      {mp.id === 'hospital' ? (
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="text-emerald-300">
                          <rect x="4" y="3" width="16" height="18" rx="1" />
                          <path d="M12 7v6M9 10h6M9 21v-4h6v4" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : mp.id === 'school' ? (
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="text-indigo-300">
                          <path d="M3 21V5h18v16M3 21h18M7 9h3M14 9h3M7 13h3M14 13h3M10 21v-4h4v4M12 5V2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : (
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="text-amber-300">
                          <path d="M4 21V9l3-5 3 5v12M14 21V9l3-5 3 5v12M4 21h16M10 21v-5a2 2 0 0 1 4 0v5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                      <span className={`rounded-full px-2 py-0.5 text-[11px] tracking-widest ${
                        selected ? 'bg-white/20 text-white' : 'bg-white/5 text-white/45'}`}>
                        {selected ? '已选择' : '点击选择'}
                      </span>
                    </span>
                    <span className="mt-2 block text-lg font-bold tracking-wider text-red-50">{mp.name}</span>
                    <span className="mt-1 block text-xs leading-5 text-white/60">{mp.tagline}</span>
                  </button>
                );
              })}
            </div>
            {mapLocked && (
              <p className="mx-auto mt-2 max-w-[460px] text-xs text-white/50">
                已在房间中，地图由房主决定：{theme.name}
              </p>
            )}
            {/* 难度选择：低1只/中2只/高3只女鬼（客人锁定） */}
            <div className="mx-auto mt-3 max-w-[480px]" role="radiogroup" aria-label="选择难度">
              <p className="mb-1.5 text-[11px] tracking-[0.4em] text-red-200/70">
                难度{mapLocked && !sessionRef.current?.isHost ? '（房主决定）' : ''}
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                {(['low', 'mid', 'high'] as Difficulty[]).map((d) => {
                  const selected = difficulty === d;
                  const locked = mapLocked && !sessionRef.current?.isHost;
                  return (
                    <button
                      key={d}
                      role="radio"
                      aria-checked={selected}
                      disabled={locked}
                      onClick={(e) => { e.currentTarget.blur(); selectDifficulty(d); }}
                      className={`glass rounded-2xl px-2 py-3 text-center transition-all active:scale-[0.98] disabled:opacity-60 ${
                        selected
                          ? 'bg-red-400/10 ring-2 ring-red-300 shadow-[0_0_22px_rgba(248,113,113,0.4)]'
                          : 'opacity-70 ring-1 ring-white/15'
                      }`}
                    >
                      <span className="block text-[15px] font-bold tracking-wider text-red-50">{DIFFICULTY_LABEL[d]}</span>
                      <span className="mt-0.5 block text-[11px] text-white/55">
                        {d === 'low' ? '随机一层巡逻' : d === 'mid' ? '分居两层' : school ? '分居三层' : '每层一只'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="glass mx-auto mt-4 grid max-w-[480px] grid-cols-3 gap-2 rounded-3xl p-4 text-[13px] leading-6 text-white/80">
              <div><div className={hosp ? 'text-emerald-300' : school ? 'text-indigo-300' : 'text-amber-300'}>找{theme.itemName}</div>{school ? '每层两把 · 共五层' : `1F 三${theme.itemUnit} · 2F 三${theme.itemUnit} · 3F 四${theme.itemUnit}`}</div>
              <div><div className={hosp ? 'text-emerald-300' : 'text-amber-300'}>躲{theme.hideName}</div>每层四处藏身处</div>
              <div><div className={hosp ? 'text-emerald-300' : 'text-amber-300'}>听心跳</div>越急促，它越近</div>
            </div>
            <p className="mx-auto mt-4 max-w-[460px] text-[13px] leading-6 text-white/55">
              {school
                ? 'U字形五层教学楼共 40 间教室，门牌 101-508 发光，每间都有门可开可关；西端/东端/北中央三组楼梯贯通五层，走廊护栏能翻跳下中庭。钥匙在指定教室里、具体位置每局随机，地图默认不标位置；躲储物柜、讲台下和厕所隔间，手电常亮、无限电量。'
                : hosp
                ? '医院很大、科室很多，四角都有安全楼梯，3F 中央天井能翻栏杆跳回 2F。门禁卡每局随机藏在推车、办公桌、床旁柜和更衣柜里，留意微弱反光，地图默认不标位置；手电常亮、无限电量。'
                : '城堡很大：四角塔楼梯加中央大楼梯贯通三层，东西双庭院上空有观景连廊，护栏能翻跳下庭院。钥匙每局随机藏在家具上，其中三把藏在衣柜里（交互开柜搜索、点按柜体躲藏），地图默认不标钥匙位置；纸条记录着这里发生过的事，手电常亮、无限电量。'}
            </p>
            <button
              onClick={(e) => { e.currentTarget.blur(); startGame(); }}
              className="glass pulse-red intro-card mx-auto mt-7 flex w-full max-w-[420px] flex-col items-center rounded-full px-8 py-4 transition-transform active:scale-[0.98]"
            >
              <span className="text-2xl font-bold tracking-[0.3em] text-red-50">开始游戏</span>
              <span className="mt-1 flex items-center gap-1.5 text-[13px] text-white/65">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h2a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5zM20 14h-2a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-5z" strokeLinecap="round" />
                </svg>
                戴上耳机以获得最佳体验
              </span>
            </button>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={(e) => { e.currentTarget.blur(); openSettings(); }}
                className="glass-soft flex items-center gap-2 rounded-full px-6 py-2.5 text-[15px] tracking-[0.25em] text-white/90 active:scale-[0.98]"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="2.5" y="6" width="19" height="12" rx="2" />
                  <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" strokeLinecap="round" />
                </svg>
                基础设置
              </button>
              <button
                onClick={(e) => { e.currentTarget.blur(); setLang(lang === 'zh' ? 'en' : 'zh'); }}
                className="glass-soft flex items-center gap-2 rounded-full px-6 py-2.5 text-[15px] tracking-[0.15em] text-white/90 active:scale-[0.98]"
                aria-label="Language 语言"
              >
                {lang === 'zh' ? '🌐 English' : '🌐 中文'}
              </button>
              {/* PWA：添加到主屏幕（standalone 打开时自动隐藏） */}
              <InstallButton />
            </div>
            <p className="mt-2 text-[11px] tracking-[0.3em] text-white/35">版本 {BUILD_VERSION}</p>

            {/* 联机合作：2–4 人，房主权威同步 */}
            <div className="glass intro-card mx-auto mt-5 max-w-[460px] rounded-3xl p-4">
              <p className="text-sm font-bold tracking-[0.35em] text-red-200/90">联机合作逃生</p>
              <p className="mt-1 text-xs leading-5 text-white/55">
                2–4 人一起找 10 {theme.itemUnit}{theme.itemName}（房主选图）。被抓倒地等队友长按复活，全员倒地才全队失败。
              </p>
              <div className="mt-3 flex items-center gap-2">
                <span className="shrink-0 text-xs text-white/55">昵称</span>
                <input
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value.slice(0, 12))}
                  onBlur={(e) => saveNickname(e.target.value)}
                  className="min-w-0 flex-1 rounded-full bg-black/40 px-4 py-2 text-center text-sm text-amber-50 ring-1 ring-white/25 outline-none focus:ring-amber-300/60"
                  placeholder="你的昵称"
                />
              </div>
              {mpScreen === 'join' ? (
                <div className="mt-3">
                  <div className="flex items-center gap-2">
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoComplete="one-time-code"
                      aria-label="6位数字房间码"
                      className="min-w-0 flex-1 rounded-full bg-black/40 px-4 py-2.5 text-center font-sans text-xl font-bold tracking-[0.45em] text-amber-50 ring-1 ring-white/25 outline-none focus:ring-amber-300/60"
                      placeholder="6位数字码"
                    />
                    <button onClick={(e) => { e.currentTarget.blur(); void joinRoom(); }}
                      disabled={mpBusy || joinCode.length !== 6}
                      className={`shrink-0 rounded-full px-6 py-2.5 text-[15px] font-bold tracking-[0.2em] disabled:opacity-40 ${joinCode.length === 6 ? 'glass pulse-red text-amber-50' : 'glass-soft text-white/50'}`}>
                      {mpBusy ? '连接中…' : '加入房间'}
                    </button>
                  </div>
                  <button onClick={(e) => { e.currentTarget.blur(); setMpScreen('none'); setMpError(''); }}
                    className="mt-2 text-xs text-white/50 underline underline-offset-4">
                    返回
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex gap-2.5">
                  <button onClick={(e) => { e.currentTarget.blur(); void createRoom(); }} disabled={mpBusy}
                    className="glass flex-1 rounded-full py-3 text-[15px] font-bold tracking-[0.25em] disabled:opacity-50 active:scale-[0.98]">
                    {mpBusy ? '创建中…' : '创建房间'}
                  </button>
                  <button onClick={(e) => { e.currentTarget.blur(); setMpScreen('join'); setMpError(''); }}
                    className="glass-soft flex-1 rounded-full py-3 text-[15px] tracking-[0.25em] text-white/90 active:scale-[0.98]">
                    加入房间
                  </button>
                </div>
              )}
              {mpStatus && (
                <p className="mt-2.5 flex items-center justify-center gap-2 text-xs leading-5 text-amber-100/85" role="status">
                  {mpBusy && <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-200/30 border-t-amber-200" />}
                  {mpStatus}
                </p>
              )}
              {mpError && <p className="mt-2.5 text-xs leading-5 text-red-300">{mpError}</p>}
              {manualMode === 'none' && mpScreen !== 'lobby' && (
                <button onClick={(e) => { e.currentTarget.blur(); setManualMode('host'); setManualOffer(''); setManualAnswer(''); setMpError(''); }}
                  className="mt-2 text-xs text-white/45 underline underline-offset-4">
                  信令连不上？用手动邀请码连接
                </button>
              )}
              {manualMode !== 'none' && (
                <div className="mt-3 space-y-2 text-left">
                  <p className="text-center text-xs leading-5 text-white/60">
                    手动邀请码：房主生成邀请码发给朋友，朋友粘贴生成回码发回，房主粘贴回码即连接（每码只能连一人）
                  </p>
                  <textarea
                    value={manualOffer}
                    onChange={(e) => setManualOffer(e.target.value)}
                    rows={3}
                    placeholder="房主的邀请码粘贴到这里（朋友操作）"
                    aria-label="手动邀请码"
                    className="w-full break-all rounded-2xl bg-black/40 px-3 py-2 font-sans text-[11px] leading-4 text-amber-50 ring-1 ring-white/25 outline-none focus:ring-amber-300/60"
                  />
                  <div className="flex gap-2">
                    <button onClick={(e) => { e.currentTarget.blur(); void startManualHost(); }} disabled={mpBusy}
                      className="glass-soft flex-1 rounded-full py-2.5 text-sm tracking-[0.15em] disabled:opacity-50">
                      我是房主，生成邀请码
                    </button>
                    <button onClick={(e) => { e.currentTarget.blur(); void startManualGuest(); }}
                      disabled={mpBusy || !manualOffer.trim()}
                      className="glass-soft flex-1 rounded-full py-2.5 text-sm tracking-[0.15em] disabled:opacity-40">
                      我是朋友，生成回码
                    </button>
                  </div>
                  {manualOffer && manualMode === 'host' && (
                    <button onClick={(e) => { e.currentTarget.blur(); void copyText(manualOffer, '邀请码'); }}
                      className="glass w-full rounded-full py-2.5 text-sm tracking-[0.2em]">
                      一键复制邀请码发给朋友
                    </button>
                  )}
                  <textarea
                    value={manualAnswer}
                    onChange={(e) => setManualAnswer(e.target.value)}
                    rows={3}
                    placeholder="朋友的回码粘贴到这里（房主操作）"
                    aria-label="手动回码"
                    className="w-full break-all rounded-2xl bg-black/40 px-3 py-2 font-sans text-[11px] leading-4 text-amber-50 ring-1 ring-white/25 outline-none focus:ring-amber-300/60"
                  />
                  {manualAnswer && manualMode === 'guest' && (
                    <button onClick={(e) => { e.currentTarget.blur(); void copyText(manualAnswer, '回码'); }}
                      className="glass w-full rounded-full py-2.5 text-sm tracking-[0.2em]">
                      一键复制回码发回房主
                    </button>
                  )}
                  {manualMode === 'host' && (
                    <button onClick={(e) => { e.currentTarget.blur(); void confirmManualHost(); }}
                      disabled={mpBusy || !manualAnswer.trim()}
                      className="glass pulse-red w-full rounded-full py-3 text-[15px] font-bold tracking-[0.2em] disabled:opacity-40">
                      {mpBusy ? '连接中…' : '粘贴回码后点这里连接'}
                    </button>
                  )}
                  <button onClick={(e) => { e.currentTarget.blur(); setManualMode('none'); }}
                    className="w-full text-center text-xs text-white/50 underline underline-offset-4">
                    收起手动邀请码
                  </button>
                </div>
              )}
            </div>
            <p className="mt-5 text-xs leading-5 text-white/45">
              {isTouch
                ? '左侧摇杆移动（轻推慢走更安静，推满奔跑）· 滑动转视角 · 点一下衣柜躲藏、躲藏中点屏幕出来 · 右下按钮交互 / 跳跃 / 蹲下（手电常亮）'
                : `${keyLabel(bindings.forward)}${keyLabel(bindings.left)}${keyLabel(bindings.back)}${keyLabel(bindings.right)} 移动 · 鼠标转视角 · ${keyLabel(bindings.sprint)} 奔跑 · ${keyLabel(bindings.sneak)} 静步 · ${keyLabel(bindings.crouch)} 蹲下 · ${keyLabel(bindings.jump)} 跳跃 · ${keyLabel(bindings.interact)} 交互 · 点衣柜躲藏、躲藏中点击出来`}
              <br />跑动和跳跃会被女鬼听见；蹲下脚步更轻，躲在柜台/病床后她看不见，站着不动最安全<br />楼梯井栏杆边跳跃+向前可翻下去逃命，但落地巨响会引来下层女鬼，还会僵直一瞬
            </p>
          </div>
        </div>
      )}

      {/* 全屏大图：单人打开时已暂停（不叠暂停菜单），联机不暂停全队 */}
      {mapOpen && inGame && (
        <FullMap
          getData={getMinimapData}
          mapId={mapId}
          itemName={theme.itemName}
          hideName={theme.hideName}
          inMp={inMp}
          onClose={closeMap}
          showKeys={showMapKeys}
          showGhosts={showMapGhosts}
        />
      )}

      {/* 暂停/设置菜单：单人真正暂停；联机不暂停全队（菜单注明） */}
      {(phase === 'paused' || mpPauseOpen) && !mapOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
          <div className="glass fade-up w-full max-w-[380px] rounded-[28px] p-7 text-center">
            <h2 className="text-3xl font-bold tracking-[0.25em]">{inMp ? '菜单' : '已暂停'}</h2>
            <p className="mt-2 text-sm leading-6 text-white/60">
              {hud.ghostCount} 只女鬼还在楼里等你（{DIFFICULTY_LABEL[hud.difficulty]}）……{theme.itemName} {hud.keys}/10
              {inMp && <><br /><span className="text-amber-200/80">联机中打开菜单不会暂停全队，女鬼和队友都在继续行动</span></>}
            </p>
            {!confirmExit ? (
              <>
                <button onClick={(e) => { e.currentTarget.blur(); closePauseMenu(); }}
                  className="glass pulse-red mt-6 w-full rounded-full py-3.5 text-lg font-bold tracking-[0.25em] active:scale-[0.98]">
                  继续游戏
                </button>
                <button onClick={(e) => { e.currentTarget.blur(); restartGame(); }}
                  className="glass-soft mt-3 w-full rounded-full py-3 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]">
                  {inMp && !sessionRef.current?.isHost ? '等待房主重开' : '重新开始'}
                </button>
                <button onClick={(e) => { e.currentTarget.blur(); openSettings(); }}
                  className="glass-soft mt-3 w-full rounded-full py-3 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]">
                  基础设置
                </button>
                <button onClick={(e) => { e.currentTarget.blur(); setConfirmExit(true); }}
                  className="mt-3 w-full rounded-full bg-red-950/60 py-3 text-[15px] tracking-[0.2em] text-red-200 ring-1 ring-red-500/50 active:scale-[0.98]">
                  {inMp ? '离开房间' : '退出到主菜单'}
                </button>
              </>
            ) : (
              <div className="fade-up mt-6 rounded-3xl bg-red-950/50 p-5 ring-1 ring-red-500/50">
                <p className="text-[15px] leading-7 text-red-50">
                  {inMp
                    ? (sessionRef.current?.isHost
                      ? '确定离开房间？房主退出后整局结束，队友都会回到主菜单。'
                      : '确定离开房间？队友会收到通知，游戏继续。')
                    : '确定退出本局？当前进度不会保存。'}
                </p>
                <div className="mt-4 flex gap-2.5">
                  <button onClick={(e) => { e.currentTarget.blur(); exitToMenu(); }}
                    className="flex-1 rounded-full bg-red-800/80 py-3 text-[15px] font-bold tracking-[0.2em] text-red-50 ring-1 ring-red-400/60 active:scale-[0.98]">
                    确定退出
                  </button>
                  <button onClick={(e) => { e.currentTarget.blur(); setConfirmExit(false); }}
                    className="glass-soft flex-1 rounded-full py-3 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]">
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 突脸：暗角收拢到只剩中央，惨白脸从黑暗中占满屏幕 */}
      {phase === 'jumpscare' && (
        <div className="jumpscare-vignette pointer-events-none absolute inset-0 z-30" />
      )}

      {/* Game Over（保持暗调） */}
      {phase === 'gameover' && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[radial-gradient(ellipse_at_center,rgba(60,0,0,0.3),rgba(0,0,0,0.96)_72%)] p-4">
          <div className="fade-up w-full max-w-[440px] text-center">
            <h2 className="jumpscare-shake text-6xl font-black tracking-[0.14em] text-red-500 drop-shadow-[0_0_36px_rgba(220,20,20,0.8)]">
              女鬼抓到你了
            </h2>
            <p className="mt-4 text-[15px] leading-7 text-white/70">
              {hosp ? '医院又恢复了寂静，只剩荧光灯的电流声。' : '古堡又恢复了寂静。'}你坚持了 {formatTime(hud.elapsed)}，拿到 {hud.keys}/10 {theme.itemUnit}{theme.itemName}。
              <br />记住：她听脚步声而来——慢走或静步，躲进最近的{theme.hideName}别出声。
            </p>
            <button onClick={(e) => { e.currentTarget.blur(); restartGame(); }}
              className="glass pulse-red mx-auto mt-7 block w-full max-w-[340px] rounded-full py-4 text-xl font-bold tracking-[0.3em] active:scale-[0.98]">
              {inMp && !sessionRef.current?.isHost ? '等待房主重开' : '一键重开'}
            </button>
            <button onClick={(e) => { e.currentTarget.blur(); exitToMenu(); }}
              className="glass-soft mx-auto mt-3 block w-full max-w-[340px] rounded-full py-3.5 text-base tracking-[0.3em] text-white/85 active:scale-[0.98]">
              {inMp ? '退出房间回主菜单' : '退出到主菜单'}
            </button>
            <p className="mt-8 text-[11px] tracking-[0.45em] text-white/35">NIGHTMARE REALMS · 梦魇领域</p>
          </div>
        </div>
      )}

      {/* 通关动画：点击任意处跳过到结算（联机各自跳过） */}
      {phase === 'wincine' && (
        <button
          aria-label="跳过通关动画"
          data-wincine-skip="1"
          onClick={(e) => { e.currentTarget.blur(); gameRef.current?.skipWinCine(); }}
          className="absolute inset-0 z-40 flex items-end justify-center bg-transparent pb-10"
        >
          <span className="glass-soft rounded-full px-5 py-2 text-[13px] tracking-[0.3em] text-white/80">
            点击跳过
          </span>
        </button>
      )}

      {/* 胜利结算（液态玻璃卡弹簧落位） */}
      {phase === 'win' && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[radial-gradient(ellipse_at_center,rgba(70,50,10,0.3),rgba(0,0,0,0.88)_75%)] p-4">
          <div className="glass settle-spring max-h-[94dvh] w-full max-w-[440px] panel-scroll rounded-[28px] p-5 text-center">
            <p className="text-xs tracking-[0.5em] text-amber-300/80">YOU ESCAPED</p>
            <h2 className="mt-1 text-5xl font-black tracking-[0.14em] text-amber-100 drop-shadow-[0_0_32px_rgba(251,191,36,0.55)]">
              逃出去了
            </h2>
            <p className="mt-2 text-[14px] leading-6 text-white/75">
              {school ? '校门铁闸在身后缓缓合拢，晨光漫过中庭的旗杆。'
                : hosp ? '急诊大门在身后缓缓合拢，黎明的冷风扑面而来。'
                : '正门在身后轰然合拢，黎明的冷风扑面而来。'}
            </p>
            <div className="mx-auto mt-3 grid max-w-[360px] grid-cols-2 gap-2 text-left text-[13px] leading-6 text-white/80">
              <div className="glass-soft rounded-2xl px-3.5 py-2.5">用时<br /><span className="text-lg font-bold text-amber-100">{formatTime(hud.elapsed)}</span></div>
              <div className="glass-soft rounded-2xl px-3.5 py-2.5">地图<br /><span className="text-lg font-bold text-amber-100">{theme.name}</span></div>
              <div className="glass-soft rounded-2xl px-3.5 py-2.5">难度<br /><span className="text-lg font-bold text-amber-100">{DIFFICULTY_LABEL[difficulty]} · {DIFFICULTY_GHOSTS[difficulty]} 只女鬼</span></div>
              <div className="glass-soft rounded-2xl px-3.5 py-2.5">{theme.noteName}<br /><span className="text-lg font-bold text-amber-100">{hud.notesFound}/8</span></div>
            </div>
            {hud.escapedExit && (
              <p className="mt-3 text-[14px] text-emerald-200">
                你的出口：{hud.escapedExit}
              </p>
            )}
            {inMp && hud.escapedList.length > 0 && (
              <div className="mx-auto mt-2 max-w-[360px] text-left text-[13px] leading-6 text-white/75">
                {hud.escapedList.map((e, i) => (
                  <p key={i} className="glass-soft mb-1.5 rounded-xl px-3.5 py-1.5">
                    {e.name} —— 从<span className="text-emerald-200">{e.exit}</span>逃出
                  </p>
                ))}
                {players.filter((pl) => !hud.escapedList.some((e) => e.name === pl.name)).length > 0 && (
                  <p className="px-1 text-white/45">
                    未逃出：{players.filter((pl) => !hud.escapedList.some((e) => e.name === pl.name)).map((pl) => pl.name).join('、')}
                  </p>
                )}
              </div>
            )}
            <button onClick={(e) => { e.currentTarget.blur(); restartGame(); }}
              className="glass pulse-red mx-auto mt-4 block w-full max-w-[340px] rounded-full py-3 text-xl font-bold tracking-[0.3em] active:scale-[0.98]">
              {inMp && !sessionRef.current?.isHost ? '等待房主重开' : '再来一局'}
            </button>
            <button onClick={(e) => { e.currentTarget.blur(); exitToMenu(); }}
              className="glass-soft mx-auto mt-3 block w-full max-w-[340px] rounded-full py-3.5 text-base tracking-[0.3em] text-white/85 active:scale-[0.98]">
              {inMp ? '退出房间回主菜单' : '退出到主菜单'}
            </button>
            <p className="mt-4 text-[11px] tracking-[0.45em] text-white/35">NIGHTMARE REALMS · 梦魇领域</p>
          </div>
        </div>
      )}

      {/* 联机大厅：四角悬浮（无大遮罩面板，3D 站位全可见） */}
      {mpScreen === 'lobby' && (
        <div className="absolute inset-0 z-50 overflow-hidden bg-black" data-lobby="1">
          <LobbyScene players={players} />
          {/* 左上：房主开始+地图+难度 / 队员准备 */}
          <div className="absolute left-3 top-3 flex max-w-[72vw] flex-col items-start gap-2">
            <span className="glass-soft rounded-full px-3 py-1 text-[11px] tracking-[0.3em] text-amber-100/85">
              联机大厅 · {players.length}/4 人
            </span>
            {amHost ? (
              <>
                <button onClick={(e) => { e.currentTarget.blur(); hostStart(); }}
                  className="glass pulse-red rounded-full px-7 py-3 text-lg font-bold tracking-[0.25em] active:scale-[0.98]">
                  开始游戏
                </button>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="大厅选择地图">
                  {(['castle', 'hospital', 'school', 'house'] as MapId[]).map((id) => (
                    <button key={id} role="radio" aria-checked={mapId === id}
                      onClick={(e) => { e.currentTarget.blur(); selectLobbyMap(id); }}
                      className={`glass-soft rounded-full px-3 py-1.5 text-[12px] active:scale-[0.98] ${
                        mapId === id ? 'text-white ring-2 ring-amber-300' : 'text-white/65 ring-1 ring-white/15'}`}>
                      {MAPS[id].name}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5" role="radiogroup" aria-label="大厅选择难度">
                  {(['low', 'mid', 'high'] as Difficulty[]).map((d) => (
                    <button key={d} role="radio" aria-checked={difficulty === d}
                      onClick={(e) => { e.currentTarget.blur(); selectDifficulty(d); }}
                      className={`glass-soft rounded-full px-3 py-1 text-[12px] active:scale-[0.98] ${
                        difficulty === d ? 'text-red-100 ring-2 ring-red-300' : 'text-white/65 ring-1 ring-white/15'}`}>
                      {DIFFICULTY_LABEL[d]}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <button data-lobby-ready
                  aria-pressed={!!players.find((p) => p.id === sessionRef.current?.myId)?.ready}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    const me = playersRef.current.find((p) => p.id === sessionRef.current?.myId);
                    sessionRef.current?.setReady(!me?.ready);
                  }}
                  className={`rounded-full px-7 py-3 text-lg font-bold tracking-[0.25em] active:scale-[0.98] ${
                    players.find((p) => p.id === sessionRef.current?.myId)?.ready
                      ? 'bg-emerald-500/85 text-white ring-2 ring-emerald-200'
                      : 'glass-soft text-emerald-100 ring-1 ring-emerald-300/50'}`}>
                  {players.find((p) => p.id === sessionRef.current?.myId)?.ready ? '取消准备' : '准备'}
                </button>
                <span className="glass-soft rounded-full px-3 py-1 text-[12px] text-white/75">
                  {theme.name} · {DIFFICULTY_LABEL[difficulty]}（房主所选）
                </span>
                <span className="animate-pulse px-1 text-[12px] tracking-[0.2em] text-white/60">等待房主开始…</span>
              </>
            )}
            <input value={nickname} maxLength={12} aria-label="大厅昵称" data-lobby-nickname
              onChange={(e) => {
                const v = e.target.value.slice(0, 12);
                setNickname(v);
                const clean = v.trim();
                if (clean) {
                  try { localStorage.setItem('castle-nickname', clean); } catch { /* ignore */ }
                  sessionRef.current?.setName(clean);
                }
              }}
              className="glass-soft w-36 rounded-full px-4 py-2 text-center text-[14px] text-white outline-none ring-1 ring-white/25 focus:ring-emerald-300/70"
              placeholder="昵称" />
          </div>
          {/* 右上：房间号复制（音乐开关在其下方错开） */}
          <button onClick={(e) => { e.currentTarget.blur(); void copyRoomCode(); }}
            aria-label="复制房间号"
            className="glass absolute right-3 top-3 rounded-2xl px-4 py-2 text-right active:scale-[0.98]">
            <span className="block text-[10px] tracking-[0.35em] text-amber-200/70">房间号 · 点按复制</span>
            <span className="font-sans text-2xl font-black tabular-nums tracking-[0.15em] text-amber-50">
              {formatRoomCode(roomCode)}
            </span>
          </button>
          {/* 底部精简：离开 + 复制邀请链接 */}
          <div className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2 px-3">
            <button onClick={(e) => { e.currentTarget.blur(); leaveRoom(); }}
              className="glass-soft rounded-full px-5 py-2.5 text-sm tracking-[0.2em] text-white/85 active:scale-[0.98]">
              离开房间
            </button>
            <button onClick={(e) => { e.currentTarget.blur(); void copyInvite(); }}
              className="glass-soft rounded-full px-5 py-2.5 text-sm tracking-[0.2em] text-white/90 active:scale-[0.98]">
              复制邀请链接
            </button>
          </div>
          {players.length < 2 && (
            <p className="pointer-events-none absolute inset-x-0 bottom-16 text-center text-xs text-white/50">
              等待队友加入…（2–4 人）
            </p>
          )}
          {mpStatus && (
            <p className="pointer-events-none absolute inset-x-0 bottom-24 px-6 text-center text-xs text-amber-100/80">{mpStatus}</p>
          )}
        </div>
      )}

      {/* 基础设置面板（开始界面/暂停均可打开；打开期间游戏输入挂起） */}
      {showSettings && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onPointerDown={(e) => { if (e.target === e.currentTarget) setShowSettings(false); }}>
          <div className="glass fade-up relative max-h-[92dvh] w-full max-w-[430px] panel-scroll rounded-[28px] p-6">
            <button aria-label="关闭" data-close-x="1"
              onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setShowSettings(false); }}
              className="glass-soft sticky top-0 z-10 float-right flex h-10 w-10 items-center justify-center rounded-full text-lg text-white/90 active:scale-95">✕</button>
            <h2 className="text-center text-2xl font-bold tracking-[0.3em] text-red-50">基础设置</h2>
            <p className="mt-2 text-center text-xs leading-5 text-white/55">
              点某个键位，再按下新键即可改绑（Esc 取消）。
              <br />方向键 ↑↓←→ 始终可作移动备用。
              {isTouch && <><br />键盘键位对电脑端生效，手机用摇杆 + 按钮操作。</>}
            </p>
            <div className="mt-5 rounded-2xl bg-white/[0.04] px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-[15px] tracking-wider text-white/85">视角灵敏度</span>
                <span className="font-sans text-sm font-bold text-amber-100">{lookSens.toFixed(2)}x</span>
              </div>
              <input
                type="range" min={0.5} max={2} step={0.05} value={lookSens}
                aria-label="视角灵敏度"
                onChange={(e) => applyLookSens(parseFloat(e.target.value))}
                className="mt-2 w-full accent-red-400"
              />
              <div className="flex justify-between text-[11px] text-white/40">
                <span>0.5x 慢</span><span>1.0x 默认</span><span>2.0x 快</span>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <span className="text-left">
                <span className="block text-[15px] tracking-wider text-white/85">开场动画</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-white/45">
                  打开游戏和开始对局时播放（约 3.6 秒，点任意处可跳过）
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={!introOff}
                aria-label="开场动画开关"
                data-intro-toggle
                onClick={(e) => { e.currentTarget.blur(); toggleIntro(); }}
                className={`relative h-8 w-[52px] shrink-0 rounded-full ring-1 transition-colors ${
                  introOff ? 'bg-white/10 ring-white/25' : 'bg-red-500/70 ring-red-300/60'
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    introOff ? 'left-1' : 'left-[24px]'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <span className="text-left">
                <span className="block text-[15px] tracking-wider text-white/85">地图显示钥匙</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-white/45">
                  默认关：钥匙每局随机藏，地图不标位置。开启须输密码，关闭不用
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showMapKeys}
                aria-label="地图显示钥匙开关"
                data-mapkeys-toggle
                onClick={(e) => { e.currentTarget.blur(); toggleMapKeys(); }}
                className={`relative h-8 w-[52px] shrink-0 rounded-full ring-1 transition-colors ${
                  showMapKeys ? 'bg-red-500/70 ring-red-300/60' : 'bg-white/10 ring-white/25'
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    showMapKeys ? 'left-[24px]' : 'left-1'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <span className="text-left">
                <span className="block text-[15px] tracking-wider text-white/85">地图显示女鬼</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-white/45">
                  默认关：地图不标女鬼位置。开启须输密码，关闭不用
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showMapGhosts}
                aria-label="地图显示女鬼开关"
                data-mapghost-toggle
                onClick={(e) => { e.currentTarget.blur(); toggleMapGhosts(); }}
                className={`relative h-8 w-[52px] shrink-0 rounded-full ring-1 transition-colors ${
                  showMapGhosts ? 'bg-red-500/70 ring-red-300/60' : 'bg-white/10 ring-white/25'
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    showMapGhosts ? 'left-[24px]' : 'left-1'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <span className="text-left">
                <span className="block text-[15px] tracking-wider text-white/85">帧率显示</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-white/45">
                  左上角显示游戏真实渲染 FPS+帧时间（卡顿立刻掉数），默认开
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showFps}
                aria-label="帧率显示开关"
                data-fps-toggle
                onClick={(e) => { e.currentTarget.blur(); toggleFps(); }}
                className={`relative h-8 w-[52px] shrink-0 rounded-full ring-1 transition-colors ${
                  showFps ? 'bg-red-500/70 ring-red-300/60' : 'bg-white/10 ring-white/25'
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    showFps ? 'left-[24px]' : 'left-1'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <span className="block text-left text-[15px] tracking-wider text-white/85">画质</span>
              <span className="mt-0.5 block text-left text-[11px] leading-4 text-white/45">
                最高：2K照片贴图+体积光/景深/接触阴影全开（切最高后刷新生效2K，内存保护防闪退）；高：自适应保流畅（软件版默认）；中/低：优先帧率
              </span>
              <div className="mt-2.5 grid grid-cols-4 gap-2" role="radiogroup" aria-label="画质档位">
                {([['low', '低'], ['mid', '中'], ['high', '高'], ['max', '最高']] as const).map(([q, label]) => (
                  <button
                    key={q}
                    role="radio"
                    aria-checked={quality === q}
                    data-quality={q}
                    onClick={(e) => { e.currentTarget.blur(); applyQuality(q); }}
                    className={`rounded-full py-2 text-sm font-bold tracking-widest active:scale-[0.98] ${
                      quality === q
                        ? 'bg-red-500/70 text-white ring-2 ring-red-200'
                        : 'bg-white/5 text-white/60 ring-1 ring-white/15'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="mt-3 block text-left text-[15px] tracking-wider text-white/85">帧率上限</span>
              <span className="mt-0.5 block text-left text-[11px] leading-4 text-white/45">
                120=不节流，实际帧率受屏幕刷新率和浏览器限制（iPhone Safari 多为 60Hz，高刷屏也常被浏览器封在 60）
              </span>
              <div className="mt-2 grid grid-cols-4 gap-2" role="radiogroup" aria-label="帧率上限">
                {[30, 60, 90, 120].map((cap) => (
                  <button
                    key={cap}
                    role="radio"
                    aria-checked={fpsCap === cap}
                    data-fps-cap={cap}
                    onClick={(e) => { e.currentTarget.blur(); applyFpsCap(cap); }}
                    className={`rounded-full py-2 font-sans text-sm font-bold tabular-nums active:scale-[0.98] ${
                      fpsCap === cap
                        ? 'bg-red-500/70 text-white ring-2 ring-red-200'
                        : 'bg-white/5 text-white/60 ring-1 ring-white/15'
                    }`}
                  >
                    {cap}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-5 space-y-1.5">
              {KEY_ACTIONS.map(({ action, label }) => (
                <div key={action} className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-2">
                  <span className="text-[15px] tracking-wider text-white/85">{label}</span>
                  <button
                    data-keybind-action={action}
                    onClick={(e) => { e.currentTarget.blur(); setConflict(null); setListening(action); }}
                    className={`min-w-[104px] rounded-xl px-3 py-2 font-sans text-sm font-bold ring-1 transition-colors ${
                      listening === action
                        ? 'animate-pulse bg-red-950/80 text-red-200 ring-red-400/70'
                        : 'bg-white/10 text-amber-100 ring-white/25 active:bg-white/20'
                    }`}
                  >
                    {listening === action ? '请按下新键…' : keyLabel(bindings[action])}
                  </button>
                </div>
              ))}
            </div>
            {conflict && (
              <div className="fade-up mt-4 rounded-2xl bg-red-950/60 p-4 ring-1 ring-red-500/50">
                <p className="text-center text-sm leading-6 text-red-100">
                  「{keyLabel(conflict.code)}」已被「{actionLabel(conflict.other)}」占用。
                  <br />交换两个动作的键位，还是取消？
                </p>
                <div className="mt-3 flex gap-2.5">
                  <button onClick={(e) => { e.currentTarget.blur(); swapConflict(); }}
                    className="glass flex-1 rounded-full py-2.5 text-[15px] font-bold tracking-[0.2em] active:scale-[0.98]">
                    交换
                  </button>
                  <button onClick={(e) => { e.currentTarget.blur(); setConflict(null); }}
                    className="glass-soft flex-1 rounded-full py-2.5 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]">
                    取消
                  </button>
                </div>
              </div>
            )}
            <div className="mt-5 flex gap-2.5">
              <button
                onClick={(e) => { e.currentTarget.blur(); setListening(null); setConflict(null); applyBindings({ ...DEFAULT_KEYBINDS }); }}
                className="glass-soft flex-1 rounded-full py-3 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]"
              >
                恢复默认
              </button>
              <button
                onClick={(e) => { e.currentTarget.blur(); closeSettings(); }}
                className="glass pulse-red flex-1 rounded-full py-3 text-[15px] font-bold tracking-[0.25em] active:scale-[0.98]"
              >
                完成
              </button>
            </div>
            <p className="mt-3 text-center text-xs text-white/40">改动自动保存，刷新页面也不会丢</p>
          </div>
        </div>
      )}

      {/* 地图显示钥匙/女鬼密码弹窗（开启须输各自固定密码，输错不开启） */}
      {pwOpen && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/75 p-4">
          <div className="glass fade-up w-full max-w-[340px] rounded-[28px] p-6">
            <h2 className="text-center text-xl font-bold tracking-[0.25em] text-red-50">输入密码</h2>
            <p className="mt-2 text-center text-xs leading-5 text-white/55">
              开启「{pwTarget === 'keys' ? '地图显示钥匙' : '地图显示女鬼'}」需要密码
            </p>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              aria-label={pwTarget === 'keys' ? '地图显示钥匙密码' : '地图显示女鬼密码'}
              data-mapkeys-pw={pwTarget === 'keys' ? '1' : undefined}
              data-mapghost-pw={pwTarget === 'ghost' ? '1' : undefined}
              value={pwInput}
              onChange={(e) => { setPwInput(e.target.value.replace(/\D/g, '').slice(0, 12)); setPwError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitMapPassword(); }}
              className="mt-4 w-full rounded-2xl bg-white/[0.06] px-4 py-3 text-center font-sans text-lg tracking-[0.4em] text-white ring-1 ring-white/25 outline-none focus:ring-red-300/70"
              placeholder="••••••••"
            />
            {pwError && <p className="mt-2 text-center text-sm text-red-300">{pwError}</p>}
            <div className="mt-4 flex gap-2.5">
              <button
                onClick={(e) => { e.currentTarget.blur(); setPwOpen(false); setPwInput(''); setPwError(''); }}
                className="glass-soft flex-1 rounded-full py-3 text-[15px] tracking-[0.2em] text-white/85 active:scale-[0.98]"
              >
                取消
              </button>
              <button
                data-mapkeys-pw-submit={pwTarget === 'keys' ? '1' : undefined}
                data-mapghost-pw-submit={pwTarget === 'ghost' ? '1' : undefined}
                onClick={(e) => { e.currentTarget.blur(); void submitMapPassword(); }}
                className="glass pulse-red flex-1 rounded-full py-3 text-[15px] font-bold tracking-[0.25em] active:scale-[0.98]"
              >
                开启
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 开场动画遮罩：boot 冷启动进主页 / game 开始游戏进出生点（下层已预渲染，无黑屏） */}
      {introPhase && (
        <IntroSplash
          key={`${introPhase}-${introMap}`}
          map={introPhase === 'boot' ? mapId : introMap}
          mode={introPhase}
          onReveal={handleIntroReveal}
          onDone={handleIntroDone}
        />
      )}
    </div>
  );
}
