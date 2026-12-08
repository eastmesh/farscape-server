#!/usr/bin/env python3
"""Serve Farscape's browser version (hosted mode, built by scripts/build-hosted.sh) for a reverse
proxy to forward to. The proxy must give visitors HTTPS: browsers only allow USB and Bluetooth
on HTTPS pages. This server only sends files; there is nothing to log in to and nothing is
stored here.

    serve-hosted.py --dir /var/www/farscape --bind 127.0.0.1:8877
"""
import argparse
import functools
import http.server
import sys

# The page and the service worker are checked on every visit; everything else has a hashed
# ?v= name or rarely changes.
FRESH = {'/', '/index.html', '/sw.js', '/radio-test.html', '/manifest.webmanifest'}


class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = 'farscape-hosted'
    protocol_version = 'HTTP/1.1'
    sys_version = ''
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.wasm': 'application/wasm',
        '.webmanifest': 'application/manifest+json',
        '.js': 'text/javascript; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
        '.json': 'application/json',
        '.ttf': 'font/ttf',
    }

    def send_response(self, code, message=None):
        super().send_response(code, message)
        self._status = code

    def end_headers(self):
        path = self.path.split('?', 1)[0]
        ok = getattr(self, '_status', 200) < 400
        self.send_header('Cache-Control', 'no-store' if not ok else 'no-cache' if path in FRESH else 'max-age=3600')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def log_message(self, fmt, *args):
        # Errors only: the journal doesn't need every file request.
        if args and str(args[0]).startswith(('4', '5')) and len(args) >= 2:
            sys.stderr.write('%s\n' % (fmt % args))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default='/var/www/farscape', help='the built site (default: %(default)s)')
    ap.add_argument('--bind', default='127.0.0.1:8877', help='address and port (default: %(default)s)')
    a = ap.parse_args()
    host, _, port = a.bind.rpartition(':')
    if not host or not port.isdigit():
        ap.error('--bind must be HOST:PORT')
    handler = functools.partial(Handler, directory=a.dir)
    server = http.server.ThreadingHTTPServer((host.strip('[]'), int(port)), handler)
    print('Serving %s on http://%s' % (a.dir, a.bind), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
