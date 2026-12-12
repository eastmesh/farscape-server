#!/usr/bin/env bash
# Build Farscape into dist/hosted: static files only, which any web host can serve (it must use
# HTTPS: browsers only allow USB and Bluetooth on secure pages).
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

# The interface.
cp web/color-picker.js web/channel-audio.js web/notifications.js web/app.js web/repeater-admin.js web/button-shortcuts.js web/global-search.js web/manifest.webmanifest "$out/"
cp web/assets/*.png "$out/assets/"
# The licence and the notices for the code and fonts the site ships.
cp LICENSE THIRD-PARTY-NOTICES.txt "$out/"
cp assets/fonts/Lora-Variable.ttf web/fonts/Ubuntu-Light.ttf "$out/fonts/"
# Themes made with the Farscape theme tool: put custom-themes.json and custom-themes.css in web/
# to offer them to every visitor; otherwise there are none.
if [[ -f web/custom-themes.json ]]; then cp web/custom-themes.json "$out/"; else echo '{}' >"$out/custom-themes.json"; fi
if [[ -f web/custom-themes.css ]]; then cp web/custom-themes.css "$out/"; else : >"$out/custom-themes.css"; fi

# The browser side: the service compiled to WebAssembly and the page's USB and Bluetooth links.
cp web/hosted/core.js web/hosted/transports.js web/hosted/hosted.js web/hosted/ticker.js \
   hosted/target/wasm32-unknown-unknown/release/farscape_hosted.wasm "$out/browser/"
# The radio test page, which reports what a radio answers (for the browser support table).
cp web/hosted/probe.js web/hosted/spike.js "$out/browser/"
sed -e 's#src="\([a-z]*\.js\)"#src="browser/\1"#' web/hosted/index.html >"$out/radio-test.html"
sed -i -e "s#loadCore('farscape_hosted.wasm')#loadCore('browser/farscape_hosted.wasm')#" "$out/browser/spike.js"

# The page, with a short content hash on each script (and the core), so browsers fetch a file
# again once it changes.
python3 - "$out" <<'PY'
import hashlib, os, re, sys
out = sys.argv[1]
v = lambda path: hashlib.sha256(open(os.path.join(out, path), 'rb').read()).hexdigest()[:10]
page = open('web/index.html', encoding='utf-8').read()
def tag(m):
    src = m.group(1)
    extra = ' data-wasm-version="%s"' % v('browser/farscape_hosted.wasm') if src == 'browser/hosted.js' else ''
    return '<script src="%s?v=%s"%s' % (src, v(src), extra)
page, n = re.subn(r'<script src="([a-z/-]+\.js)"', tag, page)
assert n >= 7 and 'browser/hosted.js?v=' in page, 'script tags not found in web/index.html'
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(page)
PY

# The service worker keeps the site working offline once visited (network first, so an update
# shows on the next visit that reaches the host).
version=$(cat "$out/index.html" "$out"/*.js "$out"/browser/* | sha256sum | cut -c1-12)
sed -e "s/__VERSION__/$version/" web/hosted/sw.js >"$out/sw.js"
echo "Built $out ($(du -sh "$out" | cut -f1))"
