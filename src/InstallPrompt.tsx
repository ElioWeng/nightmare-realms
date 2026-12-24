import { useCallback, useEffect, useState } from 'react';

/**
 * 「添加到主屏幕」：beforeinstallprompt 可用时直接拉起系统安装；
 * iOS Safari 无该事件，给分步指引弹层（分享 → 添加到主屏幕 → 添加）；
 * 已在 standalone（主屏幕图标打开）时隐藏按钮。
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// 模块级捕获：事件可能在 React 挂载前触发，先存下来
let deferredPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event('nightmare-install-available'));
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.dispatchEvent(new Event('nightmare-install-available'));
  });
}

export function isStandalone(): boolean {
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

function isIOS(): boolean {
  const ua = window.navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
}

function isWeChat(): boolean {
  return /micromessenger/i.test(window.navigator.userAgent);
}

function ShareIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-sky-300">
      <path d="M12 15V4M8 7.5 12 3.5l4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}
function AddSquareIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="text-emerald-300">
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-amber-300">
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
    </svg>
  );
}
function MenuDotsIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" className="text-sky-300">
      <circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" />
    </svg>
  );
}

export default function InstallButton() {
  const [standalone] = useState(isStandalone);
  const [canInstall, setCanInstall] = useState(() => deferredPrompt !== null);
  const [installed, setInstalled] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    const sync = () => setCanInstall(deferredPrompt !== null);
    const onInstalled = () => { setInstalled(true); setShowGuide(false); };
    window.addEventListener('nightmare-install-available', sync);
    window.addEventListener('appinstalled', onInstalled);
    sync();
    return () => {
      window.removeEventListener('nightmare-install-available', sync);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const onClick = useCallback(async () => {
    if (deferredPrompt) {
      const evt = deferredPrompt;
      deferredPrompt = null;
      setCanInstall(false);
      try {
        await evt.prompt();
        const choice = await evt.userChoice;
        if (choice.outcome === 'accepted') setInstalled(true);
      } catch {
        setShowGuide(true); // 系统安装拉起失败时退到手动指引
      }
      return;
    }
    setShowGuide(true);
  }, []);

  if (standalone || installed) return null;

  const ios = isIOS();
  const wechat = isWeChat();
  const steps = ios
    ? [
        { icon: <ShareIcon />, text: <>点 Safari 底部（或顶部）的<span className="font-bold text-sky-200">「分享」</span>按钮</> },
        { icon: <AddSquareIcon />, text: <>在菜单里往下滑，找到并点<span className="font-bold text-emerald-200">「添加到主屏幕」</span></> },
        { icon: <CheckIcon />, text: <>点右上角<span className="font-bold text-amber-200">「添加」</span>，桌面就会出现「梦魇领域」图标，点开全屏游玩</> },
      ]
    : [
        { icon: <MenuDotsIcon />, text: <>点浏览器右上角的<span className="font-bold text-sky-200">菜单（⋮）</span></> },
        { icon: <AddSquareIcon />, text: <>找到并点<span className="font-bold text-emerald-200">「安装应用」</span>或<span className="font-bold text-emerald-200">「添加到主屏幕」</span></> },
        { icon: <CheckIcon />, text: <>确认<span className="font-bold text-amber-200">「安装 / 添加」</span>，桌面出现「梦魇领域」图标，点开全屏游玩</> },
      ];

  return (
    <>
      <button
        type="button"
        data-install-btn
        onClick={(e) => { e.currentTarget.blur(); void onClick(); }}
        className="glass-soft flex items-center gap-2 rounded-full px-6 py-2.5 text-[15px] tracking-[0.25em] text-white/90 active:scale-[0.98]"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M12 7v7M9 11l3 3 3-3" />
        </svg>
        添加到主屏幕
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="添加到主屏幕指引"
          onPointerDown={(e) => { if (e.target === e.currentTarget) setShowGuide(false); }}
        >
          <div className="glass fade-up w-full max-w-[400px] rounded-[28px] p-6 text-left">
            <h2 className="text-center text-xl font-bold tracking-[0.25em] text-red-50">添加到主屏幕</h2>
            <p className="mt-2 text-center text-xs leading-5 text-white/55">
              装到桌面后点图标就能全屏打开，还能离线进入主页。
              {canInstall ? '你的浏览器支持一键安装，关掉这个弹层再点一次按钮即可。' : ''}
            </p>
            {wechat && (
              <p className="mt-3 rounded-2xl bg-amber-950/60 px-4 py-2.5 text-center text-xs leading-5 text-amber-100 ring-1 ring-amber-500/40">
                你现在在微信里打开：先点右上角「···」选「在浏览器打开」，
                {ios ? '用 Safari 打开本页再按下面步骤操作。' : '再按下面步骤操作。'}
              </p>
            )}
            <ol className="mt-4 space-y-2.5">
              {steps.map((s, i) => (
                <li key={i} className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/15">
                    {s.icon}
                  </span>
                  <span className="text-sm leading-6 text-white/85">
                    <span className="mr-1.5 font-sans font-bold text-white/40">{i + 1}</span>
                    {s.text}
                  </span>
                </li>
              ))}
            </ol>
            <button
              type="button"
              onClick={(e) => { e.currentTarget.blur(); setShowGuide(false); }}
              className="glass pulse-red mt-5 w-full rounded-full py-3 text-[15px] font-bold tracking-[0.25em] active:scale-[0.98]"
            >
              知道了
            </button>
          </div>
        </div>
      )}
    </>
  );
}
