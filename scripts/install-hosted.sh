#!/usr/bin/env bash
# Host Farscape's browser version (hosted mode) on a Debian or Ubuntu server with Caddy.
# Visitors connect their own radio to their own browser by USB or Bluetooth; this server only
# serves files. Browsers allow USB and Bluetooth only on HTTPS pages, so choose one of:
#
#   scripts/install-hosted.sh --domain farscape.example.org
#       A public name pointing at this server, with ports 80 and 443 open: Caddy gets a
#       certificate from Let's Encrypt and renews it.
#   scripts/install-hosted.sh --lan farscape.lan      (or this server's LAN IP address)
#       Your own network only: Caddy makes its own certificate authority. Install its root
#       certificate (printed at the end) on each device that opens the page.
#
# Run as a normal user with sudo; run it again after `git pull` to update the site.
# Options: --dir DIR (default /var/www/farscape), --skip-deps.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export PATH="$HOME/.cargo/bin:$PATH"
die() { echo "install-hosted: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

site= mode= dir=/var/www/farscape deps=1
while (($#)); do
  case $1 in
    --domain) mode=domain site=${2:?--domain needs a name}; shift 2;;
    --lan) mode=lan site=${2:?--lan needs a host name or IP address}; shift 2;;
    --dir) dir=${2:?--dir needs a folder}; shift 2;;
    --skip-deps) deps=0; shift;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit;;
    *) die "unknown option $1; see --help";;
  esac
done
[[ -n $mode ]] || die 'choose --domain NAME or --lan NAME_OR_IP; see --help'
[[ $site =~ ^[A-Za-z0-9.:-]+$ ]] || die "not a host name or IP address: $site"
[[ $dir == /* && $dir != / ]] || die '--dir must be an absolute folder'
((EUID != 0)) || die 'run as a normal user (it uses sudo where needed), so Rust is installed for that user'

if ((deps)); then
  step 'Installing packages (Caddy, build tools)'
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends caddy build-essential ca-certificates curl git python3 rsync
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

step 'Configuring Caddy'
conf=/etc/caddy/farscape.caddy
{
  if [[ $mode == lan ]]; then echo "https://$site {"; echo '	tls internal'; else echo "$site {"; fi
  cat <<EOF
	root * $dir
	encode zstd gzip
	file_server
	# The page and the service worker are checked on every visit; everything else has a
	# hashed ?v= name or rarely changes.
	@fresh path / /index.html /sw.js /radio-test.html /manifest.webmanifest
	header @fresh Cache-Control "no-cache"
	header {
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		X-Frame-Options DENY
	}
}
EOF
} | sudo tee "$conf.new" >/dev/null
sudo mv "$conf.new" "$conf"
main=/etc/caddy/Caddyfile
if ! sudo grep -qxF "import $conf" "$main" 2>/dev/null; then
  if sudo test -f "$main"; then sudo cp -p "$main" "$main.before-farscape"; fi
  # The packaged Caddyfile only serves Caddy's welcome page on port 80: replace it.
  if ! sudo test -f "$main" || sudo grep -q '^[[:space:]]*root \* /usr/share/caddy' "$main"; then
    echo "import $conf" | sudo tee "$main" >/dev/null
  else
    printf '\nimport %s\n' "$conf" | sudo tee -a "$main" >/dev/null
  fi
  echo "Added 'import $conf' to $main (the old file is $main.before-farscape)."
fi
sudo caddy validate --config "$main" --adapter caddyfile >/dev/null
sudo systemctl enable --now caddy >/dev/null
sudo systemctl reload caddy

step 'Done'
echo "Open https://$site/ in Chrome or Edge (Chrome on Android for Bluetooth)."
if [[ $mode == lan ]]; then
  ca=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
  for _ in 1 2 3 4 5 6 7 8 9 10; do sudo test -f "$ca" && break; sleep 1; done
  echo "Each device that opens it must trust Caddy's certificate authority: copy $ca"
  echo "to the device and install it as a trusted root (INSTALL.md, Hosted mode, explains how)."
  echo "Devices must also find '$site': use the IP address, or add the name to your router's DNS."
fi
echo "To update later: git pull && scripts/install-hosted.sh $([[ $mode == lan ]] && echo --lan || echo --domain) $site --skip-deps"
