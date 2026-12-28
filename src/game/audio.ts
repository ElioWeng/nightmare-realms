/**
 * 纯 Web Audio API 合成音效引擎 —— 零外部音频文件。
 * 距离分段（女鬼与玩家距离 d）：
 *   d > 15m ：微弱风声底噪 + 走调的尖细童谣哼唱（方位飘移）
 *   8~16m   ：心跳渐强 + 湿喉咙咯咯声 + 指甲刮墙/玻璃尖锐刮擦 + 裙摆拖地
 *   d < 8m  ：尖锐恐怖尖叫（基频 1150→约 2300Hz、小二度不和谐副层、
 *             哭腔颤动、音高抖动突拔；每声前 0.2 秒环境音抽空）
 *             + 心跳急促 + 电流杂音（手电闪烁同步）
 * 另有：拾取、开门、衣柜、雷声、jumpscare、胜利和弦、玩家脚步。
 */
import type { MapId } from './config';

/** 旧宅音效槽位:填入采样URL即替换合成兜底,留空=WebAudio合成 */
export const HOUSE_AUDIO_SLOTS = {
  room_tone: '', knock_real: '', knock_fake: '', footsteps: '',
  whisper: '', heartbeat: '', jumpscare: '',
} as const;
export type HouseAudioSlot = keyof typeof HOUSE_AUDIO_SLOTS;

export class HorrorAudio {
  private theme: MapId = 'castle';
  private get hosp() { return this.theme === 'hospital'; }
  private humGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainLevel = 0;
  // 旧宅分层总线:底噪/环境/警报/UI,全经master受音乐开关控制
  private busRoom: GainNode | null = null;
  private busEnv: GainNode | null = null;
  private busAlarm: GainNode | null = null;
  private busUi: GainNode | null = null;
  private roomToneGain: GainNode | null = null;
  private houseMuted = false;
  private houseCooldown = new Map<string, number>();
  private houseTimer = 6;
  houseCounts: Record<string, number> = {};
  houseState = { stage: 0, sanity: 100, hidden: false, alarm: false, roomTone: 0 };
  // 真3D:听者位置/朝向 + 最近声源参数(验证用)
  listenerPos = { x: 0, y: 0, z: 0 };
  spatialDebug: Record<string, unknown> = {};

  /** 切换地图音效集（古堡风声/铁链 ↔ 医院荧光嗡鸣/瓷砖脚步） */
  setTheme(mapId: MapId) {
    this.theme = mapId;
  }
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private staticGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private heartTimer = 0;
  private stepTimer = 0;
  private thunderTimer = 14;
  private crackleTimer = 0;
  private breathTimer = 0;
  private sobTimer = 6; // 女鬼抽泣/哼唱计时

  // 女鬼近身尖叫（<8m）：常驻合成声部（双振荡器+共振峰+气声），
  // update 里按距离调增益/音调，按「叫几秒→喘一下」周期开关包络
  private screamGain: GainNode | null = null;
  private screamPan: StereoPannerNode | null = null;
  private screamOsc1: OscillatorNode | null = null;
  private screamOsc2: OscillatorNode | null = null;
  private screamOsc3: OscillatorNode | null = null; // 小二度不和谐副层
  private screamFilter: BiquadFilterNode | null = null; // 隔墙/躲柜闷响低通
  private screamFormant: BiquadFilterNode | null = null;
  private screamBreathFilter: BiquadFilterNode | null = null;
  private screamTremolo: OscillatorNode | null = null; // 哭腔颤动 LFO
  private screamTremoloDepth: GainNode | null = null;
  private screamBreathGain: GainNode | null = null;
  private screamPhase: 'off' | 'inhale' | 'scream' | 'gap' = 'off';
  private screamSpike = 0; // 音高突然拔高的瞬时倍率（衰减）
  private duckGain: GainNode | null = null; // 尖叫前环境音抽空
  private scratchTimer = 7; // 指甲刮擦计时
  private scratchCount = 0;
  private humCount = 0;
  private muffleCutoff = 9500;
  private screamPhaseT = 0; // 当前阶段剩余秒数
  private screamPhaseDur = 1;
  private screamLevel = 0; // 当前指令增益（0..1 归一，测试断言用）
  private screamFreqCmd = 0; // 当前指令基频 Hz（测试断言用，AudioParam.value 无头下不更新）
  private screamGainCmd = 0;
  private screamDist = Infinity;
  private croakTimer = 4; // 喉咙咯咯声计时（巡逻/警觉标志音）
  private rageScreamAt = -99; // 合闸/狂暴尖啸冷却（警报每轮调用也只周期触发）
  private rageScreamCount = 0;
  private croakCount = 0;
  private staticLevel = 0; // 当前静电指令增益（测试断言用）

  // ---- 女鬼真实人声采样（CC0 素材，见 public/audio/ghost/LICENSES.md）----
  // 低语/喘息/笑声/尖叫/哭泣五类，懒加载 mp3（iOS Safari 兼容），
  // 距离连续增益+低通+声像+幽灵回声，随机变体/音高，同类冷却+并发上限。
  private voiceBuffers = new Map<string, AudioBuffer>();
  private voiceLoadStarted = false;
  private voiceActive = 0;
  private voiceSources = new Map<AudioBufferSourceNode, string>();
  private voiceCooldown = new Map<string, number>();
  private voiceLastVariant = new Map<string, string>();
  private voiceCounts: Record<string, number> = {};
  private voiceTimer = 5; // 人声事件调度计时
  private lastVoiceParams = { kind: '', dist: -1, gain: 0, cutoff: 0, pan: 0, rate: 1 };
  private echoSend: GainNode | null = null;

  /** 必须在用户点击（开始游戏）时调用，解锁浏览器音频 */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      this.loadVoiceSamples();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;

    // 压缩器防止 jumpscare 爆音
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 8;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.duckGain = ctx.createGain();
    this.duckGain.gain.value = 1;
    this.master.connect(this.duckGain).connect(comp);
    if (this.houseMuted) this.master.gain.value = 0;
    const mkBus = (v: number) => { const g = ctx.createGain(); g.gain.value = v; g.connect(this.master!); return g; };
    this.busRoom = mkBus(0.9); this.busEnv = mkBus(1); this.busAlarm = mkBus(1); this.busUi = mkBus(0.8);
    // 幽灵回声总线：延迟+反馈+低通，人声采样按距离送入（远处回声更重）
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 1;
    const echoDelay = ctx.createDelay(1);
    echoDelay.delayTime.value = 0.27;
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0.38;
    const echoLp = ctx.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.value = 1600;
    const echoOut = ctx.createGain();
    echoOut.gain.value = 0.5;
    this.echoSend.connect(echoDelay).connect(echoLp).connect(echoOut).connect(this.master);
    echoLp.connect(echoFb).connect(echoDelay);

    // 白噪声缓冲（所有噪声类音效共用）
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.02 * white) / 1.02;
      data[i] = white * 0.55 + brown * 2.4;
    }

    // ---- 风声底噪：循环噪声 + 带通扫频 LFO ----
    const wind = this.loopNoise();
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    wind.connect(windFilter).connect(this.windGain).connect(this.master);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(windFilter.frequency);
    lfo.start();
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.045;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 0.022;
    lfo2.connect(lfo2Gain).connect(this.windGain.gain);
    lfo2.start();

    // ---- 雨声（学校室外:循环噪声高通+低通塑形,增益由 engine 按室内外调）----
    const rainSrc = this.loopNoise();
    const rainHp = ctx.createBiquadFilter();
    rainHp.type = 'highpass'; rainHp.frequency.value = 900;
    const rainLp = ctx.createBiquadFilter();
    rainLp.type = 'lowpass'; rainLp.frequency.value = 5200;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(rainHp).connect(rainLp).connect(this.rainGain).connect(this.master);
    // 旧宅室内底噪:低通噪声(管线/雨夜闷响)+50Hz电 hum,无大厅长混响
    const rt = this.loopNoise();
    const rtLp = ctx.createBiquadFilter(); rtLp.type = 'lowpass'; rtLp.frequency.value = 240;
    this.roomToneGain = ctx.createGain(); this.roomToneGain.gain.value = 0;
    rt.connect(rtLp).connect(this.roomToneGain).connect(this.busRoom ?? this.master);

    // ---- 低频氛围 drone ----
    const drone = ctx.createOscillator();
    drone.type = 'sine';
    drone.frequency.value = 48;
    const drone2 = ctx.createOscillator();
    drone2.type = 'triangle';
    drone2.frequency.value = 72.5;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.016;
    drone.connect(this.droneGain);
    drone2.connect(this.droneGain);
    this.droneGain.connect(this.master);
    drone.start();
    drone2.start();

    // ---- 荧光灯电流嗡鸣（医院底噪：100Hz 基频 + 谐波，古堡时增益为 0）----
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humGain.connect(this.master);
    for (const [freq, g] of [[100, 0.5], [200, 0.28], [300, 0.12], [50, 0.35]] as const) {
      const osc = ctx.createOscillator();
      osc.type = freq === 50 ? 'sine' : 'triangle';
      osc.frequency.value = freq;
      const og = ctx.createGain();
      og.gain.value = g;
      osc.connect(og).connect(this.humGain);
      osc.start();
    }

    // ---- 电流杂音（怪物 <8m 时打开）----
    const stat = this.loopNoise();
    const statFilter = ctx.createBiquadFilter();
    statFilter.type = 'highpass';
    statFilter.frequency.value = 3200;
    this.staticGain = ctx.createGain();
    this.staticGain.gain.value = 0;
    stat.connect(statFilter).connect(this.staticGain).connect(this.master);

    // ---- 女鬼尖叫声部（常驻，增益默认 0，<8m 时由 update 打开）----
    // 女声感：锯齿基频 + 方波高八度微失谐，经共振峰带通塑形，叠气声噪声；
    // 颤音 LFO 调制频率。峰值增益在 update 里限幅，另有压缩器兜底不伤耳。
    this.screamGain = ctx.createGain();
    this.screamGain.gain.value = 0;
    this.screamPan = ctx.createStereoPanner();
    // 闷响低通：同房间 cutoff 9500Hz 刺耳直达，隔墙 ~1300Hz、躲柜 ~750Hz 闷响
    this.screamFilter = ctx.createBiquadFilter();
    this.screamFilter.type = 'lowpass';
    this.screamFilter.frequency.value = 9500;
    this.screamFilter.Q.value = 0.7;
    this.screamGain.connect(this.screamFilter).connect(this.screamPan).connect(this.master);
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.value = 1800;
    formant.Q.value = 0.9;
    this.screamFormant = formant;
    // 哭腔颤动：振幅 8–15Hz 快速颤动，像抽泣式尖叫（深度随距离加深）
    const tremGain = ctx.createGain();
    tremGain.gain.value = 0.84;
    tremGain.connect(this.screamGain);
    this.screamTremolo = ctx.createOscillator();
    this.screamTremolo.type = 'sine';
    this.screamTremolo.frequency.value = 11;
    this.screamTremoloDepth = ctx.createGain();
    this.screamTremoloDepth.gain.value = 0.16;
    this.screamTremolo.connect(this.screamTremoloDepth).connect(tremGain.gain);
    this.screamTremolo.start();
    const formantGain = ctx.createGain();
    formantGain.gain.value = 0.85;
    formant.connect(formantGain).connect(tremGain);
    const direct = ctx.createGain();
    direct.gain.value = 0.3; // 直达声保留基频厚度
    direct.connect(tremGain);
    this.screamOsc1 = ctx.createOscillator();
    this.screamOsc1.type = 'sawtooth';
    this.screamOsc1.frequency.value = 1100;
    this.screamOsc2 = ctx.createOscillator();
    this.screamOsc2.type = 'square';
    this.screamOsc2.frequency.value = 2210;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.35;
    // 小二度不和谐副层：与主音差半音，拍频刺耳、听着「不对劲」
    this.screamOsc3 = ctx.createOscillator();
    this.screamOsc3.type = 'sawtooth';
    this.screamOsc3.frequency.value = 1165;
    const osc3Gain = ctx.createGain();
    osc3Gain.gain.value = 0.24;
    this.screamOsc1.connect(formant);
    this.screamOsc1.connect(direct);
    this.screamOsc2.connect(osc2Gain).connect(formant);
    this.screamOsc3.connect(osc3Gain).connect(formant);
    // 颤音：5.5Hz LFO ±3.5% 频率
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.5;
    const vibGain = ctx.createGain();
    vibGain.gain.value = 40;
    vib.connect(vibGain);
    vibGain.connect(this.screamOsc1.frequency);
    const vibGain2 = ctx.createGain();
    vibGain2.gain.value = 80;
    vib.connect(vibGain2);
    vibGain2.connect(this.screamOsc2.frequency);
    const vibGain3 = ctx.createGain();
    vibGain3.gain.value = 44;
    vib.connect(vibGain3);
    vibGain3.connect(this.screamOsc3.frequency);
    // 气声：带通噪声随尖叫包络走
    const breath = this.loopNoise();
    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = 'bandpass';
    breathFilter.frequency.value = 2800;
    breathFilter.Q.value = 1.1;
    this.screamBreathFilter = breathFilter;
    this.screamBreathGain = ctx.createGain();
    this.screamBreathGain.gain.value = 0;
    breath.connect(breathFilter).connect(this.screamBreathGain).connect(this.screamFilter);
    this.screamOsc1.start();
    this.screamOsc2.start();
    this.screamOsc3.start();
    vib.start();
    this.loadVoiceSamples();
  }

  /** 懒加载女鬼人声采样（mp3，iOS Safari 可解码）；失败静默回落纯合成 */
  private loadVoiceSamples() {
    if (this.voiceLoadStarted || !this.ctx) return;
    this.voiceLoadStarted = true;
    const names = ['whisper1', 'whisper2', 'whisper3', 'breath1', 'breath2',
      'laugh1', 'laugh2', 'scream1', 'scream2', 'scream3', 'cry1'];
    for (const name of names) {
      fetch(`audio/ghost/${name}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((buf) => this.ctx!.decodeAudioData(buf))
        .then((decoded) => { this.voiceBuffers.set(name, decoded); })
        .catch(() => { /* 素材缺失时合成声兜底 */ });
    }
  }

  /**
   * 距离→人声参数（连续曲线，非固定循环）：
   * 增益 25m≈0.012 → 15m≈0.035 → 8m≈0.09 → 3m≈0.2 → 贴脸封顶；
   * 低通截止 25m≈700Hz（闷远）→ 8m≈2200 → 3m≈5200 → 贴脸全开；
   * 隔墙/躲柜再压低。kind 决定基础强度（尖叫最强、低语最弱）。
   */
  voiceParams(kind: string, dist: number, occluded = false, hidden = false) {
    const d = Math.max(0.4, dist);
    const base = kind === 'scream' ? 1 : kind === 'laugh' ? 0.62
      : kind === 'cry' ? 0.55 : kind === 'breath' ? 0.5 : 0.45;
    let gain = base * 0.34 / (1 + Math.pow(d / 4.2, 1.55));
    gain = Math.min(kind === 'scream' ? 0.3 : 0.2, gain);
    let cutoff = 650 + 9000 * Math.exp(-d / 5.2);
    if (occluded) cutoff = Math.min(cutoff, 1250);
    if (hidden) cutoff = Math.min(cutoff, 720);
    const echo = Math.min(0.55, 0.08 + d / 45); // 越远回声占比越高
    return { gain, cutoff, echo };
  }

  /**
   * 播放一记女鬼人声采样。随机变体（不与上一记同款）+ 随机音高，
   * 同类冷却 + 并发上限 3 防叠加失控。素材未加载完返回 false（合成兜底）。
   */
  playVoice(kind: 'whisper' | 'breath' | 'laugh' | 'scream' | 'cry',
    dist: number, pan: number, occluded = false, hidden = false, force = false): boolean {
    if (!this.ctx || !this.master) return false;
    const variants = [...this.voiceBuffers.keys()].filter((k) => k.startsWith(kind));
    if (!variants.length) return false;
    const now = this.ctx.currentTime;
    if (!force) {
      if ((this.voiceCooldown.get(kind) ?? 0) > now) return false;
      if (this.voiceActive >= 3) {
        // 高优先级人声（喘息/笑/尖叫）抢占最旧的低语/哭泣，不被远处声占满
        const victim = [...this.voiceSources.entries()]
          .find(([, k]) => k === 'whisper' || k === 'cry');
        if (!victim || kind === 'whisper' || kind === 'cry') return false;
        try { victim[0].stop(); } catch { /* 已停 */ }
        this.voiceSources.delete(victim[0]);
        this.voiceActive--;
      }
    }
    let name = variants[Math.floor(Math.random() * variants.length)];
    if (variants.length > 1 && name === this.voiceLastVariant.get(kind)) {
      name = variants[(variants.indexOf(name) + 1) % variants.length];
    }
    this.voiceLastVariant.set(kind, name);
    this.voiceCooldown.set(kind, now + (kind === 'scream' ? 2.6 : 3.2));
    const { gain, cutoff, echo } = this.voiceParams(kind, dist, occluded, hidden);
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.voiceBuffers.get(name)!;
    const rate = kind === 'scream' ? 0.92 + Math.random() * 0.16 : 0.94 + Math.random() * 0.12;
    src.playbackRate.value = rate;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.09);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan * 1.25));
    src.connect(lp).connect(g).connect(p).connect(this.master);
    if (this.echoSend) {
      const send = ctx.createGain();
      send.gain.value = echo;
      g.connect(send).connect(this.echoSend);
    }
    this.voiceActive++;
    this.voiceSources.set(src, kind);
    this.voiceCounts[kind] = (this.voiceCounts[kind] ?? 0) + 1;
    this.lastVoiceParams = { kind, dist, gain, cutoff, pan: p.pan.value, rate };
    src.onended = () => { this.voiceActive--; this.voiceSources.delete(src); };
    src.start();
    return true;
  }

  /** 人声状态快照（测试断言：加载数/触发计数/最近参数/并发） */
  getVoiceState() {
    return {
      loaded: this.voiceBuffers.size,
      active: this.voiceActive,
      counts: { ...this.voiceCounts },
      last: { ...this.lastVoiceParams },
    };
  }

  private stopAllVoices() {
    for (const src of this.voiceSources.keys()) { try { src.stop(); } catch { /* 已停 */ } }
    this.voiceSources.clear();
    this.voiceActive = 0;
  }

  private loopNoise(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.start();
    return src;
  }

  private noiseBurst(dur: number, filterType: BiquadFilterType, freq: number, gain: number, pan = 0, q = 0.8, delay = 0) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); p.disconnect(); };
    src.start(t, Math.random() * 1.2);
    src.stop(t + dur + 0.05);
  }

  private tone(freqA: number, freqB: number, dur: number, gain: number, type: OscillatorType = 'sine', pan = 0, delay = 0) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    const t = ctx.currentTime + delay;
    osc.frequency.setValueAtTime(freqA, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    osc.connect(g).connect(p).connect(this.master);
    osc.onended = () => { osc.disconnect(); g.disconnect(); p.disconnect(); };
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /**
   * 每帧更新距离音效。
   * @param dist 怪物距离（米）
   * @param pan  怪物相对方位声像 -1(左) .. 1(右)
   * @param chasing 是否追击中
   * @param monsterMoving 怪物是否在移动（脚步声）
   * @param dt 帧间隔秒
   * @param pressure 0..1 黑暗/躲藏压迫感（呼吸声周期与音量）
   * @param intensity 0..3 已拿钥匙数（心跳/drone 随难度略密）
   */
  update(dist: number, pan: number, chasing: boolean, monsterMoving: boolean, dt: number, pressure = 0, intensity = 0, stare = 0, occluded = false, hidden = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    // 风声：远时明显，怪物贴近时被心跳盖过而压低（医院=金属门缝风声，更弱）
    if (this.windGain) {
      const target = this.hosp
        ? (dist > 15 ? 0.02 : dist > 8 ? 0.015 : 0.009)
        : (dist > 15 ? 0.055 : dist > 8 ? 0.04 : 0.022);
      this.windGain.gain.setTargetAtTime(target, t, 0.6);
    }
    // 荧光嗡鸣：医院常开，怪物 <8m 时电压不稳嗡鸣加重带抖动
    if (this.humGain) {
      const hum = !this.hosp ? 0
        : dist < 8 ? 0.02 + (1 - dist / 8) * 0.028 * (0.7 + Math.random() * 0.6)
        : 0.013;
      this.humGain.gain.setTargetAtTime(hum, t, 0.08);
    }
    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime((chasing ? 0.045 : 0.016) + intensity * 0.004, t, 0.8);
    }
    // 电流静电：随女鬼距离变强（寂静岭收音机式），直视她时再叠加（零式）
    if (this.staticGain) {
      const base = (dist < 15 ? Math.pow(1 - dist / 15, 1.6) * (this.hosp ? 0.085 : 0.045) : 0)
        + stare * 0.05;
      this.crackleTimer -= dt;
      let g = base * (0.4 + Math.random() * 0.6);
      if (base > 0 && this.crackleTimer <= 0) {
        this.crackleTimer = 0.05 + Math.random() * 0.22;
        g = base * (1.4 + Math.random() * 1.6);
        this.noiseBurst(0.03, 'highpass', 5000, base * 0.7, pan * 0.4);
      }
      this.staticLevel = g;
      this.staticGain.gain.setTargetAtTime(g, t, 0.03);
    }

    // 心跳：15m 内开始，越近越快越响；追击时最急
    if (dist < 15) {
      const closeness = 1 - dist / 15; // 0..1
      const bpm = (chasing ? 138 : 52 + closeness * 72) + intensity * 4 + stare * 34; // 直视她心跳加速
      const interval = 60 / bpm;
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        this.heartTimer = interval;
        const vol = 0.12 + closeness * closeness * 0.85;
        this.tone(64, 38, 0.16, vol, 'sine'); // lub
        this.tone(52, 34, 0.13, vol * 0.65, 'sine', 0, interval * 0.28); // dub
      }
    } else {
      this.heartTimer = 0;
    }

    // 女鬼移动声：裙摆拖地沙沙 + 抽泣/低语（无脚步、无铁链）；
    // 医院瓷砖回声拖行，古堡木地板闷拖
    if (dist < 15 && monsterMoving) {
      const closeness = 1 - dist / 15;
      const interval = chasing ? 0.5 : 0.85;
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.stepTimer = interval * (0.9 + Math.random() * 0.2);
        const vol = 0.03 + closeness * closeness * 0.42;
        // 裙摆拖地：带通噪声摩擦，医院带瓷砖回声
        this.noiseBurst(0.42, 'bandpass', this.hosp ? 1100 : 750, vol * 0.75, pan, 1.4);
        this.noiseBurst(0.3, 'lowpass', 260, vol * 0.5, pan);
        if (this.hosp) {
          setTimeout(() => this.noiseBurst(0.3, 'bandpass', 900, vol * 0.3, pan, 1.8), 190);
          setTimeout(() => this.noiseBurst(0.24, 'bandpass', 700, vol * 0.16, pan, 1.8), 380);
        }
      }
    } else {
      this.stepTimer = Math.min(this.stepTimer, 0.1);
    }

    // 女鬼真实人声调度（采样优先，合成兜底）：按实际距离分层、随机触发防机械重复
    this.voiceTimer -= dt;
    if (this.voiceTimer <= 0) {
      if (dist > 15) {
        this.voiceTimer = 8 + Math.random() * 9;
        if (Math.random() < 0.75 && !this.playVoice('whisper', dist, pan, occluded, hidden)) {
          this.ghostHum(pan, 0.02);
        }
      } else if (dist > 8) {
        this.voiceTimer = 4.5 + Math.random() * 4.5;
        const kind = Math.random() < 0.55 ? 'whisper' : 'cry';
        if (!this.playVoice(kind, dist, pan, occluded, hidden)) {
          this.ghostSob(pan, 0.035 + (1 - dist / 15) * 0.09, false);
        }
      } else if (dist > 3) {
        this.voiceTimer = chasing ? 2.2 + Math.random() * 1.8 : 3.2 + Math.random() * 2.6;
        const kind = Math.random() < (chasing ? 0.45 : 0.3) ? 'laugh' : 'breath';
        if (!this.playVoice(kind, dist, pan, occluded, hidden)) {
          // 采样未加载完/失败时合成气声兜底，不留空层
          this.noiseBurst(0.7, 'bandpass', hidden ? 700 : 1500, 0.05, pan, 1.4);
          this.voiceTimer = 1.2;
        }
      } else {
        // 贴身：尖叫间隙耳边急促喘息/诡异笑声（尖叫段不叠）
        this.voiceTimer = 1.8 + Math.random() * 1.6;
        if (this.screamPhase === 'gap' || this.screamPhase === 'off') {
          if (!this.playVoice(Math.random() < 0.5 ? 'breath' : 'laugh', dist, pan, occluded, hidden)) {
            this.noiseBurst(0.55, 'bandpass', hidden ? 650 : 1900, 0.075, pan, 1.6); // 贴脸呼吸兜底
            this.noiseBurst(0.4, 'bandpass', hidden ? 600 : 1600, 0.055, pan, 1.6, 0.32);
          }
        }
      }
    }

    // 女鬼抽泣/哼唱（合成层，与人声采样叠加成层次；远处偶发微弱哼唱）
    this.sobTimer -= dt;
    if (this.sobTimer <= 0) {
      if (dist > 15) {
        this.sobTimer = 9 + Math.random() * 14;
        if (Math.random() < 0.7) this.ghostHum(pan, 0.02); // 远处走调童谣哼唱
      } else if (dist > 8) {
        this.sobTimer = 2.6 + Math.random() * 2.6;
        this.ghostSob(pan, 0.035 + (1 - dist / 15) * 0.09, false);
      } else {
        this.sobTimer = 2.2; // 尖叫期间不叠抽泣，喘息间隙的抽泣由尖叫包络触发
      }
    }

    // 喉咙咯咯气泡死腔声（咒怨式标志音）：8–15m 巡逻/警觉时偶发，
    // 与尖叫分层——远处咯咯、靠近尖叫；尖叫喘息间隙也可能漏一声
    this.croakTimer -= dt;
    if (this.croakTimer <= 0) {
      if (dist > 8 && dist < 16) {
        this.croakTimer = 3 + Math.random() * 4;
        this.ghostCroak(pan, 0.04 + (1 - dist / 16) * 0.09);
      } else if (dist <= 8 && this.screamPhase === 'gap') {
        this.croakTimer = 2.5 + Math.random() * 3;
        this.ghostCroak(pan, 0.07 + (1 - dist / 8) * 0.08);
      } else {
        this.croakTimer = 2;
      }
    }

    // 指甲刮擦：8–16m 偶发刮墙/刮玻璃的尖锐声；躲柜且她贴柜时刮柜门
    this.scratchTimer -= dt;
    if (this.scratchTimer <= 0) {
      if (hidden && dist < 4) {
        this.scratchTimer = 2.2 + Math.random() * 2.4;
        this.ghostScratch(pan, 0.1 + (1 - dist / 4) * 0.1, true);
      } else if (dist > 8 && dist < 16) {
        this.scratchTimer = 5 + Math.random() * 6;
        this.ghostScratch(pan, 0.035 + (1 - dist / 16) * 0.07, false);
      } else {
        this.scratchTimer = 2;
      }
    }

    // 女鬼尖叫：进入 8m 内开始，越近音量越大、音调越尖；
    // 叫 2.4–3.6 秒 → 喘 0.6–1.1 秒（间隙一声抽泣）→ 再叫；
    // 拉开到 8m 外渐弱停下，回到抽泣。追击时更响更尖、喘息更短。
    this.screamDist = dist;
    if (this.screamGain && this.screamPan && this.screamOsc1 && this.screamOsc2) {
      const SCREAM_RANGE = 8;
      if (dist >= SCREAM_RANGE) {
        if (this.screamPhase !== 'off') {
          this.screamPhase = 'off';
          this.screamLevel = 0;
          this.screamGain.gain.setTargetAtTime(0, t, 0.25);
          this.screamBreathGain?.gain.setTargetAtTime(0, t, 0.25);
        }
      } else {
        const closeness = 1 - dist / SCREAM_RANGE; // 0(8m)..1(贴脸)
        if (this.screamPhase === 'off') {
          // 尖叫前一瞬突然安静：环境音抽空 0.2 秒再爆发
          this.screamPhase = 'inhale';
          this.screamPhaseDur = this.screamPhaseT = 0.2;
          this.duckGain?.gain.setTargetAtTime(0.18, t, 0.03);
        }
        this.screamPhaseT -= dt;
        if (this.screamPhaseT <= 0) {
          if (this.screamPhase === 'inhale') {
            this.screamPhase = 'scream';
            this.screamPhaseDur = this.screamPhaseT =
              (chasing ? 2.8 : 2.4) + Math.random() * 1.2;
            this.screamSpike = 0.16; // 开口瞬间音高突拔
            this.duckGain?.gain.setTargetAtTime(1, t, 0.04);
            // 真实尖叫采样叠在合成尖叫上（随机变体，距离增益/低通连续变化）
            this.playVoice('scream', dist, pan, occluded, hidden);
          } else if (this.screamPhase === 'scream') {
            this.screamPhase = 'gap';
            this.screamPhaseDur = this.screamPhaseT =
              (chasing ? 0.45 : 0.65) + Math.random() * 0.45;
            // 喘息间隙一声压抑抽泣
            this.ghostSob(pan, 0.05 + closeness * 0.08, true);
          } else {
            this.screamPhase = 'inhale';
            this.screamPhaseDur = this.screamPhaseT = 0.18;
            this.duckGain?.gain.setTargetAtTime(0.18, t, 0.03);
          }
        }
        // 包络：尖叫段内音量先冲高再略回落，喘息段归零
        const prog = 1 - Math.max(0, this.screamPhaseT) / this.screamPhaseDur;
        const env = this.screamPhase === 'scream'
          ? Math.min(1, prog * 6) * (1 - 0.25 * Math.max(0, prog - 0.7) / 0.3)
          : 0;
        // 峰值限幅：贴脸+追击也封顶 0.24（压缩器再兜底），不伤耳
        const peak = Math.min(0.24,
          (0.045 + Math.pow(closeness, 1.25) * 0.17) * (chasing ? 1.18 : 1)
          * (hidden ? 0.5 : occluded ? 0.72 : 1)); // 躲柜/隔墙不只闷响，音量也衰减
        const target = peak * env;
        this.screamLevel = target / 0.24; // 归一 0..1
        this.screamGain.gain.setTargetAtTime(target, t, env > 0 ? 0.07 : 0.14);
        this.screamBreathGain?.gain.setTargetAtTime(target * 0.42, t, 0.1);
        // 方位夸张：身后/侧面声像拉满，方向感明确
        const panX = Math.sign(pan) * Math.min(1, Math.abs(pan) * 1.3);
        this.screamPan.pan.setTargetAtTime(panX, t, 0.08);
        // 闷响滤波：躲柜 750Hz / 隔墙 1300Hz / 同房间 9500Hz 刺耳直达
        this.muffleCutoff = hidden ? 750 : occluded ? 1300 : 9500;
        this.screamFilter?.frequency.setTargetAtTime(this.muffleCutoff, t, 0.09);
        // 哭腔颤动越近越快越深；共振峰与气声带通随距离上扫，嘶哑边缘更刺
        this.screamTremolo?.frequency.setTargetAtTime(8 + closeness * 7, t, 0.2);
        this.screamTremoloDepth?.gain.setTargetAtTime(0.1 + closeness * 0.12, t, 0.2);
        this.screamFormant?.frequency.setTargetAtTime(1400 + closeness * 1100, t, 0.15);
        this.screamBreathFilter?.frequency.setTargetAtTime(
          2600 + closeness * 2000 + Math.random() * 500, t, 0.12);
        // 音调：8m 约 1150Hz 起，越近越尖，贴脸约 2300Hz 尖啸区；
        // 一句内上冲、随机抖动 ±2.5%、偶发突然拔高再衰减
        const base = 1150 + Math.pow(closeness, 1.15) * 1050 + (chasing ? 120 : 0);
        const glide = this.screamPhase === 'scream'
          ? 0.9 + 0.26 * Math.sin(Math.min(1, prog) * Math.PI * 0.72)
          : 0.92;
        if (this.screamPhase === 'scream' && Math.random() < dt * 0.55) {
          this.screamSpike = 0.1 + Math.random() * 0.14; // 突然拔高
        }
        this.screamSpike *= Math.exp(-dt * 5);
        const jitter = 1 + (Math.random() - 0.5) * 0.05;
        const f = base * glide * jitter * (1 + this.screamSpike);
        this.screamFreqCmd = f;
        this.screamGainCmd = target;
        this.screamOsc1.frequency.setTargetAtTime(f, t, 0.05);
        this.screamOsc2.frequency.setTargetAtTime(f * 2.01, t, 0.05);
        this.screamOsc3?.frequency.setTargetAtTime(f * 1.059, t, 0.05); // 小二度副层
      }
    }

    // 呼吸声：压迫感越高越急促粗重（躲藏/黑暗，Amnesia 式）
    if (pressure > 0.15) {
      const period = 3.6 - pressure * 1.9; // 3.6s → 1.7s
      this.breathTimer -= dt;
      if (this.breathTimer <= 0) {
        this.breathTimer = period;
        this.breath(pressure, period);
      }
    } else {
      this.breathTimer = Math.min(this.breathTimer, 0.4);
    }

    // 远处雷声（医院=远处金属门哐当 + 管道闷响，无雷声）
    this.thunderTimer -= dt;
    if (this.thunderTimer <= 0) {
      this.thunderTimer = this.hosp ? 14 + Math.random() * 20 : 18 + Math.random() * 26;
      if (this.hosp) {
        const pan2 = (Math.random() - 0.5) * 1.4;
        this.noiseBurst(0.5, 'bandpass', 480, 0.09, pan2, 3);
        this.tone(190, 120, 0.7, 0.05, 'triangle', pan2);
        setTimeout(() => this.noiseBurst(0.3, 'lowpass', 200, 0.1, pan2), 420);
        if (Math.random() < 0.6) this.drip(pan2); // 远处滴水更频繁
      } // 古堡雷声改由闪电事件触发（先闪后雷），此处不再随机
    }
  }


  /** 音乐开关:游戏音效总线静音(与右上开关同步) */
  setMuted(muted: boolean) {
    this.houseMuted = muted;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.12);
  }
  get mutedState() { return this.houseMuted; }
  private houseReady(key: string, cooldown: number): boolean {
    const now = this.ctx?.currentTime ?? 0;
    if ((this.houseCooldown.get(key) ?? -99) + cooldown > now) return false;
    this.houseCooldown.set(key, now);
    this.houseCounts[key] = (this.houseCounts[key] ?? 0) + 1;
    return true;
  }
  /** 听者跟随镜头:位置+朝向(yaw/pitch),HRTF据此算左右/前后/上下 */
  setListener(pos: { x: number; y: number; z: number }, yaw: number, pitch: number) {
    this.listenerPos = { x: pos.x, y: pos.y + 1.62, z: pos.z };
    if (!this.ctx) return;
    const L = this.ctx.listener, t = this.ctx.currentTime;
    const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
    if (L.positionX) {
      L.positionX.setTargetAtTime(this.listenerPos.x, t, 0.03);
      L.positionY.setTargetAtTime(this.listenerPos.y, t, 0.03);
      L.positionZ.setTargetAtTime(this.listenerPos.z, t, 0.03);
      L.forwardX.setTargetAtTime(fx, t, 0.03);
      L.forwardY.setTargetAtTime(fy, t, 0.03);
      L.forwardZ.setTargetAtTime(fz, t, 0.03);
      L.upX.setTargetAtTime(0, t, 0.03); L.upY.setTargetAtTime(1, t, 0.03); L.upZ.setTargetAtTime(0, t, 0.03);
    } else if ((L as unknown as { setPosition?: unknown }).setPosition) {
      (L as unknown as { setPosition: (x: number, y: number, z: number) => void })
        .setPosition(this.listenerPos.x, this.listenerPos.y, this.listenerPos.z);
      (L as unknown as { setOrientation: (...a: number[]) => void }).setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }
  /** 真3D:PannerNode HRTF + inverse距离衰减 + 隔墙/躲藏低通闷化 */
  private houseSpatial(pan: number, dist: number, bus: GainNode | null,
    pos?: { x: number; y: number; z: number }, occluded = false): GainNode | null {
    if (!this.ctx || !this.master) return null;
    const src = pos ?? {
      x: this.listenerPos.x + pan * Math.max(1, dist),
      y: this.listenerPos.y, z: this.listenerPos.z - Math.max(1, dist) * 0.6,
    };
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.value = this.houseState.hidden ? 520 : occluded ? 620 : Math.max(900, 11000 - dist * 700);
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = 1.1; p.maxDistance = 60; p.rolloffFactor = 1.35;
    p.coneInnerAngle = 360; p.coneOuterAngle = 360;
    if (p.positionX) {
      p.positionX.value = src.x; p.positionY.value = src.y; p.positionZ.value = src.z;
    } else p.setPosition(src.x, src.y, src.z);
    lp.connect(p).connect(bus ?? this.master);
    this.spatialDebug = {
      panningModel: p.panningModel, distanceModel: p.distanceModel,
      refDistance: p.refDistance, rolloffFactor: p.rolloffFactor, maxDistance: p.maxDistance,
      source: { ...src }, listener: { ...this.listenerPos },
      dist: Math.hypot(src.x - this.listenerPos.x, src.y - this.listenerPos.y, src.z - this.listenerPos.z),
      occluded, lowpassHz: lp.frequency.value,
    };
    return lp;
  }
  private houseNoise(dur: number, type: BiquadFilterType, freq: number, gain: number,
    pan: number, dist: number, bus: GainNode | null, delay = 0, q = 0.9,
    pos?: { x: number; y: number; z: number }, occluded = false) {
    if (!this.ctx || !this.noiseBuf) return;
    const out = this.houseSpatial(pan, dist, bus, pos, occluded); if (!out) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.2); src.stop(t + dur + 0.05);
  }
  private houseTone(f0: number, f1: number, dur: number, gain: number,
    pan: number, dist: number, bus: GainNode | null, delay = 0,
    pos?: { x: number; y: number; z: number }, occluded = false) {
    if (!this.ctx) return;
    const out = this.houseSpatial(pan, dist, bus, pos, occluded); if (!out) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  /** 敲门:真=实木重击,假=空心偏高;冷却防轰炸 */
  houseKnock(real: boolean, pan = 0, dist = 6, pos?: { x: number; y: number; z: number }, occluded = false) {
    if (!this.houseReady(real ? 'knock_real' : 'knock_fake', 6)) return;
    for (let i = 0; i < 3; i++) {
      this.houseTone(real ? 118 : 168, real ? 62 : 96, 0.22, real ? 0.5 : 0.34, pan, dist, this.busEnv, i * 0.42, pos, occluded);
      this.houseNoise(0.09, 'lowpass', real ? 520 : 900, 0.22, pan, dist, this.busEnv, i * 0.42, 0.9, pos, occluded);
    }
  }
  houseFootsteps(pan = 0, dist = 8, real = false, pos?: { x: number; y: number; z: number }, occluded = false) {
    if (!this.houseReady('footsteps', 5)) return;
    const n = real ? 5 : 4;
    for (let i = 0; i < n; i++) {
      const k = pos ? i / n * 0.45 : 0; // 脚步声源沿走廊真实靠近
      const sp = pos ? { x: pos.x + (this.listenerPos.x - pos.x) * k, y: pos.y, z: pos.z + (this.listenerPos.z - pos.z) * k } : undefined;
      this.houseNoise(0.11, 'lowpass', 420, 0.2, pan * (1 - i / n * 0.4), Math.max(1.5, dist - i * 0.7), this.busEnv, i * 0.48, 0.9, sp, occluded);
      this.houseNoise(0.06, 'bandpass', 1500, 0.05, pan, dist, this.busEnv, i * 0.48 + 0.03, 2, sp, occluded);
    }
  }
  houseWhisper(pan = 0, dist = 5, pos?: { x: number; y: number; z: number }) {
    if (!this.houseReady('whisper', 7)) return;
    // 旧宅低语走合成+HRTF贴耳定位,不走立体声采样(方向糊)
    {
      for (let i = 0; i < 3; i++)
        this.houseNoise(0.5, 'bandpass', 1400 + Math.random() * 900, 0.06, pan, dist, this.busEnv, i * 0.38, 3.5, pos);
    }
  }
  houseCreak(pan = 0, dist = 7, pos?: { x: number; y: number; z: number }) { // 木质微响/管线
    if (!this.houseReady('creak', 4)) return;
    this.houseTone(180 + Math.random() * 160, 90, 0.5, 0.05, pan, dist, this.busEnv, 0, pos, true);
    this.houseNoise(0.35, 'bandpass', 700, 0.035, pan, dist, this.busEnv, 0.05, 4, pos, true);
  }
  /** 突袭/撤离重击警报 */
  houseAlarmHit() {
    if (!this.houseReady('jumpscare', 3)) return;
    this.houseTone(72, 34, 0.9, 0.65, 0, 1, this.busAlarm);
    this.houseNoise(0.7, 'lowpass', 900, 0.4, 0, 1, this.busAlarm);
    this.houseTone(1240, 620, 0.5, 0.12, 0, 2, this.busAlarm, 0.02);
  }
  houseDrip(pos?: { x: number; y: number; z: number }) { // 水滴:高频正弦下滑+回声
    if (!this.houseReady('drip', 5)) return;
    this.houseTone(1450, 620, 0.16, 0.07, 0, 4, this.busEnv, 0, pos, true);
    this.houseTone(1450, 620, 0.14, 0.03, 0, 4, this.busEnv, 0.34, pos, true);
  }
  houseCandleCrackle() { // 蜡烛噼啪:耳边极近短噪声
    if (!this.houseReady('crackle', 2.5)) return;
    const ear = { x: this.listenerPos.x + 0.24, y: this.listenerPos.y - 0.24, z: this.listenerPos.z - 0.3 };
    for (let i = 0; i < 3; i++)
      this.houseNoise(0.03, 'highpass', 2600, 0.035, 0.6, 0.4, this.busEnv, i * 0.13 + Math.random() * 0.05, 0.9, ear);
  }
  houseReverseWhisper(pos?: { x: number; y: number; z: number }) { // 反向耳语:带通上扫+倒放感包络
    if (!this.houseReady('revwhisper', 11)) return;
    for (let i = 0; i < 4; i++)
      this.houseNoise(0.42, 'bandpass', 700 + i * 520, 0.05, 0, 1.2, this.busEnv, i * 0.3, 4.5, pos);
  }
  houseUi() { this.houseTone(880, 880, 0.08, 0.06, 0, 0.5, this.busUi); }
  /** 旧宅每帧:底噪/雨夜/阶段递增骚扰/低理智幻觉,冷却防轰炸;躲藏高频衰减 */
  houseUpdate(stage: number, sanity: number, hidden: boolean, alarm: boolean, dt: number, ghostDist = 99, ghostPan = 0,
    ctx3d?: { player: { x: number; y: number; z: number }; yaw: number;
      ghost: { x: number; y: number; z: number }; ghostOccluded: boolean }) {
    this.houseState = { stage, sanity, hidden, alarm, roomTone: this.houseState.roomTone };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rt = this.theme === 'house' ? (hidden ? 0.012 : 0.02 + stage * 0.0025) : 0;
    this.houseState.roomTone = rt;
    this.roomToneGain?.gain.setTargetAtTime(rt, t, 0.8);
    if (this.theme !== 'house') return;
    this.setRain(hidden ? 0.35 : 0.55); // 雨夜窗外闷响
    this.houseTimer -= dt;
    if (this.houseTimer > 0) return;
    const lowSan = sanity < 45;
    const base = Math.max(5, 17 - stage * 2.2 - (lowSan ? 4 : 0));
    this.houseTimer = base + Math.random() * 8;
    const roll = Math.random();
    const pan = (Math.random() - 0.5) * 1.6;
    const py = ctx3d?.player.y ?? 4;
    // 真实声源点:玄关大门/2F走廊/书房墙/耳边左右
    const doorPos = { x: 0, y: 5.1, z: -6.4 };
    const corridor = { x: (Math.random() - 0.5) * 10, y: py + 0.1, z: py > 6 ? -0.85 : 2.4 };
    const ear = ctx3d ? {
      x: ctx3d.player.x + Math.cos(ctx3d.yaw) * 0.35 * (Math.random() < 0.5 ? -1 : 1),
      y: py + 1.62,
      z: ctx3d.player.z - Math.sin(ctx3d.yaw) * 0.35 * (Math.random() < 0.5 ? -1 : 1),
    } : undefined;
    if (alarm && roll < 0.3)
      this.houseFootsteps(ghostPan, Math.max(3, ghostDist), true, ctx3d?.ghost, ctx3d?.ghostOccluded);
    else if (roll < 0.2) this.houseCreak(pan, 5 + Math.random() * 6, { x: -7.6, y: py + 1.4, z: 3 });
    else if (roll < 0.28) this.houseDrip({ x: 6.9, y: py + 0.6, z: 5.6 });
    else if (roll < 0.48) this.houseFootsteps(pan, 7 + Math.random() * 5, false, corridor, true);
    else if (roll < 0.66) this.houseWhisper(pan, 0.4, ear); // 贴耳低语左右分明
    else if (roll < 0.82) this.houseKnock(false, pan, 6 + Math.random() * 4, doorPos, true);
    else if (roll < 0.92) this.houseReverseWhisper(ear);
    else this.houseCreak(-pan, 8, { x: 6.9, y: 1.2, z: 0.9 });
    this.houseCandleCrackle();
  }
  getHouseAudioState() {
    return { ...this.houseState, muted: this.houseMuted, counts: { ...this.houseCounts },
      slots: { ...HOUSE_AUDIO_SLOTS }, rain: this.rainLevel, spatial: this.spatialDebug, listener: this.listenerPos };
  }

  /** 闪电后雷声：低频轰隆 + 初裂，躲柜/暂停闷响 */
  /** 雨声强弱 0..1（学校室外 1/室内闷 0.28/低画质 0） */
  setRain(level: number) {
    this.rainLevel = level;
    if (this.ctx && this.rainGain) {
      this.rainGain.gain.setTargetAtTime(level * 0.055, this.ctx.currentTime, 0.6);
    }
  }
  getRainLevel() { return this.rainLevel; }

  thunder(muffled = false) {
    if (!this.ctx) return;
    const pan = (Math.random() - 0.5) * 1.1;
    const vol = muffled ? 0.45 : 1;
    this.noiseBurst(0.35, 'bandpass', muffled ? 300 : 900, 0.05 * vol, pan, 1.2); // 初裂
    this.noiseBurst(3.0, 'lowpass', muffled ? 70 : 115, 0.2 * vol, pan); // 轰隆
    this.tone(40, 25, 2.6, 0.12 * vol, 'sine', pan);
    setTimeout(() => this.noiseBurst(1.6, 'lowpass', muffled ? 60 : 90, 0.1 * vol, -pan * 0.6), 700);
  }

  /** 玩家自己的脚步（古堡木地板 / 医院瓷砖鞋底） */
  playerStep(sprinting: boolean, volScale = 1) {
    if (this.hosp) {
      this.noiseBurst(0.07, 'bandpass', sprinting ? 1500 : 1200, (sprinting ? 0.06 : 0.042) * volScale, 0, 1.8);
      this.noiseBurst(0.05, 'lowpass', 420, 0.03 * volScale);
      return;
    }
    this.noiseBurst(0.09, 'lowpass', sprinting ? 700 : 520, (sprinting ? 0.075 : 0.05) * volScale);
    this.noiseBurst(0.05, 'bandpass', 1800, 0.018 * volScale);
  }

  pickup() {
    if (this.hosp) {
      // 门禁卡：塑料卡轻响 + 读卡器确认双音
      this.noiseBurst(0.04, 'bandpass', 2800, 0.07, 0, 6);
      this.tone(1046, 1046, 0.14, 0.07, 'square', 0, 0.05);
      this.tone(1568, 1568, 0.22, 0.06, 'square', 0, 0.19);
      return;
    }
    this.tone(880, 880, 0.35, 0.12, 'triangle');
    this.tone(1318, 1318, 0.5, 0.1, 'triangle', 0, 0.09);
    this.tone(1760, 1760, 0.7, 0.06, 'sine', 0, 0.18);
  }

  lockedDoor() {
    if (this.hosp) {
      // 刷卡拒绝：双声蜂鸣 + 铁栅栏晃动
      this.tone(220, 220, 0.16, 0.1, 'square');
      this.tone(220, 220, 0.2, 0.1, 'square', 0, 0.22);
      this.noiseBurst(0.3, 'bandpass', 1900, 0.09, 0, 6);
      setTimeout(() => this.noiseBurst(0.18, 'bandpass', 2600, 0.06, 0, 7), 130);
      return;
    }
    this.noiseBurst(0.12, 'lowpass', 300, 0.22);
    this.tone(90, 55, 0.18, 0.2, 'square');
    setTimeout(() => this.noiseBurst(0.1, 'bandpass', 2400, 0.08, 0, 8), 90);
  }

  doorCreak() {
    if (!this.ctx) return;
    if (this.hosp) {
      // 刷卡成功 + 铁栅栏滑开 + 玻璃门推开
      this.tone(1318, 1318, 0.16, 0.08, 'square');
      this.tone(1760, 1760, 0.3, 0.07, 'square', 0, 0.15);
      this.noiseBurst(0.9, 'bandpass', 1400, 0.06, 0, 3);
      setTimeout(() => this.noiseBurst(0.25, 'lowpass', 320, 0.14), 750);
      return;
    }
    this.tone(180, 420, 0.9, 0.045, 'sawtooth');
    this.tone(96, 210, 1.1, 0.05, 'sawtooth', 0, 0.08);
    this.noiseBurst(1.0, 'bandpass', 900, 0.05, 0, 4);
  }

  wardrobe(open: boolean) {
    if (this.hosp) {
      // 铁皮更衣柜：金属门开合 + 锁舌咔哒
      this.noiseBurst(0.28, 'bandpass', 1100, 0.1, 0, 2.5);
      this.tone(open ? 320 : 460, open ? 520 : 240, 0.32, 0.03, 'triangle');
      setTimeout(() => {
        this.noiseBurst(0.06, 'bandpass', 3200, 0.12, 0, 7);
        this.noiseBurst(0.14, 'lowpass', 380, 0.12);
      }, 260);
      return;
    }
    this.noiseBurst(0.35, 'lowpass', 480, 0.14);
    this.tone(open ? 140 : 220, open ? 260 : 120, 0.4, 0.035, 'sawtooth');
    setTimeout(() => this.noiseBurst(0.08, 'lowpass', 260, 0.16), 300);
  }

  /**
   * 女鬼抽泣：女声感合成——基频滑音（约 620→430Hz）+ 谐波 + 气声噪声，
   * 两三声抽噎；near 时音调更高更尖细（哭喊前兆）。纯合成，无录音素材。
   */
  ghostSob(pan: number, vol: number, near = false) {
    const sobs = near ? 3 : 2;
    for (let i = 0; i < sobs; i++) {
      const delay = i * (near ? 0.34 : 0.46);
      const base = (near ? 880 : 700) * (1 - i * 0.06) * (0.96 + Math.random() * 0.08);
      // 抽噎主音：上滑吸气感后下滑
      this.tone(base * 0.82, base * 1.12, 0.16, vol * 0.55, 'sine', pan, delay);
      this.tone(base * 1.12, base * 0.68, near ? 0.3 : 0.4, vol, 'sine', pan, delay + 0.14);
      this.tone(base * 2.24, base * 1.36, 0.34, vol * 0.32, 'triangle', pan, delay + 0.14); // 谐波
      this.tone(base * 3.1, base * 2.0, 0.26, vol * 0.12, 'sine', pan, delay + 0.16);
      // 气声
      setTimeout(() => this.noiseBurst(0.3, 'bandpass', 1900, vol * 0.35, pan, 1.6), delay * 1000 + 120);
    }
  }

  /** 远处女鬼哼唱：走调的尖细童谣——每个音偏 ±40 音分、偶有一个错音，
   *  方位在左右之间飘移、忽远忽近，听着不对劲。纯合成。 */
  private ghostHum(pan: number, vol: number) {
    if (!this.ctx || !this.master) return;
    this.humCount++;
    const ctx = this.ctx;
    // 童谣式旋律（高音区、简单重复），最后一个音故意走调
    const notes = [1318.5, 1318.5, 1568, 1318.5, 1760, 1568, 1174.7];
    const wrongAt = 2 + (Math.random() * 4 | 0);
    notes.forEach((f0, i) => {
      const cents = (Math.random() - 0.5) * 80 + (i === wrongAt ? -140 : 0);
      const f = f0 * Math.pow(2, cents / 1200);
      const t = ctx.currentTime + i * 0.52;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f * 0.97, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.01, t + 0.18); // 滑进音高，像小孩哼不准
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, t + 0.5);
      const g = ctx.createGain();
      const swell = vol * (0.7 + 0.6 * Math.sin((i / notes.length) * Math.PI)); // 忽远忽近
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(swell, t + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.54);
      const p = ctx.createStereoPanner();
      const panFrom = Math.max(-1, Math.min(1, pan + Math.sin(i * 1.7) * 0.55));
      const panTo = Math.max(-1, Math.min(1, pan + Math.sin((i + 1) * 1.7) * 0.55));
      p.pan.setValueAtTime(panFrom, t);
      p.pan.linearRampToValueAtTime(panTo, t + 0.54); // 方位飘移
      osc.connect(g).connect(p).connect(this.master!);
      osc.start(t);
      osc.stop(t + 0.6);
      // 尖细泛音层
      this.tone(f * 3.01, f * 2.9, 0.4, swell * 0.16, 'sine', panFrom, i * 0.52 + 0.03);
    });
    setTimeout(() => this.noiseBurst(2.8, 'bandpass', 2100, vol * 0.45, pan, 1.4), 60); // 气声底
  }

  /** 指甲刮擦：3–5 道尖锐刮痕（高频噪声扫频下滑 + 玻璃式尖鸣），
   *  onDoor 时更闷更近（躲柜时她在柜外刮柜门）。纯合成。 */
  ghostScratch(pan: number, vol: number, onDoor = false) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    this.scratchCount++;
    const ctx = this.ctx;
    const strokes = 3 + (Math.random() * 3 | 0);
    for (let i = 0; i < strokes; i++) {
      const t = ctx.currentTime + i * (0.16 + Math.random() * 0.1);
      const dur = 0.13 + Math.random() * 0.13;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 9;
      const hi = onDoor ? 3400 : 5600;
      f.frequency.setValueAtTime(hi * (0.9 + Math.random() * 0.25), t);
      f.frequency.exponentialRampToValueAtTime(hi * 0.45, t + dur); // 刮痕音高下滑
      const g = ctx.createGain();
      const v = vol * (0.7 + Math.random() * 0.5);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan * 1.2));
      src.connect(f).connect(g).connect(p).connect(this.master);
      src.start(t, Math.random() * 1.2);
      src.stop(t + dur + 0.05);
      // 玻璃/金属尖鸣尾音
      if (!onDoor) {
        this.tone(3600 + Math.random() * 900, 2300, dur * 1.15, v * 0.22, 'sine', pan, i * 0.18);
      } else {
        this.noiseBurst(0.09, 'lowpass', 700, v * 0.7, pan); // 柜门闷响
      }
    }
  }

  /** 女鬼警觉：抽泣突然停住，一声压抑的尖细吸气 */
  alertGrowl(pan: number) {
    this.tone(840, 1520, 0.5, 0.07, 'sine', pan);
    this.tone(1680, 2760, 0.45, 0.03, 'triangle', pan);
    this.tone(890, 1610, 0.5, 0.028, 'sawtooth', pan); // 小二度副层
    this.noiseBurst(0.55, 'bandpass', 3000, 0.06, pan, 2);
    this.ghostSob(pan, 0.09, true);
  }

  /**
   * 另一只女鬼的弱一档尖叫（一次性，带方位）：最近一只的持续尖叫为主，
   * 另一只在 8m 内时偶尔叠一声，避免两只齐叫糊成噪音。
   */
  ghostScreamBurst(pan: number, vol: number) {
    const f = 1380 + Math.random() * 420;
    this.tone(f * 0.85, f * 1.3, 0.35, vol * 0.7, 'sawtooth', pan);
    this.tone(f * 1.3, f * 0.72, 0.85, vol, 'sawtooth', pan, 0.32);
    this.tone(f * 1.38, f * 0.76, 0.85, vol * 0.4, 'sawtooth', pan, 0.32); // 小二度副层
    this.tone(f * 2.6, f * 1.45, 0.9, vol * 0.35, 'square', pan, 0.3);
    setTimeout(() => this.noiseBurst(0.9, 'bandpass', 3400, vol * 0.6, pan, 1.6), 120);
  }

  /**
   * 喉咙咯咯声：低频喉音脉冲串（气泡死腔感）——一串短促的
   * 70–115Hz 三角波咯声 + 气泡噪声点击，间隔先密后疏。纯合成。
   */
  ghostCroak(pan: number, vol: number) {
    if (!this.ctx) return;
    this.croakCount++;
    const pulses = 7 + (Math.random() * 5 | 0);
    let at = 0;
    for (let i = 0; i < pulses; i++) {
      const f = 68 + Math.random() * 46 - i * 1.6;
      const v = vol * (0.65 + Math.random() * 0.5) * (1 - i / (pulses * 1.6));
      this.tone(f * 1.25, f * 0.72, 0.085, v, 'triangle', pan, at);
      this.tone(f * 2.6, f * 1.7, 0.05, v * 0.4, 'sine', pan, at + 0.012);
      setTimeout(() => this.noiseBurst(0.035, 'bandpass', 620 + Math.random() * 500, v * 0.55, pan, 3),
        at * 1000 + 8);
      // 湿气泡感：低通咕嘟声叠在每声咯下面
      setTimeout(() => this.noiseBurst(0.06, 'lowpass', 340 + Math.random() * 160, v * 0.8, pan),
        at * 1000 + 14);
      at += 0.085 + i * 0.016 + Math.random() * 0.03; // 先密后疏
    }
  }

  /** 立即停下持续尖叫（被抓/胜利/回菜单时，jumpscare 尖叫爆发接管） */
  stopScream() {
    this.screamPhase = 'off';
    this.screamLevel = 0;
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.duckGain?.gain.setTargetAtTime(1, t, 0.05);
      this.screamGain?.gain.setTargetAtTime(0, t, 0.05);
      this.screamBreathGain?.gain.setTargetAtTime(0, t, 0.05);
    }
  }

  /** 尖叫状态快照（测试断言：触发距离/增益随距离变化） */
  getScreamState() {
    return {
      phase: this.screamPhase,
      level: this.screamLevel,
      gain: this.screamGainCmd,
      dist: this.screamDist,
      freq: this.screamFreqCmd,
      croakCount: this.croakCount,
      scratchCount: this.scratchCount,
      humCount: this.humCount,
      freq3: this.screamFreqCmd * 1.059,
      muffleCutoff: this.muffleCutoff,
      peakCap: 0.24,
      staticLevel: this.staticLevel,
      rageScreamCount: this.rageScreamCount,
    };
  }

  /** 追击尖啸：女声尖叫滑音 */
  chaseScream(pan: number) {
    this.playVoice('scream', 5, pan, false, false, true);
    this.tone(1250, 2280, 0.3, 0.11, 'sawtooth', pan);
    this.tone(2280, 940, 0.62, 0.13, 'sawtooth', pan, 0.28);
    this.tone(2415, 995, 0.62, 0.05, 'sawtooth', pan, 0.28); // 小二度副层
    this.tone(3420, 1500, 0.7, 0.045, 'square', pan, 0.26);
    this.noiseBurst(0.85, 'bandpass', 3300, 0.1, pan, 2.5);
  }

  jumpscare() {
    // 真实尖叫采样贴脸爆发（随机变体/音高，每次不完全相同）
    this.playVoice('scream', 0.6, 0, false, false, true);
    // 贴脸尖叫：女声高音尖啸上冲再撕裂下滑 + 低频冲击（压缩器防爆音）
    this.tone(1500, 2820, 0.2, 0.2, 'sawtooth');
    this.tone(2820, 680, 0.95, 0.24, 'sawtooth', 0, 0.18);
    this.tone(2986, 720, 0.95, 0.1, 'sawtooth', 0, 0.18); // 小二度撕裂副层
    this.tone(3800, 1100, 0.8, 0.08, 'square', 0, 0.16);
    this.tone(2050, 540, 1.05, 0.12, 'triangle', 0, 0.2);
    this.noiseBurst(1.1, 'highpass', 900, 0.55);
    this.noiseBurst(1.4, 'lowpass', 240, 0.8);
    for (const f of [196, 207.65, 233.08, 311.13]) {
      this.tone(f * 2, f, 1.2, 0.11, 'sawtooth');
    }
    this.tone(55, 28, 1.6, 0.9, 'sine');
  }

  /** 拐角假女鬼突脸：短促尖叫+重击（比真抓突脸短、轻，约0.7秒收尾，不盖过真女鬼） */
  fakeGhostSting() {
    if (!this.ctx) return;
    this.playVoice('scream', 0.9, 0, false, false, true);
    this.tone(1650, 2650, 0.12, 0.13, 'sawtooth');
    this.tone(2650, 820, 0.55, 0.14, 'sawtooth', 0, 0.1);
    this.tone(2806, 870, 0.55, 0.06, 'sawtooth', 0, 0.1); // 小二度撕裂副层
    this.noiseBurst(0.5, 'highpass', 1100, 0.3);
    this.noiseBurst(0.7, 'lowpass', 220, 0.5);
    this.tone(62, 30, 0.85, 0.65, 'sine'); // 低频重击
  }

  /** 合闸/狂暴尖啸：远处一声撕裂尖叫，14 秒冷却防警报轮次叠叫。 */
  rageScream() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.rageScreamAt < 14) return;
    this.rageScreamAt = now;
    this.rageScreamCount++;
    const pan = (Math.random() - 0.5) * 1.2;
    this.playVoice('scream', 13, pan, true, false, true);
    this.tone(1180, 2240, 0.32, 0.055, 'sawtooth', pan, 0.05);
    this.tone(2240, 860, 0.9, 0.065, 'sawtooth', pan, 0.34);
    this.tone(2370, 910, 0.9, 0.025, 'sawtooth', pan, 0.34);
    this.noiseBurst(1.0, 'bandpass', 3000, 0.045, pan, 2.2);
  }

  /** 双出口警报：学校电铃/古堡钟声/医院广播蜂鸣，约 6 秒一轮（engine 每轮调用） */
  alarm(mapId: string) {
    if (!this.ctx) return;
    this.rageScream(); // 合闸/狂暴警报伴随女鬼尖啸（内部冷却）
    if (mapId === 'castle') {
      for (let i = 0; i < 3; i++) {
        this.tone(392, 388, 1.8, 0.16, 'sine', 0, i * 1.6);
        this.tone(587, 580, 1.2, 0.07, 'triangle', 0, i * 1.6);
        this.tone(1175, 1160, 0.7, 0.03, 'sine', 0, i * 1.6);
      }
    } else if (mapId === 'hospital') {
      for (let i = 0; i < 6; i++) this.tone(880, 880, 0.42, 0.07, 'square', 0, i * 0.85);
      this.noiseBurst(4.5, 'bandpass', 1400, 0.03, 0, 1.2);
    } else {
      for (let i = 0; i < 22; i++) this.tone(1560, 1480, 0.16, 0.045, 'square', (i % 2 ? 0.3 : -0.3), i * 0.24);
      this.noiseBurst(5, 'highpass', 4200, 0.025, 0, 1);
    }
  }

  win() {
    const notes = [261.63, 329.63, 392, 523.25, 659.25];
    notes.forEach((f, i) => this.tone(f, f, 1.6, 0.11, 'triangle', 0, i * 0.16));
    this.noiseBurst(1.8, 'bandpass', 600, 0.04, 0, 1);
  }

  /** 通关动画音效：锁链铁闸升起 -> 风声渐弱 -> 钢琴收尾 */
  winCine() {
    if (!this.ctx) return;
    for (let i = 0; i < 7; i++) { // 锁链哗啦
      this.noiseBurst(0.14, 'highpass', 3200, 0.05, (i % 3 - 1) * 0.4, 2, i * 0.13);
      this.tone(1900 + i * 160, 1500, 0.18, 0.02, 'square', 0, i * 0.13);
    }
    this.noiseBurst(1.6, 'bandpass', 700, 0.07, 0, 2.5, 0.15); // 铁闸摩擦
    this.noiseBurst(3.2, 'lowpass', 500, 0.05, 0, 1.2, 1.2); // 风声
    const piano = [329.63, 392, 493.88, 659.25, 783.99];
    piano.forEach((f, i) => {
      this.tone(f, f, 2.4, 0.1, 'triangle', 0, 2.9 + i * 0.34);
      this.tone(f * 2, f * 2, 1.2, 0.025, 'sine', 0, 2.9 + i * 0.34);
    });
  }

  /** 一次呼吸：吸气（带通噪声渐强）+ 呼气（稍低、稍长），随压迫感加重 */
  private breath(pressure: number, period: number) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const ctx = this.ctx;
    const vol = 0.015 + pressure * 0.085;
    const make = (startAt: number, dur: number, freq: number, gain: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      f.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, startAt);
      g.gain.exponentialRampToValueAtTime(gain, startAt + dur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
      src.connect(f).connect(g).connect(this.master!);
      src.start(startAt, Math.random() * 1.2);
      src.stop(startAt + dur + 0.05);
    };
    const t = ctx.currentTime;
    const inDur = period * 0.34;
    make(t, inDur, 620 + pressure * 420, vol); // 吸气
    make(t + period * 0.42, period * 0.4, 460 + pressure * 260, vol * 0.8); // 呼气
  }

  /** 跳跃落地：沉闷木地板咚声（怪物听得见） */
  landThud() {
    if (this.hosp) {
      this.noiseBurst(0.16, 'bandpass', 700, 0.24, 0, 1.6); // 瓷砖落地
      this.tone(80, 44, 0.2, 0.24, 'sine');
      return;
    }
    this.noiseBurst(0.2, 'lowpass', 220, 0.3);
    this.tone(72, 40, 0.22, 0.26, 'sine');
    this.noiseBurst(0.06, 'bandpass', 900, 0.05);
  }

  /** 拾取/展开纸条：纸张摩擦声 */
  notePickup() {
    this.noiseBurst(0.16, 'highpass', 2600, 0.07);
    setTimeout(() => this.noiseBurst(0.22, 'bandpass', 3400, 0.06, 0, 1.6), 110);
    setTimeout(() => this.noiseBurst(0.14, 'highpass', 3000, 0.045), 260);
  }

  /** 随机事件：耳边低语（共振峰式带通噪声碎片） */
  whisper(pan: number) {
    const syllables = 3 + (Math.random() * 3 | 0);
    for (let i = 0; i < syllables; i++) {
      const at = i * (180 + Math.random() * 160);
      const freq = 800 + Math.random() * 900;
      setTimeout(() => {
        this.noiseBurst(0.16 + Math.random() * 0.12, 'bandpass', freq, 0.045, pan, 5);
        this.noiseBurst(0.12, 'bandpass', freq * 1.7, 0.02, pan, 6);
      }, at);
    }
  }

  /** 随机事件：远处某扇门自己吱呀打开又合上 */
  distantDoor(pan: number) {
    if (this.hosp) {
      // 远处金属防火门自己开合
      this.tone(300, 520, 0.9, 0.02, 'triangle', pan);
      this.noiseBurst(0.8, 'bandpass', 1600, 0.022, pan, 4);
      setTimeout(() => {
        this.noiseBurst(0.2, 'lowpass', 280, 0.11, pan);
        this.tone(150, 90, 0.25, 0.06, 'triangle', pan);
      }, 1050);
      return;
    }
    this.tone(130, 250, 1.1, 0.028, 'sawtooth', pan);
    this.tone(88, 160, 1.25, 0.03, 'sawtooth', pan, 0.1);
    this.noiseBurst(0.9, 'bandpass', 750, 0.028, pan, 4);
    setTimeout(() => {
      this.noiseBurst(0.16, 'lowpass', 240, 0.1, pan); // 合上的闷响
      this.tone(64, 42, 0.2, 0.08, 'sine', pan);
    }, 1250);
  }

  /** 学校随机事件：午夜远处铃声（单音长衰减+泛音） */
  distantBell(pan: number) {
    this.tone(784, 782, 2.6, 0.045, 'sine', pan);
    this.tone(1568, 1560, 1.4, 0.016, 'sine', pan);
    this.tone(523, 521, 2.2, 0.03, 'sine', pan, 0.9);
    this.noiseBurst(0.5, 'bandpass', 2400, 0.008, pan, 6); // 广播杂音底噪
  }

  /** 随机事件：画像歪斜/滑落——刮擦 + 闷响 + 玻璃碎响 */
  portraitFall(pan: number) {
    this.noiseBurst(0.35, 'bandpass', 1400, 0.06, pan, 2.5); // 画框刮墙
    setTimeout(() => {
      this.noiseBurst(0.22, 'lowpass', 300, 0.18, pan);
      this.tone(80, 45, 0.25, 0.14, 'sine', pan);
      for (let i = 0; i < 4; i++) {
        setTimeout(() => {
          this.noiseBurst(0.05, 'bandpass', 3800 + Math.random() * 2600, 0.05, pan, 8);
        }, i * 60 + Math.random() * 40);
      }
    }, 330);
  }

  /** 随机事件：老木结构吱呀（梁柱受力声，低频锯齿滑音+摩擦噪声） */
  woodCreak(pan: number) {
    if (this.hosp) {
      // 管道/风管热胀冷缩的金属闷响
      const f = 240 + Math.random() * 320;
      this.tone(f, f * 0.72, 0.55, 0.035, 'triangle', pan);
      this.noiseBurst(0.4, 'bandpass', 900, 0.025, pan, 4);
      setTimeout(() => this.noiseBurst(0.12, 'lowpass', 300, 0.06, pan), 520);
      return;
    }
    const base = 70 + Math.random() * 50;
    this.tone(base, base * (1.5 + Math.random() * 0.5), 0.85, 0.035, 'sawtooth', pan);
    this.tone(base * 1.5, base * 2.1, 0.6, 0.02, 'sawtooth', pan, 0.18);
    this.noiseBurst(0.8, 'bandpass', 420 + Math.random() * 260, 0.03, pan, 3);
    setTimeout(() => this.noiseBurst(0.14, 'lowpass', 260, 0.07, pan), 780);
  }

  /** 随机事件：远处滴水（正弦音高下滑+短混响感回声，滴 2-3 声） */
  drip(pan: number) {
    const drops = 2 + (Math.random() * 2 | 0);
    for (let i = 0; i < drops; i++) {
      setTimeout(() => {
        const f = 1150 + Math.random() * 500;
        this.tone(f, f * 0.42, 0.13, 0.055, 'sine', pan);
        this.tone(f * 0.5, f * 0.3, 0.2, 0.02, 'sine', pan, 0.09); // 回声
      }, i * (520 + Math.random() * 480));
    }
  }

  /** 队友倒地：闷响 + 下坠音（克制，不盖过女鬼尖叫） */
  downed() {
    this.noiseBurst(0.28, 'lowpass', 320, 0.22);
    this.tone(196, 82, 0.55, 0.12, 'triangle');
    this.tone(98, 55, 0.7, 0.1, 'sine', 0, 0.08);
  }

  /** 救援读条：古堡提灯嗡鸣 / 医院手电电流 + 低语安抚，音高随进度微升 */
  reviveTick(progress: number) {
    const base = this.hosp ? 118 : 92;
    this.tone(base * (1 + progress * 0.35), base * (1.06 + progress * 0.35), 0.42, 0.045, 'sine');
    this.noiseBurst(0.3, 'bandpass', this.hosp ? 2600 : 900, 0.028, 0, 3);
    this.noiseBurst(0.22, 'bandpass', 1200 + progress * 500, 0.02, 0, 5);
  }

  /** 复活完成：微光和弦上行 */
  reviveDone() {
    this.tone(392, 392, 0.5, 0.07, 'sine');
    this.tone(587, 587, 0.65, 0.06, 'sine', 0, 0.12);
    this.tone(784, 784, 0.8, 0.045, 'sine', 0, 0.24);
  }

  suspend() {
    this.stopAllVoices();
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }
}

/**
 * 主页面恐怖音乐（标题界面 + 联机大厅）—— 纯 Web Audio 合成，零外部文件。
 * 组成：Ma 选定更恐怖版试听同配方——A1/B♭1/B1/E2/F2 不协和音簇持续压迫
 * + 40 秒循环内心跳由约 1.06 秒/下加速到 0.54 秒/下 + B5/C#6 高音刺音。
 * 音簇带低通锯齿泛音，手机扬声器也能听见压迫层，不只是不可闻的低频。
 * WKWebView（Muse iOS App 内置浏览器）解锁：navigator.audioSession='playback'
 * + 隐藏 <audio> 静音循环 + 手势内同步 resume + 静音 buffer 播放，四重保险。
 */
export class MenuAmbience {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private castleGain: GainNode | null = null;
  private hospGain: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private unlockEl: HTMLAudioElement | null = null;
  private theme: MapId = 'castle';
  private muted = false;
  private active = false; // 是否处于「主页面应出声」状态（进游戏淡出后为 false）
  private timer = 0;
  private nextLightning = 0;
  // 更恐怖版 40 秒循环音序器
  private step = 0;
  private cycleStart = 0;
  private nextClusterTime = 0;
  private nextHeartbeatTime = 0;
  private stingIndex = 0;
  onLightning: (() => void) | null = null; // 主页面古堡闪电视觉回调
  /** ctx 真实状态变化回调（UI 必须按真实状态显示，不许点按就假装已开启） */
  onStateChange: ((state: string) => void) | null = null;
  private suspendTimer = 0;

  get ctxState(): string { return this.ctx?.state ?? 'none'; }

  private notifyState() { this.onStateChange?.(this.ctxState); }

  /** WKWebView / iOS 音频会话解锁：playback 类别绕过静音拨片 + <audio> 元素激活会话 */
  private unlockSession() {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch { /* 不支持就跳过 */ }
    try {
      if (!this.unlockEl) {
        const el = document.createElement('audio');
        el.setAttribute('playsinline', '');
        el.setAttribute('webkit-playsinline', '');
        el.loop = true;
        el.preload = 'auto';
        el.volume = 0.001;
        el.src = MenuAmbience.silentWavUrl();
        el.style.display = 'none';
        document.body.appendChild(el);
        this.unlockEl = el;
      }
      if (this.unlockEl.paused) void this.unlockEl.play().catch(() => { /* 下次手势重试 */ });
    } catch { /* ignore */ }
  }

  /** 生成 0.25 秒静音 WAV 的 Blob URL（给解锁用 <audio> 元素） */
  private static silentWavUrl(): string {
    const rate = 8000;
    const samples = rate / 4;
    const buf = new ArrayBuffer(44 + samples * 2);
    const v = new DataView(buf);
    const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    wstr(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); wstr(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    wstr(36, 'data'); v.setUint32(40, samples * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  /** 首次点按后调用（必须在手势处理函数内同步调用）：解锁+建图+旋律立即起。 */
  start(theme: MapId) {
    this.theme = theme;
    this.unlockSession();
    if (!this.ctx) this.build();
    if (!this.ctx || !this.master) return;
    window.clearTimeout(this.suspendTimer);
    const wasActive = this.active;
    this.active = true;
    this.ensureRunning();
    // iOS 经典解锁：在手势内播放一帧静音 buffer
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, 22050);
      src.connect(this.ctx.destination);
      src.start(0);
    } catch { /* ignore */ }
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1.0, t, 0.18); // 快速淡入，点按立刻听见旋律
    this.applyTheme(0.8);
    if (!wasActive) { // 40 秒循环从头立即起；已在播时重复点按不打断
      this.step = 0;
      this.cycleStart = t + 0.04;
      this.nextClusterTime = this.cycleStart;
      this.nextHeartbeatTime = this.cycleStart + 0.25;
      this.stingIndex = 0;
    }
    this.scheduleLoop();
    this.notifyState();
  }

  /** iOS/WKWebView：resume 后可能仍 suspended/interrupted，多手势 + statechange 反复重试 */
  ensureRunning() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume()
        .then(() => this.notifyState())
        .catch(() => { /* 等下一次手势再试 */ });
    }
  }

  setTheme(theme: MapId) {
    this.theme = theme;
    if (this.ctx && this.active) this.applyTheme(1.0);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx && this.master && this.active) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(muted ? 0 : 1.0, t, 0.15);
    }
    this.notifyState();
  }

  /** 进游戏：淡出后挂起上下文，与游戏音效衔接 */
  fadeOutAndStop() {
    if (!this.ctx || !this.master) return;
    this.active = false;
    window.clearInterval(this.timer);
    this.timer = 0;
    try { this.unlockEl?.pause(); } catch { /* ignore */ }
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0, t, 0.3);
    window.clearTimeout(this.suspendTimer);
    this.suspendTimer = window.setTimeout(() => {
      if (!this.active && this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().then(() => this.notifyState());
      }
    }, 1200);
    this.notifyState();
  }

  get started() { return this.ctx !== null; }

  /** 测试断言用：上下文状态 + 实时输出电平 RMS */
  getState() {
    let level = 0;
    if (this.analyser && this.ctx && this.ctx.state === 'running') {
      const buf = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      level = Math.sqrt(sum / buf.length);
    }
    return {
      ctxState: this.ctx?.state ?? 'none',
      level,
      muted: this.muted,
      active: this.active,
      theme: this.theme,
      masterGain: this.master?.gain.value ?? 0,
      step: this.step,
      cycleElapsed: this.ctx && this.cycleStart ? Math.max(0, this.ctx.currentTime - this.cycleStart) % 40 : 0,
      stingIndex: this.stingIndex,
      unlockPlaying: !!this.unlockEl && !this.unlockEl.paused,
    };
  }

  private applyTheme(fadeSec: number) {
    if (!this.ctx || !this.castleGain || !this.hospGain) return;
    const t = this.ctx.currentTime;
    const castle = this.theme === 'castle';
    this.castleGain.gain.setTargetAtTime(castle ? 1 : 0, t, fadeSec / 3);
    this.hospGain.gain.setTargetAtTime(castle ? 0 : 1, t, fadeSec / 3);
  }

  private build() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;
    ctx.addEventListener('statechange', () => {
      this.notifyState();
      if (this.active && ctx.state !== 'running') this.ensureRunning();
    });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.connect(comp);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.analyser);

    // 钢琴长混响：0.46s 反馈延迟，营造空大厅长尾
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.46;
    const fb = ctx.createGain();
    fb.gain.value = 0.46;
    const fbFilter = ctx.createBiquadFilter();
    fbFilter.type = 'lowpass';
    fbFilter.frequency.value = 1700;
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    delay.connect(fbFilter).connect(fb).connect(delay);
    delay.connect(wet).connect(this.master);
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 1;
    this.delaySend.connect(delay);

    this.castleGain = ctx.createGain();
    this.castleGain.gain.value = this.theme === 'castle' ? 1 : 0;
    this.castleGain.connect(this.master);
    this.hospGain = ctx.createGain();
    this.hospGain.gain.value = this.theme !== 'castle' ? 1 : 0; // 学校主页用音乐盒声部
    this.hospGain.connect(this.master);

    // 主页音乐=更恐怖版（Ma 选定）：不协和音簇+加速心跳+高音刺音，无雨声/风声

    const now = ctx.currentTime;
    this.nextLightning = now + 9 + Math.random() * 10;
  }

  /** 调度循环：40 秒恐怖循环（lookahead 精确排音）+ 古堡/学校闪电视觉 */
  private scheduleLoop() {
    if (this.timer) return;
    this.timer = window.setInterval(() => {
      if (!this.ctx || !this.active || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      if (!this.cycleStart || this.nextHeartbeatTime < now - 8) {
        // 长挂起恢复后从当前时刻重起循环，防追赶爆发；短卡顿不重置(旧0.5s阈值在掉帧时
        // 每tick都重置cycleStart，心跳/刺音永远排不上)
        this.cycleStart = now + 0.04;
        this.nextClusterTime = this.cycleStart;
        this.nextHeartbeatTime = this.cycleStart + 0.25;
        this.stingIndex = 0;
      }
      // 短卡顿后把过期排程钳到当前，循环相位保留
      if (this.nextClusterTime < now - 0.1) this.nextClusterTime = now + 0.03;
      if (this.nextHeartbeatTime < now - 0.1) this.nextHeartbeatTime = now + 0.05;
      const horizon = now + 0.8;
      while (this.nextClusterTime < horizon) {
        this.clusterChord(this.nextClusterTime);
        this.nextClusterTime += 8.5; // 长音簇分段续接，段间交叉淡化
      }
      while (this.nextHeartbeatTime < horizon) {
        const elapsed = (this.nextHeartbeatTime - this.cycleStart) % 40;
        this.heartbeat(this.nextHeartbeatTime, elapsed);
        // 试听同参数：心跳间隔 1.06s 线性加速到 0.54s，40 秒后重置
        const interval = 1.06 + (0.54 - 1.06) * Math.min(1, Math.max(0, elapsed / 40));
        this.nextHeartbeatTime += interval;
        this.step = Math.floor(elapsed);
      }
      // 高音刺音时刻与试听一致：5s B5、13s C#6、22s B5、31s B5
      const stings = [[5, 95], [13, 97], [22, 95], [31, 95]] as const;
      while (this.stingIndex < stings.length) {
        const [at, midi] = stings[this.stingIndex];
        const t = this.cycleStart + Math.floor(Math.max(0, now - this.cycleStart) / 40) * 40 + at;
        const stingTime = t < now - 3 ? t + 40 : Math.max(t, now + 0.03); // 卡顿迟到也补响，不跳过
        if (stingTime >= horizon) break;
        this.sting(midi, stingTime);
        this.stingIndex++;
      }
      if (this.stingIndex >= stings.length && now - this.cycleStart >= 40) {
        this.cycleStart += 40 * Math.floor((now - this.cycleStart) / 40);
        this.stingIndex = 0;
      }
      if (this.theme !== 'hospital' && now >= this.nextLightning) {
        this.onLightning?.();
        this.nextLightning = now + 22 + Math.random() * 28;
      }
    }, 110);
  }

  /** 不协和音簇：A1/B♭1/B1/E2/F2 等强持续，低通锯齿带泛音，慢 swell。 */
  private clusterChord(t: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    const dur = 9.4;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 1.6);
    g.gain.setValueAtTime(0.16, t + dur - 1.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g).connect(this.master);
    for (const midi of [33, 34, 35, 40, 41]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = MenuAmbience.midiHz(midi);
      const og = ctx.createGain();
      og.gain.value = 0.2;
      osc.connect(og).connect(lp);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(t);
      osc.stop(t + dur + 0.1);
    }
    // 试听中段的 A2 泛音 swell（约 20.5s/37.5s 的压迫抬升感）
    const elapsed = (t - this.cycleStart) % 40;
    if (elapsed > 16 && elapsed < 22 || elapsed > 33) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 110;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t + 3.5);
      og.gain.exponentialRampToValueAtTime(0.055, t + 5.2);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 8.8);
      osc.connect(og).connect(this.master);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(t + 3.5);
      osc.stop(t + 9);
    }
  }

  /** 心跳：F1 附近低频双击（lub-dub），越接近循环末越急、略强。 */
  private heartbeat(t: number, elapsed: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const urgency = Math.min(1, Math.max(0, elapsed / 40));
    const thump = (at: number, gain: number) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(58, at);
      osc.frequency.exponentialRampToValueAtTime(38, at + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain, at + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
      // 90Hz 泛音让手机扬声器也能感到心跳
      const harm = ctx.createOscillator();
      harm.type = 'triangle';
      harm.frequency.value = 87.3;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, at);
      hg.gain.exponentialRampToValueAtTime(gain * 0.22, at + 0.015);
      hg.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      osc.connect(g).connect(this.master!);
      harm.connect(hg).connect(this.master!);
      osc.onended = () => { osc.disconnect(); g.disconnect(); };
      harm.onended = () => { harm.disconnect(); hg.disconnect(); };
      osc.start(at); osc.stop(at + 0.3);
      harm.start(at); harm.stop(at + 0.2);
    };
    thump(t, 0.34 + urgency * 0.14);
    thump(t + 0.17, 0.2 + urgency * 0.08);
  }

  /** 高音刺音：B5/C#6 纯正弦长衰减 + 回声，试听同音高。 */
  private sting(midi: number, t: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = MenuAmbience.midiHz(midi);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.9);
    osc.connect(g).connect(this.master);
    if (this.delaySend) g.connect(this.delaySend);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    osc.start(t);
    osc.stop(t + 3);
  }

  private static midiHz(midi: number) { return 440 * Math.pow(2, (midi - 69) / 12); }

  /** 旋律音：古堡钢琴（基频+泛音长衰减）/ 医院音乐盒（亮泛音短衰减），送回声 */
  private melodyNote(midi: number, t: number, out: GainNode, castle: boolean) {
    const ctx = this.ctx!;
    const freq = MenuAmbience.midiHz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    lp.connect(out);
    if (this.delaySend) lp.connect(this.delaySend);
    const partials = [[1, 0.42, 4.6], [2, 0.17, 2.8], [3.01, 0.06, 1.5], [4.16, 0.02, 0.8]] as const;
    for (const [mult, g, dur] of partials) {
      const osc = ctx.createOscillator();
      osc.type = mult === 2 ? 'triangle' : 'sine';
      osc.frequency.value = freq * mult;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(g, t + 0.008);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(og).connect(lp);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(t);
      osc.stop(t + dur + 0.1);
    }
  }

  /** 低音根音：正弦+三角，手机扬声器靠泛音听见 */
  private bassNote(midi: number, t: number, out: GainNode, castle: boolean) {
    const ctx = this.ctx!;
    const freq = MenuAmbience.midiHz(midi);
    const dur = castle ? 2.4 : 2.0;
    for (const [mult, g, type] of [[1, 0.22, 'sine'], [2, 0.1, 'triangle'], [3, 0.035, 'sine']] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq * mult;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(g, t + 0.02);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(og).connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.1);
    }
  }

  /** 低弦 pad：小三和弦双失谐锯齿过低通，整小节铺底 */
  private padChord(rootMidi: number, t: number, out: GainNode, castle: boolean) {
    const ctx = this.ctx!;
    const dur = (castle ? 0.58 : 0.5) * 8;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = castle ? 620 : 840;
    const pg = ctx.createGain();
    pg.gain.setValueAtTime(0.0001, t);
    pg.gain.exponentialRampToValueAtTime(0.05, t + 0.9);
    pg.gain.setValueAtTime(0.05, t + dur - 0.7);
    pg.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.4);
    lp.connect(pg).connect(out);
    for (const semis of [0, 3, 7]) { // 小三和弦（E 小节也压小调色彩，阴森）
      for (const detune of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = MenuAmbience.midiHz(rootMidi + semis);
        osc.detune.value = detune;
        const og = ctx.createGain();
        og.gain.value = 0.33;
        osc.connect(og).connect(lp);
        osc.start(t);
        osc.stop(t + dur + 0.5);
      }
    }
  }

  /** 远处钟声：非谐泛音列，低通压暗，衰减长 */
  private bell(out: GainNode, t: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const base = 164.8; // E3
    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.45;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1100;
    lp.connect(pan).connect(out);
    if (this.delaySend) lp.connect(this.delaySend);
    for (const [mult, g, dur] of [[1, 0.07, 6.5], [2.02, 0.038, 4.6], [2.74, 0.022, 3.2], [3.76, 0.012, 2], [5.4, 0.006, 1.1]] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * mult;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(g, t + 0.01);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(og).connect(lp);
      osc.onended = () => { osc.disconnect(); og.disconnect(); };
      osc.start(t);
      osc.stop(t + dur + 0.1);
    }
  }

}
