# Working on Farscape

## What this is

Farscape runs entirely in the browser and is hosted as static files (see README.md). Each visitor's
browser runs the companion service, compiled to WebAssembly, and talks to their own radio over Web
Serial (USB) or Web Bluetooth. There is no server-side code: don't add any, and don't add features
that need one (the server must stay a plain static file host).

- `src/` is the companion service, built for `wasm32-unknown-unknown` by `hosted/` and natively for
  `cargo test`. Use `files::` for files, `clock::Instant` for timers, `util::now()` for the time and
  `util::random()` for random bytes: `std::fs`, `std::time::Instant`, `SystemTime::now()`, threads and
  `getrandom` don't work in the browser. Check `cargo build --lib --target wasm32-unknown-unknown`.
- Page API logic goes in `service.rs`; `hosted/src/page.rs` and `web/hosted/hosted.js` connect it to
  the page's `/api/` requests.
- `web/` is the page; `web/hosted/` holds the browser side (core loader, transports, IndexedDB storage).
  `scripts/build-hosted.sh` builds the site into `dist/hosted`.

## Browsers: check every web change

Connecting a radio needs Chromium (Chrome/Edge 111+, Chrome on Android for Bluetooth). Other browsers
must still load the page and show its notice, so keep to what Safari 16.2 and Firefox 113 support too.
When adding or changing code in `web/`:

1. **Use only what those browsers support.** There is no compatibility layer for older ones.
2. **Don't trust input details that vary by device.** Touch browsers report clicks differently
   (iOS Safari does not count taps in `click.detail`), so time double-clicks and double-taps
   yourself, as the message bubbles and track emojis do.
3. **Test with a mouse and with touch** (`hasTouch`), in the built site (`tests/hosted-ui.test.js`).

## Tests

- Web: `cd web && node --test *.test.js`
- Rust: `cargo test`
- Browser build: `cargo test --manifest-path hosted/Cargo.toml`, `node --test tests/hosted-mode.test.js`,
  `node --test tests/serve-hosted.test.js` and `node --test tests/hosted-ui.test.js` (the built site in
  Chromium against a simulated radio; run it when changing Settings → Connection or the `/api/` calls)
- Container: `docker compose up -d --build --wait` (`Dockerfile`, `compose.yaml`; CI builds and runs it)

Many web tests run a slice of `web/app.js` in a `vm` sandbox; a new global the slice reads must be
added to that test's context.
