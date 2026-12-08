# Working on Farscape

## Browser compatibility: check every web change

The web UI supports current browsers natively and older ones back to iOS/iPadOS 15 (Safari 15.0)
through `web/compat.js` (see "Browser support" in README.md). When adding or changing code in `web/`:

1. **Check what it relies on.** For each new browser feature (CSS property or function, DOM API,
   event property, JS syntax), check it exists in Safari 15.0. If it does not, either write it
   another way that works everywhere, or add a fallback to `web/compat.js` that runs only where
   the feature is missing.
2. **Prefer one code path.** Only keep a separate compatibility path when the modern one is
   clearly better. If the fallback works as well everywhere, use it everywhere.
3. **Don't trust input details that vary by device.** Touch browsers report clicks differently
   (iOS Safari does not count taps in `click.detail`), so time double-clicks and double-taps
   yourself, as the message bubbles and track emojis do.
4. **Test both modes.** Exercise the feature in a browser normally and with `?compat=legacy`,
   which forces every fallback on, with a mouse and with touch (`hasTouch`).
5. **Say what you checked.** When reporting a change, state whether it needed a fallback.

## Hosted mode: keep the shared core building for the browser

The library (`src/lib.rs`) is also compiled to WebAssembly for hosted mode (see `hosted/` and
docs/service-discovery.html). `app.rs`, `service.rs`, `store.rs`, `proto.rs`, `util.rs`,
`files.rs`, `clock.rs` and `link/mod.rs` are shared; `web.rs`, the native transports, `kindle.rs`,
`eink.rs` and `themes.rs` are native-only. In shared code:

1. **No direct OS calls.** Use `files::` for files, `clock::Instant` for timers, `util::now()` for
   the time and `util::random()` for random bytes. `std::fs`, `std::time::Instant`,
   `SystemTime::now()`, threads and `getrandom` don't work in the browser.
2. **Page API logic goes in `service.rs`,** not in `web.rs`'s HTTP loop, so hosted mode gets it too.
   Only what needs a native install (scanning for radios, updates, server-side profiles, e-reader
   pages) belongs in `web.rs`.
3. **Check the browser build:** `cargo build --lib --target wasm32-unknown-unknown` (after
   `rustup target add wasm32-unknown-unknown`), and the hosted tests below.

## Tests

- Web: `cd web && node --test *.test.js`
- Rust: `cargo test`
- Hosted mode: `cargo test --manifest-path hosted/Cargo.toml`, `node --test tests/hosted-mode.test.js` and
  `node --test tests/hosted-ui.test.js` (the built site in Chromium; `web/hosted/hosted.js` adapts the page, so
  check it there when changing Settings → Connection or the `/api/` calls in `app.js`)

Many web tests run a slice of `web/app.js` in a `vm` sandbox; a new global the slice reads must be
added to that test's context.
