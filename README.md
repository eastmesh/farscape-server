# Farscape

A **web-only** MeshCore companion client and host service. Run the service on the computer attached to your radio, then open it in any browser on that host or your trusted LAN. Chat and the DAW-inspired conversation timeline share one live companion backend and one composer. Supports USB serial, Bluetooth LE, and TCP companions, subject to host OS and firmware support.

Based on [sblandford/meshcore-rust-client](https://github.com/sblandford/meshcore-rust-client). Upstream history and the [GPL-3.0-only license](LICENSE) are retained. This is independent software, not an official MeshCore app.

## Screenshots

These screenshots use the bundled radio simulator's sample traffic, not messages from a live radio.

### Timeline

Each channel, room, and direct conversation gets its own track. Messages sit at the time they were heard and are coloured by sender.

![Timeline with a track per channel and conversation, sender-coloured message bubbles, playback controls and the shared composer](docs/screenshots/web-timeline.png)

Theme style and colour scheme are chosen separately. This is **Capsule** with **Field Notes · Light**:

![The same timeline in the Capsule style with the Field Notes light colour scheme](docs/screenshots/web-timeline-light.png)

### Chat

![Chat showing the Public channel with the searchable Conversations picker open](docs/screenshots/web-chat.png)

### Settings

![Companion settings open on the Display tab, showing theme style and colour scheme menus](docs/screenshots/web-settings-display.png)

### Phone and e-reader

<p>
  <img src="docs/screenshots/web-mobile.png" alt="Chat on a phone-sized screen" width="300">
  <img src="docs/screenshots/kindle.png" alt="The black-and-white e-reader timeline at /kindle" width="380">
</p>

## Features

- **Timeline** opens by default and shows a track for each conversation with messages. Search tracks by name, drag to pan, reorder tracks, choose track colours, and hide tracks or temporarily show hidden ones. Channel messages are coloured by sender name.
- **Track groups** gather channels and conversations under one bar, with its own emoji and colour, that collapses and expands. Create them in Settings → Groups, or from a track's palette button.
- **Per-conversation appearance:** each track's palette button sets an emoji, track colour, group, and notification sound (default chime, a custom audio file up to 1 MiB, or silent). Sounds and track preferences are stored in the browser.
- **Visual playback** offers Jump and 1×, 2×, 4×, 8×, and 16× speeds, with a choice of playhead clock faces (Classic, Seven-segment, LED, Flip, Terminal, Minimal). Live edge tracks the current local time. Default shortcuts include **K** or **Space** (play/pause), **F** (follow latest), **T** (live edge), and **Home** / **End** (scroll earlier / jump to latest).
- **Chat** has a searchable Conversations picker listing recent conversations and all channels, rooms, and companions, including ones you haven't used yet. Chat and Timeline share the composer and per-conversation drafts, and message input is limited to the MeshCore firmware sizes.
- **Message actions:** click a message to copy, reply (prefilled with `@[sender]`), or favourite it; double-click to open it in the reader. **Search messages** (magnifier in the header) finds messages by channel, user, or text.
- Outgoing messages are marked in Chat and Timeline only when sending fails. A failed or unconfirmed acknowledgment does not prove the recipient did not receive the message.
- Add a companion or room server by public key from the **+** (new chat) dialog: paste the 64-character key or a `meshcore://contact/add` link. The contact is saved on the companion and preselected as the destination.
- **Fullscreen / focus mode:** press **E** (or the fullscreen button) to toggle, and **Escape** to leave. When the header is hidden, the Farscape wordmark floats behind the timeline. On iPhone, Share → Add to Home Screen opens Farscape as an app.
- **Customisable keyboard shortcuts** in Settings → Shortcuts.
- Companion settings for RF, node preferences, channels, diagnostics, and firmware-supported advanced controls.
- Saved companion profiles with reconnect after service restart; saved room login after the room confirms authentication.
- **Updates** for installer-managed Linux services can be checked and installed from Settings → Updates.

## Timeline controls

- The header icons switch between **Chat** and **Timeline**, open the **E-reader** view (/kindle), and open **Search** and **Settings**. Click a track to choose the shared composer's destination; use **+** to start a new conversation.
- Click the local-time ruler to set a cue and playhead, or drag the cue handle along the ruler to move it. Previous/next message moves the cue to the message it skips to, so play and stop start from there. Playback is visual, not audio: **Jump** advances between messages, while the numbered speeds advance timeline time at the selected multiple of real time. The timeline follows the playhead during playback. Previous/next message buttons stay within the selected track.
- The slider at the left of the ruler sets the visible time range (1 minute to 24 hours); Ctrl/Command+wheel zooms too, anchoring on the playhead when one is set. The toolbar's track-height slider and single-line button set how many lines each track shows. Ordinary wheel scrolls tracks vertically; horizontal scrolling or Shift+wheel pans time.
- Drag a track's handle to reorder it, or use Alt+Up/Down while the handle is focused. Use its eye to hide or unhide it; **Show all** temporarily reveals hidden tracks without clearing their saved choices. Track display preferences are local to the browser.
- **Follow latest** follows the selected conversation's newest message; **Live edge** tracks the current time. They keep running when you change the time range, and playback keeps running when tracks are hidden or shown.
- With the toolbar collapsed, the playhead clock can be shown centred on the ruler (Settings → Display).

## E-reader (Kindle) view

Open `http://<host-ip>:8876/kindle` in a Kindle Paperwhite's browser (or any e-reader) for a read-only timeline. Time runs down the page, eight messages per screen, with large **Earlier** / **Later** / **Latest** buttons, day headings, and markers for quiet gaps. It is plain black-and-white HTML with no animation, so e-ink doesn't flash. Conversation types are shown by border style (solid channel, dashed DM, double room); tap a conversation at the bottom to show only that one. The latest page updates itself when new messages arrive: it checks for new messages every 10 seconds and redraws only when there is something new (a message, a failed send, the radio connecting or dropping, or the date turning over so **Today** stays right), so the screen doesn't flash in between. Older pages never move while you read them, and **Refresh** updates on demand. Turn auto-update off from the footer link; browsers without JavaScript refresh the latest page once a minute instead. Times use the host's time zone in 24-hour format. Hidden tracks and colours from the main page are browser-only settings and aren't applied here.

## Browser support

Current Safari, Chrome, Edge, Firefox and Brave get every feature natively. Older browsers back to **iOS/iPadOS 15** (Safari 15.0), and other browsers of that age, get the same features through `web/compat.js`, which detects what is missing and fills it in only there:

- **Dialogs** (settings, search, reader, new chat) use a built-in stand-in where `<dialog>` is missing (Safari before 15.4), with Escape to close, a click-blocking backdrop and focus kept inside.
- **Theme colours** written with `color-mix()` (Safari before 16.2) are computed in script, so tinted lanes, borders and bubbles keep their colours.
- **Full-height layouts** track the visible screen height where `dvh` units are missing (Safari before 15.4), so the composer is not hidden behind the toolbar.
- Small differences remain: keyboard focus rings also show after a tap where `:focus-visible` is missing, `overflow: clip` becomes `hidden`, and scroll chaining and themed scrollbars follow the browser's defaults.

The page records which fallbacks it used in `<html data-compat="…">`. Add `?compat=legacy` to the address to force all of them on a current browser for testing.

## Themes

Settings → Display has two independent menus. **Theme style** is shape and texture; **Color scheme** is the palette. Any style works with any scheme.

- **Styles:** Modern rounded, Original compact, Logic-inspired, **Logic · Vivid** (the Logic layout with high-saturation message bubbles and chat boxes that follow each track's colour), Old-school mixer, ’80s Studio Mixer, plus **Capsule** (pill buttons and speech-bubble messages), **Block** (square, thick borders, hard offset shadows), **Leaf** (asymmetric organic corners), **Wire** (borderless, underline-only controls) and **Ticket** (dashed edges, monospace).
- **Schemes** (each in dark and light): Standard, Aurora, Field Notes, Amber Radio, **Ember Black**, **Tidepool**, **Topo** (contour-line lanes), **Paper Terminal** (ruled lanes), **Blueprint** (graph-paper lanes) and **High Contrast**.
- **Channel emoji size** includes **Auto (fill track height)**: each track's emoji grows to fill the height its track header has free, and shrinks only if it would be wider than the label. In **Emoji and name** mode, up to half the label width is kept for the name.
- **Fill missing emojis** gives every channel, room and DM track that has no emoji one from a chosen **Emoji family** (Animals, Nature, Food and drink, Space and weather, Travel and places, Sport and games, Objects, Coloured shapes or Faces), skipping emojis already in use. Tracks that already have an emoji keep it.
- **Vivid** timelines shade the selected track 10% darker and the selected message 20% darker.
- **Show timeline grid lines** (on by default) can be turned off to remove the vertical time grid from every track, including Blueprint's graph paper and Paper Terminal's ruled lines.
- **High Contrast** is flat with 2px borders and AAA text contrast. It keeps outlines visible even if "Show … outlines" is off, and is chosen automatically on first run when the system asks for more contrast (`prefers-contrast: more`).

## Custom themes

The standalone [**Farscape Theme Tool**](https://github.com/eastmesh/farscape-theme-tool/releases/latest) provides Windows and Linux Mint downloads for creating colour schemes and theme styles in a WYSIWYG editor: colours, borders, layout, icons, and drag-to-move elements. Saved themes appear under Settings → Display, in the Color scheme and Theme style menus.

## Installation

### Linux (installer)

The installer supports Debian/Ubuntu-family Linux, including Linux Mint. Run as the user who should own the service—not as root:

```sh
git clone https://github.com/eastmesh/farscape.git
cd farscape
./scripts/install.sh
```

Fresh installs bind to **`0.0.0.0:8876`** so other LAN devices can reach the page. On the host, open `http://127.0.0.1:8876/`; elsewhere, use the host’s LAN IP. For local-only access, pass `--bind 127.0.0.1:8876`. The service starts at boot; updates use `./scripts/update.sh` or Settings → Updates. On supported graphical desktops, the optional tray launcher opens the web UI.

### Prebuilt downloads

[Releases](https://github.com/eastmesh/farscape/releases) include portable builds of the service for Linux x86_64, Windows x86_64, and macOS (Apple Silicon and Intel), with a `SHA256SUMS.txt`. Unpack one and run the `meshcore-rust-client` executable, then open `http://127.0.0.1:8876/`. These run in the foreground; they are not installed as a service and don't self-update.

## Run from source

```sh
cargo run --locked                          # Start the web service
cargo run --locked -- --bind 127.0.0.1:8876 # Bind only to loopback
cargo run --locked -- --help                # Options and diagnostics
cargo test --locked                         # Rust tests
npm ci && npm test                          # Browser-side tests (Node)
```

The default listener is all IPv4 interfaces at port 8876. Set `MESHCORE_BIND` or use `--bind IP:PORT` to choose another address. The browser can connect to a companion attached to the host; a browser on a different device does not directly access its local USB or Bluetooth radios.

## Hosted mode (in development)

Hosted mode will let Farscape be served as static files from one public address, with each visitor's own radio connected straight to their browser over USB (Web Serial) or Bluetooth (Web Bluetooth). The plan is in [docs/service-discovery.html](docs/service-discovery.html). It works only in Chromium browsers (Chrome, Edge) and needs HTTPS or localhost; Safari, Firefox and iPhone/iPad users keep using the installed service.

Phase 0 is a test page that loads the radio protocol code (`src/proto.rs`, compiled to WebAssembly from `hosted/`) and reads a radio's details, channels and contacts without changing anything:

```sh
rustup target add wasm32-unknown-unknown
scripts/build-hosted.sh                     # Builds dist/hosted
python3 -m http.server -d dist/hosted 8080  # Then open http://localhost:8080 in Chrome or Edge
cargo test --manifest-path hosted/Cargo.toml --locked
```

The page ends with a report (no names, keys or messages) to send back, so the browser and operating system support table in the plan can be filled in from real radios.

## Security

The LAN client has no login or TLS. Anyone who can reach it may read conversations, operate the companion, transmit, install updates, and access settings. Keep it on trusted networks; do not expose it to the internet.

See [INSTALL.md](INSTALL.md) for setup and [EASTMESH.md](EASTMESH.md) for service details. Upstream client notes are retained in [UPSTREAM.md](UPSTREAM.md).
