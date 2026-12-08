# Farscape

A MeshCore companion-radio client that runs entirely in the browser. Host it once as a website, and anyone can open it and connect **their own radio** to **their own browser** by USB or Bluetooth: there is nothing to install, and nothing passes through the server but the page itself. Chat and the DAW-inspired conversation timeline share one composer.

Each visitor's browser runs the whole companion service (compiled to WebAssembly), talks to their radio directly, and keeps their messages, contacts and settings to itself. The server only serves static files, so it carries the same light load for 100 visitors as for one.

Based on [sblandford/meshcore-rust-client](https://github.com/sblandford/meshcore-rust-client). Upstream history and the [GPL-3.0-only license](LICENSE) are retained. This is independent software, not an official MeshCore app.

## Screenshots

These screenshots use sample traffic from a simulated radio, not messages from a live radio.

### Timeline

Each channel, room, and direct conversation gets its own track. Messages sit at the time they were heard and are coloured by sender.

![Timeline with a track per channel and conversation, sender-coloured message bubbles, playback controls and the shared composer](docs/screenshots/web-timeline.png)

Theme style and colour scheme are chosen separately. This is **Capsule** with **Field Notes · Light**:

![The same timeline in the Capsule style with the Field Notes light colour scheme](docs/screenshots/web-timeline-light.png)

### Chat

![Chat showing the Public channel with the searchable Conversations picker open](docs/screenshots/web-chat.png)

### Settings

![Companion settings open on the Display tab, showing theme style and colour scheme menus](docs/screenshots/web-settings-display.png)

### Phone

<img src="docs/screenshots/web-mobile.png" alt="Chat on a phone-sized screen" width="300">

## Features

- **Timeline** opens by default and shows a track for each conversation with messages. Search tracks by name, drag to pan, reorder tracks, choose track colours, and hide tracks or temporarily show hidden ones. Channel messages are coloured by sender name.
- **Track groups** gather channels and conversations under one bar, with its own emoji and colour, that collapses and expands. Create them in Settings → Groups, or from a track's palette button. A group's bar answers taps as a track's lane does: tap it (or the empty part of its header) to select the group (when its bar shows messages, previous and next message, J and L, then step through all its tracks), and double-click (or double-tap) its bar to fill the timeline with it, showing every message from its tracks in one bar the way a focused track does; do it again, tap the group's name or use **Show all tracks** to go back.
- **Profiles:** Settings → Display → **Export profile** saves every browser setting (theme, display, clock, gestures, shortcuts, track layout, groups, emojis and sounds, custom sound files included) to a file; **Import profile** loads one, and **Reset all settings** returns everything to its default. Favourite messages are kept.
- **Per-conversation appearance:** each track's palette button sets an emoji, track colour, group, and notification sound (default chime, a custom audio file up to 1 MiB, or silent). Sounds and track preferences are stored in the browser.
- **Visual playback** offers Jump and 1×, 2×, 4×, 8×, and 16× speeds, with a choice of playhead clock faces (Classic, Seven-segment, LED, Flip, Terminal, Minimal). Live edge tracks the current local time. Default shortcuts include **K** or **Space** (play/pause), **F** (follow latest), **T** (live edge), and **Home** / **End** (scroll earlier / jump to latest).
- **Chat** has a searchable Conversations picker listing recent conversations and all channels, rooms, and companions, including ones you haven't used yet. Chat and Timeline share the composer and per-conversation drafts, and message input is limited to the MeshCore firmware sizes.
- **Message actions:** on the timeline, press and hold a message to enlarge it, and double-click (or double-tap) it to copy, reply (prefilled with `@[sender]`), favourite it or retry a failed send. Settings → **Swap click and hold with double click on messages** swaps the two. Settings → **Show tooltips** turns off message previews and button hints. Messages too long for one packet are split between words and sent five seconds apart. Compose boxes are green while there is room and turn red as the text nears a split point; once a new part begins they are green again. Settings → **Clicking an empty part of a track** can make a click there open the floating text box, and a double click the large one, to write to that track. **Search messages** (magnifier in the header) finds messages by channel, user, or text.
- Outgoing messages are marked in Chat and Timeline only when sending fails. A failed or unconfirmed acknowledgment does not prove the recipient did not receive the message.
- Add a companion or room server by public key from the **+** (new chat) dialog: paste the 64-character key or a `meshcore://contact/add` link. The contact is saved on the companion and preselected as the destination.
- **Fullscreen / focus mode:** press **E** (or the fullscreen button) to toggle, and **Escape** to leave. When the header is hidden, the Farscape wordmark floats behind the timeline. On iPhone, Share → Add to Home Screen opens Farscape as an app.
- **Customisable keyboard shortcuts** in Settings → Shortcuts.
- Companion settings for RF, node preferences, channels, diagnostics, and firmware-supported advanced controls.
- **Your radio, your browser:** the radio is saved once it answers; a USB radio reopens by itself on later visits and when plugged back in. Room logins are saved after the room confirms them.
- **Data in this browser:** history, contacts, channels and room logins are kept in the browser (IndexedDB), with **Download backup** and **Restore backup** in Settings → Connection.
- **Contacts:** Settings → Contacts lists every contact on the radio (companions, repeaters, room servers and sensors) with its route and when it was last heard; mark favourites (kept when the radio replaces old contacts), reset a route, show a conversation on the timeline or remove a contact. When the radio's auto-add settings stop it saving a node it hears, the node appears under **Heard, not added**, to add (with the route it was heard on) or dismiss. The page explains the radio's current auto-add rules and links to them. Tick contacts (or **Select all shown**, which follows the search and type filters) to favourite, unfavourite, reset routes, delete message history or remove them together; heard nodes can be added or dismissed the same way. Removing a channel, room or contact offers to delete its message history too; otherwise the history is kept and listed under **History of removed conversations**, with its name, to delete later. A track's settings can also delete its message history. Deleting rewrites the history file without those messages.

## Timeline controls

- The header icons switch between **Chat** and **Timeline**, and open **Search** and **Settings**. The page opens on the timeline the first time, and after that on whichever of Chat and Timeline you used last. Click a track to choose the shared composer's destination; use **+** to start a new conversation.
- Click the local-time ruler to set a cue and playhead, or drag the cue handle along the ruler to move it. Previous/next message moves the cue to the message it skips to, so play and stop start from there. Playback is visual, not audio: **Jump** advances between messages, while the numbered speeds advance timeline time at the selected multiple of real time. The timeline follows the playhead during playback. Previous/next message buttons stay within the selected track.
- The slider at the left of the ruler sets the visible time range (1 minute to 24 hours); Ctrl/Command+wheel zooms too, anchoring on the playhead when one is set. The toolbar's track-height slider and single-line button set how many lines each track shows. Ordinary wheel scrolls tracks vertically; horizontal scrolling or Shift+wheel pans time.
- Drag a track's handle to reorder it, or use Alt+Up/Down while the handle is focused. Alt with the + and - keys (Alt+= / Alt+-) makes every track one line taller or shorter (custom heights keep their difference), and adding Shift (Alt++ / Alt+_) does the same for the selected track or group; all four can be changed in Settings → Shortcuts. Use its eye to hide or unhide it; **Show all** temporarily reveals hidden tracks without clearing their saved choices. Track display preferences are local to the browser.
- **Follow latest** follows the selected conversation's newest message; **Live edge** tracks the current time. They keep running when you change the time range, and playback keeps running when tracks are hidden or shown.
- With the toolbar collapsed, the playhead clock can be shown centred on the ruler (Settings → Display).

## Browser support

Connecting a radio needs [Web Serial](https://developer.mozilla.org/docs/Web/API/Web_Serial_API) (USB) or [Web Bluetooth](https://developer.mozilla.org/docs/Web/API/Web_Bluetooth_API), which only Chromium browsers have:

| | USB | Bluetooth |
| --- | --- | --- |
| Chrome, Edge, Opera on Windows, macOS, Linux, ChromeOS (111+) | Yes | Yes |
| Chrome on Android | No | Yes |
| Safari, Firefox, and every browser on iPhone and iPad | No | No |

Other browsers open the page and say that they can't reach a radio. The page also needs HTTPS (or `localhost`): browsers don't allow USB or Bluetooth on plain `http://` pages. On Linux, USB needs permission to open the radio's serial port (add the user to the `dialout` group and log in again). For Bluetooth, the operating system may ask for the radio's PIN the first time.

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

The standalone [**Farscape Theme Tool**](https://github.com/eastmesh/farscape-theme-tool/releases/latest) provides Windows and Linux Mint downloads for creating colour schemes and theme styles in a WYSIWYG editor: colours, borders, layout, icons, and drag-to-move elements. Saved themes appear under Settings → Display, in the Color scheme and Theme style menus. To offer themes to every visitor, put the tool's `custom-themes.json` and `custom-themes.css` in `web/` before building the site.

## Hosting it

Build the site and serve it over HTTPS, behind your own reverse proxy. With Docker Compose:

```sh
git clone https://github.com/eastmesh/farscape-server.git farscape
cd farscape
docker compose up -d --build     # serves the site on 127.0.0.1:8877 for your proxy
```

Or, on a Debian or Ubuntu server without Docker, `scripts/install-hosted.sh` does the same with a systemd service.

[INSTALL.md](INSTALL.md) has the details: the proxy, updating, and serving the files some other way.

## Development

```sh
scripts/build-hosted.sh                        # Builds the site into dist/hosted
scripts/serve-hosted.py --dir dist/hosted      # Then open http://localhost:8877 in Chrome or Edge
cargo test --locked                            # The companion service (Rust)
cargo test --locked --manifest-path hosted/Cargo.toml
npm ci && (cd web && node --test *.test.js)    # The page
node --test tests/hosted-mode.test.js          # The service in WebAssembly against a simulated radio
node --test tests/hosted-ui.test.js            # The built site in Chromium (needs Playwright)
```

- `src/` is the companion service: the MeshCore protocol, the app state and actions, and the message history. `hosted/` compiles it to WebAssembly.
- `web/` is the page. `web/hosted/` connects it to the service: `hosted.js` answers the page's `/api/` requests from the WebAssembly service, `transports.js` opens the radio over Web Serial or Web Bluetooth, and the service's files are kept in IndexedDB.
- `dist/hosted/radio-test.html` reads a radio's details without changing anything, and ends with a report (no names, keys or messages) for the browser support table.
- The design and its history are in [docs/service-discovery.html](docs/service-discovery.html).

## Privacy and security

- Messages, contacts, channel keys and room passwords stay in each visitor's browser. The server never sees them, and keeps no accounts and no logs of what visitors do.
- Visitors trust the site to send them honest code, as with any web app: whoever controls the server, or its HTTPS certificate, could change the page. Host it somewhere you control, and keep it on HTTPS.
- Anyone using the same browser profile can read the history kept in it. Each visitor can delete it by clearing the site's data.

Upstream client notes are retained in [UPSTREAM.md](UPSTREAM.md).
