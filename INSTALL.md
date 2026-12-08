# Host Farscape

Farscape is a website: you serve its files, and each visitor connects their own radio to their own browser by USB or Bluetooth. This page covers putting it on a Debian or Ubuntu server. Any other HTTPS web server works too (see the end).

## Debian / Ubuntu behind your reverse proxy

The server needs no radio, Bluetooth or other hardware: it only serves the page's files, behind your own reverse proxy. Every visitor's browser runs Farscape itself and connects to their own radio, so one small server handles any number of visitors. Browsers only allow USB and Bluetooth on HTTPS pages (or `localhost`), so the proxy **must** serve the site over HTTPS with a certificate the visitors' browsers trust. A plain `http://` address, or clicking through a certificate warning, will not work.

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

Check the service with `systemctl status farscape-hosted` and `journalctl -u farscape-hosted`. Visitors download about 1.8 MB on their first visit and then load it from their browser's cache, so the file server copes easily with a few hundred visitors. For many more, let your proxy cache the files, or serve the folder directly with `--no-service`.

Then open `https://YOUR-NAME/` in Chrome or Edge, go to **Settings → Connection**, choose USB or Bluetooth and press **Connect**. On Linux visitors' computers, USB needs permission to open the radio's serial port: add the user to the `dialout` group and log in again.

Update the site with:

```sh
git pull && scripts/install-hosted.sh --skip-deps
```

To try it on one machine without a proxy, run `scripts/build-hosted.sh`, then `scripts/serve-hosted.py --dir dist/hosted`, and open `http://localhost:8877` in Chrome on that machine. `localhost` counts as a secure page.

Visitors' data (history, contacts, channels, room logins) lives in their own browser. They can back it up from **Settings → Connection → Data in this browser**. The page asks the browser to keep its storage, but clearing site data removes it.

## Other web servers

`scripts/build-hosted.sh` builds the site into `dist/hosted/`: plain files with relative paths, so any static web server or CDN can serve them, from the site root or from a folder. Needs Rust from [rustup](https://rustup.rs) (the script adds the WebAssembly target), a C linker and `python3`. Serve over HTTPS; send `index.html` and `sw.js` with `Cache-Control: no-cache` so visitors get updates promptly. The `.wasm` file needs no special MIME type.
