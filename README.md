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
- **Colours:** every colour setting (tracks, groups, your bubbles, the playback clock) opens the same colour picker in every browser: a saturation and brightness square, a hue bar, a hex box, preset swatches and your recent colours, with **System picker…** for the browser's own one. Channels, conversations and groups start with one of twelve strong colours (red, blue, yellow, green, orange, purple, cyan, magenta, lime, indigo, teal and pink), picked at random from each one's identity, so it stays the same on every visit and in every browser; no colour is used twice until all twelve are. Each sender's bubbles get a colour of their own, chosen to look different from the senders already shown, and keep it. Settings → Appearance → **Your bubble colour** colours the messages you send; **Automatic** gives yours one the same way.
- **Settings** are grouped down the side on wider screens (tabs across the top on phones), each section with its own icon: Companion (Connection, Radio, Device, Contacts, Advanced) and This browser (Appearance, Messages, Timeline, Clocks, Groups, Shortcuts, Profile).
- **Profiles:** Settings → Profile → **Export profile** saves every browser setting (theme, display, clock, gestures, shortcuts, track layout, groups, emojis and sounds, custom sound files included) to a file; **Import profile** loads one, and **Reset all settings** returns everything to its default. Export a profile to use the same settings in another browser. Favourite messages are kept.
- **Per-conversation appearance:** each track's palette button sets an emoji, track colour, group, and notification sound (default chime, a custom audio file up to 1 MiB, or silent). DM and room track names start with an envelope or a house to tell them from channels, except when the track shows its emoji instead. Sounds and track preferences are stored in the browser.
- **Visual playback** offers Jump and speeds from 1× to 128×, forwards or in reverse (−1× to −128×); **J** and **L** change the speed while playing. There is a choice of playhead clock faces (Classic, Seven-segment, LED, Flip, Terminal, Minimal). Live edge tracks the current local time. Default shortcuts include **K** or **Space** (play/pause), **F** (follow latest), **T** (follow new messages), **R** (reply to the selected message), and **Home** / **End** (scroll earlier / jump to latest).
- **Chat** on computers and tablets (screens at least 700 pixels wide and 501 tall) shows the conversation in a fixed-width column (up to 760 pixels) with a side panel beside it, the pair centred in the window. The panel sits beside the conversation with **Recent chats** (last message, time and unread count), your track **Groups** (each with its emoji and colour, listing its chats), **Channels**, **DMs** (companions you can message directly) and **Rooms**. Each companion and room is listed with its route and when it was last heard, and a dot that is green when it was heard in the last hour and yellow within a day. **Repeaters** come last, and choosing one opens its admin panel (see **Repeater admin** below); sensors, which can't be chatted with, are left to Settings → Contacts. Clicking a chat, channel, companion or room opens it; holding it (or right-clicking it) offers **Delete message history** and **Remove contact** (or channel, or room), each asking first. The search box filters every section; the filter button beside it chooses which sections show and sorts them by newest message, name or last heard. Sections and groups fold away, and these choices are remembered in the browser (and saved in profiles). On phones and smaller windows, the **Chats** button opens the same panel full screen, with the same search, filter and sections by type, including chats you haven't used yet; choosing one returns to it. Settings → Messages → **Use timeline bubble colours in Chat** gives Chat's bubbles the sender colours they have on the timeline (and yours Your bubble colour), and **Colour the chat background with the track colour** tints Chat like the conversation's track; both follow **Vivid timeline colours**, filling bubbles and background with the full colour, and High Contrast keeps its plain backgrounds with coloured edges. New messages arriving in the open chat fade in with a short glow in the conversation's colour, and in Chat the empty space either side of the centred chat glows in the colour of the conversation a message came from (where the window is wide enough to leave space there); Settings → Messages → **Animate new messages** and **Glow the sides of the window when a message arrives** turn these off. The ✓✓ button beside the panel's search box marks every chat as read (it is greyed out when nothing is unread). Each chat shows the emoji chosen for its track (with the track's palette button) in the list and before its name, and a message's sender name shows the emoji of that person's DM track. The header collapse button works in Chat too; while the header is hidden its expand button sits beside the chat's mute bell, and Chat and the timeline each remember their own choice. A group hidden on the timeline (all its tracks hidden) is left out of the panel's Groups. Messages in Chat answer the same gestures as on the timeline: holding one enlarges it, and a double-click or double-tap opens Copy, Reply and Favourite (Settings → Messages can swap the two), with the same timing on phones and computers; a touch hold doesn't bring up the browser's own menu or select text. Reply starts the message box with the sender's mention. Scrolled up from the newest message, a round arrow button over the bottom of the conversation takes you back down, showing how many unread messages are below. Chat's message box grows as you type until it fills the conversation (the messages make way, keeping the newest in sight), then its text gets smaller to fit, down to 12 pixels, and only then does it scroll; Enter sends and Shift+Enter starts a new line. Typing **@** in any message box (Chat's, the timeline's, or the large reply bubble) lists people to mention, those who wrote in the conversation first (newest first), then your companions; typing more narrows the list. Tap or click a name, or choose one with the arrow keys and Enter or Tab, to write `@[name]` as Reply does; Escape closes the list. Messages sit in the middle of the column; Settings → Messages → **Centre messages in the chat column** turns that off, putting yours on the right and others' on the left. Settings → Messages → **Show the message box in Chat** can turn the message box off to only read there; Reply then writes in the large reply bubble. Settings → Messages → **Chat text size** scales Chat's messages and message box from 85% to 200%. Drag the grip above Chat's message box to move it up the column (arrow keys work too; double-click or double-tap the grip to put it back); the space below is left empty and the position is remembered. The bell beside a chat's name mutes it: a muted chat shows no unread count in the side panel (or the full-screen Chats list on phones) or its group, has a struck-through bell there instead, and does not make the sides glow. Mutes are remembered (and saved in profiles); a chat's notification sound is set separately with its track's palette button. Chat and Timeline share the composer and per-conversation drafts, and message input is limited to the MeshCore firmware sizes.
- **Message actions:** on the timeline, press and hold a message to enlarge it, then swipe the enlarged message sideways to step through the track (the next message slides in behind it as you drag) or up or down to close it; the bubble follows your finger and flies off the screen (a reply or compose bubble swipes away the same way, keeping your draft), and double-click (or double-tap) it to copy, reply (prefilled with `@[sender]`), favourite it or retry a failed send. The last button shows the message in the other view: **Show in Chat** from the timeline opens its chat scrolled to it, with the message outlined for a moment, and **Show on the timeline** from Chat opens the timeline at the message, showing its track and selecting it. Settings → **Swap click and hold with double click on messages** swaps the two. Settings → **Show tooltips** turns off message previews and button hints. Messages too long for one packet are split between words and sent five seconds apart. Compose boxes are green while there is room and turn red as the text nears a split point; once a new part begins they are green again. Settings → **Clicking an empty part of a track** can make a click there open the floating text box, and a double click the large one, to write to that track. **Search messages** (magnifier in the header) finds messages by channel, user, or text.
- **Repeater admin:** choose a repeater at the bottom of Chat's side panel (or **Manage** beside it in Settings → Contacts) to look after it. Log in with its admin password (tick **Remember it in this browser** to log in by itself next time), with **Use the default password** for a new repeater, or as a guest to see its status and neighbours. **Overview** shows its battery, uptime, packets, airtime and sensors, its owner and firmware, and how far its clock is from this computer's, with **Sync clock**, **Send flood advert**, **Send zero-hop advert**, **Clear statistics** and **Reboot…**. **Setup** takes you through it in five numbered steps (name and owner, location, passwords, radio, adverts and flooding), with buttons to copy your companion's location and radio settings, a note when its radio settings differ from your companion's, and **Advanced settings** folded away; only the settings you change are sent, one at a time, and each is read back so a note under it says whether it took. **Neighbours** lists the radios it hears directly, with their signal, and can remove one; **Access** lists who can log in and their role, changes a role or gives a companion access; **Console** sends any repeater command, with your earlier commands on the up and down arrow keys and buttons for common ones. A banner warns while it still has the default admin password, and a saved password follows a new one you set.
- **Blocking:** block a companion or a channel sender to hide their messages and stop new ones arriving: double-click (or double-tap) one of their messages and choose **Block sender**, hold a DM in Chat's side panel and choose **Block**, or use **Block** in Settings → Contacts. Blocking a companion also blocks its name in channels. Settings → Contacts lists everyone blocked under **Blocked**, with **Unblock** to show their messages again; messages are kept while blocked. The block list is kept with the companion's settings, so every browser and the e-reader page follow it.
- Outgoing messages are marked in Chat and Timeline only when sending fails. A failed or unconfirmed acknowledgment does not prove the recipient did not receive the message.
- Add a companion, room server, repeater or sensor by public key from the **+** (new chat) dialog: paste the 64-character key, a `meshcore://contact/add` link, a contact card or a share code written as `<public key:type:name>` (type 1 companion, 2 repeater, 3 room server, 4 sensor). The contact is saved on the companion; a companion or room is preselected as the destination, and a repeater or sensor is listed in Settings → Contacts. Share codes in messages are links too, opening the same review as other MeshCore invitations.
- A `#name` in a message is a link: it opens that channel's chat if the radio has it, otherwise Settings → Advanced → Channels with the name filled in a free slot, ready to **Add channel** (a hashtag channel's key comes from its name).
- **Fullscreen / focus mode:** press **E** (or the fullscreen button) to toggle, in Chat too, and **Escape** to leave. **W** hides or shows the timeline's toolbar and **Q** the header (in Chat too); all three can be changed in Settings → Shortcuts. When the header is hidden, the Farscape wordmark floats behind the timeline. On iPhone, Share → Add to Home Screen opens Farscape as an app.
- **Customisable keyboard shortcuts** in Settings → Shortcuts.
- Companion settings for RF, node preferences, channels, diagnostics, and firmware-supported advanced controls. Each save waits for the radio's answer and says **Saved.** or why it wasn't saved, and the fields then show what the radio reads back.
- **Your radio, your browser:** the radio is saved once it answers; a USB radio reopens by itself on later visits and when plugged back in. Room logins are saved after the room confirms them.
- **Data in this browser:** history, contacts, channels and room logins are kept in the browser (IndexedDB), with **Download backup** and **Restore backup** in Settings → Connection.
- **Contacts:** Settings → Contacts lists every contact on the radio (companions, repeaters, room servers and sensors) with its route and when it was last heard; mark favourites (kept when the radio replaces old contacts; a chat's star beside its mute bell, its menu in the chat list and a repeater page's star do the same, and favourites have a star in the chat list), reset a route, show a conversation on the timeline or remove a contact. When the radio's auto-add settings stop it saving a node it hears, the node appears under **Heard, not added**, to add (with the route it was heard on) or dismiss. The page explains the radio's current auto-add rules and links to them. Tick contacts (or **Select all shown**, which follows the search and type filters) to favourite, unfavourite, reset routes, delete message history or remove them together; heard nodes can be added or dismissed the same way. Removing a channel, room or contact offers to delete its message history too; otherwise the history is kept and listed under **History of removed conversations**, with its name, to delete later. A track's settings can also delete its message history. Deleting rewrites the history file without those messages. Farscape keeps a record of every contact each radio has had, in this browser. When the radio drops a contact, usually because its list is full and it makes room by replacing the oldest contact that isn't a favourite, or when you remove one, it is listed under **Removed from the radio** with its type, who removed it and when; **Add back** puts it back on the radio with its name and type (rooms stay rooms), **Add all back** does them all, and **Forget** stops listing it. When the radio's contact list arrives incomplete, Farscape keeps the contacts it had and reads the list again instead of losing the missing ones. Settings → Connection → **Activity log** shows what Farscape and the radio have done recently.

## Notifications

Settings → Messages → **Notifications** shows a browser notification when a message arrives while Farscape is open, even in a background tab: for **Direct messages and mentions** (messages containing `@[your name]`) or for **All new messages**. There is one notification per conversation, replaced as more arrive, and clicking it opens the message. Muted chats never notify. **Only while I'm using another window or tab** (on by default) keeps them quiet while you are looking at Farscape, and **Show the message text** can be turned off so only the sender's name appears. The browser asks for permission the first time you turn them on.

> **Notifications need the site served over HTTPS.** On a plain `http://` address, including `http://localhost:8877` from `scripts/serve-hosted.py`, the settings are greyed out with a note explaining why. Notifications only arrive while a Farscape tab is open, as the radio connection lives in that tab; browsers may delay background tabs by up to a minute. On Android, Chrome shows them through the site's service worker, and tapping one brings Farscape forward. iPhone and iPad Safari can't show them.

## Timeline controls

- The header icons switch between **Chat** and **Timeline**, and open **Search** and **Settings**. The page opens on the timeline the first time, and after that on whichever of Chat and Timeline you used last. Click a track to choose the shared composer's destination; use **+** to start a new conversation.
- Click the local-time ruler to set a cue and playhead, or drag the cue handle along the ruler to move it. Previous/next message moves the cue to the message it skips to, so play and stop start from there. Playback is visual, not audio: **Jump** advances between messages, while the numbered speeds advance timeline time at the selected multiple of real time. The timeline follows the playhead during playback. Previous/next message buttons stay within the selected track.
- The slider at the left of the ruler sets the visible time range (1 minute to 24 hours); Ctrl/Command+wheel zooms too, anchoring on the playhead when one is set. The toolbar's track-height slider and single-line button set how many lines each track shows. On a touch screen, pinching sideways zooms time, and pinching up and down makes every track (and closed group bar) taller or shorter by the same number of lines, keeping the differences between them. Ordinary wheel scrolls tracks vertically; horizontal scrolling or Shift+wheel pans time.
- Drag a track's handle to reorder it. Dropping it among a group's tracks (or on the lower half of the group's bar, which is outlined while you drag) puts it in that group; dropping it on the upper half of a bar, beside an ungrouped track or below the last track takes it out of its group. Alt+Up/Down also moves a track while its handle is focused. Alt with the + and - keys (Alt+= / Alt+-) makes every track one line taller or shorter (custom heights keep their difference), and adding Shift (Alt++ / Alt+_) does the same for the selected track or group; all four can be changed in Settings → Shortcuts. Use its eye to hide or unhide it; **Show all** temporarily reveals hidden tracks without clearing their saved choices. Track display preferences are local to the browser.
- The timeline opens on the last 30 minutes. **Follow latest** keeps the view ending at the present, moving on to show the selected conversation's newest message as one arrives (a conversation whose last message is old no longer pulls the view back to it); **Live edge** tracks the current time. They keep running when you change the time range, and playback keeps running when tracks are hidden or shown.
- With the toolbar collapsed, the playhead clock can be shown centred on the ruler (Settings → Timeline).
- **Large bubble only** (Settings → Messages) makes writing on a track and Reply open the large bubble instead of the small one beside the message.
- Newer features each have a switch in Settings: distinct sender colours and Farscape's colour picker (Appearance), fading button hints (Messages), zooming in when skipping to a message (Timeline), half-size AM/PM and the header clock's seconds and showing it on phones, held upright and turned sideways separately (Clocks).
- **Day and night** (Settings → Timeline) colours the time ruler by the time of day: light by day, dark by night, with a sun at midday and a moon at midnight.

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
- **Schemes** are listed once each; the **sun/moon button** in the header switches the chosen scheme between its dark and light versions, and the choice is kept when you pick another scheme: Standard, Aurora, Field Notes, Amber Radio, **Ember Black**, **Tidepool**, **Topo** (contour-line lanes), **Paper Terminal** (ruled lanes), **Blueprint** (graph-paper lanes) and **High Contrast**.
- **Channel emoji size** includes **Auto (fill track height)**: each track's emoji grows to fill the height its track header has free, and shrinks only if it would be wider than the label. In **Emoji and name** mode, up to half the label width is kept for the name. On a track taller than one line, the name goes under the emoji when there is room for it there.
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
