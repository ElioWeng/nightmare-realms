import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// PWA：仅生产环境注册 Service Worker（离线缓存壳 + 音频，HTML network-first 不卡旧版）
const viteEnv = (import.meta as unknown as {
  env?: { PROD?: boolean; BASE_URL?: string };
}).env;
if (viteEnv?.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = viteEnv.BASE_URL || './';
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .catch(() => { /* SW 注册失败不影响游戏本身 */ });
  });
}
