"use strict";
// Hosted mode, Phase 0: the WebAssembly radio core, the Web Serial and Web Bluetooth links and
// the read-only probe, against a simulated radio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadCore } = require('../web/hosted/core.js');
const { SerialLink, BleLink, support } = require('../web/hosted/transports.js');
const { probe, report } = require('../web/hosted/probe.js');
const { serialPort, bleDevice } = require('./fake-radio.js');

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
  const link = await new SerialLink(await core()).open(port);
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
  const link = await new BleLink(await core()).open(dev, null, s => statuses.push(s));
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

test('support needs a secure page and the device APIs', () => {
  assert.deepEqual(support({}), { secure: true, usb: false, bluetooth: false });
  assert.deepEqual(support({ serial: {}, bluetooth: {} }), { secure: true, usb: true, bluetooth: true });
});
