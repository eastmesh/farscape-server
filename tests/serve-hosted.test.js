"use strict";
// scripts/serve-hosted.py: the file server a reverse proxy forwards hosted mode to.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

test('serves the site with the right types and caching, and nothing else', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farscape-serve-'));
  fs.mkdirSync(path.join(dir, 'browser'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>x</title>');
  fs.writeFileSync(path.join(dir, 'sw.js'), '');
  fs.writeFileSync(path.join(dir, 'browser/farscape_hosted.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d]));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn('python3', [path.join(__dirname, '../scripts/serve-hosted.py'), '--dir', dir, '--bind', `127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((res, rej) => { server.stdout.once('data', res); server.once('exit', c => rej(new Error('exited ' + c))); });
    const get = p => fetch(`http://127.0.0.1:${port}${p}`);
    const page = await get('/');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await get('/sw.js')).headers.get('cache-control'), 'no-cache');
    const wasm = await get('/browser/farscape_hosted.wasm?v=abc');
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.equal(wasm.headers.get('cache-control'), 'max-age=3600');
    assert.equal((await get('/browser/')).status, 404, 'no folder listings');
    const missing = await get('/../../etc/passwd');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
  } finally {
    server.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
