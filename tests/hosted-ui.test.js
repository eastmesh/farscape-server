"use strict";
// Hosted mode end to end: the built site (scripts/build-hosted.sh) in Chromium, with a simulated
// radio standing in for Web Serial and Web Bluetooth. Covers connecting from Settings, receiving
// and sending, keeping history across a reload, reopening a USB radio by itself, backup and
// restore, the one-tab lock and the unsupported-browser notice; with a mouse and with touch.
// Needs Playwright with Chromium; skips where either is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const site = path.join(root, 'dist/hosted');
let chromium = null, skip = false;
try { ({ chromium } = require('playwright')); } catch (e) { skip = 'Playwright is not installed (npm install --no-save playwright)'; }
if (!skip) {
  try { execFileSync(path.join(root, 'scripts/build-hosted.sh'), { cwd: root, stdio: 'pipe' }); }
  catch (e) { skip = 'hosted site not built: ' + (String(e.stderr || e.message).split('\n').find(l => l.trim()) || 'build failed'); }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css',
  '.wasm': 'application/wasm', '.png': 'image/png', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };
// The site is served from a folder, as on most static hosts, to show it doesn't need the root.
const BASE = '/farscape/';
function serve() {
  return new Promise(res => {
    const server = http.createServer((req, rsp) => {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith(BASE)) { rsp.writeHead(404); rsp.end(); return; }
      let p = path.normalize(path.join(site, decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html'));
      if (p.endsWith(path.sep)) p += 'index.html';
      if (!p.startsWith(site) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { rsp.writeHead(404); rsp.end(); return; }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(rsp);
    });
    server.listen(0, '127.0.0.1', () => res(server));
  });
}

// The simulated radio, in the page: tests/fake-radio.js plus a navigator.serial and
// navigator.bluetooth that hand it out. A USB port chosen once stays "granted" across reloads,
// as Chrome keeps it, so getPorts() returns it.
const fakeRadio = fs.readFileSync(path.join(__dirname, 'fake-radio.js'), 'utf8');
const initScript = `(() => {
  const module = { exports: {} };
  ${fakeRadio}
  const R = module.exports;
  const opts = { messages: [R.channelPost(0, 'Gary: Good morning mesh!', Math.floor(Date.now() / 1000) - 60)] };
  window.__radio = { opts, ports: [] };
  const newPort = () => {
    const p = R.serialPort(opts);
    p.getInfo = () => ({ usbVendorId: 0x239a, usbProductId: 0x8029 });
    window.__radio.ports.push(p);
    return p;
  };
  if (!location.search.includes('nodevices')) {
    // Chromium has its own (getter-only) serial and bluetooth: put the fakes in front of them.
    Object.defineProperty(navigator, 'serial', { configurable: true, value: Object.assign(new EventTarget(), {
      async requestPort() { localStorage.setItem('fakeGranted', '1'); return (window.__radio.port = newPort()); },
      async getPorts() { return localStorage.getItem('fakeGranted') ? [window.__radio.port || (window.__radio.port = newPort())] : []; },
    }) });
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { async requestDevice() { return (window.__radio.ble = R.bleDevice(opts)); } } });
  } else { delete Navigator.prototype.serial; delete Navigator.prototype.bluetooth; }
})();`;

async function openSettings(page, touch) {
  if (touch) await page.tap('#radioButton'); else await page.click('#radioButton');
  await page.waitForSelector('#radio[open]');
  const tab = page.locator('[data-settings-tab="connection"]');
  if (touch) await tab.tap(); else await tab.click();
}
const state = page => page.evaluate(() => window.FarscapeHosted.state());
async function until(page, what, ok, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const st = await state(page);
    if (st && ok(st)) return st;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}: ${JSON.stringify(st && { connection: st.connection, link: st.link }).slice(0, 600)}`);
    await page.waitForTimeout(50);
  }
}

for (const mode of [{ name: 'mouse' }, { name: 'touch', touch: true }]) {
  test(`hosted site with a USB radio (${mode.name})`, { skip, timeout: 120000 }, async () => {
    const server = await serve();
    const url = `http://127.0.0.1:${server.address().port}${BASE}${mode.query || ''}`;
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ hasTouch: !!mode.touch, isMobile: false, acceptDownloads: true });
      await context.addInitScript(initScript);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
      await page.goto(url);
      await page.waitForFunction(() => window.FarscapeHosted && window.FarscapeHosted.state());

      // The service runs from a worker's ticks, which keep coming while the tab is hidden.
      await page.waitForFunction(() => window.FarscapeHosted.clock() === 'worker');

      // Settings → Connection offers USB and Bluetooth, the backup, and the profile Export and Import.
      await openSettings(page, mode.touch);
      assert.deepEqual(await page.$$eval('#transport option', os => os.map(o => o.value)), ['serial', 'ble']);
      assert.ok(await page.isVisible('#hostedData'), 'backup section shown');
      await page.click('[data-settings-tab="profile"]');
      assert.ok(await page.isVisible('#profileExport') && await page.isVisible('#profileImport'), 'profile export and import shown');
      await page.click('[data-settings-tab="connection"]');

      // Connect: the browser's picker (here, the fake) hands over the radio.
      await page.selectOption('#transport', 'serial');
      await page.waitForFunction(() => [...document.querySelectorAll('#devices option')].some(o => o.value === 'new'));
      await page.selectOption('#devices', 'new');
      if (mode.touch) await page.tap('#connect'); else await page.click('#connect');
      const ready = await until(page, 'the radio to sync', st => st.connection === 'Connected' && st.channelSyncReady
        && st.channels.some(c => c.messages.length));
      assert.deepEqual(ready.link.target, { kind: 'serial', endpoint: 'USB radio 239a:8029', name: 'USB radio 239a:8029', page: true });
      await page.keyboard.press('Escape');

      // The received post shows in the interface, and a reply goes out to the radio.
      await page.waitForSelector('text=Good morning mesh!');
      const pub = ready.channels.find(c => c.name === 'Public');
      const sent = await page.evaluate(id => fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'send', destination: id, text: 'Hello from the hosted page' }) }).then(r => r.status), pub.id);
      assert.equal(sent, 202);
      await page.waitForFunction(() => (window.__radio.opts.channelPosts || []).includes('Hello from the hosted page'));
      await page.waitForSelector('text=Hello from the hosted page');

      // A message too long for one MeshCore message shows a dot under the text box for each part it goes out as, and
      // each dot fades once its part has gone out.
      if (mode.touch) await page.tap('#chatTab'); else await page.click('#chatTab');
      await page.waitForFunction(() => !document.querySelector('#draft').disabled && document.querySelector('#destination').textContent.includes('Public'));
      const long = Array.from({ length: 40 }, (_, i) => `part${i}`).join(' ');
      if (mode.touch) await page.tap('#draft'); else await page.click('#draft');
      await page.fill('#draft', long);
      const dots = () => page.evaluate(() => { const row = document.querySelector('#composer > .packet-dots');
        return row && !row.hidden ? [...row.children].map(d => d.classList.contains('sent') ? 'o' : '*').join('') : ''; });
      assert.equal(await dots(), '**', 'two parts, two dots');
      const below = await page.evaluate(() => document.querySelector('#composer > .packet-dots').getBoundingClientRect().top
        >= document.querySelector('#draft').getBoundingClientRect().bottom);
      assert.ok(below, 'the dots sit below the text box');
      await page.press('#draft', 'Enter');
      await page.waitForFunction(() => (window.__radio.opts.channelPosts || []).some(p => p.startsWith('part0 ')));
      await page.waitForFunction(() => document.querySelector('#composer > .packet-dots i.sent'));
      assert.equal(await dots(), 'o*', 'the first part is out, the second waits');
      await page.waitForFunction(() => (window.__radio.opts.channelPosts || []).some(p => p.endsWith(' part39')), null, { timeout: 15000 });
      await page.waitForFunction(() => document.querySelector('#composer > .packet-dots').hidden, null, { timeout: 5000 });

      // Saved to IndexedDB: after a reload the history is back, and the USB radio this site was
      // given reopens with no click.
      await page.evaluate(() => window.FarscapeHosted.save());
      await page.reload();
      await page.waitForFunction(() => window.FarscapeHosted && window.FarscapeHosted.state());
      const back = await until(page, 'the radio to reopen by itself', st => st.connection === 'Connected' && st.channelSyncReady);
      const pubAgain = back.channels.find(c => c.name === 'Public');
      assert.equal(pubAgain.id, pub.id, 'conversation numbers are kept');
      assert.ok(pubAgain.messages.some(m => m[3] === 'Hello from the hosted page'));

      // A second tab is turned away rather than fighting over the radio and the data.
      const second = await context.newPage();
      await second.goto(url);
      await second.waitForSelector('#hostedTabNotice');
      assert.match(await second.textContent('#hostedTabNotice'), /already open in another tab/);
      await second.close();

      // Backup and restore.
      await openSettings(page, mode.touch);
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#hostedBackup')]);
      const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
      assert.equal(backup.format, 'farscape-hosted-data');
      const names = Object.keys(backup.files);
      assert.ok(names.some(n => /history-[0-9a-f]+\.log$/.test(n)), names.join(', '));
      const log = names.find(n => /history-[0-9a-f]+\.log$/.test(n));
      assert.match(Buffer.from(backup.files[log], 'base64').toString(), /Hello from the hosted page/);
      // Restore a copy without the history: the page reloads with the backup's data only.
      delete backup.files[log];
      page.once('dialog', d => d.accept());
      const file = path.join(require('node:os').tmpdir(), `farscape-backup-${process.pid}.json`);
      fs.writeFileSync(file, JSON.stringify(backup));
      await page.setInputFiles('#hostedRestoreFile', file);
      await page.waitForEvent('load');
      fs.unlinkSync(file);
      await page.waitForFunction(() => window.FarscapeHosted && window.FarscapeHosted.state());
      const restored = await until(page, 'the restored data', st => st.connection === 'Connected' && st.channelSyncReady);
      assert.ok(!restored.channels.find(c => c.name === 'Public').messages.some(m => m[3] === 'Hello from the hosted page'));

      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await browser.close();
      server.close();
    }
  });
}

test('hosted site with a Bluetooth radio, and a browser without either', { skip, timeout: 120000 }, async () => {
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ hasTouch: true });
    await context.addInitScript(initScript);
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => window.FarscapeHosted && window.FarscapeHosted.state());
    await openSettings(page, true);
    await page.selectOption('#transport', 'ble');
    await page.waitForFunction(() => [...document.querySelectorAll('#devices option')].some(o => o.value === 'new'));
    await page.selectOption('#devices', 'new');
    await page.tap('#connect');
    const ready = await until(page, 'the Bluetooth radio to sync', st => st.connection === 'Connected' && st.channelSyncReady);
    assert.deepEqual(ready.link.target, { kind: 'ble', endpoint: 'MeshCore-Test', name: 'MeshCore-Test', page: true });
    // Disconnect closes the Bluetooth link too.
    await page.tap('#disconnect');
    await until(page, 'the link to close', st => st.connection === 'Disconnected');
    assert.equal(await page.evaluate(() => window.__radio.ble.gatt.connected), false);
    await context.close();

    const plain = await browser.newContext();
    await plain.addInitScript(initScript);
    const old = await plain.newPage();
    await old.goto(url + '?nodevices');
    await old.waitForSelector('#hostedSupportNotice');
    assert.match(await old.textContent('#hostedSupportNotice'), /can't reach a radio/);
    await plain.close();
  } finally {
    await browser.close();
    server.close();
  }
});
