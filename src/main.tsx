import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

try {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
  (window as unknown as { __nightmareMounted?: boolean }).__nightmareMounted = true;
  requestAnimationFrame(() => document.getElementById('boot')?.remove());
} catch (err) {
  const w = window as unknown as { __bootError?: (m: string) => void };
  w.__bootError?.(err instanceof Error ? err.message : '未知错误');
  throw err;
}

// PWA：仅生产环境注册 Service Worker（离线缓存壳 + 音频，HTML network-first 不卡旧版）
const viteEnv = (import.meta as unknown as {
  env?: { PROD?: boolean; BASE_URL?: string };
}).env;
const isNativeShell = (() => {
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return !!cap?.isNativePlatform?.() || window.location.protocol === 'capacitor:' || window.location.protocol === 'file:';
  } catch { return false; }
})();
// 原生壳禁用 SW：capacitor:// 下 SW 拦截/缓存旧壳资源是双端启动异常嫌疑之一
if (viteEnv?.PROD && !isNativeShell && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = viteEnv.BASE_URL || './';
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .catch(() => { /* SW 注册失败不影响游戏本身 */ });
  });
}
