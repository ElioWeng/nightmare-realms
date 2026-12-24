/**
 * 同域名信令中转（Vercel Serverless）：浏览器只跟本站域名通信
 * （网站能打开 = 信令能通，解决 PeerJS 云 broker 大陆连不上的问题），
 * 函数在服务端桥接公共 MQTT broker 做跨实例消息分发与 retained 存活标记。
 *
 * POST /api/signal { box, payload, retain? }  -> 发布一条信令消息
 * GET  /api/signal?box=...&since=N            -> 长轮询取 box 的新消息（最多等 15s）
 * box 形如 nightmare-realms/room/042819 或 nightmare-realms/room/042819/g/<tempId>
 */
import tls from 'node:tls';
import net from 'node:net';

export const config = { maxDuration: 30 };

const BROKERS = [
  { host: 'broker.emqx.io', port: 8883, tls: true },
  { host: 'broker.hivemq.com', port: 8883, tls: true },
  { host: 'broker.emqx.io', port: 1883, tls: false },
  { host: 'broker.hivemq.com', port: 1883, tls: false },
];
const WS_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const BOX_RE = /^nightmare-realms\/room\/\d{6}(\/g\/[a-z0-9]{4,16})?$/;

// ---------- 极简 MQTT 3.1.1 客户端（QoS 0，TLS） ----------
function encodeRemainingLength(len) {
  const out = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return out;
}
function encodeString(s) {
  const bytes = Buffer.from(s, 'utf8');
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}
function packet(typeFlags, body) {
  return Buffer.from([typeFlags, ...encodeRemainingLength(body.length), ...body]);
}

class MqttBridge {
  constructor() {
    this.socket = null;
    this.connected = false;
    this.connecting = null;
    this.buffer = Buffer.alloc(0);
    this.subscribed = new Set();
    this.packetId = 1;
    this.onMessage = null; // (topic, payloadString) => void
  }

  async ensureConnected() {
    if (this.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      // 并行竞速：TLS/明文、多家 broker 同时试，先连上的用（冷启动省额度也省时间）
      const attempts = [
        ...WS_BROKERS.map((url) => this.connectWs(url)),
        ...BROKERS.map((broker) => this.connect(broker)),
      ];
      const winner = await Promise.any(attempts);
      this.socket = winner;
      this.connected = true;
      for (const topic of this.subscribed) this.sendSubscribe(topic);
      winner.onData((chunk) => this.handleData(chunk, () => {}));
      winner.onClose(() => { this.connected = false; });
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.connected) winner.write(packet(0xc0, []));
      }, 30000);
      this.pingTimer.unref?.();
    })();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  connectWs(url) {
    return new Promise((resolve, reject) => {
      if (typeof WebSocket === 'undefined') { reject(new Error('no websocket')); return; }
      const ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('ws timeout')); }, 8000);
      let settled = false;
      ws.onopen = () => {
        const clientId = `nr-bridge-${Math.random().toString(36).slice(2, 12)}`;
        const body = [...encodeString('MQTT'), 4, 0x02, 0, 60, ...encodeString(clientId)];
        ws.send(packet(0x10, body));
      };
      ws.onmessage = (e) => {
        if (settled) return;
        const buf = Buffer.from(e.data);
        if (buf.length >= 2 && (buf[0] >> 4) === 2) {
          settled = true;
          clearTimeout(timer);
          ws.onmessage = null;
          resolve({
            write: (b) => { if (ws.readyState === 1) ws.send(b); },
            onData: (cb) => { ws.onmessage = (ev) => cb(Buffer.from(ev.data)); },
            onClose: (cb) => { ws.onclose = cb; ws.onerror = cb; },
          });
          if (buf.length > 4) this.handleData(buf.subarray(4), () => {});
        }
      };
      ws.onerror = (e) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('ws error')); }
      };
    });
  }

  connect({ host, port, tls: useTls }) {
    return new Promise((resolve, reject) => {
      const onConnect = () => {
        const clientId = `nr-bridge-${Math.random().toString(36).slice(2, 12)}`;
        const body = [...encodeString('MQTT'), 4, 0x02, 0, 60, ...encodeString(clientId)];
        socket.write(packet(0x10, body));
      };
      const socket = useTls
        ? tls.connect({ host, port, servername: host }, onConnect)
        : net.connect({ host, port }, onConnect);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error('mqtt timeout'));
      }, 8000);
      let settled = false;
      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        if (settled) return; // 赢家后续数据由 ensureConnected 挂的 handler 处理
        buf = Buffer.concat([buf, chunk]);
        // 等 CONNACK（type 2）
        if (buf.length >= 2 && (buf[0] >> 4) === 2) {
          settled = true;
          clearTimeout(timer);
          socket.removeAllListeners('data');
          resolve({
            write: (b) => socket.write(b),
            onData: (cb) => socket.on('data', cb),
            onClose: (cb) => { socket.on('close', cb); socket.on('error', cb); },
          });
          if (buf.length > 4) this.handleData(buf.subarray(4), () => {});
        }
      });
      socket.on('error', (e) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(e);
        }
      });
    });
  }

  handleData(chunk, onConnack) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      let multiplier = 1;
      let remaining = 0;
      let idx = 1;
      let digit = 0;
      do {
        if (idx >= this.buffer.length) return;
        digit = this.buffer[idx++];
        remaining += (digit & 0x7f) * multiplier;
        multiplier *= 128;
      } while ((digit & 0x80) !== 0);
      if (this.buffer.length < idx + remaining) return;
      const type = this.buffer[0] >> 4;
      const body = this.buffer.subarray(idx, idx + remaining);
      this.buffer = this.buffer.subarray(idx + remaining);
      if (type === 2) {
        onConnack();
      } else if (type === 3) {
        const topicLen = (body[0] << 8) | body[1];
        const topic = body.subarray(2, 2 + topicLen).toString('utf8');
        const payload = body.subarray(2 + topicLen).toString('utf8');
        this.onMessage?.(topic, payload);
      }
    }
  }

  sendSubscribe(topic) {
    const id = this.packetId++;
    const body = [(id >> 8) & 0xff, id & 0xff, ...encodeString(topic), 0];
    this.socket?.write(packet(0x82, body));
  }

  async subscribe(topic) {
    await this.ensureConnected();
    if (!this.subscribed.has(topic)) {
      this.subscribed.add(topic);
      this.sendSubscribe(topic);
    }
  }

  async publish(topic, payload, retain = false) {
    await this.ensureConnected();
    const body = [...encodeString(topic), ...Buffer.from(payload, 'utf8')];
    this.socket?.write(packet(retain ? 0x31 : 0x30, body));
  }
}

// ---------- 全局队列（温实例内）+ MQTT 跨实例分发 ----------
const bridge = new MqttBridge();
const queues = new Map(); // box -> { seq, msgs: [{seq,payload,ts}], waiters:Set<fn>, seen:Set }

function queueFor(box) {
  let q = queues.get(box);
  if (!q) {
    q = { seq: 0, msgs: [], waiters: new Set(), seen: new Set() };
    queues.set(box, q);
  }
  return q;
}

function enqueue(box, payload) {
  const q = queueFor(box);
  let id = null;
  try { id = JSON.parse(payload)._id ?? null; } catch { /* 非 JSON 直接入队 */ }
  if (id) {
    if (q.seen.has(id)) return;
    q.seen.add(id);
    if (q.seen.size > 500) q.seen = new Set([...q.seen].slice(-200));
  }
  q.seq += 1;
  q.msgs.push({ seq: q.seq, payload, ts: Date.now() });
  // 只留最近 60 条 / 5 分钟
  const cutoff = Date.now() - 5 * 60 * 1000;
  q.msgs = q.msgs.filter((m) => m.ts > cutoff).slice(-60);
  for (const wake of [...q.waiters]) wake();
}

bridge.onMessage = (topic, payload) => enqueue(topic, payload);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // 软件版原生壳跨域信令（capacitor://localhost -> 本站域名）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  try {
    if (req.method === 'POST') {
      let bodyObj = req.body;
      if (!bodyObj || typeof bodyObj !== 'object') {
        // 手动读流兜底（部分运行时 req.body 未预解析）
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        try { bodyObj = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { bodyObj = {}; }
      }
      const { box, payload, retain } = bodyObj ?? {};
      if (!BOX_RE.test(box ?? '') || typeof payload !== 'string' || payload.length > 65536) {
        res.status(400).json({ error: 'bad request' });
        return;
      }
      // 桥接操作加超时竞速：MQTT 桥异常时本地队列仍可用，绝不挂死请求
      const race5 = (pr) => Promise.race([
        pr, new Promise((r) => setTimeout(r, 5000)),
      ]).catch(() => {});
      await race5(bridge.subscribe(box));
      enqueue(box, payload);
      await race5(bridge.publish(box, payload, !!retain));
      res.status(200).json({ ok: true });
      return;
    }
    if (req.method === 'GET') {
      const box = req.query.box ?? '';
      // GET 发布兜底（部分网络/代理拦 POST）：?box=..&pub=<urlencoded payload>&retain=1
      if (typeof req.query.pub === 'string') {
        const payload = req.query.pub;
        if (!BOX_RE.test(box) || payload.length > 65536) {
          res.status(400).json({ error: 'bad request' });
          return;
        }
        const race5 = (pr) => Promise.race([
          pr, new Promise((r) => setTimeout(r, 5000)),
        ]).catch(() => {});
        await race5(bridge.subscribe(box));
        enqueue(box, payload);
        await race5(bridge.publish(box, payload, req.query.retain === '1'));
        res.status(200).json({ ok: true });
        return;
      }
      const since = Number(req.query.since ?? 0) || 0;
      if (!BOX_RE.test(box)) {
        res.status(400).json({ error: 'bad box' });
        return;
      }
      await Promise.race([
        bridge.subscribe(box),
        new Promise((r) => setTimeout(r, 5000)),
      ]).catch(() => {});
      const q = queueFor(box);
      const collect = () => q.msgs.filter((m) => m.seq > since);
      let msgs = collect();
      if (msgs.length === 0 && req.query.wait !== '0') {
        // 长轮询：等新消息，最多 15 秒
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            q.waiters.delete(wake);
            resolve();
          }, 15000);
          const wake = () => {
            clearTimeout(timer);
            q.waiters.delete(wake);
            resolve();
          };
          q.waiters.add(wake);
        });
        msgs = collect();
      }
      res.status(200).json({
        seq: q.seq,
        msgs: msgs.map((m) => ({ seq: m.seq, payload: m.payload })),
      });
      return;
    }
    res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    res.status(502).json({ error: `signal bridge failed: ${e.message}` });
  }
}
