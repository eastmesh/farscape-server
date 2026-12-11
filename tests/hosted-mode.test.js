"use strict";
// Hosted mode, Phase 0: the WebAssembly radio core, the Web Serial and Web Bluetooth links and
// the read-only probe, against a simulated radio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadCore, splitFrames } = require('../web/hosted/core.js');
const { SerialLink, BleLink, probeLink, support, portName } = require('../web/hosted/transports.js');
const { probe, report } = require('../web/hosted/probe.js');
const { serialPort, bleDevice, channelPost } = require('./fake-radio.js');

const root = path.join(__dirname, '..');
const wasmPath = path.join(root, 'hosted/target/wasm32-unknown-unknown/release/farscape_hosted.wasm');

// Build the core (a no-op when it is up to date). Skips where the wasm32 target isn't installed.
let buildError = null;
try {
  execFileSync('cargo', ['build', '--quiet', '--manifest-path', 'hosted/Cargo.toml', '--release', '--target', 'wasm32-unknown-unknown'], { cwd: root, stdio: 'pipe' });
} catch (e) {
  buildError = String(e.stderr || e.message).split('\n').find(l => l.trim()) || 'build failed';
}
const skip = buildError ? `radio core not built (${buildError}); run: rustup target add wasm32-unknown-unknown` : false;
const core = () => loadCore(fs.readFileSync(wasmPath));

test('core decodes serial frames split across reads and builds commands', { skip }, async () => {
  const c = await core();
  assert.deepEqual([...c.command({ op: 'device_query' })], [22, 3]);
  assert.deepEqual([...c.serialWrap(Uint8Array.of(22, 3))], [0x3C, 2, 0, 22, 3]);
  assert.throws(() => c.command({ op: 'factory_reset' }), /unknown op/);
  const frame = Uint8Array.of(0x3E, 2, 0, 0xFE, 0x83);
  assert.equal(c.pushSerial(frame.slice(0, 2)), 0);
  assert.equal(c.pushSerial(frame.slice(2)), 1);
  assert.deepEqual(c.takeEvents(), [{ type: 'other', code: 0xFE }]);
  assert.deepEqual(c.takeEvents(), []);
});

test('core formats times with the page clock and time zone', { skip }, async () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Asia/Kolkata'; // UTC+5:30, so a missing offset can't pass by accident
  try {
    const c = await core();
    const t = 1_600_000_000; // 2020-09-13 12:26:40 UTC
    c.pushFrame(Uint8Array.of(9, t & 255, t >> 8 & 255, t >> 16 & 255, t >>> 24)); // RESP_CURR_TIME
    const [ev] = c.takeEvents();
    assert.deepEqual(ev, { type: 'time', t, text: '2020-09-13 17:56' });
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('probe over Web Serial reads the radio, channels and contacts', { skip }, async () => {
  const port = serialPort({ pushBetween: true });
  const link = probeLink(await new SerialLink().open(port), await core());
  const logs = [];
  const r = await probe(link, { log: m => logs.push(m), timeoutMs: 2000 });
  assert.deepEqual(port.opened, { baudRate: 115200 });
  assert.deepEqual(r.errors, []);
  assert.equal(r.device.model, 'Simulated T-Echo');
  assert.equal(r.device.max_channels, 8);
  assert.equal(r.self.name, 'Desk Node');
  assert.equal(r.battery.mv, 0x0F10);
  assert.deepEqual(r.channels, [{ idx: 0, name: 'Public' }, { idx: 1, name: '#test' }]);
  assert.deepEqual(r.contacts.map(c => [c.name, c.kind, c.route]), [
    ['Alice', 'Companion', 'flood'], ['Hilltop Repeater', 'Repeater', '2 hops: 5a,7c'], ['Village Room', 'Room server', '1 hop: 5a'],
  ]);
  // Read-only: only queries went to the radio.
  assert.deepEqual([...new Set(port.sent.map(f => f[0]))], [22, 1, 20, 31, 4]);
  assert.match(logs.at(-1), /3 contacts and 2 channels/);

  const text = report(r, { userAgent: 'TestBrowser/1', transport: 'USB (Web Serial)', note: 'Linux' });
  assert.match(text, /Result: OK/);
  assert.match(text, /Contacts: 3, channels: 2/);
  assert.doesNotMatch(text, /Alice|Desk Node|a0a0/, 'the report holds no names or keys');

  let closed;
  link.onClose = e => { closed = e; };
  port.unplug();
  await new Promise(r => setTimeout(r, 20));
  assert.match(closed.message, /disconnected/);
});

test('probe over Web Bluetooth sends one frame per write', { skip }, async () => {
  const dev = bleDevice();
  const statuses = [];
  const link = probeLink(await new BleLink().open(dev, null, s => statuses.push(s)), await core());
  const r = await probe(link, { timeoutMs: 2000 });
  assert.deepEqual(r.errors, []);
  assert.equal(r.contacts.length, 3);
  assert.deepEqual([...dev.sent[0]], [22, 3], 'unwrapped frames, no serial header');
  assert.ok(statuses.some(s => /PIN/.test(s)));
  let closed = 'open';
  link.onClose = e => { closed = e; };
  await link.close();
  assert.equal(closed, null, 'closing on purpose is not an error');
});

test('a radio that stops answering is reported, not waited on forever', { skip }, async () => {
  const c = await core();
  const link = { onEvents: null, command: async () => {} };
  link.command = async req => { c.command(req); };
  const r = await probe(link, { timeoutMs: 30 });
  assert.equal(r.device, null);
  assert.deepEqual(r.errors, ['Device info: no reply']);
  assert.match(report(r, { userAgent: 'x', transport: 'USB' }), /Result: problems/);
});

/** Run a service against a Web Serial port the way the page will: data in, tick, frames out. */
async function runService(core, port, name) {
  const s = core.service;
  await port.open({ baudRate: 115200 });
  const reader = port.readable.getReader(), writer = port.writable.getWriter();
  let open = true;
  (async () => { for (;;) { const r = await reader.read(); if (r.done) break; s.linkData(r.value); } open = false; })();
  s.linkOpen('serial', name);
  const pump = async () => { s.tick(); const out = s.linkTake(); if (out.length) await writer.write(out); };
  const until = async (what, ok, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      await pump();
      const state = JSON.parse(s.state());
      if (ok(state)) return state;
      if (Date.now() > end) assert.fail(`timed out waiting for ${what}: ${JSON.stringify({ channels: state.channels, contacts: state.contacts }).slice(0, 900)}`);
      await new Promise(r => setTimeout(r, 5));
    }
  };
  return { until, pump, isOpen: () => open };
}

test('the whole service runs in the browser build: connect, sync, send, and keep history', { skip }, async () => {
  const core = await loadCore(fs.readFileSync(wasmPath));
  const s = core.service;
  s.start();
  assert.equal(JSON.parse(s.state()).connection, 'Disconnected');
  assert.deepEqual(s.action({ op: 'connect', transport: 'serial', endpoint: 'x' }), { status: 400, body: { error: 'Use Connect radio to choose your radio' } });

  const opts = { messages: [channelPost(0, 'Gary: Good morning mesh!', 1_790_000_000)] };
  const port = serialPort(opts);
  const run = await runService(core, port, 'Simulated T-Echo');
  const ready = await run.until('channels, contacts and the queued post', st =>
    st.channelSyncReady && st.contacts.length === 2 && st.channels.some(c => c.messages.length));
  assert.equal(ready.connection, 'Connected');
  assert.deepEqual(ready.link.target, { kind: 'serial', endpoint: 'Simulated T-Echo', name: 'Simulated T-Echo', page: true });
  assert.equal(ready.radio.name, 'Desk Node');
  assert.deepEqual(ready.channels.map(c => c.name), ['Public', '#test']);
  // Only companions and rooms are conversations; the repeater is in Settings → Contacts.
  assert.deepEqual(ready.contacts.map(c => [c.name, c.kind]), [['Alice', 'dm'], ['Village Room', 'room']]);
  assert.equal(JSON.parse(s.contacts()).contacts.length, 3);
  const pub = ready.channels.find(c => c.name === 'Public');
  assert.equal(pub.messages[0][3], 'Good morning mesh!');
  assert.equal(pub.messages[0][2], 'Gary');

  // Same request and answer as POST /api/action.
  assert.deepEqual(s.action({ op: 'send', destination: pub.id, text: 'Hello from the browser' }), { status: 202, body: { accepted: true, changes: [] } });
  await run.until('the post to reach the radio', () => (opts.channelPosts || []).length > 0);
  assert.deepEqual(opts.channelPosts, ['Hello from the browser']);
  const sent = await run.until('the post to show as sent', st => st.channels.find(c => c.id === pub.id).messages.some(m => m[3] === 'Hello from the browser' && m[5] !== 'Sending'));
  assert.ok(sent);

  // What the page would save to IndexedDB: history, the contact and channel caches, the conversation numbers.
  const files = new Map(s.takeFiles());
  const history = [...files].find(([p]) => /history-[0-9a-f]+\.log$/.test(p));
  assert.ok(history, [...files.keys()].join(', '));
  assert.match(new TextDecoder().decode(history[1]), /Hello from the browser/);
  assert.ok([...files.keys()].some(p => p.endsWith('web-conversation-ids.json')));
  assert.deepEqual(s.takeFiles(), [], 'nothing changed since');

  // The radio is unplugged: the service sees the link close and doesn't try to reopen it itself.
  port.unplug();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(run.isOpen(), false);
  s.linkClosed('The radio was disconnected');
  const closed = await run.until('the link to close', st => st.connection === 'Disconnected');
  assert.equal(closed.link.lastError, 'The radio was disconnected');

  // A new visit: saved files come back first, and the history is there before any radio connects.
  const again = await loadCore(fs.readFileSync(wasmPath));
  for (const [p, bytes] of files) if (bytes) again.service.loadFile(p, bytes);
  again.service.start();
  const ids = JSON.parse(again.service.state());
  assert.equal(ids.connection, 'Disconnected');
  const reopened = await runService(again, serialPort(), 'Simulated T-Echo');
  const back = await reopened.until('the channels again', st => st.channelSyncReady);
  const pubAgain = back.channels.find(c => c.name === 'Public');
  assert.equal(pubAgain.id, pub.id, 'conversation numbers are kept');
  assert.deepEqual(pubAgain.messages.map(m => m[3]).sort(), ['Good morning mesh!', 'Hello from the browser']);
});

test('frames for Bluetooth are split out of the serial framing', () => {
  assert.deepEqual(splitFrames(Uint8Array.of(0x3C, 2, 0, 22, 3, 0x3C, 1, 0, 1)).map(f => [...f]), [[22, 3], [1]]);
  assert.deepEqual(splitFrames(new Uint8Array(0)), []);
});

test('USB radios are named by their USB ids', () => {
  assert.equal(portName({ getInfo: () => ({ usbVendorId: 0x239a, usbProductId: 0x8029 }) }), 'USB radio 239a:8029');
  assert.equal(portName({ getInfo: () => ({}) }), 'USB radio');
});

test('support needs a secure page and the device APIs', () => {
  assert.deepEqual(support({}), { secure: true, usb: false, bluetooth: false });
  assert.deepEqual(support({ serial: {}, bluetooth: {} }), { secure: true, usb: true, bluetooth: true });
});
