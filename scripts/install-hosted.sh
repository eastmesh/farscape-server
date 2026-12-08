#!/usr/bin/env bash
# Host Farscape's browser version (hosted mode) on a Debian or Ubuntu server, behind your own
# reverse proxy. Visitors connect their own radio to their own browser by USB or Bluetooth; this
# server only serves files. Browsers allow USB and Bluetooth only on HTTPS pages, so the proxy
# must serve the site over HTTPS.
#
#   scripts/install-hosted.sh
#       Builds the site into /var/www/farscape and runs a small file server for it as the
#       systemd service farscape-hosted, on 127.0.0.1:8877. Point the proxy at that.
#   scripts/install-hosted.sh --no-service
#       Only builds and copies the files, for a proxy that serves a folder itself.
#
# Run as a normal user with sudo; run it again after `git pull` to update the site.
# Options: --bind IP:PORT (default 127.0.0.1:8877), --dir DIR (default /var/www/farscape),
#          --no-service, --skip-deps.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export PATH="$HOME/.cargo/bin:$PATH"
die() { echo "install-hosted: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

bind=127.0.0.1:8877 dir=/var/www/farscape service=1 deps=1
while (($#)); do
  case $1 in
    --bind) bind=${2:?--bind needs IP:PORT}; shift 2;;
    --dir) dir=${2:?--dir needs a folder}; shift 2;;
    --no-service) service=0; shift;;
    --skip-deps) deps=0; shift;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit;;
    *) die "unknown option $1; see --help";;
  esac
done
[[ $bind =~ ^(\[[0-9A-Fa-f:]+\]|[0-9.]+):[0-9]{1,5}$ ]] || die "--bind must be IP:PORT, such as 127.0.0.1:8877"
[[ $dir =~ ^/[A-Za-z0-9._/-]+$ && $dir != / ]] || die '--dir must be an absolute folder'
((EUID != 0)) || die 'run as a normal user (it uses sudo where needed), so Rust is installed for that user'

if ((deps)); then
  step 'Installing build tools'
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends build-essential ca-certificates curl git python3 rsync
  if ! command -v rustup >/dev/null; then
    step 'Installing Rust (rustup, for this user)'
    tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
    curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o "$tmp"
    sh "$tmp" -y --profile minimal
  fi
  rustup target add wasm32-unknown-unknown
fi

step 'Building the site'
scripts/build-hosted.sh

step "Copying it to $dir"
sudo mkdir -p "$dir"
sudo rsync -a --delete --chmod=D755,F644 dist/hosted/ "$dir/"

if ((service)); then
  step "Running the file server on $bind (farscape-hosted.service)"
  sudo install -D -m755 scripts/serve-hosted.py /usr/local/lib/farscape/serve-hosted.py
  sudo tee /etc/systemd/system/farscape-hosted.service >/dev/null <<EOF
[Unit]
Description=Farscape browser version (static files for a reverse proxy)
After=network.target

[Service]
ExecStart=/usr/bin/python3 /usr/local/lib/farscape/serve-hosted.py --dir $dir --bind $bind
DynamicUser=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
ReadOnlyPaths=$dir
RestrictAddressFamilies=AF_INET AF_INET6
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable farscape-hosted >/dev/null
  sudo systemctl restart farscape-hosted
  sleep 1
  curl -fsS -o /dev/null "http://$bind/" || die "the file server is not answering on $bind; see: journalctl -u farscape-hosted"
fi

step 'Done'
if ((service)); then
  echo "Point your reverse proxy at http://$bind/ and serve it over HTTPS."
else
  echo "Serve $dir over HTTPS from your proxy (index.html and sw.js with Cache-Control: no-cache)."
fi
echo "Then open https://YOUR-NAME/ in Chrome or Edge. See INSTALL.md (Hosted mode) for proxy examples."
echo "To update later: git pull && scripts/install-hosted.sh --skip-deps$( ((service)) || echo ' --no-service')$([[ $bind != 127.0.0.1:8877 ]] && echo " --bind $bind")$([[ $dir != /var/www/farscape ]] && echo " --dir $dir")"
