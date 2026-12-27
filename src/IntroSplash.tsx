import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { MAPS, type MapId } from './game/config';

/**
 * NIGHTMARE REALMS 开场动画（深色液态玻璃）
 * 总时长约 3.6s：呼吸轮廓 → 标题高光扫过 → 建筑线稿视差 → 2.8–3.4s 无缝淡出
 * 透出预渲染的主页 / 出生点。点任意处或右上角「跳过」0.25s 快速淡出。
 * 只用 transform / opacity 动画，毛玻璃只用在背景一层，保 60fps。
 */

export const INTRO_TOTAL_MS = 3600;
export const INTRO_REVEAL_MS = 2800; // 开始淡出（透出下层画面）
const INTRO_SKIP_MS = 250;

const ACCENT: Record<MapId, { main: string; soft: string; glow: string }> = {
  // 古堡：琥珀红
  castle: { main: '#fb923c', soft: 'rgba(251, 146, 60, 0.32)', glow: 'rgba(220, 38, 38, 0.45)' },
  // 医院：翠绿
  hospital: { main: '#34d399', soft: 'rgba(52, 211, 153, 0.30)', glow: 'rgba(16, 185, 129, 0.42)' },
  // 学校：午夜冷蓝紫
  house: { main: '#a8c8dc', soft: 'rgba(168, 200, 220, 0.30)', glow: 'rgba(90, 140, 180, 0.45)' },
  school: { main: '#93a8e8', soft: 'rgba(147, 168, 232, 0.30)', glow: 'rgba(99, 102, 241, 0.45)' },
};

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** 女鬼轮廓：白裙长发，呼吸光晕 + 轻微漂浮（CSS transform，嵌套 g 避免覆盖定位 transform） */
function GhostSilhouette({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <ellipse cx="22" cy="34" rx="30" ry="38" fill="url(#intro-ghost-glow)" className="intro-ghost-halo" />
      <g className="intro-ghost">
        {/* 裙身：下摆波浪 */}
        <path
          d="M22 4 C13 4 9 12 9.5 22 L7 62 L13 55 L18 63 L23 55 L28 63 L33 55 L37 62 L34.5 22 C35 12 31 4 22 4 Z"
          fill="rgba(238, 242, 255, 0.92)"
        />
        {/* 长发垂落遮脸 */}
        <path
          d="M22 2 C14 2 10.5 9 11 18 L12.5 38 L16 30 L17.5 40 L20 31 L22 41 L24.5 31 L27 40 L28.5 30 L32 38 L33.5 18 C34 9 30 2 22 2 Z"
          fill="rgba(10, 8, 14, 0.92)"
        />
        {/* 发缝里露出的惨白脸 + 黑眼 */}
        <ellipse cx="22" cy="17" rx="4.6" ry="6.4" fill="rgba(226, 232, 245, 0.95)" />
        <ellipse cx="20.2" cy="16" rx="1.15" ry="1.9" fill="#050406" />
        <ellipse cx="23.8" cy="16" rx="1.15" ry="1.9" fill="#050406" />
        <ellipse cx="22" cy="21.5" rx="1.3" ry="2.1" fill="rgba(20, 4, 8, 0.9)" />
      </g>
    </g>
  );
}

function CastleArt() {
  const windows: [number, number][] = [
    [82, 108], [82, 140], [196, 84], [196, 118], [312, 108], [312, 140], [140, 150], [256, 150],
  ];
  return (
    <svg viewBox="0 0 400 240" className="h-auto w-full" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="intro-ghost-glow">
          <stop offset="0%" stopColor="rgba(226,232,255,0.55)" />
          <stop offset="55%" stopColor="rgba(180,190,230,0.18)" />
          <stop offset="100%" stopColor="rgba(180,190,230,0)" />
        </radialGradient>
      </defs>
      {/* 远景层：月亮 + 远山（慢速视差） */}
      <g className="intro-parallax-back" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="52" cy="42" r="17" strokeWidth="1.6" opacity="0.75" className="intro-fade-in" />
        <path d="M40 36 a13 13 0 1 0 12 20 a10.5 10.5 0 1 1 -12 -20 Z" strokeWidth="1.2" opacity="0.5" className="intro-fade-in" />
        <path d="M0 214 L70 168 L128 200 L210 158 L292 198 L352 170 L400 206" strokeWidth="1.4" opacity="0.4" />
        <path d="M318 40 q5 -6 10 0 q5 -6 10 0 M344 58 q4 -5 8 0 q4 -5 8 0" strokeWidth="1.6" opacity="0.65" className="intro-fade-in" />
      </g>
      {/* 建筑线稿层：山字型三塔古堡（描绘入场 + 反向视差） */}
      <g className="intro-parallax-front" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {/* 左塔 + 尖顶 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.15s' }}
          d="M62 214 V96 L85 58 L108 96 V214" />
        {/* 中央主楼（最高） */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.3s' }}
          d="M164 214 V78 L200 30 L236 78 V214" />
        {/* 右塔 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.45s' }}
          d="M292 214 V96 L315 58 L338 96 V214" />
        {/* 连接城墙 + 城垛 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.6s' }}
          d="M108 140 h56 M236 140 h56 M62 214 h276" />
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.75s' }}
          d="M108 128 v-10 h10 v10 h10 v-10 h10 v10 h10 v-10 h16 M236 128 v-10 h10 v10 h10 v-10 h10 v10 h10 v-10 h16" strokeWidth="1.7" />
        {/* 正门拱 + 半升铁栅 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.85s' }}
          d="M184 214 v-34 a16 16 0 0 1 32 0 v34 M188 196 h24 M188 204 h24 M192 182 v32 M200 180 v34 M208 182 v32" strokeWidth="1.8" />
        {/* 吊桥 + 护城河 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '1s' }}
          d="M176 226 h48 M150 226 q50 10 100 0 M120 234 q80 8 160 0" strokeWidth="1.5" opacity="0.7" />
        {/* 塔尖旗 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.95s' }}
          d="M200 30 V14 M200 14 l16 5 l-16 5" strokeWidth="1.7" />
      </g>
      {/* 窗光逐个亮起（琥珀） */}
      {windows.map(([x, y], i) => (
        <rect key={i} x={x - 3.5} y={y} width="7" height="12" rx="3.5"
          className="intro-window" style={{ animationDelay: `${0.9 + i * 0.14}s` }} />
      ))}
      <GhostSilhouette x={330} y={118} scale={1.05} />
      {/* 地面雾气 */}
      <ellipse cx="110" cy="222" rx="90" ry="9" fill="rgba(200,205,230,0.10)" className="intro-mist" />
      <ellipse cx="300" cy="230" rx="100" ry="8" fill="rgba(200,205,230,0.08)" className="intro-mist intro-mist-late" />
    </svg>
  );
}

function HospitalArt() {
  const rows = [96, 122, 148, 174];
  const cols = [92, 122, 152, 248, 278, 308];
  const lit = new Set(['0-1', '0-4', '1-2', '1-5', '2-0', '2-3', '3-1', '3-4']);
  return (
    <svg viewBox="0 0 400 240" className="h-auto w-full" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="intro-ghost-glow">
          <stop offset="0%" stopColor="rgba(210,245,230,0.5)" />
          <stop offset="55%" stopColor="rgba(160,230,200,0.16)" />
          <stop offset="100%" stopColor="rgba(160,230,200,0)" />
        </radialGradient>
      </defs>
      {/* 远景层：月亮 + 远楼剪影 */}
      <g className="intro-parallax-back" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="352" cy="40" r="16" strokeWidth="1.6" opacity="0.75" className="intro-fade-in" />
        <path d="M0 214 V150 h34 v64 M366 214 V138 h34 v76" strokeWidth="1.4" opacity="0.4" />
        <path d="M44 52 q5 -6 10 0 q5 -6 10 0" strokeWidth="1.6" opacity="0.6" className="intro-fade-in" />
      </g>
      {/* 建筑线稿层：市立现代综合医院（主楼 + 中央塔楼） */}
      <g className="intro-parallax-front" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {/* 主楼横板 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.15s' }}
          d="M66 214 V82 h268 v132 M52 214 h296" />
        {/* 中央塔楼 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.35s' }}
          d="M172 82 V44 h56 v38 M164 44 h72" />
        {/* 屋顶线 + 天线 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.55s' }}
          d="M66 96 h106 M228 96 h106 M200 44 V24 M190 30 h20" strokeWidth="1.6" />
        {/* 急诊入口雨棚 + 大门 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.8s' }}
          d="M158 186 h84 M166 186 v28 M234 186 v28 M182 214 v-22 h36 v22 M200 192 v22" strokeWidth="1.8" />
        {/* 侧翼连廊线 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.95s' }}
          d="M66 120 h268 M66 196 h92 M242 196 h92" strokeWidth="1.3" opacity="0.55" />
      </g>
      {/* 塔楼红十字（翠绿高光） */}
      <path d="M200 52 v20 M190 62 h20" stroke="var(--intro-accent)" strokeWidth="5" strokeLinecap="round"
        className="intro-cross" />
      {/* 窗格：暗窗描边 + 部分亮窗闪烁 */}
      {rows.map((y, r) =>
        cols.map((x, c) =>
          lit.has(`${r}-${c}`) ? (
            <rect key={`${r}-${c}`} x={x} y={y} width="18" height="15" rx="2"
              className="intro-window" style={{ animationDelay: `${0.85 + (r * 6 + c) * 0.07}s` }} />
          ) : (
            <rect key={`${r}-${c}`} x={x} y={y} width="18" height="15" rx="2"
              fill="rgba(255,255,255,0.05)" stroke="currentColor" strokeWidth="1" opacity="0.5" />
          ),
        ),
      )}
      <GhostSilhouette x={28} y={128} scale={1.05} />
      <ellipse cx="120" cy="224" rx="95" ry="9" fill="rgba(195,235,215,0.09)" className="intro-mist" />
      <ellipse cx="300" cy="231" rx="95" ry="8" fill="rgba(195,235,215,0.07)" className="intro-mist intro-mist-late" />
    </svg>
  );
}

function SchoolArt() {
  const rows = [84, 108, 132, 156, 180];
  const cols = [96, 126, 156, 226, 256, 286];
  const lit = new Set(['0-2', '1-4', '2-1', '3-5', '4-3']);
  return (
    <svg viewBox="0 0 400 240" className="h-auto w-full" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="intro-ghost-glow">
          <stop offset="0%" stopColor="rgba(205,215,250,0.5)" />
          <stop offset="55%" stopColor="rgba(150,165,235,0.16)" />
          <stop offset="100%" stopColor="rgba(150,165,235,0)" />
        </radialGradient>
      </defs>
      <g className="intro-parallax-back" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="48" cy="38" r="16" strokeWidth="1.6" opacity="0.8" className="intro-fade-in" />
        <path d="M330 44 q5 -6 10 0 q5 -6 10 0" strokeWidth="1.6" opacity="0.6" className="intro-fade-in" />
      </g>
      {/* U字形五层教学楼线稿：北主楼+东西翼+中庭升旗台 */}
      <g className="intro-parallax-front" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.15s' }}
          d="M78 214 V64 h244 v150 M64 64 h272 M78 214 h244" />
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.4s' }}
          d="M78 94 h244 M78 124 h244 M78 154 h244 M78 184 h244" strokeWidth="1.3" opacity="0.6" />
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.7s' }}
          d="M186 214 v-26 h28 v26 M200 188 v26" strokeWidth="1.8" />
        {/* 升旗台+旗杆 */}
        <path pathLength={100} className="intro-draw" style={{ animationDelay: '0.9s' }}
          d="M200 214 V128 M200 128 l22 6 l-22 6 M178 214 h44" strokeWidth="1.7" />
      </g>
      {rows.map((y, r) =>
        cols.map((x, c) =>
          lit.has(`${r}-${c}`) ? (
            <rect key={`${r}-${c}`} x={x} y={y} width="18" height="14" rx="2"
              className="intro-window" style={{ animationDelay: `${0.85 + (r * 6 + c) * 0.06}s` }} />
          ) : (
            <rect key={`${r}-${c}`} x={x} y={y} width="18" height="14" rx="2"
              fill="rgba(255,255,255,0.05)" stroke="currentColor" strokeWidth="1" opacity="0.5" />
          ),
        ),
      )}
      <GhostSilhouette x={336} y={132} scale={1.05} />
      <ellipse cx="130" cy="224" rx="95" ry="9" fill="rgba(190,200,240,0.09)" className="intro-mist" />
      <ellipse cx="300" cy="231" rx="95" ry="8" fill="rgba(190,200,240,0.07)" className="intro-mist intro-mist-late" />
    </svg>
  );
}

export interface IntroSplashProps {
  map: MapId;
  /** boot = 冷启动完整版进主页；game = 开始游戏地图版进出生点 */
  mode: 'boot' | 'game';
  /** 淡出开始（2.8s 或跳过时）回调一次：主页卡片在此刻弹簧入场 */
  onReveal?: () => void;
  /** 动画完全结束 / 跳过淡出完成，卸载遮罩 */
  onDone: () => void;
}

export default function IntroSplash({ map, mode, onReveal, onDone }: IntroSplashProps) {
  const [revealing, setRevealing] = useState(false);
  const [leaving, setLeaving] = useState(false); // 跳过快速淡出
  const doneRef = useRef(false);
  const revealRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const cbRef = useRef({ onReveal, onDone });
  cbRef.current = { onReveal, onDone };

  const fireReveal = useCallback(() => {
    if (revealRef.current) return;
    revealRef.current = true;
    setRevealing(true);
    cbRef.current.onReveal?.();
  }, []);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    timersRef.current.forEach((t) => window.clearTimeout(t));
    cbRef.current.onDone();
  }, []);

  const skip = useCallback(() => {
    if (doneRef.current || leaving) return;
    timersRef.current.forEach((t) => window.clearTimeout(t));
    fireReveal();
    setLeaving(true);
    timersRef.current = [window.setTimeout(finish, INTRO_SKIP_MS)];
  }, [finish, fireReveal, leaving]);

  useEffect(() => {
    const reduced = prefersReducedMotion();
    const revealAt = reduced ? 150 : INTRO_REVEAL_MS;
    const doneAt = reduced ? 450 : INTRO_TOTAL_MS;
    timersRef.current = [
      window.setTimeout(() => {
        fireReveal();
        if (reduced) setLeaving(true); // reduced-motion 无 CSS 动画，靠根节点过渡淡出
      }, revealAt),
      window.setTimeout(finish, doneAt),
    ];
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      timersRef.current.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('keydown', onKey);
    };
    // 只在挂载时排程一次；skip/finish/fireReveal 均经 ref 稳定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accent = ACCENT[map];
  const theme = MAPS[map];
  const rootStyle = {
    '--intro-accent': accent.main,
    '--intro-accent-soft': accent.soft,
    '--intro-glow': accent.glow,
  } as CSSProperties;

  return (
    <div
      data-intro-splash={mode}
      role="presentation"
      aria-label="开场动画，点任意处跳过"
      onPointerDown={(e) => { e.preventDefault(); skip(); }}
      className={`fixed inset-0 z-[90] flex items-center justify-center overflow-hidden font-serif text-white transition-opacity duration-[250ms] ${
        leaving ? 'pointer-events-none opacity-0' : revealing ? 'pointer-events-none' : 'cursor-pointer'
      }`}
      style={rootStyle}
    >
      {/* 背景毛玻璃：唯一 backdrop-filter 层，收尾 opacity 1→0 / scale 1.04→1 透出下层 */}
      <div className="intro-backdrop absolute inset-0" />
      {/* 呼吸光晕（建筑/女鬼轮廓后的辉光，transform/opacity 呼吸） */}
      <div className="intro-halo pointer-events-none absolute left-1/2 top-[38%] h-[46vmin] w-[46vmin] -translate-x-1/2 -translate-y-1/2 rounded-full" />

      {/* 中央液态玻璃面板 */}
      <div className="intro-panel relative mx-4 w-full max-w-[520px] rounded-[32px] px-6 pb-6 pt-5 text-center sm:px-9">
        <div className={map === 'hospital' ? 'text-emerald-100/85' : map === 'school' ? 'text-indigo-100/85' : 'text-amber-100/85'}>
          {map === 'hospital' ? <HospitalArt /> : map === 'school' ? <SchoolArt /> : <CastleArt />}
        </div>
        <p className="intro-subtitle mt-1 text-[11px] tracking-[0.55em] text-white/60">
          {theme.name} · {theme.subtitle}
        </p>
        <div className="intro-title mt-2 whitespace-nowrap font-black leading-none tracking-[0.16em]"
          style={{ fontSize: 'clamp(25px, 7vw, 42px)' }}>
          NIGHTMARE REALMS
        </div>
        <p className="intro-subtitle mt-3 flex items-center justify-center gap-3 text-base tracking-[0.9em] text-red-100/90">
          <span className="h-px w-9 bg-gradient-to-r from-transparent to-white/50" />
          <span className="pl-[0.9em]">梦魇领域</span>
          <span className="h-px w-9 bg-gradient-to-l from-transparent to-white/50" />
        </p>
        <p className="intro-subtitle mt-3 text-xs tracking-[0.35em] text-white/50">
          {mode === 'boot' ? '正在苏醒…' : `正在进入${theme.name}…`}
        </p>
        {/* 细进度线：2.8s 走满，随后整面板上移淡出 */}
        <div className="mx-auto mt-4 h-px w-40 overflow-hidden rounded bg-white/12">
          <div className="intro-progress h-full w-full" />
        </div>
      </div>

      {/* 跳过按钮（右上角，避开刘海安全区） */}
      <button
        type="button"
        aria-label="跳过开场动画"
        onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); skip(); }}
        className="intro-skip-btn absolute right-4 flex items-center gap-1 rounded-full px-4 py-2 text-sm tracking-[0.25em] text-white/85 active:scale-[0.96]"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 16px)' }}
      >
        跳过
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 5 7 7-7 7M13 5l7 7-7 7" />
        </svg>
      </button>
      <p className="intro-hint pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] tracking-[0.4em] text-white/40">
        点任意处跳过
      </p>
    </div>
  );
}

/**
 * 主页核心卡片弹簧入场：translateY(16px) → 0，
 * 真弹簧采样（stiffness 260 / damping 28 / mass 1）用 WAAPI 播放，逐卡错开 70ms。
 * 调用前卡片应处于 .intro-cards-pending 的偏移态；动画 fill backwards 覆盖错开延迟，
 * 结束后自然回到原位（不留 fill，避免压掉按钮 active:scale）。
 */
export function playIntroCardSpring(selector = '.intro-card'): void {
  if (typeof document === 'undefined') return;
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  const stiffness = 260;
  const damping = 28;
  const mass = 1;
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const omegaD = omega * Math.sqrt(Math.max(0, 1 - zeta * zeta));
  const duration = 750;
  const frames: Keyframe[] = [];
  const steps = 30;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * (duration / 1000);
    // 欠阻尼弹簧：初始位移 16px、初速 0 的解析解
    const decay = Math.exp(-zeta * omega * t);
    const ratio = decay * (Math.cos(omegaD * t) + ((zeta * omega) / omegaD) * Math.sin(omegaD * t));
    const y = i === steps ? 0 : 16 * ratio;
    const opacity = Math.min(1, Math.max(0.45, 1 - 0.55 * Math.abs(ratio)));
    frames.push({
      transform: `translateY(${y.toFixed(2)}px)`,
      opacity: i === steps ? 1 : opacity,
      offset: i / steps,
    });
  }
  els.forEach((el, i) => {
    if (typeof el.animate === 'function') {
      el.animate(frames, {
        duration,
        delay: i * 70,
        easing: 'linear', // 曲线已由弹簧采样给出
        fill: 'backwards',
      });
    } else {
      el.classList.add('intro-card-spring');
      window.setTimeout(() => el.classList.remove('intro-card-spring'), 900 + i * 70);
    }
  });
}
