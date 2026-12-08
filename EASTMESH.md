# Farscape

Farscape is a MeshCore companion-radio client that runs entirely in the browser. It is hosted as a static website; each visitor connects their own radio to their own browser by USB (Web Serial) or Bluetooth (Web Bluetooth), and their messages and settings stay in that browser.

See [README.md](README.md) for the overview and [INSTALL.md](INSTALL.md) for hosting it. The source is based on [sblandford/meshcore-rust-client](https://github.com/sblandford/meshcore-rust-client), with upstream history and GPL-3.0-only licensing retained.

```sh
scripts/build-hosted.sh                     # Build the site into dist/hosted
scripts/serve-hosted.py --dir dist/hosted   # Try it at http://localhost:8877 in Chrome or Edge
cargo test --locked                         # Rust tests
```

The installed service (a server with the radio attached, opened from browsers on the LAN) is in [eastmesh/farscape](https://github.com/eastmesh/farscape).
