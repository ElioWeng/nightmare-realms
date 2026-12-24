/**
 * 极简 MQTT 3.1.1 客户端（WebSocket，QoS 0）：只做联机备用信令的
 * CONNECT / SUBSCRIBE / PUBLISH / PING，不引入 mqtt.js 大包。
 * 公共 broker 列表逐个尝试（EMQX / HiveMQ / Mosquitto），
 * 官方 PeerJS 云信令在部分网络（如大陆）连不上时自动切换到这里。
 */

export const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

function encodeRemainingLength(len: number): number[] {
  const out: number[] = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return out;
}

function encodeString(s: string): number[] {
  const bytes = new TextEncoder().encode(s);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

function packet(typeFlags: number, body: number[]): Uint8Array {
  return new Uint8Array([typeFlags, ...encodeRemainingLength(body.length), ...body]);
}

export class MiniMqtt {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, (payload: string) => void>();
  private pingTimer = 0;
  private packetId = 1;
  closed = false;
  broker = '';

  /** 逐个 broker 尝试连接，全部失败抛错（带最后错误） */
  static async connectAny(
    onStatus?: (text: string) => void,
    perBrokerTimeoutMs = 7000,
  ): Promise<MiniMqtt> {
    let lastErr: Error | null = null;
    for (const url of MQTT_BROKERS) {
      try {
        onStatus?.(`正在连接备用信令（${new URL(url).hostname}）…`);
        const client = new MiniMqtt();
        await client.connect(url, perBrokerTimeoutMs);
        client.broker = url;
        return client;
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e));
      }
    }
    throw new Error(`备用信令也连不上（${lastErr?.message ?? '未知'}），请换网络重试或用手动邀请码`);
  }

  private connect(url: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error('连接超时'));
      }, timeoutMs);
      let settled = false;
      ws.onopen = () => {
        const clientId = `nr-${Math.random().toString(36).slice(2, 12)}`;
        const body = [
          ...encodeString('MQTT'), 4, 0x02, 0, 30, // level4, clean session, keepalive 30s
          ...encodeString(clientId),
        ];
        ws.send(packet(0x10, body));
      };
      ws.onmessage = (ev: MessageEvent) => {
        const data = new Uint8Array(ev.data as ArrayBuffer);
        this.handleData(data, () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this.pingTimer = window.setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) ws.send(packet(0xc0, []));
            }, 20000);
            resolve();
          }
        });
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('WebSocket 错误'));
        }
      };
      ws.onclose = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('连接被关闭'));
        }
      };
    });
  }

  private buffer = new Uint8Array(0);

  private handleData(chunk: Uint8Array, onConnack: () => void) {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
    for (;;) {
      if (this.buffer.length < 2) return;
      // 解析 remaining length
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
      const body = this.buffer.slice(idx, idx + remaining);
      this.buffer = this.buffer.slice(idx + remaining);
      if (type === 2) { // CONNACK
        onConnack();
      } else if (type === 3) { // PUBLISH
        const topicLen = (body[0] << 8) | body[1];
        const topic = new TextDecoder().decode(body.slice(2, 2 + topicLen));
        const payload = new TextDecoder().decode(body.slice(2 + topicLen));
        this.handlers.get(topic)?.(payload);
      }
      // SUBACK(9)/PINGRESP(13) 忽略
    }
  }

  subscribe(topic: string, handler: (payload: string) => void) {
    this.handlers.set(topic, handler);
    const id = this.packetId++;
    const body = [(id >> 8) & 0xff, id & 0xff, ...encodeString(topic), 0];
    this.ws?.send(packet(0x82, body));
  }

  publish(topic: string, payload: string, retain = false) {
    const body = [...encodeString(topic), ...new TextEncoder().encode(payload)];
    this.ws?.send(packet(retain ? 0x31 : 0x30, body));
  }

  close() {
    this.closed = true;
    window.clearInterval(this.pingTimer);
    try {
      this.ws?.send(packet(0xe0, []));
      this.ws?.close();
    } catch { /* ignore */ }
    this.ws = null;
  }
}
