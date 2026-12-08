# Install Farscape

This is a **web-only** application. The companion service runs on the host connected to the radio; use a browser to access Chat, Timeline, and settings. There is no native desktop message window.

There are two ways to run it:

- **Installed service** (the sections below): the radio is plugged into, or paired with, the machine running Farscape, and browsers on your network open its page. Works in every current browser, including Safari on iPhone and iPad.
- **Hosted mode** ([below](#hosted-mode-browser-version-on-debian--ubuntu)): a server only serves the page, and each visitor connects their own radio to their own browser by USB or Bluetooth. Needs Chrome or Edge (Chrome on Android for Bluetooth) and HTTPS. Messages stay in the visitor's browser; nothing passes through the server.

## Debian / Ubuntu / Linux Mint

Run as the user who should own the service (do not run the installer with `sudo`):

```sh
git clone https://github.com/eastmesh/farscape.git
cd farscape
./scripts/install.sh
```

The installer installs Rust/build and Bluetooth packages, builds and tests the server, and enables a systemd user service at boot. A tray launcher is installed on graphical desktops with AppIndicator support.

Fresh installs listen on **all IPv4 interfaces** at port `8876`. On the host, open `http://127.0.0.1:8876/`. On another trusted LAN device, open `http://HOST_LAN_IP:8876/`.

To restrict access to this host only:

```sh
./scripts/install.sh --bind 127.0.0.1:8876
```

Options: `--bind IP:PORT`, `--no-tray` for headless systems, and `--skip-deps` when dependencies are already installed.

Update a clean checkout with:

```sh
./scripts/update.sh
```

This fetches EastMesh `main`, builds and tests before replacing the service executable, and restarts the service. Companion configuration and message history are preserved. `./scripts/update.sh --local` deliberately updates from the current checkout without fetching. For installer-managed services, Settings → Updates can check and install updates without a connected companion; the app is unauthenticated, so anyone with LAN access can trigger an update.

### Moving from meshcore-timeline

The old repository has a separate Git history and cannot be fast-forwarded to Farscape. Keep your old checkout, back up your service data, then clone Farscape into a new directory and run `./scripts/install.sh` from that checkout as the same service user. The installer preserves the configured bind address and existing companion configuration and message history. It rebuilds and restarts the service; connections will briefly be interrupted. Future updates use `eastmesh/farscape`. Do not delete your old checkout until you have verified the new installation.

## Run directly from source

Install Rust and OS dependencies, then run:

```sh
cargo run --locked                          # all IPv4 interfaces, port 8876
cargo run --locked -- --bind 127.0.0.1:8876 # loopback only
cargo run --locked -- --help
```

The service also accepts `MESHCORE_BIND=IP:PORT`. Its optional diagnostic commands are `--scan` and `--probe DEVICE`.

## Connect a companion

In the browser, open **Settings → Connection** and choose USB serial, Bluetooth LE, or TCP. Connect once; the service saves the profile after the companion responds and retries it after a restart. Use **Forget saved companion** to remove the stored profile. USB and Bluetooth discovery require the corresponding device and OS permissions on the host running the service.

Room passwords are saved only after room login succeeds and are stored in the service’s private data directory. **Log out** removes the saved room password.

## Security warning

The browser UI has **no login or TLS**. Any device that can reach the service can read conversations, send through the companion, alter radio configuration, and access sensitive identity operations. Bind only to a trusted network; do not port-forward or expose it to the public internet.

## Hosted mode (browser version) on Debian / Ubuntu

The server needs no radio, Bluetooth or other hardware: it only serves the page's files, behind your own reverse proxy. Browsers only allow USB and Bluetooth on HTTPS pages (or `localhost`), so the proxy **must** serve the site over HTTPS with a certificate the visitors' browsers trust. A plain `http://` address, or clicking through a certificate warning, will not work.

Run as a normal user with `sudo` rights:

```sh
git clone https://github.com/eastmesh/farscape-server.git farscape
cd farscape
scripts/install-hosted.sh
```

The script:

- installs build tools, plus Rust with rustup for your user;
- builds the site and copies it to `/var/www/farscape`;
- runs a small file server for it, `farscape-hosted.service` (`scripts/serve-hosted.py`, Python's standard library only), on `127.0.0.1:8877`.

The service runs as a throwaway system user, with read-only access to the site folder and nothing else. It stores and logs nothing about visitors.

Options:

| Option | What it does |
| --- | --- |
| `--bind IP:PORT` | Listen somewhere else, such as the server's LAN address when the proxy runs on another machine. |
| `--dir DIR` | Put the site in another folder. |
| `--no-service` | Only build and copy the files, for a proxy that serves a folder itself. |
| `--skip-deps` | Skip installing packages, when everything is already installed. |

**Your proxy:** forward the site's HTTPS address to `http://127.0.0.1:8877/`. No WebSockets or special headers are needed. For example, with nginx:

```nginx
server {
    listen 443 ssl;
    server_name farscape.example.org;
    # ssl_certificate ... as for your other sites
    location / { proxy_pass http://127.0.0.1:8877; }
}
```

The site uses relative paths, so it can also live under a path such as `https://example.org/farscape/`, as long as the proxy strips that prefix before forwarding: `location /farscape/ { proxy_pass http://127.0.0.1:8877/; }` in nginx. If your proxy serves files itself (`--no-service`), point it at `/var/www/farscape`. Send `index.html` and `sw.js` with `Cache-Control: no-cache`, so visitors get updates. The file server does this for you.

Check the service with `systemctl status farscape-hosted` and `journalctl -u farscape-hosted`.

Then open `https://YOUR-NAME/` in Chrome or Edge, go to **Settings → Connection**, choose USB or Bluetooth and press **Connect**. On Linux visitors' computers, USB needs permission to open the radio's serial port: add the user to the `dialout` group and log in again.

Update the site with:

```sh
git pull && scripts/install-hosted.sh --skip-deps
```

To try it on one machine without a proxy, run `scripts/build-hosted.sh`, then `scripts/serve-hosted.py --dir dist/hosted`, and open `http://localhost:8877` in Chrome on that machine. `localhost` counts as a secure page.

Visitors' data (history, contacts, channels, room logins) lives in their own browser. They can back it up from **Settings → Connection → Data in this browser**. The page asks the browser to keep its storage, but clearing site data removes it.

## Prebuilt downloads

[Releases](https://github.com/eastmesh/farscape/releases) include portable service builds for Linux x86_64 (`.tar.gz`), Windows x86_64 (`.zip`) and macOS Apple Silicon and Intel (`.tar.gz`). Unpack the archive and run `meshcore-rust-client` (`meshcore-rust-client.exe` on Windows); it accepts the same `--bind` option and `MESHCORE_BIND` variable as a source build. These builds run in the foreground: they are not installed as a service, don't start at boot, and don't use Settings → Updates.

### Verify downloads

Check an archive's SHA-256 against the release's `SHA256SUMS.txt`, for example with `sha256sum -c SHA256SUMS.txt --ignore-missing` on Linux or `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` on macOS.

The project is licensed under GPL-3.0-only. See [LICENSE](LICENSE) and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
