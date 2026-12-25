// 安卓模拟器内 Capacitor App 自测：经 WebView DevTools 协议驱动真实 App 界面建房，
// 证明原生壳内信令（线上域名绝对地址）可达并能建房。用法: node scripts/cdp-create-room.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:9222/json')).json();
      const page = list.find((t) => t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* retry */ }
    await sleep(2000);
  }
  throw new Error('no webview target');
}

const target = await getTarget();
console.log('target', target.url, target.title);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
function send(method, params = {}) {
  return new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
}

await send('Runtime.enable');
// 等游戏加载（主页出现创建房间按钮）
let ready = false;
for (let i = 0; i < 90; i++) {
  ready = await evalJs(`[...document.querySelectorAll('button')].some(b=>b.textContent.includes('创建房间'))`).catch(() => false);
  if (ready) break;
  await sleep(2000);
}
console.log('menu ready', ready);
if (!ready) { console.log('body:', await evalJs('document.body.innerText.slice(0,500)')); process.exit(1); }

// 填昵称并点创建房间（React 受控输入用原生 setter+input 事件）
await evalJs(`(() => {
  const input = document.querySelector('input[placeholder="你的昵称"]');
  if (input) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '安卓模拟器');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const btn = [...document.querySelectorAll('button')].filter(b=>b.textContent.includes('创建房间')).pop();
  btn.scrollIntoView(); btn.click();
  return 'clicked';
})()`);

let code = '';
for (let i = 0; i < 60; i++) {
  code = await evalJs(`window.__mp && window.__mp.code || ''`).catch(() => '');
  if (/^\d{6}$/.test(code)) break;
  await sleep(2000);
}
console.log('room code', code);
console.log('mp state', JSON.stringify(await evalJs(`window.__mp`)));
if (!/^\d{6}$/.test(code)) process.exit(1);
console.log('PASS android app created room via online signaling', code);
ws.close();
process.exit(0);
