#!/usr/bin/env bash
# Build hosted mode (docs/service-discovery.html) into dist/hosted: static files only, which any
# web host can serve (it must use HTTPS: browsers only allow USB and Bluetooth on secure pages).
# The site works from any folder of the host, not only its root.
# Needs Rust (from rustup, which adds the wasm32 target here), a C linker and python3.
# Try it: python3 -m http.server -d dist/hosted 8080, then open http://localhost:8080 in
# Chrome or Edge (localhost counts as a secure page, so USB and Bluetooth are allowed).
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export PATH="$HOME/.cargo/bin:$PATH"
die() { echo "build-hosted: $*" >&2; exit 1; }
command -v cargo >/dev/null || die 'Rust is not installed; see INSTALL.md (Hosted mode) or run scripts/install-hosted.sh'
command -v python3 >/dev/null || die 'python3 is needed (sudo apt-get install python3)'
command -v cc >/dev/null || die 'a C linker is needed (sudo apt-get install build-essential)'
if command -v rustup >/dev/null; then
  rustup target list --installed | grep -qx wasm32-unknown-unknown || rustup target add wasm32-unknown-unknown
fi
cargo build --manifest-path hosted/Cargo.toml --release --locked --target wasm32-unknown-unknown
out=dist/hosted
rm -rf "$out"
mkdir -p "$out/assets" "$out/fonts" "$out/browser"

# The interface: the same files the installed service serves (src/web.rs, ASSETS).
cp web/channel-audio.js web/app.js web/button-shortcuts.js web/global-search.js "$out/"
cp web/assets/*.png "$out/assets/"
cp assets/fonts/Lora-Variable.ttf web/fonts/Ubuntu-Light.ttf "$out/fonts/"
# Themes made with the theme tool live next to an installed service; a hosted site has none.
echo '{}' >"$out/custom-themes.json"
: >"$out/custom-themes.css"

# The browser side: the service compiled to WebAssembly and the page's USB and Bluetooth links.
cp web/hosted/core.js web/hosted/transports.js web/hosted/hosted.js web/hosted/ticker.js \
   hosted/target/wasm32-unknown-unknown/release/farscape_hosted.wasm "$out/browser/"
# The Phase 0 radio test page, which reports what a radio answers.
cp web/hosted/probe.js web/hosted/spike.js "$out/browser/"
sed -e 's#src="\([a-z]*\.js\)"#src="browser/\1"#' web/hosted/index.html >"$out/radio-test.html"
sed -i -e "s#loadCore('farscape_hosted.wasm')#loadCore('browser/farscape_hosted.wasm')#" "$out/browser/spike.js"

# Short content hashes, so browsers fetch a file again once it changes.
v() { sha256sum "$1" | cut -c1-10; }

# The page: absolute paths become relative ones, and the hosted scripts load before app.js
# (deferred scripts run in order) so their fetch handler is in place when app.js starts.
python3 - "$out" "$(v "$out/app.js")" "$(v "$out/browser/core.js")" \
  "$(v "$out/browser/transports.js")" "$(v "$out/browser/hosted.js")" "$(v "$out/browser/farscape_hosted.wasm")" <<'PY'
import json, re, sys
out, app_v, core_v, tr_v, hosted_v, wasm_v = sys.argv[1:]
page = open('web/index.html', encoding='utf-8').read()
page = page.replace('"/assets/', '"assets/').replace("'/assets/", "'assets/").replace('"/manifest.webmanifest"', '"manifest.webmanifest"')
assert '/assets/' not in page, 'an absolute asset path is left'
csp = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; "
       "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'")
head = '<meta charset="utf-8">'
assert head in page, 'charset meta not found'
page = page.replace(head, head + '\n<meta http-equiv="Content-Security-Policy" content="' + csp + '">', 1)
hosted = ('<script src="browser/core.js?v=%s" defer></script><script src="browser/transports.js?v=%s" defer></script>'
          '<script src="browser/hosted.js?v=%s" data-wasm-version="%s" defer></script>') % (core_v, tr_v, hosted_v, wasm_v)
app = re.search(r'<script src="app\.js[^"]*" defer></script>', page)
assert app, 'app.js script tag not found'
page = page[:app.start()] + hosted + '<script src="app.js?v=%s" defer></script>' % app_v + page[app.end():]
open(out + '/index.html', 'w', encoding='utf-8').write(page)

manifest = json.load(open('web/manifest.webmanifest', encoding='utf-8'))
manifest['start_url'] = './'
manifest['scope'] = './'
for icon in manifest['icons']:
    icon['src'] = icon['src'].lstrip('/')
json.dump(manifest, open(out + '/manifest.webmanifest', 'w', encoding='utf-8'), indent=2)
PY

# The service worker keeps the site working offline once visited (network first, so an update
# shows on the next visit that reaches the host).
version=$(cat "$out/index.html" "$out"/*.js "$out"/browser/* | sha256sum | cut -c1-12)
sed -e "s/__VERSION__/$version/" web/hosted/sw.js >"$out/sw.js"
echo "Built $out ($(du -sh "$out" | cut -f1))"
