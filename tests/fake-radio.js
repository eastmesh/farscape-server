"use strict";
// A simulated MeshCore companion radio for hosted-mode tests, answering the read-only
// queries with the same frames as tools/radio_sim.py. It can stand in for a Web Serial port
// (serialPort) or a Web Bluetooth device (bleDevice).

const enc = new TextEncoder();
const pad = (s, n) => { const b = new Uint8Array(n); b.set(enc.encode(s).slice(0, n)); return b; };
const u32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; };
const i32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return b; };
const cat = (...parts) => { const out = []; for (const p of parts) out.push(...(typeof p === 'number' ? [p] : p)); return new Uint8Array(out); };
const key = n => new Uint8Array(32).fill(n);

const CONTACTS = [
  [key(0x11), 1, 1, 0xFF, [], 'Alice'],
  [key(0x22), 2, 0, 2, [0x5A, 0x7C], 'Hilltop Repeater'],
  [key(0x33), 3, 0, 1, [0x5A], 'Village Room'],
];
const CHANNELS = { 0: 'Public', 1: '#test' };

/** A channel post as the radio queues it (RESP_CHANNEL_MSG_V3). */
const channelPost = (idx, text, ts) => cat(17, (-6 * 4) & 255, 0, 0, idx, 2, 0, u32(ts), enc.encode(text));

function reply(frame, opts = {}) {
  const now = 1_790_000_000;
  const queue = opts.messages || (opts.messages = []);
  switch (frame[0]) {
    case 22: return [cat(13, 9, 175, 8, u32(123456), pad('1 Nov 2026', 12), pad('Simulated T-Echo', 40), pad('v1.18.0', 20), 0, 0)];
    case 1: return [cat(5, 1, 20, 22, new Uint8Array(32).fill(0xA0), i32(51507400), i32(-127800), 1, 1, 0, 0, u32(869525), u32(250000), 11, 5, enc.encode('Desk Node'))];
    case 20: return [cat(12, 0x10, 0x0F, u32(100), u32(4096))];
    case 31: {
      const i = frame[1];
      const extra = opts.pushBetween ? [cat(0x83)] : [];
      // Empty slots have no name and an all-zero key.
      return extra.concat([i < 8 ? cat(18, i, pad(CHANNELS[i] || '', 32), new Uint8Array(16).fill(CHANNELS[i] ? i + 1 : 0)) : cat(1, 2)]);
    }
    case 4: return [cat(2, u32(CONTACTS.length)),
      ...CONTACTS.map(([pk, t, fl, pl, path, name]) => cat(3, pk, t, fl, pl, Uint8Array.from({ length: 64 }, (_, j) => path[j] || 0), pad(name, 32), u32(now - 600), i32(51500000), i32(-120000), u32(now))),
      cat(4, u32(now)), ...(queue.length ? [cat(0x83)] : [])]; // then "messages waiting"
    case 10: return [queue.length ? queue.shift() : cat(10)];
    case 3: opts.channelPosts = (opts.channelPosts || []).concat([new TextDecoder().decode(frame.slice(7))]); return [cat(0)];
    default: return [cat(0)]; // OK, as tools/radio_sim.py answers
  }
}

/** A Web Serial port: '<' len16 frames in, '>' len16 frames out, with boot text first. */
function serialPort(opts = {}) {
  const sent = [];
  let ctl, buf = [];
  const port = {
    sent,
    opened: null,
    async open(o) { port.opened = o; },
    async close() {},
    readable: new ReadableStream({ start(c) { ctl = c; c.enqueue(enc.encode('boot: ok\r\n')); } }),
    writable: new WritableStream({
      write(chunk) {
        buf.push(...chunk);
        while (buf.length >= 3 && buf[0] === 0x3C) {
          const len = buf[1] | buf[2] << 8;
          if (buf.length < 3 + len) break;
          const f = Uint8Array.from(buf.slice(3, 3 + len));
          buf = buf.slice(3 + len);
          sent.push(f);
          // Split each reply across two reads, as a real port often does.
          for (const r of reply(f, opts)) {
            const w = cat(0x3E, r.length & 255, r.length >> 8, r);
            const cut = Math.max(1, w.length >> 1);
            setTimeout(() => { if (port.unplugged) return; ctl.enqueue(w.slice(0, cut)); ctl.enqueue(w.slice(cut)); }, 1);
          }
        }
      },
    }),
    unplug() { port.unplugged = true; ctl.close(); },
  };
  return port;
}

/** A Web Bluetooth device exposing the Nordic UART service: one frame per write/notification. */
function bleDevice(opts = {}) {
  const sent = [], listeners = {}, devListeners = {};
  const tx = {
    addEventListener(t, f) { listeners[t] = f; },
    async startNotifications() { tx.notifying = true; },
  };
  const rx = {
    async writeValueWithResponse(f) {
      if (!tx.notifying) throw new Error('not subscribed');
      sent.push(Uint8Array.from(f));
      for (const r of reply(f, opts)) setTimeout(() => listeners.characteristicvaluechanged({ target: { value: new DataView(r.buffer) } }), 1);
    },
  };
  const device = {
    name: 'MeshCore-Test', sent,
    addEventListener(t, f) { devListeners[t] = f; },
    gatt: {
      connected: false,
      async connect() { device.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristic: async u => (u.startsWith('6e400002') ? rx : tx) }) }; },
      disconnect() { device.gatt.connected = false; devListeners.gattserverdisconnected && devListeners.gattserverdisconnected(); },
    },
  };
  return device;
}

module.exports = { serialPort, bleDevice, channelPost };
