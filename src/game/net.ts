/**
 * 联机层：WebRTC P2P（PeerJS 官方免费云 broker 做信令，免注册/免 key）+ 房主权威同步。
 * - 房主 Peer ID = `horror-castle-escape-<6位房间码>`，加入者凭码直连房主；
 * - 星型拓扑：加入者只连房主，房主广播全量状态（玩家/怪物/进度），2–4 人；
 * - peerjs 动态 import，单人模式不加载，不拖慢首屏。
 * 注意：WebRTC 在部分 NAT/网络下可能打洞失败，调用方需给失败提示+重试。
 */
import type { DataConnection, Peer } from 'peerjs';
import { isMapId, isDifficulty, type MapId, type Difficulty } from './config';
import { MiniMqtt } from './mqtt';

/**
 * ICE 配置：多个 STUN 备用。原 OpenRelay 免费 TURN 已失效（实测连不上，
 * 挂着只会拖慢打洞），已移除；对称 NAT 下仍可能打洞失败，
 * 届时走手动邀请码或换网络（报告如实标注）。
 */
export const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    { urls: 'stun:stun.miwifi.com:3478' },
  ],
};

const MQTT_TOPIC_PREFIX = 'nightmare-realms/room/';

/** 信令总线：同域名 HTTP 中转（主路）/ MQTT 直连（备用）共用同一套房间协议 */
interface SignalBus {
  publish(box: string, payload: string, retain?: boolean): void;
  subscribe(box: string, handler: (payload: string) => void): void;
  close(): void;
}

/**
 * 同域名信令：POST/长轮询 GET /api/signal（Vercel 函数桥接 MQTT 分发）。
 * 网站能打开 = 信令能通，不依赖 PeerJS 云 broker。
 */
/**
 * 信令基址：网页版同源相对路径；软件版（Capacitor 原生壳 capacitor:// / file://）
 * 改走线上域名绝对地址，iOS/Android 双端与网页版共用同一信令。
 */
const SIGNAL_BASE = (() => {
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.() || window.location.protocol === 'capacitor:' || window.location.protocol === 'file:') {
      return 'https://nightmare.foliamusic.dpdns.org';
    }
  } catch { /* ignore */ }
  return '';
})();

class HttpSignalBus implements SignalBus {
  private handlers = new Map<string, (payload: string) => void>();
  private seqs = new Map<string, number>();
  private closed = false;
  private aborters = new Set<AbortController>();

  static async probe(): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(`${SIGNAL_BASE}/api/signal?box=nightmare-realms/room/000000&since=999999&wait=0`, {
        signal: ctrl.signal, cache: 'no-store',
      });
      if (!res.ok) throw new Error(`信令接口返回 ${res.status}`);
    } finally {
      clearTimeout(timer);
    }
  }

  publish(box: string, payload: string, retain = false) {
    // GET 发布：部分网络/代理拦 POST，GET 信令更稳（SDP 约 2-4KB 在 URL 限内）
    const url = `${SIGNAL_BASE}/api/signal?box=${encodeURIComponent(box)}&pub=${encodeURIComponent(payload)}${retain ? '&retain=1' : ''}`;
    void fetch(url, { cache: 'no-store' }).catch(() => { /* 下一条信令/轮询会暴露问题 */ });
  }

  subscribe(box: string, handler: (payload: string) => void) {
    this.handlers.set(box, handler);
    if (!this.seqs.has(box)) {
      this.seqs.set(box, 0);
      void this.pollLoop(box);
    }
  }

  private async pollLoop(box: string) {
    while (!this.closed) {
      const ctrl = new AbortController();
      this.aborters.add(ctrl);
      try {
        const since = this.seqs.get(box) ?? 0;
        const res = await fetch(
          `${SIGNAL_BASE}/api/signal?box=${encodeURIComponent(box)}&since=${since}`,
          { signal: ctrl.signal, cache: 'no-store' },
        );
        if (!res.ok) throw new Error(`signal ${res.status}`);
        const data = await res.json() as { seq: number; msgs: { seq: number; payload: string }[] };
        for (const m of data.msgs) {
          this.seqs.set(box, Math.max(this.seqs.get(box) ?? 0, m.seq));
          this.handlers.get(box)?.(m.payload);
        }
        if (data.msgs.length === 0) {
          this.seqs.set(box, Math.max(this.seqs.get(box) ?? 0, data.seq));
        }
      } catch {
        if (this.closed) return;
        await new Promise((r) => setTimeout(r, 2000)); // 断线退避重试（省额度）
      } finally {
        this.aborters.delete(ctrl);
      }
    }
  }

  close() {
    this.closed = true;
    for (const c of this.aborters) c.abort();
    this.aborters.clear();
  }
}

class MqttSignalBus implements SignalBus {
  constructor(private mqtt: MiniMqtt) {}
  publish(box: string, payload: string, retain = false) { this.mqtt.publish(box, payload, retain); }
  subscribe(box: string, handler: (payload: string) => void) { this.mqtt.subscribe(box, handler); }
  close() { this.mqtt.close(); }
}

interface SignalMsg {
  kind: 'alive' | 'offer' | 'answer' | 'ice';
  from?: string;
  nonce?: string;
  name?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

function encodeSdpCode(obj: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeSdpCode<T>(code: string): T {
  const b64 = code.trim().replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(decodeURIComponent(escape(atob(b64)))) as T;
}
async function waitIceGathered(pc: RTCPeerConnection, timeoutMs = 4000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

export const MAX_PLAYERS = 4;
const PEER_PREFIX = 'nightmare-realms-room-'; // 内部 Peer ID 固定前缀，房间码本身纯数字展示
export const PLAYER_COLORS = [0xd64545, 0x3f8fe0, 0x3fbf72, 0xe0a83f];
export const PLAYER_COLOR_CSS = ['#d64545', '#3f8fe0', '#3fbf72', '#e0a83f'];

/** 玩家状态紧凑包：[x, y, z, yaw, pitch, flags] flags: 1=躲藏 2=手电亮 4=奔跑 8=移动中 */
export type NetPlayerState = [number, number, number, number, number, number];
/** 女鬼状态：1 只 [x, y, z, yaw, stateCode(0巡逻1警觉2追击), speed] */
export type NetGhostState = [number, number, number, number, number, number];
export type NetMonsterState = NetGhostState[];

/** 倒地队友同步（房主权威）：坐标/楼层由 y 推导，progress 为复活读条 0..1 */
export interface NetDownedState {
  id: string; name: string; color: number;
  x: number; y: number; z: number;
  progress: number; rescuerId: string;
}

export interface NetPlayerInfo {
  id: string;
  name: string;
  color: number; // 0..3 下标
  host: boolean;
  ready?: boolean; // 等候大厅准备状态（房主权威同步）
}

export type NetMessage =
  | { t: 'hello'; name: string }
  | { t: 'welcome'; id: string; players: NetPlayerInfo[]; mapId: MapId; difficulty?: Difficulty }
  | { t: 'players'; players: NetPlayerInfo[]; mapId: MapId; difficulty?: Difficulty }
  | { t: 'full' }
  | { t: 'start'; mapId: MapId; seed?: number; difficulty?: Difficulty } // seed=女鬼出生种子（房主生成）
  | { t: 'restart'; mapId: MapId; seed?: number; difficulty?: Difficulty }
  | { t: 'me'; s: NetPlayerState }
  | { t: 'state'; p: Record<string, NetPlayerState>; m: NetMonsterState; d?: NetDownedState[]; inv?: Record<string, number>; sw?: { p: number; u: boolean }; pz?: Record<string, boolean | number> }
  | { t: 'pickup'; kind: string; id: number }
  | { t: 'wardrobe'; id: number; open: boolean } // 柜门开关同步
  | { t: 'roomdoor'; id: number; open: boolean } // 房间门开关同步
  | { t: 'difficulty'; difficulty: Difficulty } // 房主在大厅改难度
  | { t: 'map'; mapId: MapId } // 房主在大厅改地图
  | { t: 'ready'; ready: boolean } // 大厅准备/取消准备（客人发房主，房主广播 players）
  | { t: 'name'; name: string } // 大厅改昵称（客人发房主，房主广播 players）
  | { t: 'picked'; kind: string; id: number; by: string; byName: string }
  | { t: 'door' }
  | { t: 'doorLocked'; left: number }
  | { t: 'win' }
  | { t: 'sideexit'; id: number }
  | { t: 'escaped'; who: string; exit: string }
  | { t: 'switchUnlocked' }
  | { t: 'puzzle'; action: string; code?: string } // 学校解谜：客人请求房主判定
  | { t: 'puzzleState'; flags: Record<string, boolean | number> } // 房主广播解谜状态
  | { t: 'gameover'; caught: string; caughtName: string }
  | { t: 'downed'; who: string; whoName: string }
  | { t: 'revived'; who: string; whoName: string; byName: string }
  | { t: 'toast'; msg: string }
  | { t: 'bye' }
  | { t: 'ping' };

export interface NetEvents {
  onPlayers: (players: NetPlayerInfo[]) => void;
  onMessage: (msg: NetMessage, fromId: string) => void;
  onPeerLeft: (id: string, name: string) => void;
  onHostGone: () => void;
  onError: (msg: string) => void;
  /** 连接分步状态（正在连信令/找房间/建立通道/已连接），界面显示防无限转圈 */
  onStatus?: (text: string) => void;
}

/** 6 位纯数字房间码（000000–999999，允许前导 0，始终 string 保存如 "042819"） */
export function makeRoomCode(): string {
  let n: number;
  try {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    n = buf[0] % 1000000;
  } catch {
    n = (Math.random() * 1000000) | 0;
  }
  return String(n).padStart(6, '0');
}
/** 输入过滤：只留数字、截断 6 位（粘贴带空格/字母自动清理） */
export function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^0-9]/g, '').slice(0, 6);
}
/** 展示排版：042 819（复制时用纯 6 位，不带空格） */
export function formatRoomCode(code: string): string {
  const c = normalizeRoomCode(code);
  return c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c;
}

function peerErrorText(err: { type?: string; message?: string }): string {
  switch (err.type) {
    case 'peer-unavailable': return '房间不存在或房主已离开，请核对房间码';
    case 'network': return '连不上联机信令服务器，请检查网络后重试';
    case 'server-error': return '联机信令服务器异常，稍后再试';
    case 'browser-incompatible': return '当前浏览器不支持 WebRTC 联机';
    case 'unavailable-id': return '房间码已被占用，正在换一个…';
    default: return `联机出错（${err.type ?? err.message ?? '未知'}），请重试`;
  }
}

export class NetSession {
  readonly isHost: boolean;
  code = '';
  myId = '';
  players: NetPlayerInfo[] = [];
  /** 房间地图（房主选图，welcome/players/start/restart 同步给加入者） */
  mapId: MapId = 'castle';
  /** 房间难度（房主选，welcome/players/start/restart 同步） */
  difficulty: Difficulty = 'low';
  private peer: Peer | null = null;
  private bc: BroadcastChannel | null = null; // ?transport=broadcast 同设备多标签直连（调试/兜底）
  private bcTempId = '';
  private bcTimers: number[] = [];
  private bcLastSeen = new Map<string, number>();
  private conns = new Map<string, DataConnection>(); // 房主: guestId->conn；加入者: 'host'->conn
  private dcConns = new Map<string, RTCDataChannel>(); // 备用信令/手动邀请码的 WebRTC 通道
  private pcs = new Map<string, RTCPeerConnection>();
  private bus: SignalBus | null = null;

  /** 停信令轮询省 Vercel 额度：客人进大厅后/房主开局后调用（P2P 通道不受影响） */
  stopSignaling() {
    if (this.bus) {
      if (this.isHost) {
        try { this.bus.publish(MQTT_TOPIC_PREFIX + this.code, '', true); } catch { /* ignore */ }
      }
      this.bus.close();
      this.bus = null;
    }
  }
  private hostNonce = Math.random().toString(36).slice(2, 10);
  manualReady: Promise<void> | null = null; // 手动邀请码：welcome 到达时 resolve
  private ev: NetEvents;
  private myName: string;
  private closed = false;

  private constructor(isHost: boolean, name: string, ev: NetEvents) {
    this.isHost = isHost;
    this.myName = name;
    this.ev = ev;
  }

  /** 创建房间：注册带房间码的 Peer ID，码被占则自动换码重试 */
  private static useBroadcast(): boolean {
    return new URLSearchParams(window.location.search).get('transport') === 'broadcast';
  }

  static async create(name: string, ev: NetEvents, mapId: MapId = 'castle', difficulty: Difficulty = 'low'): Promise<NetSession> {
    if (NetSession.useBroadcast()) {
      const session = new NetSession(true, name, ev);
      session.mapId = mapId;
      session.difficulty = difficulty;
      session.code = makeRoomCode();
      session.myId = 'host';
      session.players = [{ id: 'host', name, color: 0, host: true }];
      session.openBroadcast();
      ev.onPlayers(session.players);
      return session;
    }
    const session = new NetSession(true, name, ev);
    session.mapId = mapId;
      session.difficulty = difficulty;
    // 主路：同域名信令中转（/api/signal，网站能打开就能连，不依赖 PeerJS 云）
    ev.onStatus?.('正在连接本站信令…');
    try {
      await HttpSignalBus.probe();
      for (let attempt = 0; attempt < 8; attempt++) { // 数字码被占用自动换码
        const code = makeRoomCode();
        try {
          await session.startHostListener(new HttpSignalBus(), code, true);
          session.code = code;
          session.myId = 'host';
          session.players = [{ id: 'host', name, color: 0, host: true }];
          ev.onPlayers(session.players);
          ev.onStatus?.('房间已创建，等待队友加入');
          // 备用路：PeerJS 云也挂同一数字码（客人走备用路时能进来），失败不影响主路
          void session.startPeerJsHostListener(code).catch(() => { /* 主路已通 */ });
          return session;
        } catch (err) {
          if ((err as Error).message === 'code-collision') continue;
          throw err;
        }
      }
      throw new Error('房间码连续被占用，生成失败，请稍后重试创建');
    } catch (e) {
      if ((e as Error).message.includes('房间码连续被占用')) throw e;
      // 同域名信令异常：降级 PeerJS 云，再降级 MQTT 直连
      ev.onStatus?.('本站信令异常，正在切换备用信令…');
      try {
        const code = await session.createViaPeerJs(name);
        void session.startHostListener(
          new MqttSignalBus(await MiniMqtt.connectAny((s) => ev.onStatus?.(s))), code,
        ).catch(() => { /* 备用监听失败不影响已建房 */ });
        return session;
      } catch {
        ev.onStatus?.('备用信令也连不上，正在尝试直连信令…');
        for (let attempt = 0; attempt < 6; attempt++) {
          const code = makeRoomCode();
          try {
            const mqtt = await MiniMqtt.connectAny((s) => ev.onStatus?.(s));
            await session.startHostListener(new MqttSignalBus(mqtt), code, true);
            session.code = code;
            session.myId = 'host';
            session.players = [{ id: 'host', name, color: 0, host: true }];
            ev.onPlayers(session.players);
            ev.onStatus?.('房间已创建（直连信令），等待队友加入');
            return session;
          } catch (err) {
            if ((err as Error).message === 'code-collision') continue;
            throw err;
          }
        }
        throw new Error('所有信令都连不上，请换网络重试，或用手动邀请码');
      }
    }
  }

  /** PeerJS 云备用建房（同数字码注册，码撞换码） */
  private async createViaPeerJs(name: string): Promise<string> {
    const { Peer } = await import('peerjs');
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = makeRoomCode();
      try {
        await this.openPeer(Peer, PEER_PREFIX + code);
        this.code = code;
        this.myId = 'host';
        this.players = [{ id: 'host', name, color: 0, host: true }];
        this.bindHost();
        this.ev.onPlayers(this.players);
        this.ev.onStatus?.('房间已创建（备用信令），等待队友加入');
        return code;
      } catch (e) {
        if ((e as { type?: string }).type !== 'unavailable-id') throw e;
      }
    }
    throw new Error('房间码连续被占用，生成失败，请稍后重试创建');
  }

  /** 房主在 PeerJS 云挂同一数字码监听（备用路，失败静默） */
  private async startPeerJsHostListener(code: string): Promise<void> {
    const { Peer } = await import('peerjs');
    await this.openPeer(Peer, PEER_PREFIX + code);
    this.bindHost();
  }

  /** 加入房间：连房主并发 hello，等 welcome（12 秒超时） */
  static async join(code: string, name: string, ev: NetEvents): Promise<NetSession> {
    if (NetSession.useBroadcast()) {
      const session = new NetSession(false, name, ev);
      session.code = code;
      session.bcTempId = `tmp${Math.random().toString(36).slice(2, 8)}`;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('连接超时：房间不存在或房主已离开')), 8000);
        session.openBroadcast((msg) => {
          if (msg.t === 'welcome') {
            clearTimeout(timer);
            session.myId = msg.id;
            session.players = msg.players;
            if (isMapId(msg.mapId)) session.mapId = msg.mapId;
            if (isDifficulty(msg.difficulty)) session.difficulty = msg.difficulty;
            ev.onPlayers(session.players);
            resolve();
          } else if (msg.t === 'full') {
            clearTimeout(timer);
            reject(new Error('房间已满（最多 4 人）'));
          }
        });
        session.bcSend({ t: 'hello', name });
      });
      return session;
    }
    const session = new NetSession(false, name, ev);
    session.code = code;
    // 主路：同域名信令中转找房
    ev.onStatus?.('正在连接本站信令…');
    try {
      await HttpSignalBus.probe();
      await session.joinViaBus(new HttpSignalBus(), code, name, 16000);
      return session;
    } catch (e) {
      if ((e as Error).message.includes('房间已满')) throw e;
      session.bus?.close();
      session.bus = null;
      session.pcs.get('host')?.close();
      session.pcs.delete('host');
    }
    // 备用路：PeerJS 云
    ev.onStatus?.('本站信令没找到房间，正在切换备用信令…');
    try {
      await session.joinViaPeerJs(code, name);
      return session;
    } catch (e) {
      if ((e as Error).message.includes('房间已满')) throw e;
      session.conns.clear();
      session.peer?.destroy();
      session.peer = null;
    }
    // 第三路：MQTT 直连信令
    ev.onStatus?.('备用信令没找到房间，正在尝试直连信令…');
    try {
      const mqtt = await MiniMqtt.connectAny((s) => ev.onStatus?.(s));
      await session.joinViaBus(new MqttSignalBus(mqtt), code, name, 18000);
      return session;
    } catch (e) {
      if ((e as Error).message.includes('房间已满')) throw e;
      throw new Error('三条信令都没找到房间：请核对 6 位数字码、确认房主已创建房间且未离开，再重试；仍不行可用手动邀请码');
    }
  }

  /** PeerJS 云备用加入 */
  private async joinViaPeerJs(code: string, name: string): Promise<void> {
    const ev = this.ev;
    const { Peer } = await import('peerjs');
    await this.openPeer(Peer, undefined);
    const peer = this.peer!;
    await new Promise<void>((resolve, reject) => {
      ev.onStatus?.(`正在找房间 ${code}（备用信令）…`);
      const timer = setTimeout(
        () => reject(new Error('备用信令找房间超时（15 秒）')), 15000);
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
      this.conns.set('host', conn);
      let welcomed = false;
      conn.on('open', () => {
        ev.onStatus?.('通道已建立，正在进入房间…');
        conn.send({ t: 'hello', name } satisfies NetMessage);
      });
      conn.on('data', (raw) => {
        const msg = raw as NetMessage;
        if (msg.t === 'welcome') {
          welcomed = true;
          clearTimeout(timer);
          this.myId = msg.id;
          this.players = msg.players;
          if (isMapId(msg.mapId)) this.mapId = msg.mapId;
          if (isDifficulty(msg.difficulty)) this.difficulty = msg.difficulty;
          ev.onPlayers(this.players);
          ev.onStatus?.('已连接，进入大厅');
          resolve();
          return;
        }
        if (msg.t === 'full') {
          clearTimeout(timer);
          reject(new Error('房间已满（最多 4 人）'));
          return;
        }
        this.dispatch(msg, 'host');
      });
      conn.on('close', () => {
        if (!this.closed && this.myId) ev.onHostGone();
      });
      conn.on('error', (e) => {
        if (!welcomed) {
          clearTimeout(timer);
          reject(new Error(peerErrorText(e as { type?: string })));
        }
      });
      peer.on('error', (e) => {
        if (!welcomed) {
          clearTimeout(timer);
          reject(new Error(peerErrorText(e as { type?: string })));
        } else if (!this.closed) {
          ev.onError(peerErrorText(e as { type?: string }));
        }
      });
    });
  }

  private openPeer(PeerCtor: typeof Peer, id: string | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      // 调试/自建信令覆盖：?signalHost=localhost&signalPort=9000（默认 PeerJS 官方云 broker）
      const q = new URLSearchParams(window.location.search);
      const signalHost = q.get('signalHost');
      const iceConfig = RTC_CONFIG;
      const opts = signalHost
        ? {
            host: signalHost,
            port: Number(q.get('signalPort') ?? 9000),
            path: q.get('signalPath') ?? '/',
            secure: q.get('signalSecure') === '1',
            config: iceConfig,
          }
        : { config: iceConfig };
      const peer = id ? new PeerCtor(id, opts) : (opts ? new PeerCtor(opts) : new PeerCtor());
      this.peer = peer;
      const timer = setTimeout(() => reject(new Error('官方信令连接超时（9 秒）')), 9000);
      peer.on('open', () => { clearTimeout(timer); resolve(); });
      peer.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }

  private bindHost() {
    const peer = this.peer!;
    peer.on('connection', (conn) => {
      conn.on('data', (raw) => {
        const msg = raw as NetMessage;
        if (msg.t === 'hello') {
          if (this.players.length >= MAX_PLAYERS) {
            conn.send({ t: 'full' } satisfies NetMessage);
            setTimeout(() => conn.close(), 300);
            return;
          }
          const id = `p${Math.random().toString(36).slice(2, 8)}`;
          const usedColors = new Set(this.players.map((p) => p.color));
          const color = [0, 1, 2, 3].find((c) => !usedColors.has(c)) ?? 1;
          const info: NetPlayerInfo = { id, name: (msg.name || '探险者').slice(0, 12), color, host: false };
          this.players = [...this.players, info];
          this.conns.set(id, conn);
          conn.send({ t: 'welcome', id, players: this.players, mapId: this.mapId, difficulty: this.difficulty } satisfies NetMessage);
          this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
          this.ev.onPlayers(this.players);
          conn.on('close', () => this.dropGuest(id));
          conn.on('error', () => this.dropGuest(id));
          return;
        }
        // 已加入者的消息：按连接找 id 转发给上层
        const fromId = [...this.conns.entries()].find(([, c]) => c === conn)?.[0];
        if (fromId) this.dispatch(msg, fromId);
      });
    });
    peer.on('error', (e) => {
      if (!this.closed) this.ev.onError(peerErrorText(e as { type?: string }));
    });
    peer.on('disconnected', () => {
      // 信令断开不影响已建立的 P2P 数据通道，尝试重连信令以便新人加入
      if (!this.closed) { try { peer.reconnect(); } catch { /* ignore */ } }
    });
  }

  private dropGuest(id: string) {
    if (!this.conns.has(id) && !this.dcConns.has(id)) return;
    this.conns.delete(id);
    this.dcConns.delete(id);
    this.pcs.get(id)?.close();
    this.pcs.delete(id);
    const left = this.players.find((p) => p.id === id);
    this.players = this.players.filter((p) => p.id !== id);
    this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
    this.ev.onPlayers(this.players);
    if (left) this.ev.onPeerLeft(id, left.name);
  }

  private dispatch(msg: NetMessage, fromId: string) {
    if (this.isHost && (msg.t === 'ready' || msg.t === 'name')) {
      // 大厅准备/改名：房主更新名单并广播（最小改动，不动建房/同步逻辑）
      this.players = this.players.map((p) => (p.id === fromId
        ? (msg.t === 'ready' ? { ...p, ready: msg.ready } : { ...p, name: (msg.name || p.name).slice(0, 12) })
        : p));
      this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
      this.ev.onPlayers(this.players);
      return;
    }
    if (msg.t === 'players' && !this.isHost) {
      this.players = msg.players;
      if (isMapId(msg.mapId)) this.mapId = msg.mapId;
          if (isDifficulty(msg.difficulty)) this.difficulty = msg.difficulty;
      this.ev.onPlayers(this.players);
      return;
    }
    this.ev.onMessage(msg, fromId);
  }

  // ---------------- 备用信令（MQTT 公共 broker + 原生 WebRTC） ----------------
  /** 房主侧挂载一条数据通道（备用信令/手动邀请码共用 hello/welcome 流程） */
  private attachHostChannel(dc: RTCDataChannel, pc: RTCPeerConnection) {
    let guestId = '';
    dc.onmessage = (ev: MessageEvent) => {
      let msg: NetMessage;
      try { msg = JSON.parse(ev.data as string) as NetMessage; } catch { return; }
      if (msg.t === 'hello') {
        if (this.players.length >= MAX_PLAYERS) {
          dc.send(JSON.stringify({ t: 'full' } satisfies NetMessage));
          setTimeout(() => dc.close(), 300);
          return;
        }
        guestId = `p${Math.random().toString(36).slice(2, 8)}`;
        const usedColors = new Set(this.players.map((p) => p.color));
        const color = [0, 1, 2, 3].find((c) => !usedColors.has(c)) ?? 1;
        const info: NetPlayerInfo = {
          id: guestId, name: (msg.name || '探险者').slice(0, 12), color, host: false,
        };
        this.players = [...this.players, info];
        this.dcConns.set(guestId, dc);
        this.pcs.set(guestId, pc);
        dc.send(JSON.stringify({
          t: 'welcome', id: guestId, players: this.players, mapId: this.mapId, difficulty: this.difficulty,
        } satisfies NetMessage));
        this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
        this.ev.onPlayers(this.players);
        this.ev.onStatus?.(`${info.name} 已加入房间`);
        return;
      }
      if (guestId) this.dispatch(msg, guestId);
    };
    dc.onclose = () => { if (guestId) this.dropGuest(guestId); };
  }

  /** 客人侧挂载数据通道：open 发 hello，welcome 到达 resolve */
  private attachGuestChannel(
    dc: RTCDataChannel, name: string,
    resolve: () => void, reject: (e: Error) => void,
  ) {
    let welcomed = false;
    dc.onopen = () => {
      this.ev.onStatus?.('通道已建立，正在进入房间…');
      dc.send(JSON.stringify({ t: 'hello', name } satisfies NetMessage));
    };
    dc.onmessage = (ev: MessageEvent) => {
      let msg: NetMessage;
      try { msg = JSON.parse(ev.data as string) as NetMessage; } catch { return; }
      if (msg.t === 'welcome') {
        welcomed = true;
        this.myId = msg.id;
        this.players = msg.players;
        if (isMapId(msg.mapId)) this.mapId = msg.mapId;
          if (isDifficulty(msg.difficulty)) this.difficulty = msg.difficulty;
        this.dcConns.set('host', dc);
        this.ev.onPlayers(this.players);
        this.ev.onStatus?.('已连接，进入大厅');
        this.stopSignaling(); // 握手完成停轮询省额度
        resolve();
        return;
      }
      if (msg.t === 'full') {
        reject(new Error('房间已满（最多 4 人）'));
        return;
      }
      this.dispatch(msg, 'host');
    };
    dc.onclose = () => {
      if (!this.closed && welcomed) this.ev.onHostGone();
      else if (!welcomed) reject(new Error('通道建立后被关闭，请重试'));
    };
  }

  /**
   * 房主备用信令监听：订阅房间主题，retained alive 做数字码去重
   * （probe=true 时先探活 900ms，有其他房主同码抛 code-collision 换码）。
   */
  private async startHostListener(bus: SignalBus, code: string, probe = false): Promise<void> {
    const roomTopic = MQTT_TOPIC_PREFIX + code;
    let collision = false;
    bus.subscribe(roomTopic, (payload) => {
      let sig: SignalMsg;
      try { sig = JSON.parse(payload) as SignalMsg; } catch { return; }
      if (sig.kind === 'alive') {
        if (sig.nonce && sig.nonce !== this.hostNonce) collision = true;
        return;
      }
      if (sig.kind === 'offer' && sig.from && sig.sdp) {
        void this.answerBusOffer(bus, code, sig);
      } else if (sig.kind === 'ice' && sig.from && sig.candidate) {
        const pc = this.pcs.get(`sig-${sig.from}`);
        void pc?.addIceCandidate(sig.candidate).catch(() => { /* ignore */ });
      }
    });
    if (probe) {
      await new Promise((r) => setTimeout(r, 1100));
      if (collision) {
        bus.close();
        throw new Error('code-collision');
      }
    }
    this.bus = bus;
    bus.publish(roomTopic, JSON.stringify({
      kind: 'alive', nonce: this.hostNonce,
      _id: `alive-${this.hostNonce}`,
    } as SignalMsg & { _id: string }), true);
  }

  private async answerBusOffer(bus: SignalBus, code: string, sig: SignalMsg) {
    const from = sig.from!;
    const guestTopic = `${MQTT_TOPIC_PREFIX}${code}/g/${from}`;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pcs.set(`sig-${from}`, pc);
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        bus.publish(guestTopic, JSON.stringify({
          kind: 'ice', candidate: e.candidate.toJSON(),
          _id: `hice-${from}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        } as SignalMsg & { _id: string }));
      }
    };
    pc.ondatachannel = (e) => this.attachHostChannel(e.channel, pc);
    try {
      await pc.setRemoteDescription(sig.sdp!);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      bus.publish(guestTopic, JSON.stringify({
        kind: 'answer', sdp: pc.localDescription ?? answer,
        _id: `ans-${from}-${Date.now()}`,
      } as SignalMsg & { _id: string }));
    } catch {
      pc.close();
      this.pcs.delete(`sig-${from}`);
    }
  }

  /** 客人走信令总线加入：交换 SDP/ICE → WebRTC 数据通道 → hello/welcome */
  private async joinViaBus(
    bus: SignalBus, code: string, name: string, timeoutMs = 18000,
  ): Promise<void> {
    this.bus = bus;
    const tempId = `g${Math.random().toString(36).slice(2, 10)}`;
    const roomTopic = MQTT_TOPIC_PREFIX + code;
    const guestTopic = `${roomTopic}/g/${tempId}`;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pcs.set('host', pc);
    const dc = pc.createDataChannel('game', { ordered: true });
    this.ev.onStatus?.(`正在找房间 ${code}…`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(
        `找房间超时（${Math.round(timeoutMs / 1000)} 秒）：房间不存在、房主不在线，或当前网络无法打洞`,
      )), timeoutMs);
      const done = (fn: () => void) => { clearTimeout(timer); fn(); };
      this.attachGuestChannel(dc, name, () => done(resolve), (e) => done(() => reject(e)));
      bus.subscribe(guestTopic, (payload) => {
        let sig: SignalMsg;
        try { sig = JSON.parse(payload) as SignalMsg; } catch { return; }
        if (sig.kind === 'answer' && sig.sdp) {
          this.ev.onStatus?.('已找到房主，正在建立 P2P 通道（打洞）…');
          void pc.setRemoteDescription(sig.sdp).catch(() => { /* ignore */ });
        } else if (sig.kind === 'ice' && sig.candidate) {
          void pc.addIceCandidate(sig.candidate).catch(() => { /* ignore */ });
        }
      });
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          bus.publish(roomTopic, JSON.stringify({
            kind: 'ice', from: tempId, candidate: e.candidate.toJSON(),
            _id: `ice-${tempId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          } as SignalMsg & { _id: string }));
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          done(() => reject(new Error('P2P 打洞失败（当前网络限制），请换网络重试或用手动邀请码')));
        }
      };
      void (async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        bus.publish(roomTopic, JSON.stringify({
          kind: 'offer', from: tempId, name, sdp: pc.localDescription ?? offer,
          _id: `offer-${tempId}`,
        } as SignalMsg & { _id: string }));
      })();
    });
  }

  // ---------------- 手动邀请码（信令全挂时的终极兜底） ----------------
  /** 房主生成邀请码（SDP），朋友粘贴后回一个回码，房主粘贴回码完成连接 */
  static async createManual(
    name: string, ev: NetEvents, mapId: MapId = 'castle', difficulty: Difficulty = 'low',
  ): Promise<{ session: NetSession; offerCode: string; acceptAnswer: (code: string) => Promise<void> }> {
    const session = new NetSession(true, name, ev);
    session.mapId = mapId;
      session.difficulty = difficulty;
    session.code = '手动';
    session.myId = 'host';
    session.players = [{ id: 'host', name, color: 0, host: true }];
    const pc = new RTCPeerConnection(RTC_CONFIG);
    session.pcs.set('manual', pc);
    const dc = pc.createDataChannel('game', { ordered: true });
    session.attachHostChannel(dc, pc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    ev.onStatus?.('正在生成邀请码（收集网络地址）…');
    await waitIceGathered(pc);
    const offerCode = encodeSdpCode({ sdp: pc.localDescription });
    ev.onPlayers(session.players);
    ev.onStatus?.('邀请码已生成，发给朋友后等他回码');
    return {
      session,
      offerCode,
      acceptAnswer: async (code: string) => {
        const { sdp } = decodeSdpCode<{ sdp: RTCSessionDescriptionInit }>(code);
        ev.onStatus?.('正在建立 P2P 通道（打洞）…');
        await pc.setRemoteDescription(sdp);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('手动连接超时（20 秒）：打洞失败，请换网络重试')), 20000);
          dc.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
          pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState === 'failed') {
              clearTimeout(timer);
              reject(new Error('P2P 打洞失败（当前网络限制），请换网络重试'));
            }
          });
        });
        ev.onStatus?.('已连接，等待朋友进入…');
      },
    };
  }

  /** 客人粘贴房主邀请码，生成回码发回房主；manualReady 在 welcome 后 resolve */
  static async joinManual(
    offerCode: string, name: string, ev: NetEvents,
  ): Promise<{ session: NetSession; answerCode: string }> {
    const session = new NetSession(false, name, ev);
    session.code = '手动';
    const { sdp } = decodeSdpCode<{ sdp: RTCSessionDescriptionInit }>(offerCode);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    session.pcs.set('host', pc);
    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    session.manualReady = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
    pc.ondatachannel = (e) => session.attachGuestChannel(e.channel, name, resolveReady, rejectReady);
    await pc.setRemoteDescription(sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    ev.onStatus?.('正在生成回码（收集网络地址）…');
    await waitIceGathered(pc);
    const answerCode = encodeSdpCode({ sdp: pc.localDescription });
    ev.onStatus?.('回码已生成，发回房主粘贴后自动连接');
    return { session, answerCode };
  }


  private openBroadcast(onWelcome?: (msg: NetMessage) => void) {
    const bc = new BroadcastChannel(`castle-mp-${this.code}`);
    this.bc = bc;
    // 标签页直接关闭时也通知对方（房主据此移除模型，加入者据此回菜单）
    window.addEventListener('beforeunload', () => {
      try { this.bcSend({ t: 'bye' }); } catch { /* ignore */ }
    });
    // 心跳兜底：beforeunload 消息偶发丢失时，超时未见消息判定断开
    // 超时须 >60s：同设备多标签时后台标签定时器被浏览器节流到约 1 次/分钟，
    // 原 10s 会把后台房主/客人误判掉线踢出（巡检双标签协议测试实证）
    const BC_TIMEOUT = 70000;
    this.bcLastSeen.set('host', Date.now());
    this.bcTimers.push(window.setInterval(() => this.bcSend({ t: 'ping' }), 3000));
    this.bcTimers.push(window.setInterval(() => {
      const now = Date.now();
      if (this.isHost) {
        for (const p of [...this.players]) {
          if (p.id === 'host') continue;
          const seen = this.bcLastSeen.get(p.id);
          if (seen && now - seen > BC_TIMEOUT) {
            this.players = this.players.filter((x) => x.id !== p.id);
            this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
            this.ev.onPlayers(this.players);
            this.ev.onPeerLeft(p.id, p.name);
          }
        }
      } else if (this.myId && now - (this.bcLastSeen.get('host') ?? now) > BC_TIMEOUT) {
        this.ev.onHostGone();
      }
    }, 4000));
    bc.onmessage = (e: MessageEvent) => {
      const env = e.data as { from: string; to?: string; msg: NetMessage };
      if (!env || env.from === (this.myId || this.bcTempId)) return;
      this.bcLastSeen.set(env.from, Date.now());
      if (env.msg.t === 'ping') return;
      if (this.isHost) {
        if (env.msg.t === 'hello') {
          if (this.players.length >= MAX_PLAYERS) {
            this.bcSend({ t: 'full' }, env.from);
            return;
          }
          const id = `p${Math.random().toString(36).slice(2, 8)}`;
          const used = new Set(this.players.map((p) => p.color));
          const color = [0, 1, 2, 3].find((c) => !used.has(c)) ?? 1;
          const info: NetPlayerInfo = {
            id, name: ((env.msg as { name?: string }).name || '探险者').slice(0, 12), color, host: false,
          };
          this.players = [...this.players, info];
          this.bcLastSeen.set(id, Date.now());
          this.bcSend({ t: 'welcome', id, players: this.players, mapId: this.mapId, difficulty: this.difficulty }, env.from);
          this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
          this.ev.onPlayers(this.players);
          return;
        }
        if (env.msg.t === 'bye') {
          const left = this.players.find((p) => p.id === env.from);
          this.players = this.players.filter((p) => p.id !== env.from);
          this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
          this.ev.onPlayers(this.players);
          if (left) this.ev.onPeerLeft(env.from, left.name);
          return;
        }
        this.dispatch(env.msg, env.from);
      } else {
        if (env.to && env.to !== this.bcTempId && env.to !== this.myId) return;
        if (env.msg.t === 'welcome' || env.msg.t === 'full') { onWelcome?.(env.msg); return; }
        if (env.msg.t === 'bye' && env.from === 'host') { this.ev.onHostGone(); return; }
        this.dispatch(env.msg, 'host');
      }
    };
  }

  private bcSend(msg: NetMessage, to?: string) {
    this.bc?.postMessage({ from: this.myId || this.bcTempId, to, msg });
  }

  /** 房主广播给所有加入者；加入者调用则发给房主 */
  send(msg: NetMessage) {
    if (this.bc) { this.bcSend(msg); return; }
    if (this.isHost) this.broadcast(msg);
    else {
      const dc = this.dcConns.get('host');
      if (dc && dc.readyState === 'open') dc.send(JSON.stringify(msg));
      else this.conns.get('host')?.send(msg);
    }
  }

  broadcast(msg: NetMessage) {
    if (this.bc) { this.bcSend(msg); return; }
    for (const conn of this.conns.values()) {
      if (conn.open) conn.send(msg);
    }
    for (const dc of this.dcConns.values()) {
      if (dc.readyState === 'open') dc.send(JSON.stringify(msg));
    }
  }

  sendTo(id: string, msg: NetMessage) {
    if (this.bc) { this.bcSend(msg, id); return; }
    const dc = this.dcConns.get(id);
    if (dc && dc.readyState === 'open') dc.send(JSON.stringify(msg));
    else this.conns.get(id)?.send(msg);
  }

  setName(name: string) {
    this.myName = name;
    if (this.isHost) {
      this.players = this.players.map((p) => (p.id === 'host' ? { ...p, name } : p));
      this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
      this.ev.onPlayers(this.players);
    } else {
      // 大厅改昵称：本地先更新（名牌立即重绘），再发房主广播全队
      this.players = this.players.map((p) => (p.id === this.myId ? { ...p, name } : p));
      this.ev.onPlayers(this.players);
      this.send({ t: 'name', name });
    }
  }

  /** 大厅准备/取消准备：房主直接广播，客人发房主再广播（本地先更新保手感） */
  setReady(ready: boolean) {
    if (this.isHost) {
      this.players = this.players.map((p) => (p.id === 'host' ? { ...p, ready } : p));
      this.broadcast({ t: 'players', players: this.players, mapId: this.mapId, difficulty: this.difficulty });
      this.ev.onPlayers(this.players);
    } else {
      this.players = this.players.map((p) => (p.id === this.myId ? { ...p, ready } : p));
      this.ev.onPlayers(this.players);
      this.send({ t: 'ready', ready });
    }
  }

  close() {
    this.closed = true;
    if (this.bc) {
      try { this.bcSend({ t: 'bye' }); } catch { /* ignore */ }
      for (const t of this.bcTimers) window.clearInterval(t);
      this.bcTimers = [];
      this.bc.close();
      this.bc = null;
    }
    for (const conn of this.conns.values()) { try { conn.close(); } catch { /* ignore */ } }
    this.conns.clear();
    for (const dc of this.dcConns.values()) { try { dc.close(); } catch { /* ignore */ } }
    this.dcConns.clear();
    for (const pc of this.pcs.values()) { try { pc.close(); } catch { /* ignore */ } }
    this.pcs.clear();
    if (this.bus) {
      // 清掉 retained alive，释放数字码
      try {
        this.bus.publish(MQTT_TOPIC_PREFIX + this.code, '', true);
      } catch { /* ignore */ }
      this.bus.close();
      this.bus = null;
    }
    try { this.peer?.destroy(); } catch { /* ignore */ }
    this.peer = null;
  }
}
