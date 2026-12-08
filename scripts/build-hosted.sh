#!/usr/bin/env bash
# Build hosted mode (docs/service-discovery.html) into dist/hosted: static files only.
# Needs: rustup target add wasm32-unknown-unknown
# Try it: python3 -m http.server -d dist/hosted 8080, then open http://localhost:8080 in
# Chrome or Edge (localhost counts as a secure page, so USB and Bluetooth are allowed).
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
cargo build --manifest-path hosted/Cargo.toml --release --locked --target wasm32-unknown-unknown
out=dist/hosted
rm -rf "$out"
mkdir -p "$out"
cp web/hosted/index.html web/hosted/*.js "$out/"
cp hosted/target/wasm32-unknown-unknown/release/farscape_hosted.wasm "$out/"
echo "Built $out ($(du -sh "$out" | cut -f1))"
